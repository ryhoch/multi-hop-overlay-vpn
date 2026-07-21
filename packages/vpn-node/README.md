# @veil/vpn-node

Self-hosted WireGuard VPN node daemon for the Veil network. Runs on Linux, manages the `wg0` interface, and exposes a local API for peer management and status queries.

## Requirements

- Ubuntu 22.04+ (or any Linux with kernel 5.6+)
- WireGuard installed:
  ```bash
  sudo apt update && sudo apt install -y wireguard
  ```
- Node.js 18+
- Must run as **root** (required to manage WireGuard interfaces and write to `/etc/wireguard/`)

## Installation

```bash
# From the monorepo root
pnpm install
pnpm --filter @veil/vpn-node build

# Or install standalone
npm install
npm run build
```

## Running

```bash
# Direct
sudo node dist/index.js

# With pm2 (recommended for production)
sudo npm install -g pm2
sudo pm2 start dist/index.js --name veil-node
sudo pm2 save
sudo pm2 startup
```

## Environment Variables

| Variable            | Default                  | Description                                              |
|---------------------|--------------------------|----------------------------------------------------------|
| `LISTEN_PORT`       | `51820`                  | WireGuard UDP listen port                                |
| `API_PORT`          | `51821`                  | Express API HTTP port                                    |
| `VPN_ADDRESS`       | `10.0.0.1/24`            | This node's WireGuard IP and subnet                      |
| `VEIL_REGISTRY_URL` | *(unset)*                | URL of a Veil registry to auto-register with on startup  |
| `VEIL_API_KEY`      | *(unset)*                | Bearer token for authenticating with the registry        |
| `PERSIST_PEERS`     | `true`                   | Set to `false` to keep peer registry RAM-only            |

## Key Storage

On first run, a WireGuard keypair is generated and stored in:
- `.veil/node.key` — private key (mode 0600)
- `.veil/node.pub` — public key (mode 0644)

## API Endpoints

| Method   | Path                | Description                                   |
|----------|---------------------|-----------------------------------------------|
| `GET`    | `/health`           | Liveness check                                |
| `GET`    | `/status`           | Interface status, connected peers, bytes I/O  |
| `GET`    | `/peers`            | List registered peers                         |
| `POST`   | `/peers`            | Add a peer (`{ publicKey, allowedIPs, endpoint? }`) |
| `DELETE` | `/peers/:pubkey`    | Remove a peer by public key                   |
| `POST`   | `/register`         | Register this node with `VEIL_REGISTRY_URL`   |

## Multi-Hop

Use `buildMultiHopChain` from `dist/multihop/route.js` to generate per-hop WireGuard configs for a 2–3 node chain. Each hop config includes the correct `AllowedIPs` and `PostUp`/`PostDown` iptables rules for NAT forwarding.

## Firewall

Open the WireGuard port and allow forwarding:

```bash
sudo ufw allow 51820/udp
sudo ufw allow 51821/tcp
# Enable IP forwarding
echo 'net.ipv4.ip_forward=1' | sudo tee -a /etc/sysctl.conf
sudo sysctl -p
```
