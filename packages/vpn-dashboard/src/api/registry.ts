export interface VpnNode {
  publicKey: string;
  endpoint: string;
  location: string;
  latency: number | null;
  load: number;
  online: boolean;
}

export async function fetchNodes(registryUrl: string, apiKey: string): Promise<VpnNode[]> {
  const url = `${registryUrl.replace(/\/$/, '')}/nodes`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Registry ${res.status}`);
  return res.json() as Promise<VpnNode[]>;
}

export async function pingNode(endpoint: string): Promise<number | null> {
  const host = endpoint.split(':')[0];
  if (!host) return null;
  const start = performance.now();
  try {
    await fetch(`http://${host}:51821/health`, { signal: AbortSignal.timeout(2000) });
    return Math.round(performance.now() - start);
  } catch {
    return null;
  }
}
