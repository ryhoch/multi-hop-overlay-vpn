import { useState, useEffect, useRef } from 'react';

// ── Interfaces (unchanged — no consumer changes) ──────────────────────────────

export interface NodeDef {
  id: string;
  ip: string;
  location: string;
  apiPort: number;
}

export interface LiveNodeStatus {
  id: string;
  ip: string;
  location: string;
  ok: boolean;
  latency: number;
}

export interface NetworkStatus {
  totalNodes: number;
  onlineNodes: number;
  avgLatency: number;
  uptime: string;
  allOffline: boolean;
}

// ── Genesis fallback (mirrors GENESIS_NODES from @veil/p2p) ──────────────────
// Used when the DHT has not yet discovered nodes (cold-start) or when running
// in a browser context where Node.js UDP is unavailable.
// Exported as NODES for backward compatibility with existing consumers.

export const NODES: NodeDef[] = [
  { id: 'genesis-1', ip: '45.63.6.252', location: 'New Jersey, US', apiPort: 51821 },
  { id: 'genesis-2', ip: '108.61.81.13', location: 'New Jersey, US', apiPort: 51821 },
  { id: 'genesis-3', ip: '149.28.229.102', location: 'New Jersey, US', apiPort: 51821 },
];

// ── DHT integration ───────────────────────────────────────────────────────────
// @veil/p2p is externalized from the Vite browser bundle (see vite.config.ts).
// The dynamic import succeeds in Electron/Node contexts (where dgram is available)
// and rejects in pure browser, triggering the NODES path.

type P2PModule = typeof import('@veil/p2p');

let p2pPromise: Promise<P2PModule | null> | null = null;
let registryPromise: Promise<import('@veil/p2p').NodeRegistry | null> | null = null;

function getP2P(): Promise<P2PModule | null> {
  if (!p2pPromise) {
    p2pPromise = import('@veil/p2p').catch(() => null);
  }
  return p2pPromise;
}

function getRegistry(): Promise<import('@veil/p2p').NodeRegistry | null> {
  if (!registryPromise) {
    registryPromise = (async () => {
      try {
        const p2p = await getP2P();
        if (!p2p) return null;
        const { DHTNode, NodeRegistry, GENESIS_NODES } = p2p;
        const dht = new DHTNode({
          endpoint: '0.0.0.0:51822',
          bootstrapNodes: GENESIS_NODES.map(n => ({
            endpoint: n.endpoint,
            pubkey: Array.from(n.pubkey)
              .map(b => b.toString(16).padStart(2, '0'))
              .join(''),
          })),
        });
        await dht.start();
        return new NodeRegistry(dht);
      } catch {
        return null;
      }
    })();
  }
  return registryPromise;
}

// ── DHT-aware node discovery ──────────────────────────────────────────────────

async function discoverNodes(): Promise<NodeDef[]> {
  const registry = await getRegistry();
  if (registry) {
    const nodes = await registry.getActiveNodes();
    if (nodes.length > 0) {
      return nodes.map((n, i) => {
        const [ip, portStr] = n.endpoint.split(':');
        const apiPort = portStr ? parseInt(portStr, 10) : 51821;
        return {
          id: `dht-${i}`,
          ip: ip ?? n.endpoint,
          location: n.location ?? 'Unknown',
          apiPort,
        };
      });
    }
  }
  // 30-second cold-start fallback: DHT returned 0 nodes
  return NODES;
}

// ── Health checking ───────────────────────────────────────────────────────────

export async function fetchNodeHealth(node: NodeDef): Promise<LiveNodeStatus> {
  const start = performance.now();
  try {
    const res = await fetch(`http://${node.ip}:${node.apiPort}/health`, {
      signal: AbortSignal.timeout(5000),
    });
    const latency = Math.round(performance.now() - start);
    const data = (await res.json()) as { ok: boolean };
    return { id: node.id, ip: node.ip, location: node.location, ok: data.ok === true, latency };
  } catch {
    return { id: node.id, ip: node.ip, location: node.location, ok: false, latency: 999 };
  }
}

export async function fetchAllNodeHealth(): Promise<LiveNodeStatus[]> {
  const nodes = await discoverNodes();
  return Promise.all(nodes.map(fetchNodeHealth));
}

export async function fetchNetworkStatus(): Promise<NetworkStatus> {
  const statuses = await fetchAllNodeHealth();
  const online = statuses.filter(s => s.ok);
  const avgLatency =
    online.length > 0
      ? Math.round(online.reduce((sum, s) => sum + s.latency, 0) / online.length)
      : 999;
  return {
    totalNodes: statuses.length,
    onlineNodes: online.length,
    avgLatency,
    uptime: ((online.length / Math.max(statuses.length, 1)) * 100).toFixed(1),
    allOffline: online.length === 0,
  };
}

// ── React hook (interface unchanged) ─────────────────────────────────────────

const POLL_INTERVAL_NORMAL = 30_000;
const POLL_INTERVAL_OFFLINE = 10_000;

export function useNodeNetwork() {
  const [netStatus, setNetStatus] = useState<NetworkStatus>({
    totalNodes: NODES.length,
    onlineNodes: 0,
    avgLatency: 999,
    uptime: '0.0',
    allOffline: true,
  });
  const [nodeStatuses, setNodeStatuses] = useState<LiveNodeStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [cached, setCached] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = async () => {
    const statuses = await fetchAllNodeHealth();
    setNodeStatuses(statuses);

    const online = statuses.filter(s => s.ok);
    const avgLatency =
      online.length > 0
        ? Math.round(online.reduce((sum, s) => sum + s.latency, 0) / online.length)
        : 999;
    const next: NetworkStatus = {
      totalNodes: statuses.length,
      onlineNodes: online.length,
      avgLatency,
      uptime: ((online.length / Math.max(statuses.length, 1)) * 100).toFixed(1),
      allOffline: online.length === 0,
    };

    if (next.allOffline && loading) {
      setCached(true);
    } else {
      setCached(false);
      setNetStatus(next);
    }

    if (!next.allOffline) {
      setNetStatus(next);
      setCached(false);
    }

    setLoading(false);

    const targetInterval = next.allOffline ? POLL_INTERVAL_OFFLINE : POLL_INTERVAL_NORMAL;
    if (intervalRef.current !== null) clearInterval(intervalRef.current);
    intervalRef.current = setInterval(() => { void refresh(); }, targetInterval);
  };

  useEffect(() => {
    void refresh();
    return () => {
      if (intervalRef.current !== null) clearInterval(intervalRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { netStatus, nodeStatuses, loading, cached };
}
