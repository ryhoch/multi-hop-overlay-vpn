import type { NodeContact } from '../types.js';
import { K } from '../types.js';
import { KBucket, xorDistance, compareDistance } from './bucket.js';

export class RoutingTable {
  // 256 buckets — one per bit position in the 256-bit ID space
  private readonly buckets: KBucket[];

  constructor(private readonly localId: Uint8Array) {
    this.buckets = Array.from({ length: 256 }, () => new KBucket());
  }

  // Returns the index of the first differing bit between localId and remoteId.
  // Nodes with the same prefix length share a bucket. Returns 255 for identical IDs.
  bucketIndex(localId: Uint8Array, remoteId: Uint8Array): number {
    for (let byteIdx = 0; byteIdx < localId.length; byteIdx++) {
      const xorByte = (localId[byteIdx] ?? 0) ^ (remoteId[byteIdx] ?? 0);
      if (xorByte !== 0) {
        for (let bit = 7; bit >= 0; bit--) {
          if (xorByte & (1 << bit)) {
            return byteIdx * 8 + (7 - bit);
          }
        }
      }
    }
    return 255;
  }

  async add(node: NodeContact): Promise<void> {
    const idx = this.bucketIndex(this.localId, node.id);
    const bucket = this.buckets[idx];
    if (bucket) await bucket.add(node);
  }

  remove(nodeId: Uint8Array): void {
    const idx = this.bucketIndex(this.localId, nodeId);
    this.buckets[idx]?.remove(nodeId);
  }

  findClosest(targetId: Uint8Array, count: number = K): NodeContact[] {
    const all: NodeContact[] = [];
    for (const bucket of this.buckets) {
      all.push(...bucket.getAll());
    }
    return all
      .sort((a, b) =>
        compareDistance(xorDistance(a.id, targetId), xorDistance(b.id, targetId)),
      )
      .slice(0, count);
  }

  allNodes(): NodeContact[] {
    const all: NodeContact[] = [];
    for (const bucket of this.buckets) {
      all.push(...bucket.getAll());
    }
    return all;
  }

  get size(): number {
    return this.buckets.reduce((sum, b) => sum + b.size, 0);
  }

  setPingCallback(cb: (node: NodeContact) => Promise<boolean>): void {
    for (const bucket of this.buckets) {
      bucket.setPingCallback(cb);
    }
  }
}
