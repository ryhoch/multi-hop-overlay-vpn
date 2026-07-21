export interface PeerStatus {
  publicKey: string;
  endpoint: string | undefined;
  allowedIPs: string[];
  latestHandshake: string | undefined;
  transferRx: number;
  transferTx: number;
}

export interface NodeStatus {
  isUp: boolean;
  publicKey: string | undefined;
  listenPort: number | undefined;
  peerCount: number;
  peers: PeerStatus[];
}

export interface RegistryPeer {
  publicKey: string;
  endpoint: string | undefined;
  allowedIPs: string[];
  addedAt: string;
}

export interface AddPeerRequest {
  publicKey: string;
  allowedIPs: string[];
  endpoint?: string;
  persistentKeepalive?: number;
}

async function apiFetch<T>(apiUrl: string, path: string, init?: RequestInit): Promise<T> {
  const url = `${apiUrl.replace(/\/$/, '')}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`${res.status} ${text}`);
  }
  return res.json() as Promise<T>;
}

export const nodeApi = {
  health: (apiUrl: string) =>
    apiFetch<{ ok: boolean }>(apiUrl, '/health'),

  getStatus: (apiUrl: string) =>
    apiFetch<NodeStatus>(apiUrl, '/status'),

  getPeers: (apiUrl: string) =>
    apiFetch<RegistryPeer[]>(apiUrl, '/peers'),

  addPeer: (apiUrl: string, peer: AddPeerRequest) =>
    apiFetch<RegistryPeer>(apiUrl, '/peers', {
      method: 'POST',
      body: JSON.stringify(peer),
    }),

  removePeer: (apiUrl: string, publicKey: string) =>
    fetch(`${apiUrl.replace(/\/$/, '')}/peers/${encodeURIComponent(publicKey)}`, {
      method: 'DELETE',
    }).then(r => { if (!r.ok && r.status !== 404) throw new Error(`${r.status}`); }),

  register: (apiUrl: string, body: { endpoint?: string; location?: string }) =>
    apiFetch<{ ok: boolean; publicKey: string }>(apiUrl, '/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};
