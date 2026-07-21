import { sha256 } from '@noble/hashes/sha256';
import type { NodeContact } from './types.js';

export const GENESIS_NODES: NodeContact[] = [
  {
    endpoint: '45.63.6.252:51820',
    pubkey: pubkeyToBytes('MEh8VLl6t0FLG6ufYKOJYgdrNHY/EQQIJkUgPum0GUE='),
    id: sha256(pubkeyToBytes('MEh8VLl6t0FLG6ufYKOJYgdrNHY/EQQIJkUgPum0GUE=')),
    lastSeen: 0,
    location: 'New Jersey, US',
  },
  {
    endpoint: '108.61.81.13:51820',
    pubkey: pubkeyToBytes('XviTJJVvfsD1h8ZJekMm8TexFyhxcnRxw27/YYjtwWg='),
    id: sha256(pubkeyToBytes('XviTJJVvfsD1h8ZJekMm8TexFyhxcnRxw27/YYjtwWg=')),
    lastSeen: 0,
    location: 'New Jersey, US',
  },
  {
    endpoint: '149.28.229.102:51820',
    pubkey: pubkeyToBytes('9NJ1rjNxH4jZYEhYZOYKITNvEJewEJPAcyE4jUXMIzc='),
    id: sha256(pubkeyToBytes('9NJ1rjNxH4jZYEhYZOYKITNvEJewEJPAcyE4jUXMIzc=')),
    lastSeen: 0,
    location: 'New Jersey, US',
  },
];

// Convert a WireGuard-style base64 public key to a 32-byte Uint8Array.
export function pubkeyToBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}
