import { sha256 } from '@noble/hashes/sha256';
import type { NodeContact } from './types.js';

// Parse "name:ip:port:pubkey_base64" — the name is informational, pubkey is
// base64-encoded Ed25519 public key (32 bytes), node ID is derived via sha256(pubkey).
// IPv6 addresses are handled by treating all middle segments as the IP.
function parseBootstrapEntry(entry: string): NodeContact | null {
  try {
    const parts = entry.split(':');
    // Minimum: name + ip + port + pubkey = 4 parts
    if (parts.length < 4) return null;

    const pubkeyB64 = parts[parts.length - 1]!;
    const portStr = parts[parts.length - 2]!;
    // Everything between name (index 0) and port (second-to-last) is the IP
    const ip = parts.slice(1, parts.length - 2).join(':');
    const port = parseInt(portStr, 10);

    if (!ip || isNaN(port) || port < 1 || port > 65535) return null;
    if (!pubkeyB64) return null;

    const buf = Buffer.from(pubkeyB64, 'base64');
    const pubkey = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    if (pubkey.length !== 32) return null;

    const id = sha256(pubkey);

    return {
      id,
      endpoint: `${ip}:${port}`,
      pubkey,
      lastSeen: Date.now(),
    };
  } catch {
    return null;
  }
}

export const GENESIS_NODES: NodeContact[] = createGenesisConfig();

export function createGenesisConfig(): NodeContact[] {
  const envVars = [
    process.env['VEIL_BOOTSTRAP_1'],
    process.env['VEIL_BOOTSTRAP_2'],
    process.env['VEIL_BOOTSTRAP_3'],
  ];

  const nodes: NodeContact[] = [];
  for (const entry of envVars) {
    if (!entry) continue;
    const contact = parseBootstrapEntry(entry);
    if (contact) nodes.push(contact);
  }
  return nodes;
}
