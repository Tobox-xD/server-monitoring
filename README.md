# Server Monitoring

Private, self-hosted dashboard for managing the Netcup VPS (`/opt/` Docker Compose stacks, `/opt/proxy/Caddyfile`, container stats/logs/updates, guided new-service deploys, and Telegram alerts), accessible exclusively over **Tailscale**.

**Stack:** Single-container **Node.js 22 (Express)** backend + **Vue 3 + Vite** frontend, published via GitHub Actions to `ghcr.io/tobox-xd/server-monitoring:latest`.

---

## Features

- **Host Overview:** Live VPS CPU, RAM, Swap, Disk, Load Average, and Uptime (reads `/host/proc` & `/host/rootfs` on Linux; automatic local OS fallback during Windows/macOS development).
- **Containers:** Live CPU & Memory stats per container, log viewer modal, Start / Stop / Restart, and 1-click **Update** (`pull` + `up -d` for Compose-managed stacks).
- **Stacks (`/opt/*`):** Auto-discovers stacks under `/opt`, raw Compose & `.env` editors, plus `Pull & Update`, `Up -d`, `Pull`, and `Down` with live command output.
- **Guided New Service Wizard:** Generates a `docker-compose.yml` matching the VPS conventions (`expose:` only, external `proxy` network with unique `<stack>-<service>` alias), optionally appends & reloads `/opt/proxy/Caddyfile`, and deploys the stack.
- **Safe Caddyfile Editor:** Edits `/opt/proxy/Caddyfile`, validates with `caddy validate`, reloads with zero downtime, and **automatically rolls back** to `Caddyfile.bak` if validation fails.
- **Telegram Alerts:** Background monitor calling `telegram-notifier` (`POST /notify`, `service: "server"`) on high RAM, high Disk, or unexpected container stops (ignores intentional stops from the UI, supports cooldown & recovery messages).

---

## Local Development

```bash
npm install
npm run dev
```

- Frontend (Vite): `http://localhost:5173` (proxies `/api/*` to port `3000`)
- Backend (Express): `http://localhost:3000`
- Run unit tests: `npm test`
- Production build: `npm run build && npm start`

---

## VPS Deployment Checklist

### 1. Create a Tailscale Account & Install on Your Devices
- [ ] Create a free personal account at [tailscale.com](https://tailscale.com).
- [ ] **Windows PC:** Install Tailscale (`winget install Tailscale.Tailscale`) and sign in.
- [ ] **Phone *(optional)*:** Install the Tailscale app (iOS/Android) and sign in.

### 2. Install & Configure Tailscale on the Netcup VPS (Debian 13)
- [ ] SSH into the VPS and install Tailscale:
  ```bash
  curl -fsSL https://tailscale.com/install.sh | sh
  sudo tailscale up
  ```
- [ ] Open the auth URL printed in the terminal to link the VPS to your Tailnet.
- [ ] Note your VPS Tailscale IPv4 (`100.x.y.z`):
  ```bash
  tailscale ip -4
  ```
- [ ] In the **Tailscale Admin Console** (`https://login.tailscale.com/admin/machines`):
  - Click `...` on the VPS → **Disable key expiry**.
  - *(Optional)* Enable **MagicDNS** under **DNS**.
- [ ] Verify connectivity from your PC: `ping <vps-tailscale-ip>`.
- [ ] *(Optional — Netcup SCP Firewall)* For direct WireGuard tunnels, add an inbound rule in Netcup SCP `Webserver Inbound` (above `Drop UDP`): `EINGEHEND | UDP | Accept | Port 41641`.

### 3. Deploy `/opt/server-monitoring` on the VPS
- [ ] Push this repository to `main` on GitHub so `.github/workflows/docker-publish.yml` publishes `ghcr.io/tobox-xd/server-monitoring:latest`.
- [ ] On the VPS, create `/opt/server-monitoring` and copy `docker-compose.yml` + `.env`:
  ```bash
  sudo mkdir -p /opt/server-monitoring/data
  cd /opt/server-monitoring
  ```
- [ ] Create `/opt/server-monitoring/.env` from `.env.example` and set `TAILSCALE_IP=<your-100.x.y.z>` (and `NOTIFIER_API_KEY` if configured in `/opt/telegram-notifier/.env`).
- [ ] Start the container:
  ```bash
  docker compose pull
  docker compose up -d
  ```
- [ ] Open `http://<vps-tailscale-ip>:3000` in your browser while connected to Tailscale.
- [ ] *(Optional HTTPS over Tailscale)* Run `sudo tailscale serve --bg http://<vps-tailscale-ip>:3000` to access via `https://<vps-name>.<tailnet>.ts.net`.
- [ ] In the **Alerts** tab, click **Send Test Alert** to verify Telegram notifications.
