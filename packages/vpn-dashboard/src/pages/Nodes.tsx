import { useEffect, useState, useCallback } from 'react';
import { motion } from 'framer-motion';
import { NodeCard } from '../components/NodeCard';
import { useVeilStore } from '../store';
import { NODES, fetchAllNodeHealth } from '../lib/nodeApi';
import type { LiveNodeStatus } from '../lib/nodeApi';
import type { VpnNode } from '../api/registry';

// Convert production node health data into the VpnNode shape used by NodeCard / store
function toVpnNode(def: typeof NODES[number], status: LiveNodeStatus | undefined): VpnNode {
  return {
    publicKey: def.id,        // use node id as stable key (no WireGuard pubkey from /health)
    endpoint: `${def.ip}:${def.apiPort}`,
    location: def.location,
    latency: status?.ok ? status.latency : null,
    load: 0,                  // /health doesn't expose load; would need /status
    online: status?.ok ?? false,
  };
}

export function Nodes() {
  const { selectedNode, setNodes, setSelectedNode } = useVeilStore();
  const [liveStatuses, setLiveStatuses] = useState<LiveNodeStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const poll = useCallback(async () => {
    const statuses = await fetchAllNodeHealth();
    setLiveStatuses(statuses);
    const vpnNodes = NODES.map((def) =>
      toVpnNode(def, statuses.find((s) => s.id === def.id)),
    );
    setNodes(vpnNodes);
    setLastUpdated(new Date());
    setLoading(false);
  }, [setNodes]);

  useEffect(() => {
    void poll();
    const id = setInterval(() => { void poll(); }, 30_000);
    return () => clearInterval(id);
  }, [poll]);

  // Build display nodes from latest live data
  const vpnNodes = NODES.map((def) =>
    toVpnNode(def, liveStatuses.find((s) => s.id === def.id)),
  );

  const onlineCount = vpnNodes.filter((n) => n.online).length;

  function handleSelect(node: VpnNode) {
    setSelectedNode(selectedNode?.publicKey === node.publicKey ? null : node);
  }

  // Auto-select lowest-latency online node if nothing selected yet
  useEffect(() => {
    if (selectedNode || vpnNodes.every((n) => !n.online)) return;
    const best = vpnNodes
      .filter((n) => n.online && n.latency !== null)
      .sort((a, b) => (a.latency ?? 999) - (b.latency ?? 999))[0];
    if (best) setSelectedNode(best);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveStatuses]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.18 }}
      className="p-6"
    >
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-lg font-semibold text-ctp-text">Nodes</h1>
          <p className="text-xs text-ctp-subtext0 mt-0.5">
            {loading
              ? 'Checking nodes…'
              : `${onlineCount} of ${NODES.length} online`}
            {lastUpdated && (
              <span className="ml-2 text-ctp-overlay0">
                · updated {lastUpdated.toLocaleTimeString()}
              </span>
            )}
          </p>
        </div>

        {selectedNode && (
          <div className="text-xs text-ctp-green bg-ctp-green/10 border border-ctp-green/30 px-3 py-1.5 rounded-lg">
            ✓ {selectedNode.location} selected
          </div>
        )}
      </div>

      {loading && (
        <div className="text-center py-16 text-ctp-subtext0 text-sm">Pinging nodes…</div>
      )}

      {!loading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {vpnNodes.map((node) => (
            <NodeCard
              key={node.publicKey}
              node={node}
              selected={selectedNode?.publicKey === node.publicKey}
              onSelect={handleSelect}
            />
          ))}
        </div>
      )}
    </motion.div>
  );
}
