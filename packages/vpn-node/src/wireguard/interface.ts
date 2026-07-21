import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

export interface PeerStatus {
  publicKey: string;
  endpoint: string | undefined;
  allowedIPs: string[];
  latestHandshake: Date | undefined;
  transferRx: number;
  transferTx: number;
}

export interface InterfaceStatus {
  isUp: boolean;
  publicKey: string | undefined;
  listenPort: number | undefined;
  peers: PeerStatus[];
}

export async function bringUp(): Promise<void> {
  await execAsync('wg-quick up wg0');
}

export async function bringDown(): Promise<void> {
  await execAsync('wg-quick down wg0');
}

export async function getStatus(): Promise<InterfaceStatus> {
  try {
    const { stdout } = await execAsync('wg show wg0 dump');
    return parseWgDump(stdout);
  } catch {
    return { isUp: false, publicKey: undefined, listenPort: undefined, peers: [] };
  }
}

// wg show wg0 dump format (tab-separated):
// Line 0 (interface): private-key  public-key  listen-port  fwmark
// Line 1+ (peers):    public-key  preshared-key  endpoint  allowed-ips  latest-handshake  transfer-rx  transfer-tx  persistent-keepalive
function parseWgDump(output: string): InterfaceStatus {
  const lines = output.trim().split('\n');
  const firstLine = lines[0];
  if (firstLine === undefined || firstLine === '') {
    return { isUp: false, publicKey: undefined, listenPort: undefined, peers: [] };
  }

  const ifaceParts = firstLine.split('\t');
  const pubKeyRaw = ifaceParts[1];
  const portRaw = ifaceParts[2];

  const status: InterfaceStatus = {
    isUp: true,
    publicKey: pubKeyRaw !== undefined && pubKeyRaw !== '' ? pubKeyRaw : undefined,
    listenPort: portRaw !== undefined && portRaw !== '' ? parseInt(portRaw, 10) : undefined,
    peers: [],
  };

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined || line === '') continue;

    const parts = line.split('\t');
    const publicKey = parts[0] ?? '';
    const endpointRaw = parts[2];
    const allowedIPsRaw = parts[3];
    const handshakeRaw = parts[4];
    const rxRaw = parts[5];
    const txRaw = parts[6];

    const endpoint =
      endpointRaw !== undefined && endpointRaw !== '(none)' && endpointRaw !== ''
        ? endpointRaw
        : undefined;

    const latestHandshake =
      handshakeRaw !== undefined && handshakeRaw !== '0' && handshakeRaw !== ''
        ? new Date(parseInt(handshakeRaw, 10) * 1000)
        : undefined;

    status.peers.push({
      publicKey,
      endpoint,
      allowedIPs: allowedIPsRaw ? allowedIPsRaw.split(',').map(s => s.trim()) : [],
      latestHandshake,
      transferRx: rxRaw !== undefined ? parseInt(rxRaw, 10) : 0,
      transferTx: txRaw !== undefined ? parseInt(txRaw, 10) : 0,
    });
  }

  return status;
}
