import { describe, it, expect, vi } from "vitest";
import { CircuitBuilder } from "../src/circuit/CircuitBuilder.js";
function makePeer(id, country, ip, latencyMs = 10) {
    return {
        nodeId: id,
        publicKey: `pub-${id}`,
        endpoint: `${ip}:51820`,
        lastSeen: Date.now(),
        latencyMs,
        isBootstrap: false,
        country,
    };
}
// Peers spanning multiple countries and /16 ranges
const DIVERSE_PEERS = [
    makePeer("us-1", "US", "8.8.10.1", 5),
    makePeer("de-1", "DE", "80.77.10.1", 20),
    makePeer("jp-1", "JP", "43.156.10.1", 40),
    makePeer("cn-1", "CN", "111.0.10.1", 60),
    makePeer("gb-1", "GB", "82.100.10.1", 30),
];
describe("CircuitBuilder — 3-hop minimum", () => {
    it("throws when fewer than 3 peers are available", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS.slice(0, 2));
        await expect(cb.buildCircuit("dest")).rejects.toThrow(/3-hop/);
        cb.stop();
    });
    it("builds a circuit with exactly 3 hops", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const circuit = await cb.buildCircuit("dest");
        expect(circuit.hops).toHaveLength(3);
        cb.stop();
    });
    it("circuit has circuitId, createdAt, expiresAt, and 3 layeredKeys", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const circuit = await cb.buildCircuit("dest");
        expect(circuit.circuitId).toMatch(/^[0-9a-f]{32}$/);
        expect(circuit.layeredKeys).toHaveLength(3);
        expect(circuit.expiresAt).toBe(circuit.createdAt + 10 * 60 * 1_000);
        cb.stop();
    });
    it("stores the circuit in internal map after build", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const circuit = await cb.buildCircuit("dest");
        expect(cb._circuits.has(circuit.circuitId)).toBe(true);
        cb.stop();
    });
});
describe("CircuitBuilder — country diversity", () => {
    it("entry, relay and exit have different countries when 3+ countries available", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const circuit = await cb.buildCircuit("dest");
        const countries = circuit.hops.map((h) => h.country);
        // entry vs relay
        expect(countries[0]).not.toBe(countries[1]);
        // relay vs exit
        expect(countries[1]).not.toBe(countries[2]);
        cb.stop();
    });
    it("entry is the lowest-latency peer", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const circuit = await cb.buildCircuit("dest");
        expect(circuit.hops[0]?.nodeId).toBe("us-1"); // latency 5ms
        cb.stop();
    });
});
describe("CircuitBuilder — key lifecycle", () => {
    it("layeredKeys are zeroed on teardownCircuit", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const circuit = await cb.buildCircuit("dest");
        const keyRefs = circuit.layeredKeys;
        cb.teardownCircuit(circuit.circuitId);
        for (const key of keyRefs) {
            expect(key.every((b) => b === 0)).toBe(true);
        }
        cb.stop();
    });
    it("circuit is removed from map after teardown", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const circuit = await cb.buildCircuit("dest");
        cb.teardownCircuit(circuit.circuitId);
        expect(cb._circuits.has(circuit.circuitId)).toBe(false);
        cb.stop();
    });
    it("all circuits are torn down on stop()", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const c1 = await cb.buildCircuit("d1");
        const c2 = await cb.buildCircuit("d2");
        const keys1 = c1.layeredKeys;
        const keys2 = c2.layeredKeys;
        cb.stop();
        for (const key of [...keys1, ...keys2]) {
            expect(key.every((b) => b === 0)).toBe(true);
        }
    });
});
describe("CircuitBuilder — auto-rotation timer", () => {
    it("starts rotation timer on start() and clears on stop()", () => {
        vi.useFakeTimers();
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        expect(cb._rotationTimer).toBeNull();
        cb.start();
        expect(cb._rotationTimer).not.toBeNull();
        cb.stop();
        expect(cb._rotationTimer).toBeNull();
        vi.useRealTimers();
    });
    it("does not start a second timer if already started", () => {
        vi.useFakeTimers();
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        cb.start();
        const first = cb._rotationTimer;
        cb.start();
        expect(cb._rotationTimer).toBe(first);
        cb.stop();
        vi.useRealTimers();
    });
    it("rotateCircuit replaces the old circuit and zeros its keys (10-min rotation logic)", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        cb.start();
        const original = await cb.buildCircuit("dest");
        const originalId = original.circuitId;
        const originalKeyRefs = original.layeredKeys;
        // Simulate the rotation that would fire after 10 minutes
        const fresh = await cb.rotateCircuit(originalId);
        expect(originalKeyRefs.every((k) => k.every((b) => b === 0))).toBe(true);
        expect(cb._circuits.has(originalId)).toBe(false);
        expect(fresh.circuitId).not.toBe(originalId);
        expect(cb._circuits.has(fresh.circuitId)).toBe(true);
        cb.stop();
    });
    it("circuit expiresAt is createdAt + 10 minutes", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const c = await cb.buildCircuit("dest");
        expect(c.expiresAt - c.createdAt).toBe(10 * 60 * 1_000);
        cb.stop();
    });
});
describe("CircuitBuilder — layered encrypt/decrypt roundtrip", () => {
    it("layeredDecrypt(keys, layeredEncrypt(keys, plaintext)) === plaintext", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const circuit = await cb.buildCircuit("dest");
        const plaintext = Buffer.from("hello veil privacy protocol");
        const encrypted = CircuitBuilder.layeredEncrypt(circuit.layeredKeys, plaintext);
        expect(encrypted).not.toEqual(plaintext);
        const decrypted = CircuitBuilder.layeredDecrypt(circuit.layeredKeys, encrypted);
        expect(decrypted).toEqual(plaintext);
        cb.stop();
    });
    it("peeling each hop layer in order recovers plaintext", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const circuit = await cb.buildCircuit("dest");
        const plaintext = Buffer.from("layer peel test");
        let payload = CircuitBuilder.layeredEncrypt(circuit.layeredKeys, plaintext);
        for (const key of circuit.layeredKeys) {
            payload = CircuitBuilder.peelLayer(key, payload);
        }
        expect(payload).toEqual(plaintext);
        cb.stop();
    });
    it("different plaintexts produce different ciphertexts", async () => {
        const cb = new CircuitBuilder(() => DIVERSE_PEERS);
        const circuit = await cb.buildCircuit("dest");
        const a = CircuitBuilder.layeredEncrypt(circuit.layeredKeys, Buffer.from("aaa"));
        const b = CircuitBuilder.layeredEncrypt(circuit.layeredKeys, Buffer.from("bbb"));
        expect(a).not.toEqual(b);
        cb.stop();
    });
});
//# sourceMappingURL=CircuitBuilder.test.js.map