# pqc-overlay-vpn

A relay node daemon and network dashboard for a WireGuard-based overlay VPN with
multi-hop circuit routing and DHT-based peer discovery.

> **Naming note:** this repo is named `pqc-overlay-vpn`, but as of this
> extraction there is **no post-quantum cryptography implemented** — see
> [Known Limitations](#known-limitations). The name reflects an intended
> future direction, not current functionality. WireGuard handshakes use
> WireGuard's standard Curve25519/ChaCha20-Poly1305 (Noise IK), not ML-KEM.

## What's here

- **`packages/vpn-node`** — the relay node daemon (Node.js/TypeScript). Generates
  WireGuard keys and config, brings up a `wg0` interface, discovers peers,
  builds multi-hop circuits, reports uptime on-chain, and exposes a small HTTP
  API for peer management.
- **`packages/vpn-dashboard`** — a React/Vite dashboard that polls known relay
  nodes' HTTP APIs and shows live network status.
- **`packages/p2p`** — a Kademlia-style DHT implementation used for peer
  discovery (UDP transport, routing table, RPC handler, node registry).
- **`packages/sdk`** — a minimal IPC client (`@veil/sdk/ipc`) the daemon uses
  to request its signing key from a local `veil-agent` process over a Unix
  socket.
- **`packages/core`** — HMAC-based uptime proof generation/verification
  (`@veil/core`).

`packages/p2p`, `packages/sdk`, and `packages/core` were vendored into this
repo (trimmed to only the code vpn-node/vpn-dashboard actually import) so the
workspace builds and tests standalone, without depending on private packages
from the monorepo this was extracted from.

## What's real

- **WireGuard integration**: real key generation (`wg genkey`/`wg pubkey`),
  config file generation, and interface bring-up/status via the `wg` CLI
  ([`src/wireguard/`](packages/vpn-node/src/wireguard/)). Requires WireGuard
  to be installed separately — this code shells out to the `wg` binary and
  will not work without it.
- **Multi-hop circuit routing**: `CircuitBuilder` builds 3+ hop circuits with
  per-hop AES-256-GCM keys derived via HKDF-SHA256 from a shared master
  secret, enforces country diversity across hops where possible, rotates
  circuits every 10 minutes, and zeroes key material on teardown
  ([`src/circuit/CircuitBuilder.ts`](packages/vpn-node/src/circuit/CircuitBuilder.ts)).
- **DHT-based peer discovery**: a real (if simple) Kademlia DHT — routing
  table, iterative FIND_NODE lookups, UDP RPC transport — used to discover
  and announce relay nodes ([`packages/p2p`](packages/p2p)).
- **Gossip peer exchange**: `PeerDiscovery.gossip()` performs a real minimal
  gossip round every 60s — it fetches `GET /peers` from a random sample of
  known peers over the relay HTTP API and merges new entries into the local
  peer table. Its main limitation: it assumes a peer's HTTP API port is its
  WireGuard port + 1 (the convention this repo's own nodes use by default);
  a peer that overrides its API port independently won't be reachable via
  gossip, though it remains reachable via DHT discovery
  ([`src/discovery/PeerDiscovery.ts`](packages/vpn-node/src/discovery/PeerDiscovery.ts)).
- **Relay registry & HTTP API**: `GET/POST /peers`, `GET /status`,
  `GET /health`, `POST /register` — a real Express API a node exposes for
  peer management and status polling
  ([`src/relay/server.ts`](packages/vpn-node/src/relay/server.ts)).
- **Uptime reporting**: hourly HMAC-SHA256 uptime proofs, submitted on-chain
  via ethers.js with retry/backoff, key material zeroed after each reporting
  cycle stops ([`src/uptime/UptimeReporter.ts`](packages/vpn-node/src/uptime/UptimeReporter.ts)).

## Known Limitations

- **No post-quantum cryptography.** Despite the repo name, there is no
  ML-KEM-768/ML-DSA-65 handshake, and no dependency on `@noble/post-quantum`
  anywhere in this codebase. WireGuard's transport handshake is standard
  Curve25519 Noise IK, and inter-hop circuit encryption is classical
  AES-256-GCM/HKDF-SHA256. If PQC key exchange is a goal, it has not been
  started in this repo.
- **The ZK session-proof circuit does not work and is not wired into any
  code path.** A prototype `vpn_session.circom` circuit exists elsewhere in
  the monorepo this was extracted from (not included here). It has invalid
  Circom constraint syntax (uses `!==` where Circom requires `===`/`<==`) and
  its Poseidon hash only commits to 1 of 3 session IDs and ignores all
  receipts — it does not do what its name implies. It was never a dependency
  of vpn-node or vpn-dashboard, so nothing here relies on it, but flagging it
  in case it resurfaces: **do not treat it as a working feature.**
- **Gossip's API-port assumption** (see above) means peer exchange only works
  reliably between nodes following this repo's default port convention.
- **Not audited.** The crypto here (WireGuard's own primitives, plus this
  repo's HKDF/AES-256-GCM circuit layering and HMAC uptime proofs) has not
  had a third-party security review.
- **DHT transport has no authentication beyond WireGuard's own handshake at
  the tunnel layer** — the Kademlia RPC layer in `packages/p2p` accepts
  PING/FIND_NODE/STORE/FIND_VALUE from any UDP sender; it does not verify
  sender identity before updating its routing table.

## Requirements

- Node.js >= 20.11, pnpm >= 10 (via `packageManager` field / corepack)
- [WireGuard](https://www.wireguard.com/install/) installed and on `PATH`
  (`wg`, `wg-quick`) — required to run the daemon end-to-end; not required to
  build or run the test suite.
- Root/administrator privileges to bring up a WireGuard interface.

## Getting started

```bash
pnpm install
pnpm build     # builds core, p2p, sdk, then vpn-node, then vpn-dashboard
pnpm test      # runs the vpn-node test suite (vitest)
```

Run the daemon:

```bash
cd packages/vpn-node
LISTEN_PORT=51820 API_PORT=51821 sudo node dist/index.js
```

Run the dashboard:

```bash
cd packages/vpn-dashboard
pnpm dev
```

## License

Not yet specified.
