import { motion } from 'framer-motion';
import { HopChain } from '../components/HopChain';
import { NodeCard } from '../components/NodeCard';
import { useVeilStore } from '../store';
import type { VpnNode } from '../api/registry';

export function MultiHop() {
  const { hopChain, nodes, apiUrl, setHopChain, setIsConnected } = useVeilStore();

  function addHop(node: VpnNode) {
    if (hopChain.length >= 3) return;
    if (hopChain.some(h => h.publicKey === node.publicKey)) return;
    setHopChain([...hopChain, node]);
  }

  function removeHop(index: number) {
    setHopChain(hopChain.filter((_, i) => i !== index));
  }

  async function connectChain() {
    if (hopChain.length < 2) return;
    // Add each hop as a peer in order; route traffic through the chain
    try {
      for (let i = 0; i < hopChain.length; i++) {
        const hop = hopChain[i];
        if (!hop) continue;
        const isLast = i === hopChain.length - 1;
        // Only the first hop gets AllowedIPs 0.0.0.0/0 from the client perspective
        // Middle and exit hops route all traffic
        await fetch(`${apiUrl}/peers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            publicKey: hop.publicKey,
            endpoint: hop.endpoint,
            allowedIPs: i === 0 ? ['0.0.0.0/0', '::/0'] : [`10.0.${i}.0/24`],
            persistentKeepalive: 25,
          }),
        });
        if (isLast) setIsConnected(true);
      }
    } catch (err) {
      console.error('Multi-hop connect failed:', err);
    }
  }

  const availableNodes = nodes.filter(
    n => !hopChain.some(h => h.publicKey === n.publicKey) && n.online,
  );

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.18 }}
      className="p-6 max-w-2xl"
    >
      <div className="mb-6">
        <h1 className="text-lg font-semibold text-ctp-text">Multi-Hop</h1>
        <p className="text-xs text-ctp-subtext0 mt-0.5">
          Chain 2–3 nodes to route your traffic through multiple relays. Drag to reorder.
        </p>
      </div>

      {/* Current chain */}
      <div className="bg-ctp-surface0 rounded-xl border border-ctp-surface1 p-5 mb-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-medium text-ctp-text">
            Hop chain
            <span className="ml-2 text-xs text-ctp-overlay0">({hopChain.length}/3)</span>
          </h2>
          {hopChain.length >= 2 && (
            <button
              onClick={() => void connectChain()}
              className="text-xs bg-ctp-green/15 text-ctp-green border border-ctp-green/30 px-3 py-1.5 rounded-lg hover:bg-ctp-green/25 transition-colors"
            >
              Connect chain
            </button>
          )}
        </div>

        <HopChain hops={hopChain} onReorder={setHopChain} onRemove={removeHop} />

        {hopChain.length > 0 && (
          <button
            onClick={() => setHopChain([])}
            className="mt-3 text-xs text-ctp-overlay0 hover:text-ctp-red transition-colors"
          >
            Clear all
          </button>
        )}
      </div>

      {/* Add nodes */}
      <div>
        <h2 className="text-sm font-medium text-ctp-text mb-3">
          Add a hop
          {hopChain.length >= 3 && (
            <span className="ml-2 text-xs text-ctp-yellow">(max 3 hops)</span>
          )}
        </h2>

        {nodes.length === 0 ? (
          <p className="text-sm text-ctp-overlay0">
            No nodes available. Configure a registry URL in Settings.
          </p>
        ) : availableNodes.length === 0 ? (
          <p className="text-sm text-ctp-overlay0">
            {hopChain.length >= 3 ? 'Maximum 3 hops reached.' : 'All available nodes are in the chain.'}
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {availableNodes.map(node => (
              <NodeCard
                key={node.publicKey}
                node={node}
                selected={false}
                onSelect={addHop}
              />
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}
