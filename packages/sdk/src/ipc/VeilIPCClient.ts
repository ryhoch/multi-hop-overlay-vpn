import { createConnection } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes, createHmac } from "node:crypto";

// ─── IPC protocol types (mirrors @veil/os CredentialBroker) ──────────────────

export type IPCCommand =
  | { type: "STATUS" }
  | { type: "UNLOCK"; masterKeyB64: string; method: string[] }
  | { type: "LOCK"; reason?: "manual" | "tamper" }
  | { type: "GET_KEY"; keyId: string; challenge: string }
  | { type: "PING" };

export type IPCResponse =
  | { ok: true; status: "locked" | "unlocked"; userId?: string }
  | { ok: true; keyMaterial: string; signature: string }
  | { ok: true; pong: true }
  | { ok: false; error: string; code: "LOCKED" | "UNAUTHORIZED" | "INVALID" | "UNKNOWN" };

// ─── Constants ────────────────────────────────────────────────────────────────

const DEFAULT_CONNECT_TIMEOUT_MS = 3_000;
const RETRY_DELAYS_MS = [100, 200, 400] as const;

interface VeilIPCClientOptions {
  /** Override connection timeout per attempt. Default: 3000ms. */
  connectTimeoutMs?: number;
}

// ─── VeilIPCClient ────────────────────────────────────────────────────────────

export class VeilIPCClient {
  readonly socketPath: string;
  private readonly connectTimeoutMs: number;

  constructor(socketPath?: string, options?: VeilIPCClientOptions) {
    this.socketPath = socketPath ?? join(homedir(), ".veil", "veil-agent.sock");
    this.connectTimeoutMs = options?.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  }

  /**
   * Send a single command to the veil-agent and return the response.
   * Retries up to 3 times with exponential backoff (100/200/400 ms).
   */
  async sendCommand(cmd: IPCCommand): Promise<IPCResponse> {
    let lastError: Error = new Error("Failed to connect");
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      if (attempt > 0) {
        const delay = RETRY_DELAYS_MS[attempt - 1] as number;
        await sleep(delay);
      }
      try {
        return await this.trySend(cmd);
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw lastError;
  }

  /**
   * Request a derived key for `keyId`.
   * Generates a fresh 32-byte challenge, sends GET_KEY, and verifies the
   * returned HMAC-SHA256 signature before returning the key material as a Buffer.
   *
   * The caller must supply the session `masterKey` (received during UNLOCK) so
   * the client can verify the server's signature:
   *   HMAC(masterKey, "<challenge>:<keyMaterial>") === signature
   *
   * This matches the CredentialBroker's signing scheme exactly and ensures only
   * the OS agent holding masterKey could have produced the response.
   */
  async requestKey(keyId: string, masterKey: Buffer): Promise<Buffer> {
    const challenge = randomBytes(32).toString("hex");
    const response = await this.sendCommand({ type: "GET_KEY", keyId, challenge });

    if (!response.ok) {
      throw new Error(`GET_KEY failed: ${response.error}`);
    }

    // Type-narrow to the keyMaterial response shape
    const res = response as { ok: true; keyMaterial: string; signature: string };
    if (!("keyMaterial" in res)) {
      throw new Error("Unexpected response shape for GET_KEY");
    }

    const { keyMaterial, signature } = res;
    if (!/^[0-9a-f]{64}$/i.test(keyMaterial)) {
      throw new Error("Invalid keyMaterial format");
    }
    if (!/^[0-9a-f]{64}$/i.test(signature)) {
      throw new Error("Invalid signature format");
    }

    // Verify: HMAC(masterKey, "<challenge>:<keyMaterial>") === signature
    const expected = createHmac("sha256", masterKey)
      .update(`${challenge}:${keyMaterial}`)
      .digest("hex");

    if (expected !== signature) {
      throw new Error("HMAC signature verification failed");
    }

    return Buffer.from(keyMaterial, "hex");
  }

  /**
   * Establish a persistent connection and call `onLock` when the veil-agent
   * broadcasts a session lock event or closes the connection.
   * Returns a cleanup function that tears down the socket.
   */
  watchLock(onLock: () => void): () => void {
    let terminated = false;

    const socket = createConnection(this.socketPath);
    let buf = "";

    socket.on("data", (data: Buffer) => {
      buf += data.toString();
      const lines = buf.split("\n");
      // Keep the last (possibly incomplete) chunk in the buffer
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line) as IPCResponse;
          if (!msg.ok && (msg as { code?: string }).code === "LOCKED") {
            if (!terminated) {
              terminated = true;
              onLock();
              socket.destroy();
            }
            return;
          }
        } catch {
          // ignore malformed lines
        }
      }
    });

    socket.on("end", () => {
      // Server closed — treat as lock signal if not already handled
      if (!terminated) {
        terminated = true;
        onLock();
      }
    });

    socket.on("error", () => {
      socket.destroy();
    });

    return () => {
      terminated = true;
      socket.destroy();
    };
  }

  // ─── Internal ──────────────────────────────────────────────────────────────

  /** Overridable for testing: create the underlying socket connection. */
  protected _openSocket(
    socketPath: string,
    onConnect: () => void,
  ): ReturnType<typeof createConnection> {
    return createConnection(socketPath, onConnect);
  }

  private trySend(cmd: IPCCommand): Promise<IPCResponse> {
    return new Promise((resolve, reject) => {
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          socket.destroy();
          reject(new Error(`IPC connection timeout (${this.connectTimeoutMs}ms)`));
        }
      }, this.connectTimeoutMs);

      const socket = this._openSocket(this.socketPath, () => {
        socket.write(JSON.stringify(cmd) + "\n");
      });

      let buf = "";
      socket.on("data", (data: Buffer) => {
        buf += data.toString();
        const idx = buf.indexOf("\n");
        if (idx !== -1) {
          const line = buf.slice(0, idx);
          clearTimeout(timer);
          settled = true;
          socket.destroy();
          try {
            resolve(JSON.parse(line) as IPCResponse);
          } catch {
            reject(new Error("Invalid JSON in IPC response"));
          }
        }
      });

      socket.on("error", (err) => {
        if (!settled) {
          clearTimeout(timer);
          settled = true;
          reject(err);
        }
      });
    });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
