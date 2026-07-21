import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NodeContact } from '@veil/p2p';

// ── Hoisted mocks (available inside vi.mock factories) ────────────────────────

const { mockStart, mockAnnounce, mockFindNode, MockDhtNode, mockCreateGenesisConfig } =
  vi.hoisted(() => {
    const mockStart = vi.fn().mockResolvedValue(undefined);
    const mockAnnounce = vi.fn().mockResolvedValue(undefined);
    const mockFindNode = vi.fn().mockResolvedValue([]);
    const MockDhtNode = vi.fn().mockImplementation(() => ({
      start: mockStart,
      announce: mockAnnounce,
      findNode: mockFindNode,
    }));
    const mockCreateGenesisConfig = vi.fn().mockReturnValue([]);
    return { mockStart, mockAnnounce, mockFindNode, MockDhtNode, mockCreateGenesisConfig };
  });

vi.mock('@veil/p2p', () => ({
  DhtNode: MockDhtNode,
  createGenesisConfig: mockCreateGenesisConfig,
}));

// PeerRegistry reads process.env.PERSIST_PEERS once at module load time, so the
// stub must be set before the dynamic import below, not in a beforeEach.
vi.stubEnv('PERSIST_PEERS', 'false');

// ── Import modules under test after mocks are set up ─────────────────────────

const { initDhtNode } = await import('../src/p2p/dht-integration.js');
const { PeerRegistry } = await import('../src/relay/registry.js');

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeKeypair() {
  // 32 bytes encoded as base64
  const pub = Buffer.alloc(32, 0xab).toString('base64');
  const priv = Buffer.alloc(32, 0xcd).toString('base64');
  return { publicKey: pub, privateKey: priv };
}

function makeContact(index: number): NodeContact {
  return {
    id: new Uint8Array(32).fill(index),
    endpoint: `10.0.0.${index}:52820`,
    pubkey: new Uint8Array(32).fill(index + 10),
    lastSeen: Date.now(),
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('initDhtNode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStart.mockResolvedValue(undefined);
    mockAnnounce.mockResolvedValue(undefined);
    mockCreateGenesisConfig.mockReturnValue([]);
  });

  it('calls start() and announce() on the DhtNode', async () => {
    const keypair = makeKeypair();
    await initDhtNode(keypair, 51820);

    expect(mockStart).toHaveBeenCalledOnce();
    expect(mockAnnounce).toHaveBeenCalledOnce();
  });

  it('constructs DhtNode with a 32-byte nodeId derived from SHA-256 of the public key', async () => {
    const keypair = makeKeypair();
    await initDhtNode(keypair, 51820);

    expect(MockDhtNode).toHaveBeenCalledOnce();
    const config = MockDhtNode.mock.calls[0]?.[0] as { nodeId: Uint8Array };
    expect(config.nodeId).toBeInstanceOf(Uint8Array);
    expect(config.nodeId.length).toBe(32);
  });

  it('uses listenPort + 1000 as the DHT port in the endpoint', async () => {
    const keypair = makeKeypair();
    await initDhtNode(keypair, 51820);

    const config = MockDhtNode.mock.calls[0]?.[0] as { endpoint: string };
    expect(config.endpoint).toMatch(/:52820$/);
  });

  it('passes bootstrap nodes from createGenesisConfig', async () => {
    const nodes = [makeContact(1)];
    mockCreateGenesisConfig.mockReturnValueOnce(nodes);
    const keypair = makeKeypair();
    await initDhtNode(keypair, 51820);

    const config = MockDhtNode.mock.calls[0]?.[0] as { bootstrapNodes: NodeContact[] };
    expect(config.bootstrapNodes).toEqual(nodes);
  });

  it('returns the DhtNode instance', async () => {
    const keypair = makeKeypair();
    const result = await initDhtNode(keypair, 51820);

    // The mock returns an object with start/announce/findNode
    expect(result).toHaveProperty('start');
    expect(result).toHaveProperty('announce');
  });

  it('propagates error when start() rejects (all bootstrap nodes unreachable)', async () => {
    mockStart.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const keypair = makeKeypair();
    await expect(initDhtNode(keypair, 51820)).rejects.toThrow('ECONNREFUSED');
  });
});

describe('PeerRegistry.discoverPeers', () => {
  let registry: InstanceType<typeof PeerRegistry>;

  beforeEach(() => {
    registry = new PeerRegistry();
    vi.clearAllMocks();
    mockFindNode.mockResolvedValue([]);
  });

  function makeDhtNodeMock() {
    return { start: mockStart, announce: mockAnnounce, findNode: mockFindNode } as ReturnType<
      typeof MockDhtNode
    >;
  }

  it('adds new contacts discovered via findNode', async () => {
    const contacts = [makeContact(1), makeContact(2)];
    mockFindNode.mockResolvedValueOnce(contacts);

    await registry.discoverPeers(makeDhtNodeMock());

    expect(registry.size()).toBe(2);
  });

  it('does not add duplicate contacts already in the registry', async () => {
    const contact = makeContact(5);
    const pubkeyB64 = Buffer.from(contact.pubkey).toString('base64');

    registry.add({
      publicKey: pubkeyB64,
      endpoint: contact.endpoint,
      allowedIPs: ['0.0.0.0/0'],
      addedAt: new Date().toISOString(),
    });

    mockFindNode.mockResolvedValueOnce([contact]);
    await registry.discoverPeers(makeDhtNodeMock());

    // Still just the one peer
    expect(registry.size()).toBe(1);
  });

  it('stores the correct endpoint from the NodeContact', async () => {
    const contact = makeContact(7);
    mockFindNode.mockResolvedValueOnce([contact]);

    await registry.discoverPeers(makeDhtNodeMock());

    const peers = registry.getAll();
    expect(peers[0]?.endpoint).toBe(contact.endpoint);
  });

  it('handles gracefully when findNode rejects', async () => {
    mockFindNode.mockRejectedValueOnce(new Error('network unreachable'));

    // Should not throw
    await expect(registry.discoverPeers(makeDhtNodeMock())).resolves.toBeUndefined();
    expect(registry.size()).toBe(0);
  });

  it('handles gracefully when findNode returns empty list', async () => {
    mockFindNode.mockResolvedValueOnce([]);
    await expect(registry.discoverPeers(makeDhtNodeMock())).resolves.toBeUndefined();
    expect(registry.size()).toBe(0);
  });
});
