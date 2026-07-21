import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { NodeStatus } from './api/node';
import type { VpnNode } from './api/registry';

export interface BandwidthPoint {
  time: number;
  rx: number;
  tx: number;
}

interface Settings {
  apiUrl: string;
  registryUrl: string;
  apiKey: string;
  killSwitch: boolean;
  dnsServer: string;
}

interface VeilState extends Settings {
  // Connection
  isConnected: boolean;
  selectedNode: VpnNode | null;
  currentIP: string | null;

  // Live status (from /status polling)
  status: NodeStatus | null;
  bandwidthHistory: BandwidthPoint[];

  // Nodes from registry
  nodes: VpnNode[];

  // Multi-hop chain (ordered list of nodes)
  hopChain: VpnNode[];

  // Actions
  setIsConnected: (v: boolean) => void;
  setSelectedNode: (node: VpnNode | null) => void;
  setCurrentIP: (ip: string | null) => void;
  setStatus: (status: NodeStatus | null) => void;
  pushBandwidthPoint: (point: BandwidthPoint) => void;
  setNodes: (nodes: VpnNode[]) => void;
  setHopChain: (chain: VpnNode[]) => void;
  updateSettings: (patch: Partial<Settings>) => void;
}

export const useVeilStore = create<VeilState>()(
  persist(
    (set) => ({
      // Settings defaults
      apiUrl: 'http://localhost:51821',
      registryUrl: '',
      apiKey: '',
      killSwitch: false,
      dnsServer: '1.1.1.1',

      // State defaults
      isConnected: false,
      selectedNode: null,
      currentIP: null,
      status: null,
      bandwidthHistory: [],
      nodes: [],
      hopChain: [],

      setIsConnected: (v) => set({ isConnected: v }),
      setSelectedNode: (node) => set({ selectedNode: node }),
      setCurrentIP: (ip) => set({ currentIP: ip }),
      setStatus: (status) => set({ status }),

      pushBandwidthPoint: (point) =>
        set((s) => ({
          bandwidthHistory: [...s.bandwidthHistory.slice(-59), point],
        })),

      setNodes: (nodes) => set({ nodes }),
      setHopChain: (hopChain) => set({ hopChain }),

      updateSettings: (patch) => set((s) => ({ ...s, ...patch })),
    }),
    {
      name: 'veil-settings',
      // Only persist settings, not volatile state
      partialize: (s) => ({
        apiUrl: s.apiUrl,
        registryUrl: s.registryUrl,
        apiKey: s.apiKey,
        killSwitch: s.killSwitch,
        dnsServer: s.dnsServer,
      }),
    },
  ),
);
