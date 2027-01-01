# docker-packaging Specification

## Purpose

Package Daysplice as a minimal, non-root, multi-arch Docker image with explicit container-mode networking, ActivityWatch host-gateway compatibility, end-to-end container verification, and a modular multi-registry GitHub Actions publishing pipeline.

## Requirements

### Requirement: Explicit container-mode bind and ActivityWatch host-gateway support
Daysplice SHALL keep native host defaults strictly loopback-only (`127.0.0.1`, `localhost`, `::1`). When `DAYSPLICE_CONTAINER_MODE=true` is set, Daysplice SHALL permit wildcard bind addresses (`0.0.0.0`, `::`) and container host-gateway ActivityWatch aliases (`host.docker.internal`, `host.containers.internal`), while keeping HTTP `Host` and `Origin` header validation strictly loopback-only and sending `Host: 127.0.0.1:<port>` to container host-gateway upstreams.

#### Scenario: Native defaults reject wildcard bind and gateway URLs while container mode permits them safely
- **WHEN** `resolveServerConfig` or `daysplice serve` runs without `DAYSPLICE_CONTAINER_MODE=true` with host `0.0.0.0` or ActivityWatch URL `http://host.docker.internal:5600`, versus when `DAYSPLICE_CONTAINER_MODE=true` is set
- **THEN** native mode rejects both `0.0.0.0` and `http://host.docker.internal:5600`, container mode accepts `0.0.0.0` / `::` and `http://host.docker.internal:5600` / `http://host.containers.internal:5600` while rejecting arbitrary non-loopback hosts, Fastify still rejects non-loopback `Host` and `Origin` headers with `403`, `daysplice status` probes wildcard binds over loopback, and the ActivityWatch adapter sends `Host: 127.0.0.1:<port>` over container host-gateway connections

### Requirement: Minimal reproducible multi-arch Docker image and end-to-end verification
The repository SHALL provide `.dockerignore`, a digest-pinned multi-stage `Dockerfile` running as non-root UID/GID `10001` without `npm`, `yarn`, `corepack`, `apk add`, or runtime `node_modules` (preserving owner-only `/data`, system CA roots at `/etc/ssl/certs/ca-certificates.crt`, Node 26 built-in ICU IANA timezones, OCI labels, and a `/api/v1/health` `HEALTHCHECK`), `compose.yaml`, `scripts/build-bundle.mjs`, and `scripts/verify-docker.mjs`.

#### Scenario: Building and verifying the Docker image end-to-end
- **WHEN** `npm run build:docker` builds the image and `npm run verify:docker` runs the container against a synthetic ActivityWatch server requiring a loopback `Host` header
- **THEN** the image runs as non-root UID `10001` without `npm`/`yarn`/`corepack`, `/api/v1/health` and the Web UI (`/`, `/demo`, `/design`, `/settings`, `/assets/*`) succeed over `-p 127.0.0.1:<port>:43110` while non-loopback `Host` headers return `403`, ActivityWatch discovery and timeline reads succeed over `host.docker.internal`, authenticated UI SQLite edits persist across `docker restart`, `docker exec ... daysplice status --json` exits `0`, both stdio MCP (`docker exec -i ... daysplice mcp serve`) and Streamable HTTP MCP (`POST /mcp`) return scoped redacted data and support UI-approved write proposals + Undo, and `docker stop` exits `0`

### Requirement: Modular multi-registry Docker publishing pipeline with consistent tagging
The repository SHALL provide `.github/workflows/publish-docker.yml` (independent of binary and npm workflows, supporting `workflow_call`) with SHA-pinned actions, minimal job permissions, PR verification without pushing, `v*` tag-vs-`package.json` validation, multi-arch (`linux/amd64`, `linux/arm64`) publishing to GHCR and Docker Hub, and consistent semver/`latest`/`nightly` tags.

#### Scenario: Reviewing Docker CI/CD tagging, registries, and security gates
- **WHEN** `.github/workflows/publish-docker.yml` runs on a pull request, a push to `main`, a stable `vX.Y.Z` tag, or a prerelease `vX.Y.Z-rc.1` tag
- **THEN** pull requests build and run `npm run verify:docker` without pushing, `main` pushes `nightly` and `sha-<short>` without touching `latest`, stable `vX.Y.Z` validates exact match with `package.json` and pushes `X.Y.Z`, `X.Y`, and `latest`, prerelease `vX.Y.Z-rc.1` pushes `X.Y.Z-rc.1` without touching `latest`, `ghcr.io/devmarkpro/daysplice` pushes automatically and `docker.io/devmarkpro/daysplice` pushes when `DOCKERHUB_TOKEN` is configured, and every action uses a pinned 40-char commit SHA
