import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

export interface PeerConfig {
  publicKey: string;
  allowedIPs: string[];
  endpoint?: string;
  persistentKeepalive?: number;
}

export async function addPeer(peer: PeerConfig): Promise<void> {
  const parts = [`wg set wg0 peer ${peer.publicKey}`];

  if (peer.allowedIPs.length > 0) {
    parts.push(`allowed-ips ${peer.allowedIPs.join(',')}`);
  }
  if (peer.endpoint !== undefined) {
    parts.push(`endpoint ${peer.endpoint}`);
  }
  if (peer.persistentKeepalive !== undefined) {
    parts.push(`persistent-keepalive ${peer.persistentKeepalive}`);
  }

  await execAsync(parts.join(' '));
}

export async function removePeer(publicKey: string): Promise<void> {
  await execAsync(`wg set wg0 peer ${publicKey} remove`);
}
