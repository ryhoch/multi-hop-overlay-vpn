import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { x25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import type { NodeContact } from '../types.js';
import { K, ALPHA, REPUBLISH_MS } from '../types.js';
import { RoutingTable } from './routing-table.js';
import { UdpTransport } from '../transport/udp.js';
import type { RpcMessage, RpcResponse, RpcMethod } from '../types.js';
import type { RemoteInfo } from '../transport/udp.js';
import {
  handlePing,
  handleFindNode,
  handleStore,
  handleFindValue,
} from '../rpc/handler.js';

const REQUEST_TIMEOUT_MS = 5000;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface DHTNodeConfig {
  endpoint: string; // "0.0.0.0:port"
  bootstrapNodes: Array<{ endpoint: string; pubkey: string }>; // hex pubkeys
  keypair?: { privateKey: Uint8Array; publicKey: Uint8Array };
}

// Higher-level DHT node with auto keypair generation and typed event emitter.
export class DHTNode extends EventEmitter {
  private readonly config: DHTNodeConfig;
  private transport: UdpTransport | null = null;
  private routingTable: RoutingTable | null = null;
  private readonly kvStore: Map<string, { value: string; expires: number }> = new Map();
  private readonly pending: Map<string, PendingRequest> = new Map();
  private republishTimer: ReturnType<typeof setInterval> | undefined;
  private keypair: { privateKey: Uint8Array; publicKey: Uint8Array } | null = null;
  private nodeId: Uint8Array | null = null;

  constructor(config: DHTNodeConfig) {
    super();
    this.config = config;
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    const kp = this.config.keypair ?? {
      privateKey: x25519.utils.randomPrivateKey(),
      publicKey: x25519.getPublicKey(x25519.utils.randomPrivateKey()),
    };
    // Re-derive publicKey from privateKey for consistency
    const privateKey = kp.privateKey;
    const publicKey = x25519.getPublicKey(privateKey);
    this.keypair = { privateKey, publicKey };
    this.nodeId = sha256(publicKey);

    this.transport = new UdpTransport({ privateKey, publicKey });
    this.routingTable = new RoutingTable(this.nodeId);
    this.routingTable.setPingCallback(node => this.ping(node));

    const port = this.parsePort(this.config.endpoint);
    await this.transport.listen(port, (msg, rinfo) => {
      void this.handleIncoming(msg, rinfo);
    });

    // Bootstrap: add + ping each bootstrap node
    for (const raw of this.config.bootstrapNodes) {
      const contact = this.rawToContact(raw);
      if (contact) {
        await this.routingTable.add(contact);
        await this.ping(contact).catch(() => undefined);
      }
    }

    // Populate routing table via self-lookup
    await this.findNode(this.nodeId).catch(() => undefined);

    // Republish self periodically
    this.republishTimer = setInterval(() => {
      void this.republishSelf().catch(() => undefined);
    }, REPUBLISH_MS);
    await this.republishSelf().catch(() => undefined);
  }

  async stop(): Promise<void> {
    if (this.republishTimer !== undefined) clearInterval(this.republishTimer);
    this.transport?.close();
    for (const req of this.pending.values()) {
      clearTimeout(req.timer);
      req.reject(new Error('DHTNode stopped'));
    }
    this.pending.clear();
  }

  // ── Public DHT API ─────────────────────────────────────────────────────────

  async findNode(target: Uint8Array): Promise<NodeContact[]> {
    return this.iterativeLookup(target);
  }

  async store(key: string, value: string): Promise<void> {
    const targetId = sha256(new TextEncoder().encode(key));
    const closest = await this.iterativeLookup(targetId);
    await Promise.allSettled(
      closest.slice(0, K).map(node =>
        this.sendRequest(node, 'STORE', { key, value, ttl: REPUBLISH_MS }),
      ),
    );
    this.emit('value:stored', key);
  }

  async findValue(key: string): Promise<string | null> {
    const local = this.kvStore.get(key);
    if (local !== undefined && local.expires > Date.now()) return local.value;

    const targetId = sha256(new TextEncoder().encode(key));
    const candidates = this.routingTable?.findClosest(targetId, ALPHA) ?? [];
    const queried = new Set<string>();

    for (const node of candidates) {
      const nodeKey = bytesToHex(node.id);
      if (queried.has(nodeKey)) continue;
      queried.add(nodeKey);
      try {
        const result = (await this.sendRequest(node, 'FIND_VALUE', { key })) as {
          value?: string;
          nodes?: NodeContact[];
        };
        if (result.value !== undefined) return result.value;
        if (result.nodes) {
          for (const n of result.nodes) {
            await this.routingTable?.add(n);
          }
        }
      } catch {
        // Continue
      }
    }
    return null;
  }

  getRoutingTable(): RoutingTable {
    if (!this.routingTable) throw new Error('DHTNode not started');
    return this.routingTable;
  }

  getLocalContact(): NodeContact {
    if (!this.keypair || !this.nodeId) throw new Error('DHTNode not started');
    return {
      id: this.nodeId,
      endpoint: this.config.endpoint,
      pubkey: this.keypair.publicKey,
      lastSeen: Date.now(),
    };
  }

  // ── Typed event overloads ──────────────────────────────────────────────────

  // Typed event overloads — compatible with EventEmitter base which uses any[].
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: 'node:discovered', listener: (node: NodeContact) => void): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: 'node:lost', listener: (node: NodeContact) => void): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: 'value:stored', listener: (key: string) => void): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string | symbol, listener: (...args: any[]) => void): this {
    return super.on(event, listener);
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private rawToContact(raw: { endpoint: string; pubkey: string }): NodeContact | null {
    try {
      const pubkey = hexToBytes(raw.pubkey);
      if (pubkey.length !== 32) return null;
      return {
        id: sha256(pubkey),
        endpoint: raw.endpoint,
        pubkey,
        lastSeen: Date.now(),
      };
    } catch {
      return null;
    }
  }

  private async republishSelf(): Promise<void> {
    if (!this.keypair || !this.nodeId || !this.routingTable) return;
    const self: NodeContact = {
      id: this.nodeId,
      endpoint: this.config.endpoint,
      pubkey: this.keypair.publicKey,
      lastSeen: Date.now(),
    };
    const closest = this.routingTable.findClosest(this.nodeId, K);
    await Promise.allSettled(
      closest.map(node =>
        this.sendRequest(node, 'STORE', {
          key: `veil:nodes:${bytesToHex(this.keypair!.publicKey)}`,
          value: JSON.stringify(self),
          ttl: REPUBLISH_MS,
        }),
      ),
    );
  }

  private async iterativeLookup(targetId: Uint8Array): Promise<NodeContact[]> {
    const rt = this.routingTable;
    if (!rt) return [];
    const queried = new Set<string>();
    let candidates = rt.findClosest(targetId, K);

    for (let round = 0; round < 20; round++) {
      const unqueried = candidates.filter(n => !queried.has(bytesToHex(n.id)));
      if (unqueried.length === 0) break;

      const batch = unqueried.slice(0, ALPHA);
      const results = await Promise.allSettled(
        batch.map(async node => {
          queried.add(bytesToHex(node.id));
          const res = (await this.sendRequest(node, 'FIND_NODE', {
            target: bytesToHex(targetId),
          })) as { nodes: NodeContact[] };
          await rt.add({ ...node, lastSeen: Date.now() });
          this.emit('node:discovered', node);
          return res.nodes ?? [];
        }),
      );

      let newNodes = false;
      for (const r of results) {
        if (r.status === 'fulfilled') {
          for (const n of r.value) {
            if (!queried.has(bytesToHex(n.id))) {
              await rt.add(n);
              newNodes = true;
            }
          }
        }
      }

      candidates = rt.findClosest(targetId, K);
      if (!newNodes) break;
    }
    return candidates;
  }

  private async ping(node: NodeContact): Promise<boolean> {
    try {
      await this.sendRequest(node, 'PING', {});
      await this.routingTable?.add({ ...node, lastSeen: Date.now() });
      return true;
    } catch {
      this.emit('node:lost', node);
      return false;
    }
  }

  private sendRequest(contact: NodeContact, method: RpcMethod, payload: unknown): Promise<unknown> {
    const id = randomUUID();
    const message: RpcMessage = {
      id,
      method,
      senderId: this.nodeId ?? new Uint8Array(32),
      payload,
    };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC ${method} to ${contact.endpoint} timed out`));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.transport
        ?.send(contact.endpoint, message, contact.pubkey)
        .catch(err => {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(err as Error);
        });
    });
  }

  private async handleIncoming(msg: RpcMessage | RpcResponse, rinfo: RemoteInfo): Promise<void> {
    if ('method' in msg) {
      await this.handleRequest(msg, rinfo);
    } else {
      this.handleResponse(msg);
    }
  }

  private async handleRequest(msg: RpcMessage, rinfo: RemoteInfo): Promise<void> {
    const rt = this.routingTable;
    if (!rt || !this.nodeId) return;

    const senderEndpoint = `${rinfo.address}:${rinfo.port}`;
    const payload = msg.payload as Record<string, unknown> | null | undefined;
    const senderPubkey =
      payload?.['senderPubkey'] instanceof Uint8Array
        ? payload['senderPubkey']
        : new Uint8Array(32);

    const sender: NodeContact = {
      id: msg.senderId,
      endpoint: typeof payload?.['senderEndpoint'] === 'string'
        ? payload['senderEndpoint']
        : senderEndpoint,
      pubkey: senderPubkey,
      lastSeen: Date.now(),
    };
    await rt.add(sender);

    let result: unknown;
    try {
      switch (msg.method) {
        case 'PING':
          result = handlePing(sender);
          break;
        case 'FIND_NODE': {
          const targetHex = payload?.['target'];
          if (typeof targetHex !== 'string') throw new Error('Invalid target');
          result = handleFindNode(hexToBytes(targetHex), rt);
          break;
        }
        case 'STORE': {
          const key = payload?.['key'];
          const value = payload?.['value'];
          const ttl = typeof payload?.['ttl'] === 'number' ? payload['ttl'] : REPUBLISH_MS;
          if (typeof key !== 'string' || typeof value !== 'string') throw new Error('Invalid store payload');
          this.kvStore.set(key, { value, expires: Date.now() + ttl });
          result = { ok: true };
          break;
        }
        case 'FIND_VALUE': {
          const key = payload?.['key'];
          if (typeof key !== 'string') throw new Error('Invalid key');
          const entry = this.kvStore.get(key);
          if (entry && entry.expires > Date.now()) {
            result = { value: entry.value };
          } else {
            result = handleFindValue(key, new Map(), rt);
          }
          break;
        }
      }

      const response: RpcResponse = { id: msg.id, senderId: this.nodeId, result };
      await this.transport?.send(senderEndpoint, response);
    } catch (err) {
      const response: RpcResponse = {
        id: msg.id,
        senderId: this.nodeId,
        result: null,
        error: err instanceof Error ? err.message : String(err),
      };
      await this.transport?.send(senderEndpoint, response).catch(() => undefined);
    }
  }

  private handleResponse(msg: RpcResponse): void {
    const req = this.pending.get(msg.id);
    if (!req) return;
    clearTimeout(req.timer);
    this.pending.delete(msg.id);
    if (msg.error) {
      req.reject(new Error(msg.error));
    } else {
      req.resolve(msg.result);
    }
  }

  private parsePort(endpoint: string): number {
    return parseInt(endpoint.slice(endpoint.lastIndexOf(':') + 1), 10);
  }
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
