import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { PeerDiscovery } from "../src/discovery/PeerDiscovery.js";
import { lookupCountry } from "../src/discovery/cidr-country.js";
function makePeer(id, overrides = {}) {
    return {
        nodeId: id,
        publicKey: `pub-${id}`,
        endpoint: `10.0.${parseInt(id.replace(/\D/g, ""), 10) % 256}.1:51820`,
        lastSeen: Date.now(),
        latencyMs: 10,
        isBootstrap: false,
        country: "US",
        ...overrides,
    };
}
describe("PeerDiscovery — peer table management", () => {
    let pd;
    beforeEach(() => {
        // Start with no bootstrap nodes for deterministic tests
        pd = new PeerDiscovery([]);
    });
    afterEach(() => pd.stop());
    it("starts empty when no bootstrap nodes are given", () => {
        expect(pd.getPeerTable()).toHaveLength(0);
    });
    it("adds a peer via announceSelf", () => {
        pd.announceSelf(makePeer("1"));
        expect(pd.getPeerTable()).toHaveLength(1);
    });
    it("updates lastSeen on re-announcement", async () => {
        const peer = makePeer("1");
        pd.announceSelf({ ...peer, lastSeen: 1000 });
        const before = pd.getPeerTable()[0]?.lastSeen ?? 0;
        await new Promise((r) => setTimeout(r, 5));
        pd.announceSelf(peer);
        const after = pd.getPeerTable()[0]?.lastSeen ?? 0;
        expect(after).toBeGreaterThanOrEqual(before);
    });
    it("enforces max 500 peers — evicts oldest non-bootstrap on overflow", () => {
        const old = makePeer("oldest", { lastSeen: 1 });
        pd._upsertPeer(old);
        // Fill table to 499 more peers
        for (let i = 1; i <= 499; i++) {
            pd._upsertPeer(makePeer(`p${i}`, { lastSeen: Date.now() }));
        }
        expect(pd.getPeerTable()).toHaveLength(500);
        // Adding one more should evict the oldest
        pd._upsertPeer(makePeer("overflow"));
        const ids = pd.getPeerTable().map((p) => p.nodeId);
        expect(ids).not.toContain("oldest");
        expect(pd.getPeerTable()).toHaveLength(500);
    });
    it("does not evict bootstrap nodes on overflow", () => {
        // Fill 499 non-bootstrap
        for (let i = 0; i < 499; i++) {
            pd._upsertPeer(makePeer(`p${i}`, { lastSeen: 1 }));
        }
        const bs = makePeer("bootstrap-x", { isBootstrap: true, lastSeen: 1 });
        pd._upsertPeer(bs);
        expect(pd.getPeerTable()).toHaveLength(500);
        // Next peer should evict a non-bootstrap, not the bootstrap
        pd._upsertPeer(makePeer("newbie"));
        const ids = pd.getPeerTable().map((p) => p.nodeId);
        expect(ids).toContain("bootstrap-x");
    });
});
describe("PeerDiscovery — stale peer eviction", () => {
    it("evicts peers not seen in 30 minutes", () => {
        const pd = new PeerDiscovery([]);
        const now = Date.now();
        pd._upsertPeer(makePeer("fresh", { lastSeen: now }));
        pd._upsertPeer(makePeer("stale", { lastSeen: now - 31 * 60 * 1_000 }));
        pd._upsertPeer(makePeer("borderline", { lastSeen: now - 30 * 60 * 1_000 + 100 }));
        pd._evictStalePeers();
        const ids = pd.getPeerTable().map((p) => p.nodeId);
        expect(ids).toContain("fresh");
        expect(ids).not.toContain("stale");
        expect(ids).toContain("borderline");
        pd.stop();
    });
    it("never evicts bootstrap nodes regardless of age", () => {
        const pd = new PeerDiscovery([]);
        pd._upsertPeer(makePeer("old-bootstrap", { isBootstrap: true, lastSeen: 0 }));
        pd._evictStalePeers();
        expect(pd.getPeerTable().map((p) => p.nodeId)).toContain("old-bootstrap");
        pd.stop();
    });
});
describe("PeerDiscovery — gossip interval", () => {
    it("starts gossip timer on start() and clears it on stop()", () => {
        vi.useFakeTimers();
        const pd = new PeerDiscovery([]);
        expect(pd._gossipTimer).toBeNull();
        pd.start();
        expect(pd._gossipTimer).not.toBeNull();
        pd.stop();
        expect(pd._gossipTimer).toBeNull();
        vi.useRealTimers();
    });
    it("does not start a second timer if already started", () => {
        vi.useFakeTimers();
        const pd = new PeerDiscovery([]);
        pd.start();
        const first = pd._gossipTimer;
        pd.start();
        expect(pd._gossipTimer).toBe(first);
        pd.stop();
        vi.useRealTimers();
    });
    it("calls eviction at each gossip tick (via discoverPeers)", async () => {
        vi.useFakeTimers();
        const pd = new PeerDiscovery([]);
        const now = Date.now();
        pd._upsertPeer(makePeer("stale", { lastSeen: now - 31 * 60 * 1_000 }));
        pd._upsertPeer(makePeer("fresh", { lastSeen: now }));
        // discoverPeers evicts stale peers
        vi.useRealTimers();
        const result = await pd.discoverPeers();
        const ids = result.map((p) => p.nodeId);
        expect(ids).not.toContain("stale");
        expect(ids).toContain("fresh");
        pd.stop();
    });
});
describe("PeerDiscovery — CIDR country lookup", () => {
    it("resolves a US IP", () => {
        expect(lookupCountry("8.8.8.8:51820")).toBe("US");
    });
    it("resolves a CN IP", () => {
        expect(lookupCountry("1.2.3.4:51820")).toBe("CN");
    });
    it("resolves a DE IP", () => {
        expect(lookupCountry("80.0.0.1:51820")).toBe("DE");
    });
    it("resolves a JP IP", () => {
        expect(lookupCountry("43.1.2.3:51820")).toBe("JP");
    });
    it("returns XX for unknown ranges", () => {
        expect(lookupCountry("192.168.0.1:51820")).toBe("XX");
    });
    it("returns XX for invalid IP", () => {
        expect(lookupCountry("not-an-ip")).toBe("XX");
    });
    it("announceSelf stores country derived from endpoint", () => {
        const pd = new PeerDiscovery([]);
        pd.announceSelf({
            nodeId: "n1",
            publicKey: "k1",
            endpoint: "8.8.8.8:51820",
            lastSeen: Date.now(),
            latencyMs: 5,
            isBootstrap: false,
            country: lookupCountry("8.8.8.8:51820"),
        });
        const peer = pd.getPeerTable()[0];
        expect(peer?.country).toBe("US");
        pd.stop();
    });
});
//# sourceMappingURL=PeerDiscovery.test.js.map