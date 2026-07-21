import { useEffect, useState, useCallback, useRef } from 'react';
import { motion } from 'framer-motion';
import { QRCodeSVG } from 'qrcode.react';
import { BandwidthGraph } from '../components/BandwidthGraph';
import { useVeilStore } from '../store';
import { nodeApi } from '../api/node';
import type { NodeStatus } from '../api/node';
import { useNodeNetwork } from '../lib/nodeApi';
import type { LiveNodeStatus } from '../lib/nodeApi';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface EventEntry {
  id: number;
  time: string;
  message: string;
  type: 'online' | 'offline';
}

let eventSeq = 0;

function useNodeEventLog(nodeStatuses: LiveNodeStatus[]) {
  const [events, setEvents] = useState<EventEntry[]>([]);
  const prevRef = useRef<Map<string, boolean>>(new Map());

  useEffect(() => {
    if (nodeStatuses.length === 0) return;

    const newEvents: EventEntry[] = [];
    for (const ns of nodeStatuses) {
      const prev = prevRef.current.get(ns.id);
      if (prev === undefined) {
        // first read — seed without emitting an event
        prevRef.current.set(ns.id, ns.ok);
        continue;
      }
      if (prev !== ns.ok) {
        newEvents.push({
          id: ++eventSeq,
          time: new Date().toLocaleTimeString(),
          message: ns.ok
            ? `${ns.id} came back online (${ns.latency}ms)`
            : `${ns.id} went offline`,
          type: ns.ok ? 'online' : 'offline',
        });
        prevRef.current.set(ns.id, ns.ok);
      }
    }

    if (newEvents.length > 0) {
      setEvents((prev) => [...newEvents, ...prev].slice(0, 50));
    }
  }, [nodeStatuses]);

  return events;
}

export function MyNode() {
  const { apiUrl, bandwidthHistory } = useVeilStore();
  const [status, setStatus] = useState<NodeStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showQR, setShowQR] = useState(false);

  const { nodeStatuses, netStatus } = useNodeNetwork();
  const events = useNodeEventLog(nodeStatuses);

  const fetchStatus = useCallback(async () => {
    try {
      const s = await nodeApi.getStatus(apiUrl);
      setStatus(s);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cannot reach node');
      setStatus(null);
    }
  }, [apiUrl]);

  useEffect(() => {
    void fetchStatus();
    const id = setInterval(() => { void fetchStatus(); }, 3000);
    return () => clearInterval(id);
  }, [fetchStatus]);

  const qrData = status?.publicKey
    ? [
        '[Peer]',
        `PublicKey = ${status.publicKey}`,
        `AllowedIPs = 0.0.0.0/0, ::/0`,
        `PersistentKeepalive = 25`,
      ].join('\n')
    : '';

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.18 }}
      className="p-6 max-w-2xl"
    >
      <h1 className="text-lg font-semibold text-ctp-text mb-1">My Node</h1>
      <p className="text-xs text-ctp-subtext0 mb-6">Local vpn-node daemon at {apiUrl}</p>

      {error && (
        <div className="mb-4 px-4 py-3 rounded-lg bg-ctp-red/10 border border-ctp-red/20 text-ctp-red text-sm">
          {error}
        </div>
      )}

      {/* Production node health */}
      <div className="bg-ctp-surface0 rounded-xl border border-ctp-surface1 p-5 mb-4">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-medium text-ctp-text">Network Nodes</h2>
          <span className="text-xs text-ctp-subtext0">
            {netStatus.onlineNodes}/{netStatus.totalNodes} online · {netStatus.uptime}% uptime
          </span>
        </div>

        <div className="space-y-2">
          {nodeStatuses.map((ns) => (
            <div
              key={ns.id}
              className="flex items-center justify-between text-sm p-2.5 rounded-lg bg-ctp-mantle"
            >
              <div className="flex items-center gap-2.5">
                <span
                  className={[
                    'w-2 h-2 rounded-full flex-shrink-0',
                    ns.ok ? 'bg-ctp-green shadow-[0_0_6px_#A6E3A1]' : 'bg-ctp-red',
                  ].join(' ')}
                />
                <span className="text-ctp-text font-medium">{ns.id}</span>
                <span className="text-xs text-ctp-overlay0 font-mono">{ns.ip}</span>
              </div>

              <div className="flex items-center gap-3 text-xs">
                {ns.ok ? (
                  <span
                    className={
                      ns.latency < 80
                        ? 'text-ctp-green'
                        : ns.latency < 150
                          ? 'text-ctp-yellow'
                          : 'text-ctp-red'
                    }
                  >
                    {ns.latency}ms
                  </span>
                ) : (
                  <span className="text-ctp-red">offline</span>
                )}

                {/* Health bar */}
                <div className="w-16 h-1.5 bg-ctp-surface1 rounded-full overflow-hidden">
                  <div
                    className={[
                      'h-full rounded-full transition-all',
                      ns.ok ? 'bg-ctp-green' : 'bg-ctp-red',
                    ].join(' ')}
                    style={{ width: ns.ok ? '100%' : '0%' }}
                  />
                </div>
              </div>
            </div>
          ))}

          {nodeStatuses.length === 0 && (
            <div className="text-xs text-ctp-overlay0 text-center py-4">
              Checking node health…
            </div>
          )}
        </div>
      </div>

      {/* Status card */}
      <div className="bg-ctp-surface0 rounded-xl border border-ctp-surface1 p-5 mb-4">
        <div className="flex items-center justify-between mb-4">
          <span className="text-sm font-medium text-ctp-text">Interface wg0</span>
          <span
            className={[
              'text-xs px-2.5 py-1 rounded-full font-medium',
              status?.isUp
                ? 'bg-ctp-green/15 text-ctp-green'
                : 'bg-ctp-surface1 text-ctp-overlay0',
            ].join(' ')}
          >
            {status?.isUp ? '● Running' : '○ Down'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-4 text-sm">
          <Stat
            label="Public key"
            value={status?.publicKey ? `${status.publicKey.slice(0, 12)}…` : '—'}
            mono
          />
          <Stat label="Listen port" value={status?.listenPort?.toString() ?? '—'} mono />
          <Stat label="Peers" value={status?.peerCount.toString() ?? '0'} />
          <Stat
            label="Total ↓"
            value={formatBytes(status?.peers.reduce((a, p) => a + p.transferRx, 0) ?? 0)}
          />
        </div>
      </div>

      {/* Bandwidth graph */}
      <div className="bg-ctp-surface0 rounded-xl border border-ctp-surface1 p-5 mb-4">
        <div className="flex items-center justify-between mb-3 text-xs text-ctp-subtext0">
          <span>Bandwidth (last 3 min)</span>
          <div className="flex gap-3">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-ctp-green" /> ↓ DL
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-ctp-blue" /> ↑ UL
            </span>
          </div>
        </div>
        <BandwidthGraph data={bandwidthHistory} height={120} />
      </div>

      {/* Connected peers list */}
      {status && status.peers.length > 0 && (
        <div className="bg-ctp-surface0 rounded-xl border border-ctp-surface1 p-5 mb-4">
          <h2 className="text-sm font-medium text-ctp-text mb-3">Connected Peers</h2>
          <div className="space-y-2">
            {status.peers.map((peer) => (
              <div
                key={peer.publicKey}
                className="flex items-center justify-between text-xs p-2 rounded-lg bg-ctp-mantle"
              >
                <span className="font-mono text-ctp-subtext0 truncate mr-3">
                  {peer.publicKey.slice(0, 20)}…
                </span>
                <span className="text-ctp-overlay0 flex-shrink-0">
                  {peer.endpoint ?? '(no endpoint)'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live event log */}
      <div className="bg-ctp-surface0 rounded-xl border border-ctp-surface1 p-5 mb-4">
        <h2 className="text-sm font-medium text-ctp-text mb-3">Live Events</h2>
        {events.length === 0 ? (
          <p className="text-xs text-ctp-overlay0">No events yet — watching for node status changes…</p>
        ) : (
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {events.map((ev) => (
              <div key={ev.id} className="flex items-start gap-2.5 text-xs">
                <span className="text-ctp-overlay0 flex-shrink-0 font-mono">{ev.time}</span>
                <span
                  className={ev.type === 'online' ? 'text-ctp-green' : 'text-ctp-red'}
                >
                  {ev.message}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Mobile QR */}
      {status?.publicKey && (
        <div className="bg-ctp-surface0 rounded-xl border border-ctp-surface1 p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-medium text-ctp-text">Mobile Peer Config</h2>
              <p className="text-xs text-ctp-subtext0 mt-0.5">
                Scan in WireGuard app to add this node as a peer
              </p>
            </div>
            <button
              onClick={() => setShowQR((v) => !v)}
              className="text-xs text-ctp-green border border-ctp-green/40 px-3 py-1.5 rounded-lg hover:bg-ctp-green/10 transition-colors"
            >
              {showQR ? 'Hide' : 'Show QR'}
            </button>
          </div>

          {showQR && (
            <div className="flex flex-col items-center gap-4 mt-4">
              <div className="p-4 bg-white rounded-xl">
                <QRCodeSVG value={qrData} size={180} />
              </div>
              <pre className="text-xs font-mono text-ctp-subtext0 bg-ctp-mantle p-3 rounded-lg w-full overflow-x-auto">
                {qrData}
              </pre>
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
}

function Stat({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-xs text-ctp-overlay0 mb-0.5">{label}</div>
      <div className={['text-ctp-text', mono ? 'font-mono text-xs' : 'text-sm'].join(' ')}>
        {value}
      </div>
    </div>
  );
}
