import type { DHTNode } from '../dht/DHTNode.js';
import type { NodeContact } from '../types.js';
import { REPUBLISH_MS } from '../types.js';
import { GENESIS_NODES } from '../genesis.js';

const ACTIVE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

export class NodeRegistry {
  private republishTimer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly dht: DHTNode) {}

  // Returns all nodes in the routing table seen within the last 5 minutes.
  // Falls back to GENESIS_NODES if the routing table is empty.
  async getActiveNodes(): Promise<NodeContact[]> {
    const rt = this.dht.getRoutingTable();
    const cutoff = Date.now() - ACTIVE_THRESHOLD_MS;
    const active = rt.allNodes().filter(n => n.lastSeen >= cutoff);
    if (active.length > 0) return active;
    // Cold-start fallback: return genesis nodes with current timestamp
    return GENESIS_NODES.map(n => ({ ...n, lastSeen: Date.now() }));
  }

  // Store self in DHT and republish every REPUBLISH_MS.
  async registerSelf(nodeInfo: Omit<NodeContact, 'id'>): Promise<void> {
    const self = this.dht.getLocalContact();
    const full: NodeContact = { ...nodeInfo, id: self.id };
    const key = `veil:nodes:${bytesToHex(full.pubkey)}`;
    await this.dht.store(key, JSON.stringify(full));

    this.republishTimer = setInterval(() => {
      void this.dht.store(key, JSON.stringify({ ...full, lastSeen: Date.now() }))
        .catch(() => undefined);
    }, REPUBLISH_MS);
  }

  // PING the given node and return liveness + round-trip latency.
  async healthCheck(node: NodeContact): Promise<{ ok: boolean; latency: number }> {
    const start = Date.now();
    try {
      await this.dht.findNode(node.id);
      return { ok: true, latency: Date.now() - start };
    } catch {
      return { ok: false, latency: Date.now() - start };
    }
  }

  stop(): void {
    if (this.republishTimer !== undefined) clearInterval(this.republishTimer);
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}
