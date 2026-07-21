import { readFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { JsonRpcProvider, Wallet, Contract } from "ethers";
import type { Signer } from "ethers";
import { VeilIPCClient } from "@veil/sdk/ipc";
import { PeerDiscovery } from "./discovery/PeerDiscovery.js";
import { CircuitBuilder } from "./circuit/CircuitBuilder.js";
import { UptimeReporter } from "./uptime/UptimeReporter.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export type NodeConfig = {
  nodeId: string;
  nodeType: "hardware" | "vps";
  wireguardPort: number;
  maxCircuits: number;
  bootstrapNodes: string[];
  rpcUrl: string;
  contractAddresses: {
    nodeRegistry: string;
    treasury: string;
    token: string;
  };
};

export type DaemonState = {
  peerDiscovery: PeerDiscovery;
  circuitBuilder: CircuitBuilder;
  uptimeReporter: UptimeReporter;
  keyBuffer: Buffer;
};

// ─── Constants ────────────────────────────────────────────────────────────────

const CONFIG_PATH = join(homedir(), ".veil", "node-config.json");
const VEIL_DIR = join(homedir(), ".veil");

const NODE_REGISTRY_ABI = [
  "function isRegistered(bytes32 nodeId) view returns (bool)",
  "function registerHardwareNode(bytes32 nodeId, bytes uptimeProofSignature) external",
  "function registerVPSNode(bytes32 nodeId, bytes uptimeProofSignature) external",
] as const;

// ─── Config loading ───────────────────────────────────────────────────────────

function defaultConfig(): NodeConfig {
  return {
    nodeId: process.env["VEIL_NODE_ID"] ?? randomBytes(16).toString("hex"),
    nodeType: (process.env["VEIL_NODE_TYPE"] as "hardware" | "vps" | undefined) ?? "hardware",
    wireguardPort: parseInt(process.env["LISTEN_PORT"] ?? "51820", 10),
    maxCircuits: parseInt(process.env["VEIL_MAX_CIRCUITS"] ?? "50", 10),
    bootstrapNodes: process.env["VEIL_BOOTSTRAP_NODES"]?.split(",") ?? [],
    rpcUrl: process.env["VEIL_RPC_URL"] ?? "https://mainnet.base.org",
    contractAddresses: {
      nodeRegistry: process.env["VEIL_NODE_REGISTRY"] ?? "",
      treasury: process.env["VEIL_TREASURY"] ?? "",
      token: process.env["VEIL_TOKEN"] ?? "",
    },
  };
}

export async function loadConfig(): Promise<NodeConfig> {
  const base = defaultConfig();
  if (!existsSync(CONFIG_PATH)) return base;
  try {
    const raw = await readFile(CONFIG_PATH, "utf8");
    const file = JSON.parse(raw) as Partial<NodeConfig>;
    return { ...base, ...file };
  } catch {
    return base;
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function nodeIdToBytes32(nodeId: string): string {
  const buf = Buffer.alloc(32, 0);
  const encoded = Buffer.from(nodeId, "utf8");
  encoded.copy(buf, 0, 0, Math.min(encoded.length, 32));
  return "0x" + buf.toString("hex");
}

// ─── Injectable registry interface (for testing) ─────────────────────────────

type RegistryClient = {
  isRegistered: (id: string) => Promise<boolean>;
  registerHardwareNode: (id: string, sig: string) => Promise<void>;
  registerVPSNode: (id: string, sig: string) => Promise<void>;
};

type StartDaemonDeps = {
  ipcClient?: VeilIPCClient;
  registryFactory?: (address: string, signer: Signer) => RegistryClient;
};

// ─── Startup sequence ─────────────────────────────────────────────────────────

export async function startDaemon(deps?: StartDaemonDeps): Promise<DaemonState> {
  // 1. Load config from env + ~/.veil/node-config.json
  const config = await loadConfig();

  // 2. Connect to Unix socket and request node signing key
  const ipc = deps?.ipcClient ?? new VeilIPCClient();
  const challenge = randomBytes(32).toString("hex");
  const keyResponse = await ipc.sendCommand({
    type: "GET_KEY",
    keyId: "node-signing-key",
    challenge,
  });

  if (!keyResponse.ok) {
    throw new Error(`GET_KEY failed: ${(keyResponse as { error: string }).error}`);
  }

  const keyMaterial = (keyResponse as { ok: true; keyMaterial: string }).keyMaterial;
  if (!keyMaterial || !/^[0-9a-f]{64}$/i.test(keyMaterial)) {
    throw new Error("Invalid keyMaterial from IPC agent");
  }
  const keyBuffer = Buffer.from(keyMaterial, "hex");

  // 3. Register on-chain if not already registered
  const provider = new JsonRpcProvider(config.rpcUrl);
  const signer = Wallet.createRandom(provider);

  if (config.contractAddresses.nodeRegistry) {
    const nodeIdBytes32 = nodeIdToBytes32(config.nodeId);
    const proofSig = "0x" + keyBuffer.subarray(0, 32).toString("hex");

    const reg: RegistryClient = deps?.registryFactory
      ? deps.registryFactory(config.contractAddresses.nodeRegistry, signer)
      : buildEthersRegistryClient(config.contractAddresses.nodeRegistry, signer);

    const registered = await reg.isRegistered(nodeIdBytes32);
    if (!registered) {
      if (config.nodeType === "hardware") {
        await reg.registerHardwareNode(nodeIdBytes32, proofSig);
      } else {
        await reg.registerVPSNode(nodeIdBytes32, proofSig);
      }
    }
  }

  // 4. Start peer discovery
  const peerDiscovery = new PeerDiscovery();
  peerDiscovery.start();

  // 5. Start uptime reporter
  const uptimeReporter = new UptimeReporter();
  uptimeReporter.startReporting(
    config.nodeId,
    keyBuffer,
    signer,
    config.contractAddresses.nodeRegistry || undefined,
  );

  // 6. Start circuit builder
  const circuitBuilder = new CircuitBuilder(() => peerDiscovery.getPeerTable());
  circuitBuilder.start();

  return { peerDiscovery, circuitBuilder, uptimeReporter, keyBuffer };
}

function buildEthersRegistryClient(address: string, signer: Signer): RegistryClient {
  const contract = new Contract(address, NODE_REGISTRY_ABI, signer);
  return {
    isRegistered: (id) =>
      (contract["isRegistered"] as (id: string) => Promise<boolean>)(id),
    registerHardwareNode: async (id, sig) => {
      const tx = await (contract["registerHardwareNode"] as (
        id: string,
        sig: string,
      ) => Promise<{ wait: () => Promise<unknown> }>)(id, sig);
      await tx.wait();
    },
    registerVPSNode: async (id, sig) => {
      const tx = await (contract["registerVPSNode"] as (
        id: string,
        sig: string,
      ) => Promise<{ wait: () => Promise<unknown> }>)(id, sig);
      await tx.wait();
    },
  };
}

// ─── Graceful shutdown ────────────────────────────────────────────────────────

export function shutdownDaemon(state: DaemonState): void {
  state.uptimeReporter.stopReporting(); // zeros keyBuffer
  state.circuitBuilder.stop();          // zeros all circuit keys
  state.peerDiscovery.stop();
  state.keyBuffer.fill(0);
}

// ─── CLI entrypoint ───────────────────────────────────────────────────────────

async function main(): Promise<void> {
  await mkdir(VEIL_DIR, { recursive: true });
  const state = await startDaemon();

  const onSignal = (): void => {
    shutdownDaemon(state);
    process.exit(0);
  };

  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
}

const argv1 = process.argv[1];
if (argv1?.endsWith("daemon.ts") || argv1?.endsWith("daemon.js")) {
  main().catch((err: unknown) => {
    console.error("Daemon fatal error:", err);
    process.exit(1);
  });
}
