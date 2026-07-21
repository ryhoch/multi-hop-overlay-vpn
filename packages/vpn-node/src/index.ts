import { loadOrGenerateKeypair, writeWireGuardConfig } from './wireguard/config.js';
import { bringUp } from './wireguard/interface.js';
import { PeerRegistry } from './relay/registry.js';
import { createServer } from './relay/server.js';
import { initDhtNode } from './p2p/dht-integration.js';

const LISTEN_PORT = parseInt(process.env['LISTEN_PORT'] ?? '51820', 10);
const API_PORT = parseInt(process.env['API_PORT'] ?? '51821', 10);
const VPN_ADDRESS = process.env['VPN_ADDRESS'] ?? '10.0.0.1/24';

const DHT_ANNOUNCE_INTERVAL_MS = 30 * 60 * 1000;
const DHT_DISCOVERY_INTERVAL_MS = 10 * 60 * 1000;

function checkEnvVars(): void {
  const missing: string[] = [];

  if (!process.env['VEIL_BOOTSTRAP_1']) missing.push('VEIL_BOOTSTRAP_1');
  if (!process.env['VEIL_BOOTSTRAP_2']) missing.push('VEIL_BOOTSTRAP_2');
  if (!process.env['VEIL_BOOTSTRAP_3']) missing.push('VEIL_BOOTSTRAP_3');

  if (missing.length > 0) {
    console.warn(`⚠  DHT bootstrap nodes not configured: ${missing.join(', ')}`);
    console.warn('   Node will start in isolated mode — set these to join the network');
  }

  if (!process.env['NODE_PRIVATE_KEY']) {
    console.log('  NODE_PRIVATE_KEY not set — using persisted .veil/node.key');
  }
}

async function main(): Promise<void> {
  console.log('╔══════════════════════════════╗');
  console.log('║     Veil VPN Node Daemon     ║');
  console.log('╚══════════════════════════════╝');

  if (process.getuid?.() !== 0) {
    console.warn('⚠  Not running as root. WireGuard interface management will likely fail.');
    console.warn('   Re-run with: sudo node dist/index.js');
  }

  checkEnvVars();

  // Generate or load persistent keypair from .veil/
  const keypair = await loadOrGenerateKeypair();
  console.log(`\nPublic key : ${keypair.publicKey}`);
  console.log(`Listen port: ${LISTEN_PORT}`);
  console.log(`VPN address: ${VPN_ADDRESS}`);

  // Write initial WireGuard config (peers added dynamically via API)
  try {
    await writeWireGuardConfig({
      privateKey: keypair.privateKey,
      address: VPN_ADDRESS,
      listenPort: LISTEN_PORT,
      peers: [],
    });
  } catch (err) {
    console.error('Failed to write /etc/wireguard/wg0.conf:', err);
    console.error('Continuing without writing config (interface may already be configured).');
  }

  // Bring up WireGuard interface
  try {
    await bringUp();
    console.log('\n✓ WireGuard interface wg0 is up');
  } catch (err) {
    // Non-fatal — interface may already be up or wg not installed
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('already exists')) {
      console.log('\n✓ WireGuard interface wg0 already up');
    } else {
      console.warn('\n⚠  Could not bring up wg0:', msg);
      console.warn('   Verify that WireGuard is installed: apt install wireguard');
    }
  }

  // Initialise peer registry (optionally loads from .veil/peers.json)
  const registry = new PeerRegistry();
  await registry.load();

  // Start Express API server
  const app = createServer({ keypair, registry, listenPort: LISTEN_PORT });
  await new Promise<void>(resolve => {
    app.listen(API_PORT, () => {
      console.log(`\n✓ API server listening on http://0.0.0.0:${API_PORT}`);
      resolve();
    });
  });

  // Announce on the DHT (primary peer discovery mechanism)
  let dhtNode: Awaited<ReturnType<typeof initDhtNode>> | null = null;
  try {
    dhtNode = await initDhtNode(keypair, LISTEN_PORT);
    console.log('✓ DHT node announced on network');

    // Re-announce every 30 minutes
    setInterval(() => {
      void dhtNode!.announce().catch((err: unknown) => {
        console.warn('⚠  DHT re-announce failed:', err instanceof Error ? err.message : err);
      });
    }, DHT_ANNOUNCE_INTERVAL_MS);

    // Discover new peers via DHT every 10 minutes
    setInterval(() => {
      void registry.discoverPeers(dhtNode!).catch((err: unknown) => {
        console.warn('⚠  DHT discovery error:', err instanceof Error ? err.message : err);
      });
    }, DHT_DISCOVERY_INTERVAL_MS);
  } catch (err) {
    console.warn('⚠  DHT announce failed:', err instanceof Error ? err.message : err);
    console.warn('   Node continues — DHT will not be used for peer discovery');
  }

  // Optionally self-register with an external Veil registry (fallback)
  const registryUrl = process.env['VEIL_REGISTRY_URL'];
  if (registryUrl) {
    try {
      const resp = await fetch(`${registryUrl}/nodes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env['VEIL_API_KEY'] ?? ''}`,
        },
        body: JSON.stringify({
          publicKey: keypair.publicKey,
          listenPort: LISTEN_PORT,
          allowedIPs: ['0.0.0.0/0'],
        }),
      });
      if (resp.ok) {
        console.log(`✓ Registered with registry at ${registryUrl}`);
      } else {
        console.warn(`⚠  Registry registration returned ${resp.status}`);
      }
    } catch (err) {
      console.warn('⚠  Failed to register with registry:', err);
    }
  }

  console.log('\nVeil node is running. Press Ctrl+C to stop.\n');
}

main().catch(err => {
  console.error('Fatal error during startup:', err);
  process.exit(1);
});
