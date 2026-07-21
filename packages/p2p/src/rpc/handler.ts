import type { NodeContact, RpcMessage, RpcResponse } from '../types.js';
import { K, REPUBLISH_MS } from '../types.js';
import type { RoutingTable } from '../dht/routing-table.js';
import type { NoiseSession } from '../transport/noise.js';

export interface PingResult {
  alive: true;
  nodeId: Uint8Array;
  endpoint: string;
}

export interface FindNodeResult {
  nodes: NodeContact[];
}

export interface StoreResult {
  stored: true;
}

export interface FindValueResult {
  value?: unknown;
  nodes?: NodeContact[];
}

export function handlePing(sender: NodeContact): PingResult {
  return { alive: true, nodeId: sender.id, endpoint: sender.endpoint };
}

export function handleFindNode(
  targetId: Uint8Array,
  routingTable: RoutingTable,
): FindNodeResult {
  return { nodes: routingTable.findClosest(targetId, K) };
}

export function handleStore(
  key: string,
  value: unknown,
  store: Map<string, unknown>,
): StoreResult {
  store.set(key, value);
  return { stored: true };
}

export function handleFindValue(
  key: string,
  store: Map<string, unknown>,
  routingTable: RoutingTable,
): FindValueResult {
  if (store.has(key)) {
    return { value: store.get(key) };
  }
  // Encode key as a 32-byte target ID for routing table lookup
  const keyBytes = new TextEncoder().encode(key);
  const targetId = new Uint8Array(32);
  targetId.set(keyBytes.slice(0, 32));
  return { nodes: routingTable.findClosest(targetId, K) };
}

// ── RpcHandler class (Task 5 interface) ───────────────────────────────────────

export class RpcHandler {
  constructor(
    private readonly localNode: NodeContact,
    private readonly routingTable: RoutingTable,
    private readonly store: Map<string, { value: string; expires: number }>,
  ) {}

  async handleMessage(msg: RpcMessage, _session: NoiseSession): Promise<RpcResponse> {
    const payload = msg.payload as Record<string, unknown> | null | undefined;
    let result: unknown;

    try {
      switch (msg.method) {
        case 'PING':
          result = { ok: true, nodeInfo: this.localNode };
          break;

        case 'FIND_NODE': {
          const targetHex = payload?.['target'];
          if (typeof targetHex !== 'string') throw new Error('FIND_NODE: missing target');
          result = { nodes: this.routingTable.findClosest(hexToBytes(targetHex), K) };
          break;
        }

        case 'STORE': {
          const key = payload?.['key'];
          const value = payload?.['value'];
          const ttl = typeof payload?.['ttl'] === 'number' ? payload['ttl'] : REPUBLISH_MS;
          if (typeof key !== 'string' || typeof value !== 'string')
            throw new Error('STORE: missing key or value');
          this.store.set(key, { value, expires: Date.now() + ttl });
          result = { ok: true };
          break;
        }

        case 'FIND_VALUE': {
          const key = payload?.['key'];
          if (typeof key !== 'string') throw new Error('FIND_VALUE: missing key');
          const entry = this.store.get(key);
          if (entry && entry.expires > Date.now()) {
            result = { value: entry.value };
          } else {
            const keyBytes = new TextEncoder().encode(key);
            const targetId = new Uint8Array(32);
            targetId.set(keyBytes.slice(0, 32));
            result = { nodes: this.routingTable.findClosest(targetId, K) };
          }
          break;
        }
      }

      return { id: msg.id, senderId: this.localNode.id, result };
    } catch (err) {
      return {
        id: msg.id,
        senderId: this.localNode.id,
        result: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}
