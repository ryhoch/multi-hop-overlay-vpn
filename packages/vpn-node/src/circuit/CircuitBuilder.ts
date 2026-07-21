import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import type { PeerRecord } from "../discovery/PeerDiscovery.js";
import { pseudoAS } from "../discovery/cidr-country.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export type Circuit = {
  circuitId: string;
  hops: PeerRecord[];
  createdAt: number;
  expiresAt: number;
  layeredKeys: Buffer[];
};

// ─── Constants ────────────────────────────────────────────────────────────────

const CIRCUIT_TTL_MS = 10 * 60 * 1_000; // 10 minutes
const ROTATION_INTERVAL_MS = 10 * 60 * 1_000;
const MIN_HOPS = 3;
const AES_KEY_BYTES = 32; // AES-256
const AES_IV_BYTES = 12;
const AES_TAG_BYTES = 16;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function deriveHopKey(master: Buffer, hopIndex: number, circuitId: string): Buffer {
  const info = new TextEncoder().encode(`veil-circuit:${circuitId}:hop${hopIndex}`);
  return Buffer.from(hkdf(sha256, master, new Uint8Array(32), info, AES_KEY_BYTES));
}

function aesEncrypt(key: Buffer, plaintext: Buffer): Buffer {
  const iv = randomBytes(AES_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]);
}

function aesDecrypt(key: Buffer, blob: Buffer): Buffer {
  if (blob.length < AES_IV_BYTES + AES_TAG_BYTES) {
    throw new Error("blob too short to decrypt");
  }
  const iv = blob.subarray(0, AES_IV_BYTES);
  const tag = blob.subarray(AES_IV_BYTES, AES_IV_BYTES + AES_TAG_BYTES);
  const ciphertext = blob.subarray(AES_IV_BYTES + AES_TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function selectEntry(peers: PeerRecord[]): PeerRecord | null {
  const sorted = peers.slice().sort((a, b) => a.latencyMs - b.latencyMs);
  return sorted[0] ?? null;
}

function selectRelay(peers: PeerRecord[], entryCountry: string): PeerRecord | null {
  const candidates = peers.filter((p) => p.country !== entryCountry);
  if (candidates.length === 0) return peers[0] ?? null; // fallback when not enough diversity
  const sorted = candidates.slice().sort((a, b) => a.latencyMs - b.latencyMs);
  return sorted[0] ?? null;
}

function selectExit(
  peers: PeerRecord[],
  entryCountry: string,
  relayCountry: string,
  entryAS: string,
  relayAS: string,
): PeerRecord | null {
  // Prefer nodes in a different country from relay AND different AS from both.
  let candidates = peers.filter(
    (p) =>
      p.country !== relayCountry &&
      pseudoAS(p.endpoint) !== entryAS &&
      pseudoAS(p.endpoint) !== relayAS,
  );
  if (candidates.length === 0) {
    // Relax to: different country from relay
    candidates = peers.filter((p) => p.country !== relayCountry);
  }
  if (candidates.length === 0) {
    // Final fallback: any peer
    candidates = peers;
  }
  const sorted = candidates.slice().sort((a, b) => a.latencyMs - b.latencyMs);
  return sorted[0] ?? null;
}

// ─── CircuitBuilder ───────────────────────────────────────────────────────────

export class CircuitBuilder {
  private readonly circuits = new Map<string, Circuit>();
  private rotationTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private getPeers: () => PeerRecord[]) {}

  start(): void {
    if (this.rotationTimer !== null) return;
    this.rotationTimer = setInterval(() => {
      const ids = [...this.circuits.keys()];
      // Fire-and-forget; each rotate is independent and self-contained.
      for (const id of ids) {
        this.rotateCircuit(id).catch(() => {
          // Non-fatal — circuit remains until next tick
        });
      }
    }, ROTATION_INTERVAL_MS);
  }

  stop(): void {
    if (this.rotationTimer !== null) {
      clearInterval(this.rotationTimer);
      this.rotationTimer = null;
    }
    for (const id of [...this.circuits.keys()]) {
      this.teardownCircuit(id);
    }
  }

  async buildCircuit(_destination: string): Promise<Circuit> {
    const peers = this.getPeers();

    if (peers.length < MIN_HOPS) {
      throw new Error(
        `Not enough peers to build a ${MIN_HOPS}-hop circuit (have ${peers.length})`,
      );
    }

    const entry = selectEntry(peers);
    if (!entry) throw new Error("No entry peer available");

    const remainingAfterEntry = peers.filter((p) => p.nodeId !== entry.nodeId);
    const relay = selectRelay(remainingAfterEntry, entry.country);
    if (!relay) throw new Error("No relay peer available");

    const remainingAfterRelay = remainingAfterEntry.filter(
      (p) => p.nodeId !== relay.nodeId,
    );
    const exit = selectExit(
      remainingAfterRelay,
      entry.country,
      relay.country,
      pseudoAS(entry.endpoint),
      pseudoAS(relay.endpoint),
    );
    if (!exit) throw new Error("No exit peer available");

    const circuitId = randomBytes(16).toString("hex");
    const master = randomBytes(32);
    const now = Date.now();

    const hops: PeerRecord[] = [entry, relay, exit];
    const layeredKeys: Buffer[] = hops.map((_, i) =>
      deriveHopKey(master, i, circuitId),
    );

    // Zero the ephemeral master — keys are already derived
    master.fill(0);

    const circuit: Circuit = {
      circuitId,
      hops,
      createdAt: now,
      expiresAt: now + CIRCUIT_TTL_MS,
      layeredKeys,
    };

    this.circuits.set(circuitId, circuit);
    return circuit;
  }

  async rotateCircuit(circuitId: string): Promise<Circuit> {
    const old = this.circuits.get(circuitId);
    const destination = old?.hops[2]?.endpoint ?? "";

    // Build the replacement first
    const fresh = await this.buildCircuit(destination);

    // Tear down the old circuit (zeros its keys)
    if (old) this._teardownCircuitObj(old);
    this.circuits.delete(circuitId);

    return fresh;
  }

  teardownCircuit(circuitId: string): void {
    const circuit = this.circuits.get(circuitId);
    if (!circuit) return;
    this._teardownCircuitObj(circuit);
    this.circuits.delete(circuitId);
  }

  getCircuit(circuitId: string): Circuit | undefined {
    return this.circuits.get(circuitId);
  }

  /** Wrap plaintext in layered AES-256-GCM encryption (entry outermost). */
  static layeredEncrypt(keys: Buffer[], plaintext: Buffer): Buffer {
    // Encrypt innermost first (exit layer), then relay, then entry.
    let payload = plaintext;
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i];
      if (!key) throw new Error(`Missing key at index ${i}`);
      payload = aesEncrypt(key, payload);
    }
    return payload;
  }

  /** Peel one layer of encryption (used per-hop). */
  static peelLayer(key: Buffer, blob: Buffer): Buffer {
    return aesDecrypt(key, blob);
  }

  /** Decrypt all layers to recover plaintext (for testing). */
  static layeredDecrypt(keys: Buffer[], ciphertext: Buffer): Buffer {
    let payload = ciphertext;
    for (const key of keys) {
      payload = aesDecrypt(key, payload);
    }
    return payload;
  }

  // ─── Internal ────────────────────────────────────────────────────────────────

  private _teardownCircuitObj(circuit: Circuit): void {
    for (const key of circuit.layeredKeys) {
      key.fill(0);
    }
  }

  get _rotationTimer(): ReturnType<typeof setInterval> | null {
    return this.rotationTimer;
  }

  get _circuits(): Map<string, Circuit> {
    return this.circuits;
  }
}
