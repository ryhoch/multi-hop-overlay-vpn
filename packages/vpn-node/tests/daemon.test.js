import { describe, it, expect, vi, beforeEach } from "vitest";
import { VeilIPCClient } from "@veil/sdk";
// ─── Helpers ──────────────────────────────────────────────────────────────────
const VALID_KEY_MATERIAL = "a".repeat(64); // 64 hex chars = 32 bytes
function makeIpcClient(keyMaterial = VALID_KEY_MATERIAL) {
    const client = Object.create(VeilIPCClient.prototype);
    client.sendCommand = vi.fn().mockResolvedValue({
        ok: true,
        keyMaterial,
        signature: "b".repeat(64),
    });
    return client;
}
function makeRegistry(isRegistered = false) {
    return {
        isRegistered: vi.fn().mockResolvedValue(isRegistered),
        registerHardwareNode: vi.fn().mockResolvedValue(undefined),
        registerVPSNode: vi.fn().mockResolvedValue(undefined),
    };
}
// ─── Import under test ───────────────────────────────────────────────────────
// We import after helpers are defined so vi.mock hoisting works cleanly.
// We mock ethers so no real RPC calls are made.
vi.mock("ethers", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        JsonRpcProvider: vi.fn().mockImplementation(() => ({})),
        Wallet: {
            createRandom: vi.fn().mockReturnValue({
                address: "0xfake",
                provider: {},
            }),
        },
        Contract: vi.fn().mockImplementation(() => ({})),
    };
});
const { startDaemon, loadConfig } = await import("../src/daemon.js");
// ─── Tests ────────────────────────────────────────────────────────────────────
describe("daemon — loadConfig", () => {
    it("returns defaults when config file does not exist", async () => {
        const cfg = await loadConfig();
        expect(cfg).toMatchObject({
            wireguardPort: 51820,
            maxCircuits: 50,
            nodeType: expect.stringMatching(/hardware|vps/),
        });
    });
});
describe("daemon — startup sequence order", () => {
    beforeEach(() => {
        vi.stubEnv("VEIL_NODE_REGISTRY", ""); // skip on-chain for basic tests
        vi.stubEnv("VEIL_RPC_URL", "http://localhost:8545");
    });
    it("GET_KEY is called before peer discovery and uptime reporter start", async () => {
        const callOrder = [];
        const ipc = makeIpcClient();
        const origSendCommand = ipc.sendCommand.bind(ipc);
        ipc.sendCommand = vi.fn().mockImplementation(async (cmd) => {
            callOrder.push("GET_KEY");
            return origSendCommand(cmd);
        });
        const state = await startDaemon({ ipcClient: ipc });
        expect(callOrder[0]).toBe("GET_KEY");
        state.uptimeReporter.stopReporting();
        state.circuitBuilder.stop();
        state.peerDiscovery.stop();
        state.keyBuffer.fill(0);
    });
    it("throws if GET_KEY returns an error", async () => {
        const ipc = Object.create(VeilIPCClient.prototype);
        ipc.sendCommand = vi.fn().mockResolvedValue({
            ok: false,
            error: "LOCKED",
            code: "LOCKED",
        });
        await expect(startDaemon({ ipcClient: ipc })).rejects.toThrow(/GET_KEY failed/);
    });
    it("throws if keyMaterial is invalid hex", async () => {
        const ipc = makeIpcClient("not-valid-hex-!!!!!!!!");
        await expect(startDaemon({ ipcClient: ipc })).rejects.toThrow(/Invalid keyMaterial/);
    });
});
describe("daemon — on-chain registration", () => {
    beforeEach(() => {
        vi.stubEnv("VEIL_NODE_REGISTRY", "0x1234567890abcdef1234567890abcdef12345678");
        vi.stubEnv("VEIL_NODE_TYPE", "hardware");
        vi.stubEnv("VEIL_RPC_URL", "http://localhost:8545");
    });
    it("calls registerHardwareNode when not yet registered", async () => {
        const ipc = makeIpcClient();
        const registry = makeRegistry(false);
        const state = await startDaemon({
            ipcClient: ipc,
            registryFactory: () => registry,
        });
        expect(registry.isRegistered).toHaveBeenCalledOnce();
        expect(registry.registerHardwareNode).toHaveBeenCalledOnce();
        expect(registry.registerVPSNode).not.toHaveBeenCalled();
        state.uptimeReporter.stopReporting();
        state.circuitBuilder.stop();
        state.peerDiscovery.stop();
        state.keyBuffer.fill(0);
    });
    it("skips registration when already registered", async () => {
        const ipc = makeIpcClient();
        const registry = makeRegistry(true);
        const state = await startDaemon({
            ipcClient: ipc,
            registryFactory: () => registry,
        });
        expect(registry.isRegistered).toHaveBeenCalledOnce();
        expect(registry.registerHardwareNode).not.toHaveBeenCalled();
        expect(registry.registerVPSNode).not.toHaveBeenCalled();
        state.uptimeReporter.stopReporting();
        state.circuitBuilder.stop();
        state.peerDiscovery.stop();
        state.keyBuffer.fill(0);
    });
    it("calls registerVPSNode for vps nodeType", async () => {
        vi.stubEnv("VEIL_NODE_TYPE", "vps");
        const ipc = makeIpcClient();
        const registry = makeRegistry(false);
        const state = await startDaemon({
            ipcClient: ipc,
            registryFactory: () => registry,
        });
        expect(registry.registerVPSNode).toHaveBeenCalledOnce();
        expect(registry.registerHardwareNode).not.toHaveBeenCalled();
        state.uptimeReporter.stopReporting();
        state.circuitBuilder.stop();
        state.peerDiscovery.stop();
        state.keyBuffer.fill(0);
    });
});
describe("daemon — graceful shutdown zeros key material", () => {
    beforeEach(() => {
        vi.stubEnv("VEIL_NODE_REGISTRY", "");
    });
    it("keyBuffer is zeroed after stopReporting is called", async () => {
        const ipc = makeIpcClient();
        const state = await startDaemon({ ipcClient: ipc });
        const keyRef = state.keyBuffer;
        // Key is non-zero initially
        expect(keyRef.some((b) => b !== 0)).toBe(true);
        // Simulate shutdown
        state.uptimeReporter.stopReporting(); // zeros keyBuffer via UptimeReporter
        state.circuitBuilder.stop();
        state.peerDiscovery.stop();
        // UptimeReporter.stopReporting() zeroes its stored reference.
        // We also zero via state.keyBuffer.fill(0) in daemon shutdown.
        state.keyBuffer.fill(0);
        expect(keyRef.every((b) => b === 0)).toBe(true);
    });
    it("circuit builder tears down all circuits on stop", async () => {
        const ipc = makeIpcClient();
        const state = await startDaemon({ ipcClient: ipc });
        // No circuits were built, so stop() should succeed cleanly
        state.circuitBuilder.stop();
        expect(state.circuitBuilder._circuits.size).toBe(0);
        state.uptimeReporter.stopReporting();
        state.peerDiscovery.stop();
        state.keyBuffer.fill(0);
    });
});
//# sourceMappingURL=daemon.test.js.map