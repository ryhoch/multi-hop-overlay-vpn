import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const execAsync = promisify(exec);

export interface KeyPair {
  privateKey: string;
  publicKey: string;
}

export interface WireGuardPeer {
  publicKey: string;
  allowedIPs: string[];
  endpoint?: string;
  persistentKeepalive?: number;
}

export interface WireGuardConfig {
  privateKey: string;
  address: string;
  listenPort: number;
  dns?: string;
  postUp?: string;
  postDown?: string;
  peers: WireGuardPeer[];
}

const VEIL_DIR = path.join(process.cwd(), '.veil');
export const KEY_FILE = path.join(VEIL_DIR, 'node.key');
export const PUB_FILE = path.join(VEIL_DIR, 'node.pub');

export async function generateKeypair(): Promise<KeyPair> {
  const { stdout: privateKeyRaw } = await execAsync('wg genkey');
  const privateKey = privateKeyRaw.trim();
  // WireGuard private keys are base64 (A-Z, a-z, 0-9, +, /, =) — safe in single-quoted shell arg
  const { stdout: publicKeyRaw } = await execAsync(`printf '%s' '${privateKey}' | wg pubkey`);
  return { privateKey, publicKey: publicKeyRaw.trim() };
}

export async function loadOrGenerateKeypair(): Promise<KeyPair> {
  try {
    const [privateKey, publicKey] = await Promise.all([
      readFile(KEY_FILE, 'utf-8'),
      readFile(PUB_FILE, 'utf-8'),
    ]);
    return { privateKey: privateKey.trim(), publicKey: publicKey.trim() };
  } catch {
    await mkdir(VEIL_DIR, { recursive: true });
    const keypair = await generateKeypair();
    await Promise.all([
      writeFile(KEY_FILE, keypair.privateKey, { mode: 0o600 }),
      writeFile(PUB_FILE, keypair.publicKey, { mode: 0o644 }),
    ]);
    return keypair;
  }
}

export function buildWireGuardConfig(config: WireGuardConfig): string {
  const lines: string[] = [
    '[Interface]',
    `PrivateKey = ${config.privateKey}`,
    `Address = ${config.address}`,
    `ListenPort = ${config.listenPort}`,
  ];

  if (config.dns !== undefined) lines.push(`DNS = ${config.dns}`);
  if (config.postUp !== undefined) lines.push(`PostUp = ${config.postUp}`);
  if (config.postDown !== undefined) lines.push(`PostDown = ${config.postDown}`);
  lines.push('');

  for (const peer of config.peers) {
    lines.push('[Peer]');
    lines.push(`PublicKey = ${peer.publicKey}`);
    lines.push(`AllowedIPs = ${peer.allowedIPs.join(', ')}`);
    if (peer.endpoint !== undefined) lines.push(`Endpoint = ${peer.endpoint}`);
    if (peer.persistentKeepalive !== undefined) {
      lines.push(`PersistentKeepalive = ${peer.persistentKeepalive}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export async function writeWireGuardConfig(config: WireGuardConfig): Promise<void> {
  const content = buildWireGuardConfig(config);
  await writeFile('/etc/wireguard/wg0.conf', content, { mode: 0o600 });
}
