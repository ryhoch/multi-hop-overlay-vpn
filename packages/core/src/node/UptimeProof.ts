import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha2";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface UptimeProof {
  nodeId: string;
  timestamp: number;
  /** HMAC-SHA256 of "<nodeId>:<timestamp>" keyed with the node's keyBuffer, as hex. */
  signature: string;
  /** Duration this proof covers in milliseconds (one hour = 3_600_000). */
  windowMs: number;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const WINDOW_MS = 3_600_000; // 1 hour

// ─── Helpers ──────────────────────────────────────────────────────────────────

function message(nodeId: string, timestamp: number): Uint8Array {
  return new TextEncoder().encode(`${nodeId}:${timestamp}`);
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

/** Constant-time byte equality check to prevent timing attacks. */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i]! ^ b[i]!);
  return diff === 0;
}

// ─── UptimeProof functions ────────────────────────────────────────────────────

/**
 * Generate a cryptographic uptime proof for a node.
 * Proof = HMAC-SHA256(keyBuffer, "<nodeId>:<timestamp>")
 */
export function generateProof(
  nodeId: string,
  timestamp: number,
  keyBuffer: Buffer,
): UptimeProof {
  const sig = hmac(sha256, keyBuffer, message(nodeId, timestamp));
  return {
    nodeId,
    timestamp,
    signature: toHex(sig),
    windowMs: WINDOW_MS,
  };
}

/**
 * Verify an uptime proof.
 * Returns false if the nodeId doesn't match, the signature is invalid, or
 * the proof was generated with a different key.
 */
export function verifyProof(
  proof: UptimeProof,
  nodeId: string,
  keyBuffer: Buffer,
): boolean {
  if (proof.nodeId !== nodeId) return false;

  let actualBytes: Uint8Array;
  try {
    actualBytes = Buffer.from(proof.signature, "hex");
  } catch {
    return false;
  }

  const expected = hmac(sha256, keyBuffer, message(nodeId, proof.timestamp));

  return constantTimeEqual(actualBytes, expected);
}
