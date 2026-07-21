import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DhtNode, NodeContact } from '@veil/p2p';

export interface RegistryPeer {
  publicKey: string;
  endpoint: string | undefined;
  allowedIPs: string[];
  addedAt: string;
}

const PEERS_FILE = path.join(process.cwd(), '.veil', 'peers.json');
const persistPeers = process.env['PERSIST_PEERS'] !== 'false';

export class PeerRegistry {
  private readonly peers = new Map<string, RegistryPeer>();

  async load(): Promise<void> {
    if (!persistPeers) return;
    try {
      const data = await readFile(PEERS_FILE, 'utf-8');
      const parsed = JSON.parse(data) as RegistryPeer[];
      for (const peer of parsed) {
        this.peers.set(peer.publicKey, peer);
      }
      console.log(`Loaded ${this.peers.size} peer(s) from registry`);
    } catch {
      // File doesn't exist yet; start with empty registry
    }
  }

  private async persist(): Promise<void> {
    if (!persistPeers) return;
    const data = JSON.stringify(Array.from(this.peers.values()), null, 2);
    await writeFile(PEERS_FILE, data, 'utf-8');
  }

  add(peer: RegistryPeer): void {
    this.peers.set(peer.publicKey, peer);
    void this.persist();
  }

  remove(publicKey: string): boolean {
    const existed = this.peers.delete(publicKey);
    if (existed) void this.persist();
    return existed;
  }

  getAll(): RegistryPeer[] {
    return Array.from(this.peers.values());
  }

  get(publicKey: string): RegistryPeer | undefined {
    return this.peers.get(publicKey);
  }

  size(): number {
    return this.peers.size;
  }

  async discoverPeers(dhtNode: DhtNode): Promise<void> {
    const targetId = new Uint8Array(randomBytes(32));
    let contacts: NodeContact[];
    try {
      contacts = await dhtNode.findNode(targetId);
    } catch (err) {
      console.warn('⚠  DHT peer discovery failed:', err instanceof Error ? err.message : err);
      return;
    }

    let added = 0;
    for (const contact of contacts) {
      const pubkeyB64 = Buffer.from(contact.pubkey).toString('base64');
      if (this.peers.has(pubkeyB64)) continue;
      this.add({
        publicKey: pubkeyB64,
        endpoint: contact.endpoint,
        allowedIPs: ['0.0.0.0/0'],
        addedAt: new Date().toISOString(),
      });
      added++;
    }

    if (added > 0) {
      console.log(`✓ DHT discovery added ${added} new peer(s)`);
    } else {
      console.log('  DHT discovery: no new peers found');
    }
  }
}
