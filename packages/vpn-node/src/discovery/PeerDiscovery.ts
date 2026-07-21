import { createConnection } from "node:net";
import { lookupCountry } from "./cidr-country.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export type PeerRecord = {
  nodeId: string;
  publicKey: string;
  endpoint: string;
  lastSeen: number;
  latencyMs: number;
  isBootstrap: boolean;
  country: string;
};

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_PEERS = 500;
const GOSSIP_INTERVAL_MS = 60_000;
const PEER_EVICT_MS = 30 * 60 * 1_000;
const GOSSIP_FAN_OUT = 3;
const LATENCY_PROBE_TIMEOUT_MS = 3_000;
const GOSSIP_FETCH_TIMEOUT_MS = 4_000;
// Peer endpoints are stored as their WireGuard host:port. The relay API
// server (see relay/server.ts) listens on API_PORT, which every node in this
// codebase defaults to WireGuard-port + 1 (see src/index.ts). Gossip relies
// on that convention to reach a peer's GET /peers endpoint; a node that
// overrides API_PORT independently of its WireGuard port will not be
// reachable via gossip (it can still be found via DHT discovery).
const GOSSIP_API_PORT_OFFSET = 1;

interface RemotePeerListEntry {
  publicKey: string;
  endpoint?: string;
}

const HARDCODED_BOOTSTRAP: Omit<PeerRecord, "lastSeen" | "latencyMs" | "country">[] = [
  { nodeId: "bootstrap-us-1", publicKey: "bsUS1pub0000000000000000000000000000000000=", endpoint: "44.206.12.1:51820", isBootstrap: true },
  { nodeId: "bootstrap-eu-1", publicKey: "bsEU1pub0000000000000000000000000000000000=", endpoint: "80.77.21.1:51820", isBootstrap: true },
  { nodeId: "bootstrap-ap-1", publicKey: "bsAP1pub0000000000000000000000000000000000=", endpoint: "43.156.10.1:51820", isBootstrap: true },
  { nodeId: "bootstrap-br-1", publicKey: "bsBR1pub0000000000000000000000000000000000=", endpoint: "177.53.10.1:51820", isBootstrap: true },
  { nodeId: "bootstrap-au-1", publicKey: "bsAU1pub0000000000000000000000000000000000=", endpoint: "49.195.10.1:51820", isBootstrap: true },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function pickRandom<T>(arr: T[], n: number): T[] {
  const copy = arr.slice();
  const result: T[] = [];
  while (result.length < n && copy.length > 0) {
    const idx = Math.floor(Math.random() * copy.length);
    const item = copy.splice(idx, 1)[0];
    if (item !== undefined) result.push(item);
  }
  return result;
}

function parseBootstrapEnv(): PeerRecord[] {
  const raw = process.env["VEIL_BOOTSTRAP_NODES"];
  if (!raw) return [];
  return raw.split(",").flatMap((entry, i) => {
    const trimmed = entry.trim();
    if (!trimmed) return [];
    const [nodeId, publicKey, endpoint] = trimmed.split("|");
    if (!nodeId || !publicKey || !endpoint) return [];
    const country = lookupCountry(endpoint);
    return [{ nodeId, publicKey, endpoint, lastSeen: Date.now(), latencyMs: 0, isBootstrap: true, country }];
  });
}

// ─── PeerDiscovery ────────────────────────────────────────────────────────────

export class PeerDiscovery {
  private readonly peerTable = new Map<string, PeerRecord>();
  private gossipTimer: ReturnType<typeof setInterval> | null = null;

  constructor(bootstrapNodes?: PeerRecord[]) {
    const nodes =
      bootstrapNodes ??
      [
        ...parseBootstrapEnv(),
        ...HARDCODED_BOOTSTRAP.map((b) => ({
          ...b,
          lastSeen: Date.now(),
          latencyMs: 0,
          country: lookupCountry(b.endpoint),
        })),
      ];
    for (const node of nodes) {
      this.peerTable.set(node.nodeId, node);
    }
  }

  start(): void {
    if (this.gossipTimer !== null) return;
    this.gossipTimer = setInterval(() => {
      this.gossip();
    }, GOSSIP_INTERVAL_MS);
  }

  stop(): void {
    if (this.gossipTimer !== null) {
      clearInterval(this.gossipTimer);
      this.gossipTimer = null;
    }
  }

  /** Add or update our own record in the peer table. */
  announceSelf(record: PeerRecord): void {
    this.upsertPeer({ ...record, lastSeen: Date.now() });
  }

  /** Return all known peers as a snapshot array. */
  getPeerTable(): PeerRecord[] {
    return Array.from(this.peerTable.values());
  }

  /** Evict stale non-bootstrap peers then return the updated table. */
  async discoverPeers(): Promise<PeerRecord[]> {
    this.evictStalePeers();
    return this.getPeerTable();
  }

  /** TCP-connect probe to measure round-trip latency to a peer in ms. */
  async measureLatency(peer: PeerRecord): Promise<number> {
    const [host, portStr] = peer.endpoint.split(":");
    const port = parseInt(portStr ?? "51820", 10);
    if (!host) return Infinity;

    return new Promise<number>((resolve) => {
      const start = Date.now();
      const socket = createConnection({ host, port }, () => {
        const ms = Date.now() - start;
        socket.destroy();
        resolve(ms);
      });
      socket.setTimeout(LATENCY_PROBE_TIMEOUT_MS);
      socket.on("timeout", () => {
        socket.destroy();
        resolve(Infinity);
      });
      socket.on("error", () => resolve(Infinity));
    });
  }

  // ─── Internal ──────────────────────────────────────────────────────────────

  private upsertPeer(record: PeerRecord): void {
    if (
      !this.peerTable.has(record.nodeId) &&
      this.peerTable.size >= MAX_PEERS
    ) {
      const evicted = this.findOldestNonBootstrap();
      if (evicted !== null) this.peerTable.delete(evicted);
      else return; // table full of bootstrap nodes — ignore
    }
    this.peerTable.set(record.nodeId, record);
  }

  private findOldestNonBootstrap(): string | null {
    let oldestId: string | null = null;
    let oldestSeen = Infinity;
    for (const [id, peer] of this.peerTable) {
      if (!peer.isBootstrap && peer.lastSeen < oldestSeen) {
        oldestSeen = peer.lastSeen;
        oldestId = id;
      }
    }
    return oldestId;
  }

  private evictStalePeers(): void {
    const cutoff = Date.now() - PEER_EVICT_MS;
    for (const [id, peer] of this.peerTable) {
      if (!peer.isBootstrap && peer.lastSeen < cutoff) {
        this.peerTable.delete(id);
      }
    }
  }

  /**
   * Minimal gossip round: fetch GET /peers from a random sample of
   * GOSSIP_FAN_OUT known peers over the relay HTTP API and merge any new
   * peers into the local table. This is a best-effort, unauthenticated
   * exchange — see GOSSIP_API_PORT_OFFSET above for its main limitation.
   */
  private gossip(): void {
    this.evictStalePeers();
    const targets = pickRandom(this.getPeerTable(), GOSSIP_FAN_OUT);
    for (const target of targets) {
      void this.fetchPeerListFrom(target).catch((err: unknown) => {
        console.warn(
          `⚠  Gossip exchange with ${target.nodeId} failed:`,
          err instanceof Error ? err.message : err,
        );
      });
    }
  }

  /** Fetch a peer's known peer list over HTTP and merge new entries into our table. */
  private async fetchPeerListFrom(peer: PeerRecord): Promise<void> {
    const [host, portStr] = peer.endpoint.split(":");
    const wireguardPort = parseInt(portStr ?? "", 10);
    if (!host || Number.isNaN(wireguardPort)) return;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), GOSSIP_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`http://${host}:${wireguardPort + GOSSIP_API_PORT_OFFSET}/peers`, {
        signal: controller.signal,
      });
      if (!res.ok) return;
      const entries = (await res.json()) as RemotePeerListEntry[];
      let added = 0;
      for (const entry of entries) {
        if (!entry.publicKey || !entry.endpoint) continue;
        if (this.peerTable.has(entry.publicKey)) continue;
        this.upsertPeer({
          nodeId: entry.publicKey,
          publicKey: entry.publicKey,
          endpoint: entry.endpoint,
          lastSeen: Date.now(),
          latencyMs: 0,
          isBootstrap: false,
          country: lookupCountry(entry.endpoint),
        });
        added++;
      }
      if (added > 0) {
        console.log(`✓ Gossip with ${peer.nodeId} added ${added} new peer(s)`);
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  // Exposed for testing
  _upsertPeer(record: PeerRecord): void {
    this.upsertPeer(record);
  }

  _evictStalePeers(): void {
    this.evictStalePeers();
  }

  get _gossipTimer(): ReturnType<typeof setInterval> | null {
    return this.gossipTimer;
  }
}
