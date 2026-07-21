import { randomUUID } from 'node:crypto';
import type { RemoteInfo } from '../transport/udp.js';
import { UdpTransport } from '../transport/udp.js';
import { RoutingTable } from './routing-table.js';
import type { NodeContact, RpcMessage, RpcResponse, RpcMethod } from '../types.js';
import { K, ALPHA } from '../types.js';
import {
  handlePing,
  handleFindNode,
  handleStore,
  handleFindValue,
} from '../rpc/handler.js';

const REQUEST_TIMEOUT_MS = 5000;
const ANNOUNCE_INTERVAL_MS = 30 * 60 * 1000;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface DhtNodeConfig {
  nodeId: Uint8Array;
  endpoint: string;
  keypair: { privateKey: Uint8Array; publicKey: Uint8Array };
  bootstrapNodes: NodeContact[];
}

export class DhtNode {
  private readonly transport: UdpTransport;
  private readonly routingTable: RoutingTable;
  private readonly kvStore: Map<string, unknown> = new Map();
  private readonly pending: Map<string, PendingRequest> = new Map();
  private announceTimer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly config: DhtNodeConfig) {
    this.transport = new UdpTransport(config.keypair);
    this.routingTable = new RoutingTable(config.nodeId);
    this.routingTable.setPingCallback(node => this.ping(node));
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    const port = this.parsePort(this.config.endpoint);
    await this.transport.listen(port, (msg, rinfo) => {
      void this.handleIncoming(msg, rinfo);
    });

    // Seed routing table with bootstrap contacts
    for (const node of this.config.bootstrapNodes) {
      await this.routingTable.add(node);
    }

    // Ping each bootstrap node; routing table is updated on response
    for (const node of this.config.bootstrapNodes) {
      await this.ping(node).catch(() => undefined);
    }

    // Populate routing table by looking up our own ID
    await this.findNode(this.config.nodeId).catch(() => undefined);

    // Announce own contact to the closest nodes
    await this.announce().catch(() => undefined);

    this.announceTimer = setInterval(() => {
      void this.announce().catch(() => undefined);
    }, ANNOUNCE_INTERVAL_MS);
  }

  stop(): void {
    if (this.announceTimer !== undefined) clearInterval(this.announceTimer);
    this.transport.close();
    for (const req of this.pending.values()) {
      clearTimeout(req.timer);
      req.reject(new Error('Node stopped'));
    }
    this.pending.clear();
  }

  // ── Public DHT API ─────────────────────────────────────────────────────────

  async findNode(targetId: Uint8Array): Promise<NodeContact[]> {
    return this.iterativeLookup(targetId, 'FIND_NODE');
  }

  async store(key: string, value: unknown): Promise<void> {
    const targetId = this.keyToId(key);
    const closest = await this.iterativeLookup(targetId, 'FIND_NODE');
    await Promise.allSettled(
      closest.slice(0, K).map(node =>
        this.sendRequest(node, 'STORE', { key, value }),
      ),
    );
  }

  async findValue(key: string): Promise<unknown> {
    // Check local store first
    if (this.kvStore.has(key)) return this.kvStore.get(key);

    const targetId = this.keyToId(key);
    const candidates = this.routingTable.findClosest(targetId, ALPHA);
    const queried = new Set<string>();

    for (const node of candidates) {
      const nodeKey = bytesToHex(node.id);
      if (queried.has(nodeKey)) continue;
      queried.add(nodeKey);

      try {
        const result = (await this.sendRequest(node, 'FIND_VALUE', { key })) as {
          value?: unknown;
          nodes?: NodeContact[];
        };
        if (result.value !== undefined) return result.value;
        if (result.nodes) {
          for (const n of result.nodes) {
            await this.routingTable.add(n);
          }
        }
      } catch {
        // Continue with next candidate
      }
    }
    return null;
  }

  async announce(): Promise<void> {
    const selfContact: NodeContact = {
      id: this.config.nodeId,
      endpoint: this.config.endpoint,
      pubkey: this.config.keypair.publicKey,
      lastSeen: Date.now(),
    };
    const closest = this.routingTable.findClosest(this.config.nodeId, K);
    await Promise.allSettled(
      closest.map(node =>
        this.sendRequest(node, 'STORE', {
          key: bytesToHex(this.config.nodeId),
          value: selfContact,
        }),
      ),
    );
  }

  getClosestNodes(targetId: Uint8Array, count: number = K): NodeContact[] {
    return this.routingTable.findClosest(targetId, count);
  }

  // ── Iterative Kademlia lookup ──────────────────────────────────────────────

  private async iterativeLookup(
    targetId: Uint8Array,
    method: 'FIND_NODE',
  ): Promise<NodeContact[]> {
    const queried = new Set<string>();
    let candidates = this.routingTable.findClosest(targetId, K);

    for (let round = 0; round < 20; round++) {
      const unqueried = candidates.filter(n => !queried.has(bytesToHex(n.id)));
      if (unqueried.length === 0) break;

      const batch = unqueried.slice(0, ALPHA);
      const results = await Promise.allSettled(
        batch.map(async node => {
          queried.add(bytesToHex(node.id));
          const res = (await this.sendRequest(node, method, {
            targetId,
          })) as { nodes: NodeContact[] };
          await this.routingTable.add(node);
          return res.nodes ?? [];
        }),
      );

      let newNodes = false;
      for (const r of results) {
        if (r.status === 'fulfilled') {
          for (const n of r.value) {
            if (!queried.has(bytesToHex(n.id))) {
              await this.routingTable.add(n);
              newNodes = true;
            }
          }
        }
      }

      candidates = this.routingTable.findClosest(targetId, K);
      if (!newNodes) break;
    }

    return candidates;
  }

  // ── Primitive RPCs ─────────────────────────────────────────────────────────

  private async ping(node: NodeContact): Promise<boolean> {
    try {
      await this.sendRequest(node, 'PING', {
        senderEndpoint: this.config.endpoint,
        senderPubkey: this.config.keypair.publicKey,
      });
      await this.routingTable.add({ ...node, lastSeen: Date.now() });
      return true;
    } catch {
      return false;
    }
  }

  private async sendRequest(
    contact: NodeContact,
    method: RpcMethod,
    payload: unknown,
  ): Promise<unknown> {
    const id = randomUUID();
    const message: RpcMessage = {
      id,
      method,
      senderId: this.config.nodeId,
      payload,
    };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC ${method} to ${contact.endpoint} timed out`));
      }, REQUEST_TIMEOUT_MS);

      this.pending.set(id, { resolve, reject, timer });

      this.transport
        .send(contact.endpoint, message, contact.pubkey)
        .catch(err => {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(err as Error);
        });
    });
  }

  // ── Message dispatch ───────────────────────────────────────────────────────

  private async handleIncoming(
    msg: RpcMessage | RpcResponse,
    rinfo: RemoteInfo,
  ): Promise<void> {
    if ('method' in msg) {
      await this.handleRequest(msg, rinfo);
    } else {
      this.handleResponse(msg);
    }
  }

  private async handleRequest(msg: RpcMessage, rinfo: RemoteInfo): Promise<void> {
    const senderEndpoint = `${rinfo.address}:${rinfo.port}`;

    // Learn the sender from any incoming message
    const payload = msg.payload as Record<string, unknown> | null | undefined;
    const senderPubkey =
      payload?.['senderPubkey'] instanceof Uint8Array
        ? payload['senderPubkey']
        : new Uint8Array(32);

    const sender: NodeContact = {
      id: msg.senderId,
      endpoint:
        typeof payload?.['senderEndpoint'] === 'string'
          ? payload['senderEndpoint']
          : senderEndpoint,
      pubkey: senderPubkey,
      lastSeen: Date.now(),
    };

    await this.routingTable.add(sender);

    let result: unknown;
    try {
      switch (msg.method) {
        case 'PING':
          result = handlePing(sender);
          break;
        case 'FIND_NODE': {
          const targetId = payload?.['targetId'];
          if (!(targetId instanceof Uint8Array)) throw new Error('Invalid targetId');
          result = handleFindNode(targetId, this.routingTable);
          break;
        }
        case 'STORE': {
          const key = payload?.['key'];
          if (typeof key !== 'string') throw new Error('Invalid key');
          result = handleStore(key, payload?.['value'], this.kvStore);
          break;
        }
        case 'FIND_VALUE': {
          const key = payload?.['key'];
          if (typeof key !== 'string') throw new Error('Invalid key');
          result = handleFindValue(key, this.kvStore, this.routingTable);
          break;
        }
      }

      const response: RpcResponse = { id: msg.id, senderId: this.config.nodeId, result };
      await this.transport.send(senderEndpoint, response);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const response: RpcResponse = {
        id: msg.id,
        senderId: this.config.nodeId,
        result: null,
        error: errMsg,
      };
      await this.transport.send(senderEndpoint, response).catch(() => undefined);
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

  // ── Helpers ────────────────────────────────────────────────────────────────

  private parsePort(endpoint: string): number {
    return parseInt(endpoint.slice(endpoint.lastIndexOf(':') + 1), 10);
  }

  private keyToId(key: string): Uint8Array {
    const bytes = new TextEncoder().encode(key);
    const id = new Uint8Array(32);
    id.set(bytes.slice(0, 32));
    return id;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}
