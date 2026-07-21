export interface NodeContact {
  id: Uint8Array; // 32-byte node ID (SHA-256 of pubkey)
  endpoint: string; // "ip:port"
  pubkey: Uint8Array; // 32-byte Ed25519 public key
  lastSeen: number; // unix timestamp ms
  location?: string; // human-readable e.g. "New Jersey, US"
}

export type RpcMethod = 'PING' | 'FIND_NODE' | 'STORE' | 'FIND_VALUE';

export interface RpcMessage {
  id: string; // UUID
  method: RpcMethod;
  senderId: Uint8Array;
  payload: unknown;
}

export interface RpcResponse {
  id: string;
  senderId: Uint8Array;
  result: unknown;
  error?: string;
}

export const K = 20; // k-bucket size
export const ALPHA = 3; // parallelism factor
export const REPUBLISH_MS = 3_600_000; // 1 hour
export const EXPIRE_MS = 86_400_000; // 24 hours
