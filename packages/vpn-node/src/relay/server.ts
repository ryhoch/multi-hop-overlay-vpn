import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { KeyPair } from '../wireguard/config.js';
import { getStatus } from '../wireguard/interface.js';
import { addPeer, removePeer } from '../wireguard/peers.js';
import type { PeerRegistry, RegistryPeer } from './registry.js';

export interface ServerDeps {
  keypair: KeyPair;
  registry: PeerRegistry;
  listenPort: number;
}

interface AddPeerBody {
  publicKey: string;
  allowedIPs: string[];
  endpoint?: string;
  persistentKeepalive?: number;
}

const wrap =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };

export function createServer(deps: ServerDeps): express.Express {
  const { keypair, registry, listenPort } = deps;
  const app = express();

  app.use(express.json());

  app.use((_req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    next();
  });
  app.options('*', (_req, res) => { res.sendStatus(204); });

  // GET /health
  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  // GET /status
  app.get(
    '/status',
    wrap(async (_req, res) => {
      const status = await getStatus();
      res.json({
        ...status,
        publicKey: keypair.publicKey,
        listenPort,
        peerCount: registry.size(),
      });
    }),
  );

  // GET /peers
  app.get('/peers', (_req, res) => {
    res.json(registry.getAll());
  });

  // POST /peers — add a peer
  app.post(
    '/peers',
    wrap(async (req, res) => {
      const body = req.body as AddPeerBody;

      if (!body.publicKey || !Array.isArray(body.allowedIPs)) {
        res.status(400).json({ error: 'publicKey and allowedIPs are required' });
        return;
      }

      const peer: RegistryPeer = {
        publicKey: body.publicKey,
        allowedIPs: body.allowedIPs,
        endpoint: body.endpoint,
        addedAt: new Date().toISOString(),
      };

      await addPeer({
        publicKey: peer.publicKey,
        allowedIPs: peer.allowedIPs,
        ...(peer.endpoint !== undefined ? { endpoint: peer.endpoint } : {}),
        ...(body.persistentKeepalive !== undefined
          ? { persistentKeepalive: body.persistentKeepalive }
          : {}),
      });

      registry.add(peer);
      res.status(201).json(peer);
    }),
  );

  // DELETE /peers/:pubkey — remove a peer
  app.delete(
    '/peers/:pubkey',
    wrap(async (req, res) => {
      const pubkeyParam = req.params['pubkey'];
      const pubkey = Array.isArray(pubkeyParam) ? pubkeyParam[0] : pubkeyParam;
      if (!pubkey) {
        res.status(400).json({ error: 'pubkey param required' });
        return;
      }

      await removePeer(pubkey);
      const removed = registry.remove(pubkey);

      if (!removed) {
        res.status(404).json({ error: 'peer not found in registry' });
        return;
      }

      res.status(204).end();
    }),
  );

  // POST /register — register this node with the external registry
  app.post(
    '/register',
    wrap(async (req, res) => {
      const registryUrl = process.env['VEIL_REGISTRY_URL'];
      if (!registryUrl) {
        res.status(400).json({ error: 'VEIL_REGISTRY_URL not configured' });
        return;
      }

      const body = req.body as { endpoint?: string; location?: string };
      const payload = {
        publicKey: keypair.publicKey,
        allowedIPs: ['0.0.0.0/0'],
        listenPort,
        ...(body.endpoint !== undefined ? { endpoint: body.endpoint } : {}),
        ...(body.location !== undefined ? { location: body.location } : {}),
      };

      const response = await fetch(`${registryUrl}/nodes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env['VEIL_API_KEY'] ?? ''}`,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const text = await response.text();
        res.status(502).json({ error: 'Registry registration failed', detail: text });
        return;
      }

      res.json({ ok: true, publicKey: keypair.publicKey });
    }),
  );

  // Global error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
