# Deploying Apollo Social MCP (HTTP) on `orion`

Target host: **orion** (Fedora 45, Node v26, npm 11, systemd, user `venus`, home `/home/venus`).

## 1. Copy and unpack the tarball on `orion`

```bash
# From your box / local machine:
scp /workspace/apollo/apollo-phase3.tar.gz venus@orion:/tmp/apollo-phase3.tar.gz

# On orion:
sudo mkdir -p /opt/apollo-mcp
sudo chown venus:venus /opt/apollo-mcp
tar -xzf /tmp/apollo-phase3.tar.gz -C /opt/apollo-mcp
rm /tmp/apollo-phase3.tar.gz
```

## 2. Install runtime dependencies & verify build

```bash
cd /opt/apollo-mcp
npm ci --omit=dev
# (Optional: if you want to run tests/typecheck on orion, use `npm ci && npm run build && npm test`.)
```

## 3. Create the environment file (secrets)

Create `/home/venus/.config/apollo-mcp/env` (mode `0600`, owned by `venus:venus`):

```bash
mkdir -p /home/venus/.config/apollo-mcp
chmod 700 /home/venus/.config/apollo-mcp
cat > /home/venus/.config/apollo-mcp/env <<'EOF'
APOLLO_SESSION_TOKEN=<REPLACE_WITH_APOLLO_SESSION_TOKEN>
APOLLO_MCP_HOST=0.0.0.0
APOLLO_MCP_PORT=8765
APOLLO_MCP_PATH=/mcp
# Optional: set a strong random bearer token to require Authorization: Bearer <token> on /mcp
# Generate with: openssl rand -hex 32
APOLLO_MCP_AUTH_TOKEN=<REPLACE_OR_REMOVE_FOR_TAILNET_ONLY>
# Optional: uncomment to expose only the 10 read-only tools
# APOLLO_READ_ONLY=1
EOF
chmod 600 /home/venus/.config/apollo-mcp/env
```

*(If you prefer `/etc/apollo-mcp.env`, update `EnvironmentFile=` in `apollo-mcp.service` accordingly and set `chmod 640` + `chown root:venus`.)*

## 4. Install and start the systemd service

```bash
sudo cp /opt/apollo-mcp/deploy/apollo-mcp.service /etc/systemd/system/apollo-mcp.service
sudo systemctl daemon-reload
sudo systemctl enable --now apollo-mcp.service
sudo systemctl status apollo-mcp.service
journalctl -u apollo-mcp.service -n 30 --no-pager
```

*(Note on Fedora SELinux: if `systemctl start` hits a permission denied reading `/home/venus/.config/apollo-mcp/env`, either move the env file to `/etc/apollo-mcp.env` or run `restorecon -Rv /opt/apollo-mcp /home/venus/.config/apollo-mcp`.)*

## 5. Firewall / Tailscale note

Ensure port `8765/tcp` is reachable over the Tailscale interface (`tailscale0`) if `firewalld` is active on Fedora:

```bash
sudo firewall-cmd --zone=trusted --add-interface=tailscale0 --permanent
sudo firewall-cmd --reload
```

## 6. Verify over Tailscale

```bash
# Health check
curl -s http://orion:8765/health

# MCP initialize
curl -i -s -X POST http://orion:8765/mcp \
  -H "Authorization: Bearer <APOLLO_MCP_AUTH_TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"verify","version":"1.0"}}}'
```
