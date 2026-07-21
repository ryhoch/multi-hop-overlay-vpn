import * as dgram from 'node:dgram';
import type { RemoteInfo } from 'node:dgram';
import type { RpcMessage, RpcResponse } from '../types.js';
import {
  noiseHandshakeInitiator,
  noiseHandshakeResponder,
  type NoiseSession,
} from './noise.js';

export { RemoteInfo };

const MAX_PACKET_SIZE = 1400;

// Frame type prefix bytes — first byte of every UDP datagram.
// Any datagram whose first byte is neither of these is silently dropped
// (covers raw plaintext JSON, which starts with 0x7b '{').
const FRAME_HANDSHAKE = 0x01;
const FRAME_DATA = 0x02;

// ── Serialisation ─────────────────────────────────────────────────────────────

function replacer(_key: string, value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return { __u8: bytesToHex(value) };
  }
  return value;
}

function reviver(_key: string, value: unknown): unknown {
  if (
    value !== null &&
    typeof value === 'object' &&
    '__u8' in value &&
    typeof (value as Record<string, unknown>)['__u8'] === 'string'
  ) {
    return hexToBytes((value as Record<string, string>)['__u8']!);
  }
  return value;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function serializePacket(msg: RpcMessage | RpcResponse): Buffer {
  return Buffer.from(JSON.stringify(msg, replacer));
}

export function deserializePacket(data: Buffer): RpcMessage | RpcResponse {
  return JSON.parse(data.toString(), reviver) as RpcMessage | RpcResponse;
}

// ── Handshake channel ─────────────────────────────────────────────────────────
// Bridges the callback-style noise handshake functions to incoming UDP frames.

interface HandshakeChannel {
  receive: () => Promise<Uint8Array>;
  deliver: (msg: Uint8Array) => void;
}

function makeHandshakeChannel(firstMsg?: Uint8Array): HandshakeChannel {
  const queue: Uint8Array[] = firstMsg ? [firstMsg] : [];
  const waiters: Array<(msg: Uint8Array) => void> = [];

  const deliver = (msg: Uint8Array): void => {
    if (waiters.length > 0) {
      waiters.shift()!(msg);
    } else {
      queue.push(msg);
    }
  };

  const receive = (): Promise<Uint8Array> => {
    if (queue.length > 0) return Promise.resolve(queue.shift()!);
    return new Promise(resolve => waiters.push(resolve));
  };

  return { receive, deliver };
}

// ── Transport ─────────────────────────────────────────────────────────────────

type MessageHandler = (msg: RpcMessage | RpcResponse, rinfo: RemoteInfo) => void;

interface PendingOutbound {
  message: RpcMessage | RpcResponse;
  resolve: () => void;
  reject: (e: Error) => void;
}

export class UdpTransport {
  private socket: dgram.Socket | null = null;
  private readonly sessions = new Map<string, NoiseSession>();
  private readonly handshakeChannels = new Map<string, HandshakeChannel>();
  private readonly pendingOutbound = new Map<string, PendingOutbound[]>();
  private readonly ongoingHandshakes = new Set<string>();

  constructor(
    private readonly keypair: { privateKey: Uint8Array; publicKey: Uint8Array },
  ) {}

  async listen(port: number, onMessage: MessageHandler): Promise<void> {
    const sock = dgram.createSocket('udp4');
    this.socket = sock;

    sock.on('message', (data, rinfo) => {
      void this.handleRaw(data, rinfo, onMessage);
    });

    return new Promise((resolve, reject) => {
      sock.once('error', reject);
      sock.bind(port, () => {
        sock.removeListener('error', reject);
        resolve();
      });
    });
  }

  async send(
    endpoint: string,
    message: RpcMessage | RpcResponse,
    remotePubkey?: Uint8Array,
  ): Promise<void> {
    const session = this.sessions.get(endpoint);
    if (session) {
      return this.sendEncrypted(endpoint, message, session);
    }

    if (!remotePubkey) {
      // No session and no pubkey — cannot encrypt, drop to avoid plaintext leak.
      console.error(`[noise] no session for ${endpoint} and no pubkey — dropping`);
      return;
    }

    // Queue the message and initiate a handshake if not already in progress.
    return new Promise<void>((resolve, reject) => {
      const queue = this.pendingOutbound.get(endpoint) ?? [];
      queue.push({ message, resolve, reject });
      this.pendingOutbound.set(endpoint, queue);

      if (!this.ongoingHandshakes.has(endpoint)) {
        this.ongoingHandshakes.add(endpoint);
        void this.runInitiator(endpoint, remotePubkey);
      }
    });
  }

  close(): void {
    try {
      this.socket?.close();
    } catch {
      // Already closed
    }
    this.socket = null;
  }

  // ── Raw frame dispatch ────────────────────────────────────────────────────

  private async handleRaw(data: Buffer, rinfo: RemoteInfo, onMessage: MessageHandler): Promise<void> {
    const endpoint = `${rinfo.address}:${rinfo.port}`;
    const frameType = data[0];
    const payload = new Uint8Array(data.slice(1));

    if (frameType === FRAME_HANDSHAKE) {
      const ch = this.handshakeChannels.get(endpoint);
      if (ch) {
        // In-progress handshake — route to its waiter.
        ch.deliver(payload);
      } else {
        // First frame from this peer — we become the responder.
        void this.runResponder(endpoint, payload, onMessage);
      }
      return;
    }

    if (frameType === FRAME_DATA) {
      const session = this.sessions.get(endpoint);
      if (!session) {
        console.error(`[noise] encrypted data from ${endpoint} with no session — dropping`);
        return;
      }
      try {
        const plaintext = session.decrypt(payload);
        const msg = deserializePacket(Buffer.from(plaintext));
        onMessage(msg, rinfo);
      } catch {
        // Decryption or parse failure — drop silently.
      }
      return;
    }

    // Unknown frame type (0x7b = '{' for raw JSON, etc.) — drop.
  }

  // ── Handshake runners ─────────────────────────────────────────────────────

  private async runInitiator(endpoint: string, remotePubkey: Uint8Array): Promise<void> {
    const ch = makeHandshakeChannel();
    this.handshakeChannels.set(endpoint, ch);

    const sendHs = async (msg: Uint8Array): Promise<void> => {
      await this.sendRaw(endpoint, buildFrame(FRAME_HANDSHAKE, msg));
    };

    try {
      const session = await noiseHandshakeInitiator(this.keypair, remotePubkey, sendHs, ch.receive);
      this.sessions.set(endpoint, session);
      this.flushPending(endpoint);
    } catch (err) {
      console.error(`[noise] initiator handshake failed for ${endpoint}:`, err);
      this.rejectPending(endpoint, err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.handshakeChannels.delete(endpoint);
      this.ongoingHandshakes.delete(endpoint);
    }
  }

  private async runResponder(
    endpoint: string,
    firstMsg: Uint8Array,
    _onMessage: MessageHandler,
  ): Promise<void> {
    const ch = makeHandshakeChannel(firstMsg);
    this.handshakeChannels.set(endpoint, ch);

    const sendHs = async (msg: Uint8Array): Promise<void> => {
      await this.sendRaw(endpoint, buildFrame(FRAME_HANDSHAKE, msg));
    };

    try {
      const session = await noiseHandshakeResponder(this.keypair, sendHs, ch.receive);
      this.sessions.set(endpoint, session);
      this.flushPending(endpoint);
    } catch (err) {
      console.error(`[noise] responder handshake failed for ${endpoint}:`, err);
      this.rejectPending(endpoint, err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.handshakeChannels.delete(endpoint);
    }
  }

  // ── Send helpers ──────────────────────────────────────────────────────────

  private async sendEncrypted(
    endpoint: string,
    message: RpcMessage | RpcResponse,
    session: NoiseSession,
  ): Promise<void> {
    const plaintext = new Uint8Array(serializePacket(message));
    const ciphertext = session.encrypt(plaintext);
    await this.sendRaw(endpoint, buildFrame(FRAME_DATA, ciphertext));
  }

  private flushPending(endpoint: string): void {
    const session = this.sessions.get(endpoint);
    const queue = this.pendingOutbound.get(endpoint) ?? [];
    this.pendingOutbound.delete(endpoint);
    for (const { message, resolve, reject } of queue) {
      if (!session) {
        reject(new Error('Handshake failed — no session'));
        continue;
      }
      this.sendEncrypted(endpoint, message, session).then(resolve, reject);
    }
  }

  private rejectPending(endpoint: string, err: Error): void {
    const queue = this.pendingOutbound.get(endpoint) ?? [];
    this.pendingOutbound.delete(endpoint);
    for (const { reject } of queue) reject(err);
  }

  private sendRaw(endpoint: string, data: Buffer): Promise<void> {
    const lastColon = endpoint.lastIndexOf(':');
    const host = endpoint.slice(0, lastColon);
    const port = parseInt(endpoint.slice(lastColon + 1), 10);

    if (data.length > MAX_PACKET_SIZE) {
      return Promise.reject(
        new Error(`Packet size ${data.length} exceeds MTU limit of ${MAX_PACKET_SIZE}`),
      );
    }

    const sock = this.socket ?? dgram.createSocket('udp4');
    const isOwned = this.socket === null;

    return new Promise((resolve, reject) => {
      sock.send(data, port, host, err => {
        if (isOwned) sock.close();
        if (err) reject(err);
        else resolve();
      });
    });
  }
}

// ── Frame builder ─────────────────────────────────────────────────────────────

function buildFrame(type: number, payload: Uint8Array): Buffer {
  const frame = Buffer.allocUnsafe(1 + payload.length);
  frame[0] = type;
  frame.set(payload, 1);
  return frame;
}
