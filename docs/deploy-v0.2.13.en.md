# Install and upgrade · v0.2.13

[Back to README](../README.en.md)

## Deployment: follow these steps in order

Run every `pnpm` command from the repository root. Use a separate directory for a new deployment; use the upgrade procedure below for an existing installation.

### 1. Check prerequisites and obtain the code

| Dependency | Requirement | Check |
| --- | --- | --- |
| Git | Access to this repository | `git --version` |
| Node.js / npm | Node.js ≥22.13; a supported LTS is recommended | `node --version`, `npm --version` |
| pnpm | Pin to 11.21.0 from `packageManager` | `pnpm --version` |
| Docker | Accessible Linux engine for execution tasks; frozen images are verified for linux/amd64 | `docker version`, `docker info` |
| Image store | Frozen OCI index IDs require a containerd image store | `docker info --format '{{json .DriverStatus}}'` |

If Node.js or Docker is missing, use the host's package manager and official installation instructions: [Node.js](https://nodejs.org/en/download), [Docker](https://docs.docker.com/get-started/get-docker/). Installation privileges, WSL/virtualization and host restarts are prerequisites; report a specific blocker instead of skipping the check and claiming success. If pnpm is missing or differs from the pinned version:

```sh
npm install --global pnpm@11.21.0
```

```sh
git clone --branch v0.2.13 --single-branch https://github.com/suncityldp/zx-bench.git
cd zx-bench
git rev-parse HEAD
pnpm --version
```

Start Docker before checking it. Docker Desktop on Windows must use Linux containers. For `IMAGE_STORE_IDENTITY`, use a compatible containerd store as explained in the [Docker documentation](https://docs.docker.com/desktop/features/containerd/). Switching stores hides images and containers in the inactive store; the preparation tool never changes this global setting. Do not delete images, disable frozen-ID checks or rewrite the bank to hide an installation error.

If the CLI is installed but the engine is stopped, start the installed service and poll `docker version` until the Server is available. Skip this when it is already healthy. For the usual Windows installation path:

```powershell
Start-Process -FilePath "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe" -WindowStyle Hidden
```

Locate the installed application first if its path differs. For a Linux systemd installation use `sudo systemctl start docker`; for macOS Docker Desktop use `open -g -a Docker`. Report missing privileges, virtualization prerequisites or a required reboot instead of proceeding with an unavailable execution environment.

### 2. Install, configure, initialize and build

```sh
pnpm install --frozen-lockfile
pnpm setup:env
pnpm --filter server prisma:generate
pnpm db:push
pnpm build
```

`setup:env` creates `apps/server/.env` with port 3001, loopback binding, the SQLite URL and a random encryption key. It never prints the key or overwrites an existing file. The default database is **`apps/data/zxbench.db`**, because `DATABASE_URL` is resolved relative to `apps/server/prisma`. Initialization preserves an existing database. Keep `.env` and the database private, and preserve the encryption key after model settings have been saved.

Success means every command exits with code 0 and the Prisma client, database tables and frontend/backend `dist` outputs exist. Stop at a failing step, fix the original error and retry; do not serve an old build.

For a custom port, use `pnpm setup:env --port 31001` when creating the file, or edit `PORT` in an existing configuration. Set `BASE_URL` for the online checks: `$env:BASE_URL='http://127.0.0.1:31001'` in PowerShell or `export BASE_URL=http://127.0.0.1:31001` in a POSIX shell.

### 3. Start the service and wait for health

Foreground command:

```sh
pnpm --filter server start
```

This is a long-running process. Agents can start it in the background and proceed to step 4, retaining its PID and logs. Do not start a duplicate of a healthy service running the same version.

Windows PowerShell:

```powershell
$deploymentRoot = (Get-Location).Path
New-Item -ItemType Directory -Path logs -Force | Out-Null
$serverProcess = Start-Process -FilePath (Get-Command node).Source -ArgumentList 'dist/index.js' -WorkingDirectory (Join-Path $deploymentRoot 'apps/server') -RedirectStandardOutput (Join-Path $deploymentRoot 'logs/server.out.log') -RedirectStandardError (Join-Path $deploymentRoot 'logs/server.err.log') -WindowStyle Hidden -PassThru
$serverProcess.Id | Set-Content logs/server.pid
```

macOS / Linux shell:

```sh
mkdir -p logs
(cd apps/server && exec node dist/index.js) >logs/server.out.log 2>logs/server.err.log &
echo $! > logs/server.pid
```

Poll `GET http://127.0.0.1:3001/api/health` for up to 60 seconds. Require HTTP 200, `status: "ok"` and `version: "0.2.12"`. Use `curl.exe -fsS http://127.0.0.1:3001/api/health` on Windows, or `curl -fsS` elsewhere. On failure, inspect `logs/server.err.log` and `logs/server.out.log`. Identify the owner of a conflicting port before stopping anything; do not kill another deployment or user process. The backend serves the built frontend; no separate Vite process is needed.

### 4. Sync and verify the released bank

Keep the backend running and execute these commands in another terminal or in the agent session after background startup:

```sh
pnpm bank:sync
pnpm bank:check
```

Require exit code 0 and **zero failures, missing/invalid definitions and hash mismatches**. The default import upserts release definitions and preserves unrelated questions, historical runs and answers. Do not use `--reset` for deployment. `Released benchmark database incomplete` means this step remains incomplete; code or JSON updates do not synchronize SQLite automatically.

### 5. Prepare only missing images

For all released questions:

```sh
pnpm runtime:prepare --check
pnpm runtime:prepare
pnpm runtime:check
```

The first command is a read-only plan. The second skips ready images, pulls public Python/Node/GCC images by frozen digest, verifies them before restoring the required tags, and downloads custom images as separate release assets. Archives are hashed and size-checked before `docker load`; actual image IDs are verified afterward. Verified archives are cached in `tmp/runtime`. **No complete image bundle, historical-tag search or private Harbor account is required.**

If the frozen image content is already local and only its tag is missing or points elsewhere, the plan shows `[retag]` and restores the tag without a registry request or archive download.

Archive downloads honor `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` and their lowercase forms. Docker pulls use the engine's own proxy settings. The tool does not print proxy URLs/credentials or disable TLS verification.

For a smaller evaluation, prepare its actual scope. Selection flags can be repeated:

```sh
pnpm runtime:prepare --dimension cli_deep_tasks --check
pnpm runtime:prepare --dimension cli_deep_tasks
pnpm runtime:prepare --scenario CLI-CN-002-DOCKER
pnpm runtime:prepare --image python:3.12-alpine
```

Repeat `runtime:prepare --check` with the same selection and require every entry to be `[skip] ... ready`. A full-bank `runtime:check` can still report missing images outside that scope. The separate Python archive is about 18 MiB; GCC is about 474 MiB and Java about 281 MiB, needed only for their corresponding tasks.

For offline installation, place the selected custom-image release assets in one directory and use `pnpm runtime:prepare --cache-dir /path/to/archives`. Public Python/Node/GCC images are not duplicated in the release: prepare their frozen digests on a connected machine and export the needed images with `runtime:export`. On the offline host verify the supplied SHA-256, then run `docker image load --input /path/to/python.tar` and repeat for the other needed public images. Preparation then skips ready public images and reuses the custom archives. A cache directory alone does not disable online pulls of missing public images.

```sh
# Connected machine, after verifying the frozen ID:
pnpm runtime:export --image python:3.12-alpine --output /path/to/transfer/python.tar
```

Do not edit the manifest or checksum values. See the [runtime manifest](../docker/execution-images/runtime.json) for images, sizes, IDs and URLs, and [Docker troubleshooting](docker-deployment-troubleshooting.md) for recovery.

These commands cover **explicit** question-bank image dependencies. Language runtimes embedded in graders, network dependencies and filesystem mounts still need verification for the actual tasks; preparation is not proof that every language test has run. Explicit image contracts are checked before new generation; missing or mismatched IDs pause evaluation before a model request. Existing environment-error results are not automatically rescored.

### 6. Verify deployment

```sh
pnpm deploy:check
```

Require exit code 0, `ready: true`, the correct version, `frontend: "ready"` and zero bank missing/hash mismatches. The checker reads health/version APIs, the homepage and JavaScript assets, and the online bank. It makes no writes or model requests (`modelRequests: 0`). Execution image readiness is established separately by step 5 for the intended scope.

Open <http://127.0.0.1:3001>. When handing off deployment, report the actual commit, service URL/PID, bank verification, image scope and unresolved dependencies. A running process alone is not completion. Add model settings afterward according to the user's choice; connectivity tests, Judge preflight and evaluation invoke models and are outside deployment acceptance.

## Upgrade an existing installation

1. Pause evaluations and stop this deployment's service. Back up the SQLite file from the actual `DATABASE_URL`, remaining WAL/SHM files and `apps/server/.env`. Do not stop unrelated services.
2. In a clean checkout run `git pull --ff-only`, then repeat step 2. Preserve local changes instead of using `git reset --hard`; `setup:env` preserves configuration and keys.
3. Restart, verify the new health version, and run `bank:sync`, `bank:check`, `runtime:prepare` for the intended scope, and `deploy:check`.

Updating code, the bank or images does not rescore saved answers or replace the frozen pack of an existing run. [Historical regrading](release-v0.2.10.md) · [Saved programming-answer recovery](docker-deployment-troubleshooting.md#saved-answer-replay)
