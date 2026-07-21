import { sha256 } from '@noble/hashes/sha256';
import { DhtNode, createGenesisConfig } from '@veil/p2p';
import type { DhtNodeConfig } from '@veil/p2p';

function base64ToUint8Array(b64: string): Uint8Array {
  const buf = Buffer.from(b64, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export async function initDhtNode(
  keypair: { publicKey: string; privateKey: string },
  listenPort: number,
): Promise<DhtNode> {
  const dhtPort = listenPort + 1000;
  const publicHost = process.env['VPN_PUBLIC_HOST'] ?? '0.0.0.0';
  const endpoint = `${publicHost}:${dhtPort}`;

  console.log(`  Initialising DHT node on ${endpoint}…`);

  const publicKeyBytes = base64ToUint8Array(keypair.publicKey);
  const privateKeyBytes = base64ToUint8Array(keypair.privateKey);
  const nodeId = sha256(publicKeyBytes);

  const bootstrapNodes = createGenesisConfig();
  if (bootstrapNodes.length === 0) {
    console.log('  ⚠  No bootstrap nodes configured — DHT will start isolated');
  } else {
    console.log(`  ✓ DHT bootstrap: ${bootstrapNodes.length} genesis node${bootstrapNodes.length === 1 ? '' : 's'} loaded`);
    for (const node of bootstrapNodes) {
      console.log(`    • ${node.endpoint}`);
    }
  }

  const config: DhtNodeConfig = {
    nodeId,
    endpoint,
    keypair: { publicKey: publicKeyBytes, privateKey: privateKeyBytes },
    bootstrapNodes,
  };

  const dhtNode = new DhtNode(config);
  await dhtNode.start();
  await dhtNode.announce();

  return dhtNode;
}
