import { useEffect, useRef, useCallback, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { BandwidthGraph } from '../components/BandwidthGraph';
import { useVeilStore } from '../store';
import { nodeApi } from '../api/node';
import { useNodeNetwork } from '../lib/nodeApi';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const WAITLIST_URL =
  typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? 'http://localhost:3010/api/waitlist/count'
    : 'https://veil.network/api/waitlist/count';

function useWaitlistCount() {
  const [count, setCount] = useState<number | null>(null);
  const [bump, setBump] = useState(false);
  const prevRef = useRef<number | null>(null);

  useEffect(() => {
    async function fetch_() {
      try {
        const res = await fetch(WAITLIST_URL, { signal: AbortSignal.timeout(5000) });
        const data = (await res.json()) as { count: number };
        if (typeof data.count === 'number') {
          if (prevRef.current !== null && data.count > prevRef.current) {
            setBump(true);
            setTimeout(() => setBump(false), 800);
          }
          prevRef.current = data.count;
          setCount(data.count);
        }
      } catch {
        // silently ignore; count stays null
      }
    }
    void fetch_();
    const id = setInterval(() => { void fetch_(); }, 60_000);
    return () => clearInterval(id);
  }, []);

  return { count, bump };
}

export function Connect() {
  const {
    isConnected, selectedNode, currentIP, status, bandwidthHistory,
    apiUrl, setIsConnected, setCurrentIP, setStatus, pushBandwidthPoint,
  } = useVeilStore();

  const prevRxRef = useRef(0);
  const prevTxRef = useRef(0);

  const { netStatus, cached } = useNodeNetwork();
  const { count: waitlistCount, bump: waitlistBump } = useWaitlistCount();

  const fetchStatus = useCallback(async () => {
    try {
      const s = await nodeApi.getStatus(apiUrl);
      setStatus(s);
      const totalRx = s.peers.reduce((a, p) => a + p.transferRx, 0);
      const totalTx = s.peers.reduce((a, p) => a + p.transferTx, 0);
      pushBandwidthPoint({
        time: Date.now(),
        rx: Math.max(0, totalRx - prevRxRef.current),
        tx: Math.max(0, totalTx - prevTxRef.current),
      });
      prevRxRef.current = totalRx;
      prevTxRef.current = totalTx;
    } catch {
      setStatus(null);
    }
  }, [apiUrl, setStatus, pushBandwidthPoint]);

  const fetchIP = useCallback(async () => {
    try {
      const res = await fetch('https://api.ipify.org?format=json');
      const data = (await res.json()) as { ip: string };
      setCurrentIP(data.ip);
    } catch {
      setCurrentIP(null);
    }
  }, [setCurrentIP]);

  useEffect(() => {
    void fetchStatus();
    void fetchIP();
    const id = setInterval(() => { void fetchStatus(); }, 3000);
    return () => clearInterval(id);
  }, [fetchStatus, fetchIP]);

  async function handleConnect() {
    if (!selectedNode) return;
    try {
      await nodeApi.addPeer(apiUrl, {
        publicKey: selectedNode.publicKey,
        allowedIPs: ['0.0.0.0/0', '::/0'],
        endpoint: selectedNode.endpoint,
        persistentKeepalive: 25,
      });
      setIsConnected(true);
      setTimeout(() => { void fetchIP(); }, 1500);
    } catch (err) {
      console.error('Connect failed:', err);
    }
  }

  async function handleDisconnect() {
    if (!selectedNode) return;
    try {
      await nodeApi.removePeer(apiUrl, selectedNode.publicKey);
      setIsConnected(false);
      void fetchIP();
    } catch (err) {
      console.error('Disconnect failed:', err);
    }
  }

  const totalRx = status?.peers.reduce((a, p) => a + p.transferRx, 0) ?? 0;
  const totalTx = status?.peers.reduce((a, p) => a + p.transferTx, 0) ?? 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.18 }}
      className="flex flex-col items-center justify-center min-h-full p-8 gap-8"
    >
      <ConnectionStatus
        connected={isConnected}
        currentIP={currentIP}
        selectedLocation={selectedNode?.location ?? null}
      />

      {/* Connect / Disconnect button */}
      <button
        onClick={isConnected ? handleDisconnect : handleConnect}
        disabled={!selectedNode && !isConnected}
        className={[
          'px-8 py-3 rounded-lg font-semibold text-sm tracking-wide transition-all',
          isConnected
            ? 'bg-ctp-red/20 text-ctp-red border border-ctp-red/40 hover:bg-ctp-red/30'
            : selectedNode
              ? 'bg-ctp-green/20 text-ctp-green border border-ctp-green/40 hover:bg-ctp-green/30'
              : 'bg-ctp-surface1 text-ctp-overlay0 border border-ctp-surface1 cursor-not-allowed',
        ].join(' ')}
      >
        {isConnected ? 'Disconnect' : selectedNode ? `Connect to ${selectedNode.location}` : 'Select a node'}
      </button>

      {/* Network status strip */}
      <div className="w-full max-w-sm bg-ctp-surface0 rounded-xl border border-ctp-surface1 p-4">
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs font-semibold text-ctp-subtext0 uppercase tracking-widest">
            Network Status
          </span>
          {cached && (
            <span className="text-xs text-ctp-yellow bg-ctp-yellow/10 border border-ctp-yellow/30 px-2 py-0.5 rounded">
              CACHED
            </span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-3 text-center">
          <NetStat
            label="Nodes"
            value={`${netStatus.onlineNodes}/${netStatus.totalNodes}`}
            ok={netStatus.onlineNodes > 0}
          />
          <NetStat
            label="Latency"
            value={netStatus.onlineNodes > 0 ? `${netStatus.avgLatency}ms` : '—'}
            ok={netStatus.onlineNodes > 0}
          />
          <NetStat
            label="Uptime"
            value={`${netStatus.uptime}%`}
            ok={netStatus.onlineNodes > 0}
          />
        </div>

        {waitlistCount !== null && (
          <div className="mt-3 pt-3 border-t border-ctp-surface1 flex items-center justify-between text-xs">
            <span className="text-ctp-overlay0">Waitlist</span>
            <AnimatePresence mode="wait">
              <motion.span
                key={waitlistCount}
                initial={waitlistBump ? { scale: 1.3, color: '#A6E3A1' } : false}
                animate={{ scale: 1, color: '#CDD6F4' }}
                transition={{ duration: 0.4 }}
                className="font-mono text-ctp-text font-semibold"
              >
                {waitlistCount.toLocaleString()}+
              </motion.span>
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* Bandwidth stats */}
      {(isConnected || totalRx > 0) && (
        <div className="w-full max-w-sm bg-ctp-surface0 rounded-xl border border-ctp-surface1 p-4">
          <div className="flex justify-between text-xs text-ctp-subtext0 mb-3">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-ctp-green inline-block" />
              ↓ {formatBytes(totalRx)} total
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-ctp-blue inline-block" />
              ↑ {formatBytes(totalTx)} total
            </span>
          </div>
          <BandwidthGraph data={bandwidthHistory} height={80} />
        </div>
      )}

      {/* Peer count */}
      {status && (
        <div className="text-xs text-ctp-overlay0">
          {status.peerCount} peer{status.peerCount !== 1 ? 's' : ''} · wg0 {status.isUp ? 'up' : 'down'}
        </div>
      )}
    </motion.div>
  );
}

function NetStat({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-ctp-overlay0">{label}</span>
      <span className={['text-sm font-semibold', ok ? 'text-ctp-green' : 'text-ctp-red'].join(' ')}>
        {value}
      </span>
    </div>
  );
}
