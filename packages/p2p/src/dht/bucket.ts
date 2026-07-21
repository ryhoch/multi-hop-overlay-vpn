import type { NodeContact } from '../types.js';
import { K } from '../types.js';

export function xorDistance(a: Uint8Array, b: Uint8Array): Uint8Array {
  const len = Math.max(a.length, b.length);
  const result = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    result[i] = (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return result;
}

export function compareDistance(a: Uint8Array, b: Uint8Array): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function nodeIdsEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return false;
  }
  return true;
}

export class KBucket {
  // Ordered oldest→newest (index 0 = LRU, last = MRU)
  private nodes: NodeContact[] = [];
  private pingCallback: ((node: NodeContact) => Promise<boolean>) | undefined;

  setPingCallback(cb: (node: NodeContact) => Promise<boolean>): void {
    this.pingCallback = cb;
  }

  async add(node: NodeContact): Promise<void> {
    const existingIdx = this.nodes.findIndex(n => nodeIdsEqual(n.id, node.id));

    if (existingIdx >= 0) {
      // Refresh: move to MRU position
      this.nodes.splice(existingIdx, 1);
      this.nodes.push({ ...node });
      return;
    }

    if (this.nodes.length < K) {
      this.nodes.push({ ...node });
      return;
    }

    // Bucket full — ping LRU node; replace only if unresponsive
    const lru = this.nodes[0];
    if (!lru) return;

    const alive = this.pingCallback ? await this.pingCallback(lru) : false;
    if (!alive) {
      this.nodes.shift();
      this.nodes.push({ ...node });
    }
    // If alive, discard the new node per Kademlia spec
  }

  getClosest(targetId: Uint8Array, count: number): NodeContact[] {
    return [...this.nodes]
      .sort((a, b) =>
        compareDistance(xorDistance(a.id, targetId), xorDistance(b.id, targetId)),
      )
      .slice(0, count);
  }

  remove(nodeId: Uint8Array): void {
    const idx = this.nodes.findIndex(n => nodeIdsEqual(n.id, nodeId));
    if (idx >= 0) this.nodes.splice(idx, 1);
  }

  getAll(): NodeContact[] {
    return [...this.nodes];
  }

  has(nodeId: Uint8Array): boolean {
    return this.nodes.some(n => nodeIdsEqual(n.id, nodeId));
  }

  get size(): number {
    return this.nodes.length;
  }
}
