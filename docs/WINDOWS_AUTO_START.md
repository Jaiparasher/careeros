# CareerOS Windows Automatic Startup Guide

This guide explains how CareerOS automatically starts Docker Desktop, the isolated `careeros-dsa-runner` (and `careeros-latex-worker` when configured), and the Next.js development server (`npm run dev`) at Windows user logon without exposing `.env.local` secrets or leaving duplicate servers running.

## 1. How Automatic Startup Works

1. **Docker Desktop & Compose Services**
   - `careeros-dsa-runner` and `careeros-dsa-runner-gateway` in [`compose.yaml`](../compose.yaml) / [`docker/dsa-runner-worker/docker-compose.yml`](../docker/dsa-runner-worker/docker-compose.yml) already define `restart: unless-stopped`.
   - [`docker/latex-worker/docker-compose.yml`](../docker/latex-worker/docker-compose.yml) also defines `restart: unless-stopped`.
   - At logon, [`scripts/windows/start-careeros.ps1`](../scripts/windows/start-careeros.ps1) checks `docker info`, launches Docker Desktop if the engine is not yet running, waits up to `-DockerTimeoutSeconds` (default `180s`), and starts CareerOS containers with `.env.local`.
   - Before starting Next.js, the script verifies both `careeros-dsa-runner` and `careeros-dsa-runner-gateway` are running and `http://127.0.0.1:8090/health` responds `ok`.
2. **Next.js Dev Server (`npm run dev`)**
   - Checks `.env.local` exists (never modifies keys or writes secrets to logs).
   - Inspects the target local port (default `3000`). If CareerOS is already running there, exits cleanly without spawning a duplicate instance; if another application owns the port, reports a port conflict and exits with an error.
   - Launches `npm run dev` in the background, stores PID metadata in `logs/windows/nextjs-dev-<Port>.pid.json`, and waits up to `-NextTimeoutSeconds` (default `90s`) for `http://127.0.0.1:<Port>/login` to respond.
3. **Windows Task Scheduler**
   - [`scripts/windows/register-task-scheduler.ps1`](../scripts/windows/register-task-scheduler.ps1) registers task `CareerOS-AutoStart` triggered at user logon with a `20s` delay, `Limited` (non-admin) privileges, battery-friendly settings, `IgnoreNew` single-instance enforcement, and `2` automatic retries (`1` minute apart) on failure.

## 2. Enable or Disable Automatic Startup

Enable (run once in PowerShell from the CareerOS folder):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\register-task-scheduler.ps1
```

Disable without deleting:

```powershell
Disable-ScheduledTask -TaskName "CareerOS-AutoStart"
```

Re-enable:

```powershell
Enable-ScheduledTask -TaskName "CareerOS-AutoStart"
```

Remove completely:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\register-task-scheduler.ps1 -Unregister
```

> **Note on Docker Desktop logon setting:** Ensure Docker Desktop **Settings → General → Start Docker Desktop when you sign in to your computer** is enabled (or let `start-careeros.ps1` launch `C:\Program Files\Docker\Docker\Docker Desktop.exe` automatically when needed).

## 3. Desktop Shortcut & Manual Start / Stop

Double-click **CareerOS** on your Windows Desktop (`C:\Users\Dhruv\Desktop\CareerOS.lnk`) to ensure Docker Desktop, `careeros-dsa-runner`, and the Next.js dev server are running and immediately open `http://localhost:3000` in your default browser.

Recreate the Desktop shortcut at any time from PowerShell:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\create-desktop-shortcut.ps1
```

Start manually (default port `3000`, add `-OpenBrowser` to launch the browser tab):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\start-careeros.ps1 -OpenBrowser
```

Stop ONLY the automation-started Next.js server (leaves Docker running):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\stop-careeros.ps1
```

Stop Next.js AND CareerOS Docker Compose containers (without touching unrelated containers or deleting Docker volumes):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\stop-careeros.ps1 -StopDocker
```

## 4. Inspecting Logs

All logs and runtime PID state live in `logs/windows/` (ignored by Git via [`.gitignore`](../.gitignore)):

- Startup transcript: `logs/windows/startup-YYYYMMDD.log`
- Next.js stdout: `logs/windows/nextjs-dev-<Port>.stdout.log`
- Next.js stderr: `logs/windows/nextjs-dev-<Port>.stderr.log`
- Tracked PID metadata: `logs/windows/nextjs-dev-<Port>.pid.json`

Read the latest startup log in PowerShell:

```powershell
Get-Content .\logs\windows\startup-*.log -Tail 40
```

## 5. Changing the Port

Pass `-Port` to manual commands or when registering the scheduled task:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\start-careeros.ps1 -Port 3001
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\stop-careeros.ps1 -Port 3001
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\register-task-scheduler.ps1 -Port 3001
```

## 6. Troubleshooting Docker Startup Failures

- **Docker Desktop fails to initialize within 180s:** Increase timeout with `-DockerTimeoutSeconds 300`, check WSL2 health (`wsl --status`), or open Docker Desktop once manually to inspect prompts/updates.
- **DSA Runner fails health verification:** Check `.env.local` defines `DSA_RUNNER_SECRET` (at least 16 characters) and run `docker compose --env-file .env.local -f compose.yaml logs --tail 50`.
- **Port conflict (`PORT CONFLICT` error):** Another process occupies port `3000`. Identify it with `Get-NetTCPConnection -LocalPort 3000 -State Listen` or launch CareerOS on another port (`-Port 3001`).
