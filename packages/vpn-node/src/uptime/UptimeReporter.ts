import { appendFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { generateProof } from "@veil/core";
import type { Signer } from "ethers";
import { Contract } from "ethers";

// ─── Types ────────────────────────────────────────────────────────────────────

export type ReportingStatus = {
  isReporting: boolean;
  lastProofAt: number;
  successCount: number;
  failureCount: number;
};

// ─── Constants ────────────────────────────────────────────────────────────────

const REPORT_INTERVAL_MS = 3_600_000; // 60 minutes
const RETRY_DELAYS_MS = [100, 200, 400] as const;
const LOG_FILE = join(homedir(), ".veil", "uptime.log");
const LOG_DIR = join(homedir(), ".veil");

// Minimal ABI for on-chain uptime proof submission.
// Matches a future VeilNodeRegistry.submitUptimeProof extension.
const REGISTRY_ABI = [
  "function submitUptimeProof(bytes32 nodeId, bytes proofSignature) external",
] as const;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function nodeIdToBytes32(nodeId: string): string {
  // Encode UTF-8, zero-pad to 32 bytes, return as hex
  const buf = Buffer.alloc(32, 0);
  const encoded = Buffer.from(nodeId, "utf8");
  encoded.copy(buf, 0, 0, Math.min(encoded.length, 32));
  return "0x" + buf.toString("hex");
}

// ─── UptimeReporter ───────────────────────────────────────────────────────────

export class UptimeReporter {
  private timer: ReturnType<typeof setInterval> | null = null;
  private storedKeyBuffer: Buffer | null = null;
  private _isReporting = false;
  private _lastProofAt = 0;
  private _successCount = 0;
  private _failureCount = 0;
  private registryContract: Contract | null = null;

  /**
   * Begin emitting uptime proofs every 60 minutes.
   * @param nodeId     Node identifier (matches on-chain registration)
   * @param keyBuffer  32-byte HMAC key — zeroed by stopReporting()
   * @param signer     ethers v6 Signer connected to Base
   * @param registryAddress  VeilNodeRegistry contract address (optional;
   *                         omit in unit tests to skip on-chain call)
   */
  startReporting(
    nodeId: string,
    keyBuffer: Buffer,
    signer: Signer,
    registryAddress?: string,
  ): void {
    if (this._isReporting) return;
    this._isReporting = true;
    this.storedKeyBuffer = keyBuffer;

    if (registryAddress) {
      this.registryContract = new Contract(registryAddress, REGISTRY_ABI, signer);
    }

    this.timer = setInterval(() => {
      void this.submitProof(nodeId, keyBuffer, signer);
    }, REPORT_INTERVAL_MS);
  }

  stopReporting(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.storedKeyBuffer !== null) {
      this.storedKeyBuffer.fill(0);
      this.storedKeyBuffer = null;
    }
    this.registryContract = null;
    this._isReporting = false;
  }

  getReportingStatus(): ReportingStatus {
    return {
      isReporting: this._isReporting,
      lastProofAt: this._lastProofAt,
      successCount: this._successCount,
      failureCount: this._failureCount,
    };
  }

  // ─── Internal ────────────────────────────────────────────────────────────────

  private async submitProof(
    nodeId: string,
    keyBuffer: Buffer,
    _signer: Signer,
  ): Promise<void> {
    const timestamp = Date.now();
    const proof = generateProof(nodeId, timestamp, keyBuffer);
    const proofBytes = Buffer.from(proof.signature, "hex");

    let lastErr: Error | null = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        const delay = RETRY_DELAYS_MS[attempt - 1];
        if (delay !== undefined) await sleep(delay);
      }
      try {
        await this.callRegistry(nodeId, proofBytes);
        this._successCount++;
        this._lastProofAt = timestamp;
        await this.appendLog({
          nodeId,
          timestamp,
          windowMs: proof.windowMs,
          success: true,
        });
        return;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
      }
    }

    this._failureCount++;
    await this.appendLog({
      nodeId,
      timestamp,
      windowMs: proof.windowMs,
      success: false,
      error: lastErr?.message ?? "unknown",
    });
  }

  /** Overridable for testing — performs the actual on-chain transaction. */
  protected async callRegistry(
    nodeId: string,
    proofBytes: Buffer,
  ): Promise<void> {
    if (!this.registryContract) return;
    const nodeIdBytes32 = nodeIdToBytes32(nodeId);
    const tx = await (this.registryContract["submitUptimeProof"] as (
      a: string,
      b: Buffer,
    ) => Promise<{ wait: () => Promise<unknown> }>)(nodeIdBytes32, proofBytes);
    await tx.wait();
  }

  private async appendLog(entry: {
    nodeId: string;
    timestamp: number;
    windowMs: number;
    success: boolean;
    error?: string;
  }): Promise<void> {
    try {
      await mkdir(LOG_DIR, { recursive: true });
      const line = JSON.stringify(entry) + "\n";
      await appendFile(LOG_FILE, line, "utf8");
    } catch {
      // log failures are non-fatal
    }
  }

  // Exposed for testing
  get _timer(): ReturnType<typeof setInterval> | null {
    return this.timer;
  }
}
