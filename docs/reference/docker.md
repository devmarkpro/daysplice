# Running Daysplice with Docker

Run Daysplice in one lightweight multi-arch container (`linux/amd64` and `linux/arm64`, ~62 MB compressed) with the Web UI, REST API, `node:sqlite` storage, CLI, and both **Streamable HTTP** (`/mcp`) and **stdio** (`docker exec -i`) MCP servers ready out of the box.

## Quick start

### macOS and Windows (Docker Desktop, OrbStack, Colima, Podman)

```sh
docker run -d --name daysplice \
  -p 127.0.0.1:43110:43110 \
  --add-host=host.docker.internal:host-gateway \
  -v daysplice-data:/data \
  -e TZ=Europe/Amsterdam \
  --restart unless-stopped \
  devmarkpro/daysplice:nightly
```

Then open [http://127.0.0.1:43110](http://127.0.0.1:43110) for your local ActivityWatch timeline, or [http://127.0.0.1:43110/demo](http://127.0.0.1:43110/demo) to try the synthetic demo with zero ActivityWatch setup.

You can also pull the exact same image from GitHub Container Registry:

```sh
ghcr.io/devmarkpro/daysplice:nightly
```

`nightly` follows `main`.
There is no stable release yet, so `latest` does not exist until the first `vX.Y.Z` tag publishes it.
See [image tags](#image-tags-and-publishing-pipeline).

### Linux

ActivityWatch on Linux binds to `127.0.0.1:5600` on the host by default. Use host networking so the container can reach ActivityWatch on loopback directly:

```sh
docker run -d --name daysplice \
  --network=host \
  -v daysplice-data:/data \
  -e TZ=Europe/Amsterdam \
  -e DAYSPLICE_HOST=127.0.0.1 \
  -e DAYSPLICE_AW_URL=http://127.0.0.1:5600 \
  --restart unless-stopped \
  devmarkpro/daysplice:nightly
```

(If you only want the `/demo` workspace or your ActivityWatch server listens on the Docker bridge gateway, the macOS/Windows command works on Linux too.)

### Docker Compose

A hardened [compose.yaml](../../compose.yaml) (read-only root filesystem, dropped Linux capabilities, loopback-only port publish, named `/data` volume) is included at the repository root:

```sh
TZ=Europe/Amsterdam docker compose up -d
```

## Check status

```sh
docker exec daysplice daysplice status
```

Docker's built-in `HEALTHCHECK` probes `/api/v1/health` inside the container, so the container reports healthy even before ActivityWatch starts or while you explore `/demo`.

## Connect MCP clients (stdio and Streamable HTTP)

Daysplice supports both **Streamable HTTP** (`http://127.0.0.1:43110/mcp`) and **stdio** (`docker exec -i daysplice daysplice mcp serve`) so any MCP client works without installing Node.js or `daysplice` on your host.

### 1. Create a scoped MCP token

Provision an owner-only (`0600`) read-only token inside the container's `/data` volume and restart the container so Fastify loads the registered SHA-256 hash:

```sh
docker exec daysplice daysplice mcp token create \
  --id claude-read \
  --label "Claude (read-only)" \
  --write-token-file /data/claude.token \
  --register

docker restart daysplice
```

Defaults are strictly read-only with window titles, URLs, notes, and rule patterns redacted. See [MCP reference](mcp.md#available-scopes) to grant additional scopes with `--scopes`.

### 2. Option A: Connect over stdio (`docker exec -i`)

Works with any stdio MCP client (Claude Code, Claude Desktop, Codex, Antigravity, OpenCode, Cursor):

```sh
# Claude Code
claude mcp add --transport stdio daysplice -- \
  docker exec -i daysplice daysplice mcp serve --token-file /data/claude.token

# Codex
codex mcp add daysplice -- \
  docker exec -i daysplice daysplice mcp serve --token-file /data/claude.token
```

JSON client configuration (Claude Desktop, Antigravity, Cursor):

```json
{
  "mcpServers": {
    "daysplice": {
      "command": "docker",
      "args": [
        "exec",
        "-i",
        "daysplice",
        "daysplice",
        "mcp",
        "serve",
        "--token-file",
        "/data/claude.token"
      ]
    }
  }
}
```

OpenCode (`opencode.json`):

```json
{
  "mcp": {
    "daysplice": {
      "type": "local",
      "command": [
        "docker",
        "exec",
        "-i",
        "daysplice",
        "daysplice",
        "mcp",
        "serve",
        "--token-file",
        "/data/claude.token"
      ],
      "enabled": true
    }
  }
}
```

### 3. Option B: Connect over Streamable HTTP (`http://127.0.0.1:43110/mcp`)

Use your MCP client's owner-only (`chmod 600`) configuration file with an environment-variable reference so the Bearer token never appears in command-line arguments or shell history (for zero token expansion on the host, prefer Option A with `--token-file` inside the container).

Load the token into your client session environment (or your OS keychain / secret manager), for example in your local shell before launching the client:

```sh
export DAYSPLICE_MCP_TOKEN="$(docker exec daysplice cat /data/claude.token)"
```

Claude Code (`.mcp.json`, mode `0600`):

```json
{
  "mcpServers": {
    "daysplice": {
      "type": "http",
      "url": "http://127.0.0.1:43110/mcp",
      "headers": {
        "Authorization": "Bearer ${DAYSPLICE_MCP_TOKEN}"
      }
    }
  }
}
```

OpenCode (`opencode.json`, mode `0600`):

```json
{
  "mcp": {
    "daysplice": {
      "type": "remote",
      "url": "http://127.0.0.1:43110/mcp",
      "headers": {
        "Authorization": "Bearer {env:DAYSPLICE_MCP_TOKEN}"
      },
      "enabled": true
    }
  }
}
```

### Optional: Enable UI-approved write proposals

To let an agent queue edit, organization, Work Block, or rule proposals for human approval in the Daysplice UI:

1. Create a token with the required write scopes (for example `read:timeline,write:entries`).
2. Start the container with `-e DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true`.
3. For stdio clients that should stay read-only even when the container enables HTTP proposals, pass `-e DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=false` to `docker exec`.

Agents can never self-approve or directly modify your timeline. Every queued proposal still requires explicit human approval in **Agent approvals** in the Daysplice UI and supports single-step Undo.

## Persistence, permissions, and security

- **Non-root runtime:** The container runs as UID/GID `10001:10001` (`daysplice`) with no `npm`, `yarn`, `corepack`, or `node_modules`.
- **Named volume (recommended):** `-v daysplice-data:/data` preserves `/data` ownership (`10001:10001`) and `0700` permissions automatically.
- **Host bind mount:** If you mount a host directory (`-v ./my-daysplice-data:/data`), make sure it is owned by UID `10001` (`chmod 700` and `chown 10001:10001`), or pass `--user "$(id -u):$(id -g)"` so `config.json` owner-only (`0600`) checks match the running UID.
- **Loopback enforcement:** Always publish with `-p 127.0.0.1:43110:43110` (or set `-e DAYSPLICE_HOST=127.0.0.1` with `--network=host` on Linux). Loopback-only publishing provides network isolation while Fastify's strict loopback `Host` and `Origin` checks guard against DNS rebinding and cross-origin browser requests.
- **ActivityWatch Host compatibility:** When `DAYSPLICE_AW_URL` points to `host.docker.internal` or `host.containers.internal`, Daysplice sends `Host: 127.0.0.1:<port>` so ActivityWatch's loopback DNS-rebinding check accepts container requests without changing ActivityWatch settings.
- **Corporate HTTPS proxies (icon lookups):** Mount your root CA bundle and set `-e NODE_EXTRA_CA_CERTS=/certs/ca.pem` (read-only mount `-v /path/to/ca.pem:/certs/ca.pem:ro`).
- **Bring-your-own AI CLIs:** Third-party AI coding CLIs (`claude`, `codex`, `agy`, `opencode`) are not bundled in the minimal image. Demo AI works offline at `/demo`; for live BYO AI runs, use a native install or SEA binary on your host, or mount a Linux CLI binary and its auth directory into a derived image.

## Image tags and publishing pipeline

Images are built and published automatically by [.github/workflows/publish-docker.yml](../../.github/workflows/publish-docker.yml) for `linux/amd64` and `linux/arm64` with SBOM and SLSA provenance attestations.

| Git event | Published tags | Moves `latest`? |
| --- | --- | --- |
| Push to `main` | `nightly`, `sha-<7-char>` | No |
| Stable release tag `vX.Y.Z` | `latest`, `X.Y.Z`, `X.Y` | Yes |
| Prerelease tag `vX.Y.Z-rc.1` | `X.Y.Z-rc.1` | No |
| Pull request | Build + end-to-end verification only | Not pushed |

Both registries receive the same multi-arch manifest:

- **Docker Hub:** `devmarkpro/daysplice` (published whenever the `DOCKERHUB_TOKEN` repository secret is configured; username defaults to `devmarkpro` and can be overridden with the `DOCKERHUB_USERNAME` repository variable)
- **GitHub Container Registry:** `ghcr.io/devmarkpro/daysplice` (published automatically via `GITHUB_TOKEN`)

### Maintainer setup for Docker Hub publishing

1. Create a Docker Hub Personal Access Token (Read & Write) under the `devmarkpro` account.
2. Add it as a GitHub Actions repository secret named `DOCKERHUB_TOKEN`.
3. (Optional) Set repository variable `DOCKERHUB_USERNAME` if publishing under a different Docker Hub namespace (defaults to `devmarkpro`).

## Building and verifying locally from source

```sh
npm run build:docker
npm run verify:docker
```

Behind a custom npm registry or HTTPS inspection proxy, pass your registry and CA certificate via BuildKit secret mounts (nothing enters the image layers):

```sh
docker build \
  --secret "id=extra_ca_cert,src=${SSL_CERT_FILE}" \
  --build-arg "NPM_CONFIG_REGISTRY=$(npm config get registry)" \
  -t daysplice:local .
npm run verify:docker
```
