[CmdletBinding()]
param(
  [int]$Port = 3000,
  [int]$DockerTimeoutSeconds = 180,
  [int]$ContainerTimeoutSeconds = 60,
  [int]$NextTimeoutSeconds = 180,
  [switch]$SkipLatexWorker,
  [switch]$OpenBrowser,
  [switch]$PauseOnError
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$LogDir = Join-Path $RepoRoot "logs\windows"
if (-not (Test-Path -LiteralPath $LogDir)) {
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}

$DateStamp = Get-Date -Format "yyyyMMdd"
$StartupLog = Join-Path $LogDir "startup-$DateStamp.log"
$NextStdoutLog = Join-Path $LogDir "nextjs-dev-$Port.stdout.log"
$NextStderrLog = Join-Path $LogDir "nextjs-dev-$Port.stderr.log"
$PidFile = Join-Path $LogDir "nextjs-dev-$Port.pid.json"
$EnvLocalPath = Join-Path $RepoRoot ".env.local"

function Write-StartupLog {
  param(
    [string]$Level,
    [string]$Message
  )
  $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
  $line = "[$ts] [$Level] $Message"
  Add-Content -LiteralPath $StartupLog -Value $line -Encoding UTF8
  if ($Level -eq "ERROR") {
    Write-Host $line -ForegroundColor Red
  } elseif ($Level -eq "WARN") {
    Write-Host $line -ForegroundColor Yellow
  } else {
    Write-Host $line
  }
}

function Add-ToolDirectoriesToPath {
  $candidateDirs = @(
    "C:\Program Files\Docker\Docker\resources\bin",
    "C:\Program Files\nodejs",
    (Join-Path $env:APPDATA "npm")
  )
  foreach ($dir in $candidateDirs) {
    if ((Test-Path -LiteralPath $dir) -and ($env:Path -notlike "*$dir*")) {
      $env:Path = "$dir;$env:Path"
    }
  }
}

function Invoke-NativeQuiet {
  param(
    [string]$FilePath,
    [string[]]$Arguments
  )
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $output = & $FilePath @Arguments 2>&1
    $code = $LASTEXITCODE
    return [pscustomobject]@{
      ExitCode = $code
      Output   = ($output | Out-String).Trim()
    }
  } finally {
    $ErrorActionPreference = $prevPref
  }
}

function Get-EnvMetadata {
  param([string]$Path)
  $meta = @{
    Exists                = $false
    HasSupabaseUrl        = $false
    HasDsaRunnerUrl       = $false
    DsaRunnerHealthUrl    = "http://127.0.0.1:8090/health"
    HasDsaRunnerSecret    = $false
    HasLatexWorkerUrl     = $false
    LatexWorkerHealthUrl  = "http://127.0.0.1:8080/health"
    HasLatexSecret        = $false
  }

  if (-not (Test-Path -LiteralPath $Path)) {
    return $meta
  }

  $meta.Exists = $true
  $lines = Get-Content -LiteralPath $Path -ErrorAction SilentlyContinue
  foreach ($rawLine in $lines) {
    $line = $rawLine.Trim()
    if (-not $line -or $line.StartsWith("#")) { continue }
    $idx = $line.IndexOf("=")
    if ($idx -lt 1) { continue }

    $key = $line.Substring(0, $idx).Trim()
    $val = ($line.Substring($idx + 1).Split("#")[0]).Trim().Trim('"').Trim("'")

    if ($key -eq "NEXT_PUBLIC_SUPABASE_URL" -and $val.Length -gt 0) {
      $meta.HasSupabaseUrl = $true
    } elseif ($key -eq "DSA_RUNNER_WORKER_URL" -and $val.Length -gt 0) {
      $meta.HasDsaRunnerUrl = $true
      try {
        $uri = [System.Uri]$val
        $meta.DsaRunnerHealthUrl = ($uri.GetLeftPart([System.UriPartial]::Authority).TrimEnd("/") + "/health")
      } catch {
        $meta.DsaRunnerHealthUrl = ($val.TrimEnd("/") + "/health")
      }
    } elseif ($key -eq "DSA_RUNNER_SECRET" -and $val.Length -ge 16) {
      $meta.HasDsaRunnerSecret = $true
    } elseif ($key -eq "LATEX_COMPILER_WORKER_URL" -and $val.Length -gt 0) {
      $meta.HasLatexWorkerUrl = $true
      try {
        $luri = [System.Uri]$val
        $meta.LatexWorkerHealthUrl = ($luri.GetLeftPart([System.UriPartial]::Authority).TrimEnd("/") + "/health")
      } catch {
        $meta.LatexWorkerHealthUrl = ($val.TrimEnd("/") + "/health")
      }
    } elseif ($key -eq "LATEX_COMPILER_SECRET" -and $val.Length -ge 16) {
      $meta.HasLatexSecret = $true
    }
  }
  return $meta
}

function Test-LocalHttpHealth {
  param(
    [string]$Url,
    [int]$TimeoutSec = 5
  )
  try {
    $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec $TimeoutSec -ErrorAction Stop
    return ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400)
  } catch {
    return $false
  }
}

function Test-NextServerReady {
  param(
    [int]$TargetPort,
    [int]$TimeoutSec = 8
  )
  $candidates = @(
    "http://localhost:$TargetPort",
    "http://127.0.0.1:$TargetPort",
    "http://[::1]:$TargetPort"
  )
  foreach ($base in $candidates) {
    if (Test-LocalHttpHealth -Url "$base/login" -TimeoutSec $TimeoutSec) {
      return $base
    }
  }
  return $null
}

function Open-CareerOsBrowser {
  param([int]$TargetPort)
  $url = "http://localhost:$TargetPort"
  Write-StartupLog -Level "INFO" -Message "Opening CareerOS in default browser: $url"
  Start-Process $url | Out-Null
}

function Fail-Startup {
  param([string]$Message)
  Write-StartupLog -Level "ERROR" -Message $Message
  if ($PauseOnError) {
    Read-Host "Startup failed. Review the error above and press Enter to close" | Out-Null
  }
  exit 1
}

function Get-ListeningPortInfo {
  param([int]$TargetPort)
  $conns = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue
  if (-not $conns) {
    return $null
  }
  $conn = $conns | Select-Object -First 1
  $owningPid = [int]$conn.OwningProcess
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $owningPid" -ErrorAction SilentlyContinue
  $cmdLine = ""
  $procName = "unknown"
  if ($proc) {
    $cmdLine = [string]$proc.CommandLine
    $procName = [string]$proc.Name
  }
  return [pscustomobject]@{
    Pid         = $owningPid
    ProcessName = $procName
    CommandLine = $cmdLine
  }
}

function Test-IsCareerOsProcess {
  param(
    [int]$ProcessId,
    [string]$CommandLine,
    [string]$RootPath,
    [string]$PidFilePath
  )
  if ($CommandLine -and ($CommandLine -like "*$RootPath*")) {
    return $true
  }
  if (Test-Path -LiteralPath $PidFilePath) {
    try {
      $saved = Get-Content -LiteralPath $PidFilePath -Raw | ConvertFrom-Json
      if ($saved.listeningPid -eq $ProcessId -or $saved.pid -eq $ProcessId) {
        return $true
      }
    } catch {
      # Ignore corrupt PID cache
    }
  }
  return $false
}

$mutexName = "Local\CareerOS_Startup_$Port"
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($false, $mutexName, [ref]$createdNew)
$hasLock = $false

try {
  try {
    $hasLock = $mutex.WaitOne(0)
  } catch [System.Threading.AbandonedMutexException] {
    $hasLock = $true
  }

  if (-not $hasLock) {
    Write-StartupLog -Level "WARN" -Message "Another CareerOS startup instance for port $Port is already running. Exiting without duplicate launch."
    exit 0
  }

  Add-ToolDirectoriesToPath
  Set-Location -LiteralPath $RepoRoot
  Write-StartupLog -Level "INFO" -Message "=== Starting CareerOS startup sequence (Repo=$RepoRoot, Port=$Port) ==="

  $envMeta = Get-EnvMetadata -Path $EnvLocalPath
  if (-not $envMeta.Exists) {
    Fail-Startup -Message "Missing .env.local at $EnvLocalPath. Aborting without modifying environment files."
  }
  Write-StartupLog -Level "INFO" -Message (".env.local validated (supabase={0}, dsaUrl={1}, dsaSecretReady={2}, latexUrl={3}, latexSecretReady={4})" -f $envMeta.HasSupabaseUrl, $envMeta.HasDsaRunnerUrl, $envMeta.HasDsaRunnerSecret, $envMeta.HasLatexWorkerUrl, $envMeta.HasLatexSecret)

  if (-not $envMeta.HasDsaRunnerSecret) {
    Fail-Startup -Message "DSA_RUNNER_SECRET in .env.local is missing or under 16 chars. Cannot start careeros-dsa-runner."
  }

  # 1. Verify Docker CLI and start Docker Desktop if Docker Engine is not ready
  $dockerCmd = Get-Command "docker.exe" -ErrorAction SilentlyContinue
  if (-not $dockerCmd) {
    $dockerCmd = Get-Command "docker" -ErrorAction SilentlyContinue
  }
  if (-not $dockerCmd) {
    Fail-Startup -Message "Docker CLI not found in PATH or C:\Program Files\Docker\Docker\resources\bin."
  }

  $dockerCheck = Invoke-NativeQuiet -FilePath $dockerCmd.Source -Arguments @("info", "--format", "{{.ServerVersion}}")
  if ($dockerCheck.ExitCode -ne 0) {
    $dockerDesktopExe = "C:\Program Files\Docker\Docker\Docker Desktop.exe"
    $runningDesktop = Get-Process -Name "Docker Desktop" -ErrorAction SilentlyContinue
    if (-not $runningDesktop) {
      if (-not (Test-Path -LiteralPath $dockerDesktopExe)) {
        Fail-Startup -Message "Docker Engine is stopped and Docker Desktop executable was not found at $dockerDesktopExe."
      }
      Write-StartupLog -Level "INFO" -Message "Launching Docker Desktop..."
      Start-Process -FilePath $dockerDesktopExe | Out-Null
    } else {
      Write-StartupLog -Level "INFO" -Message "Docker Desktop process detected; waiting for Docker Engine..."
    }

    $deadline = (Get-Date).AddSeconds($DockerTimeoutSeconds)
    $ready = $false
    $lastLog = Get-Date
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Seconds 3
      $probe = Invoke-NativeQuiet -FilePath $dockerCmd.Source -Arguments @("info", "--format", "{{.ServerVersion}}")
      if ($probe.ExitCode -eq 0) {
        $ready = $true
        Write-StartupLog -Level "INFO" -Message "Docker Engine ready (version=$($probe.Output))."
        break
      }
      if (((Get-Date) - $lastLog).TotalSeconds -ge 15) {
        $remaining = [int][Math]::Max(0, ($deadline - (Get-Date)).TotalSeconds)
        Write-StartupLog -Level "INFO" -Message "Still waiting for Docker Engine... (${remaining}s remaining)"
        $lastLog = Get-Date
      }
    }

    if (-not $ready) {
      Fail-Startup -Message "Timed out after ${DockerTimeoutSeconds}s waiting for Docker Engine to become ready."
    }
  } else {
    Write-StartupLog -Level "INFO" -Message "Docker Engine already ready (version=$($dockerCheck.Output))."
  }

  # 2. Start CareerOS DSA Runner via root compose.yaml
  Write-StartupLog -Level "INFO" -Message "Starting CareerOS DSA Runner Docker Compose services..."
  $dsaComposeRes = Invoke-NativeQuiet -FilePath $dockerCmd.Source -Arguments @(
    "compose", "--env-file", $EnvLocalPath, "-f", (Join-Path $RepoRoot "compose.yaml"), "up", "-d"
  )
  if ($dsaComposeRes.ExitCode -ne 0) {
    Fail-Startup -Message "Failed to start DSA Runner Docker Compose services: $($dsaComposeRes.Output)"
  }
  Write-StartupLog -Level "INFO" -Message "DSA Runner compose command succeeded."

  # Optionally ensure LaTeX worker is up when configured in .env.local
  if (-not $SkipLatexWorker -and $envMeta.HasLatexSecret -and $envMeta.HasLatexWorkerUrl) {
    $latexCompose = Join-Path $RepoRoot "docker\latex-worker\docker-compose.yml"
    if (Test-Path -LiteralPath $latexCompose) {
      Write-StartupLog -Level "INFO" -Message "Ensuring CareerOS LaTeX Worker Compose services are running..."
      $latexRes = Invoke-NativeQuiet -FilePath $dockerCmd.Source -Arguments @(
        "compose", "--env-file", $EnvLocalPath, "-f", $latexCompose, "--profile", "local-gateway", "up", "-d"
      )
      if ($latexRes.ExitCode -ne 0) {
        Write-StartupLog -Level "WARN" -Message "LaTeX Worker compose reported non-zero exit: $($latexRes.Output)"
      } else {
        Write-StartupLog -Level "INFO" -Message "LaTeX Worker compose command succeeded."
      }
    }
  }

  # 3. Verify careeros-dsa-runner and gateway running state + HTTP /health
  $containerDeadline = (Get-Date).AddSeconds($ContainerTimeoutSeconds)
  $runnerHealthy = $false
  while ((Get-Date) -lt $containerDeadline) {
    $runnerState = Invoke-NativeQuiet -FilePath $dockerCmd.Source -Arguments @(
      "inspect", "-f", "{{.State.Running}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}", "careeros-dsa-runner"
    )
    $gwState = Invoke-NativeQuiet -FilePath $dockerCmd.Source -Arguments @(
      "inspect", "-f", "{{.State.Running}}", "careeros-dsa-runner-gateway"
    )

    $runnerOk = ($runnerState.ExitCode -eq 0 -and ($runnerState.Output -eq "true|healthy" -or $runnerState.Output -eq "true|none"))
    $gwOk = ($gwState.ExitCode -eq 0 -and $gwState.Output -eq "true")

    if ($runnerOk -and $gwOk -and (Test-LocalHttpHealth -Url $envMeta.DsaRunnerHealthUrl -TimeoutSec 4)) {
      $runnerHealthy = $true
      break
    }
    Start-Sleep -Seconds 2
  }

  if (-not $runnerHealthy) {
    Fail-Startup -Message "careeros-dsa-runner failed container or HTTP health verification ($($envMeta.DsaRunnerHealthUrl)) within ${ContainerTimeoutSeconds}s."
  }
  Write-StartupLog -Level "INFO" -Message "DSA Runner healthy and reachable at $($envMeta.DsaRunnerHealthUrl)."

  if (-not $SkipLatexWorker -and $envMeta.HasLatexSecret -and $envMeta.HasLatexWorkerUrl) {
    if (Test-LocalHttpHealth -Url $envMeta.LatexWorkerHealthUrl -TimeoutSec 3) {
      Write-StartupLog -Level "INFO" -Message "LaTeX Worker healthy and reachable at $($envMeta.LatexWorkerHealthUrl)."
    } else {
      Write-StartupLog -Level "WARN" -Message "LaTeX Worker did not respond at $($envMeta.LatexWorkerHealthUrl); ATS compilation may be unavailable until ready."
    }
  }

  # 4. Check port occupancy before starting Next.js dev server
  $existingListener = Get-ListeningPortInfo -TargetPort $Port
  if ($existingListener) {
    $isCareerOs = Test-IsCareerOsProcess -ProcessId $existingListener.Pid -CommandLine $existingListener.CommandLine -RootPath $RepoRoot -PidFilePath $PidFile
    if ($isCareerOs) {
      $liveBaseUrl = Test-NextServerReady -TargetPort $Port -TimeoutSec 10
      if ($liveBaseUrl) {
        Write-StartupLog -Level "INFO" -Message "CareerOS Next.js dev server already running on port $Port (PID $($existingListener.Pid), reachable at $liveBaseUrl). Skipping duplicate launch."
        if ($OpenBrowser) {
          Open-CareerOsBrowser -TargetPort $Port
        }
        exit 0
      } else {
        Write-StartupLog -Level "WARN" -Message "Stale CareerOS process PID $($existingListener.Pid) holds port $Port without responding. Restarting cleanly..."
        $stopScript = Join-Path $PSScriptRoot "stop-careeros.ps1"
        if (Test-Path -LiteralPath $stopScript) {
          Invoke-NativeQuiet -FilePath "powershell.exe" -Arguments @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $stopScript, "-Port", "$Port") | Out-Null
          Start-Sleep -Seconds 2
        }
        $afterClean = Get-ListeningPortInfo -TargetPort $Port
        if ($afterClean) {
          Fail-Startup -Message "CareerOS process PID $($afterClean.Pid) still holds port $Port after stop attempt."
        }
      }
    } else {
      Fail-Startup -Message "PORT CONFLICT: Port $Port is already occupied by PID $($existingListener.Pid) ($($existingListener.ProcessName)). Free port $Port or run with -Port <otherPort>."
    }
  }

  # 5. Launch Next.js dev server using npm run dev (detached)
  $npmCmd = Get-Command "npm.cmd" -ErrorAction SilentlyContinue
  if (-not $npmCmd) {
    Fail-Startup -Message "npm.cmd not found in PATH or C:\Program Files\nodejs."
  }

  $npmArgs = @("run", "dev")
  if ($Port -ne 3000) {
    $npmArgs = @("run", "dev", "--", "--port", "$Port", "--hostname", "127.0.0.1")
  }

  Write-StartupLog -Level "INFO" -Message "Starting Next.js dev server (npm $($npmArgs -join ' ')) on port $Port..."
  $proc = Start-Process `
    -FilePath $npmCmd.Source `
    -ArgumentList $npmArgs `
    -WorkingDirectory $RepoRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput $NextStdoutLog `
    -RedirectStandardError $NextStderrLog `
    -PassThru

  $pidPayload = [ordered]@{
    pid              = $proc.Id
    listeningPid     = $null
    port             = $Port
    workingDirectory = $RepoRoot
    startedAt        = (Get-Date).ToString("o")
  }
  $pidPayload | ConvertTo-Json | Set-Content -LiteralPath $PidFile -Encoding UTF8

  # 6. Wait for Next.js HTTP readiness
  $nextDeadline = (Get-Date).AddSeconds($NextTimeoutSeconds)
  $readyBaseUrl = $null
  while ((Get-Date) -lt $nextDeadline) {
    if ($proc.HasExited) {
      $stderrTail = ""
      if (Test-Path -LiteralPath $NextStderrLog) {
        $stderrTail = (Get-Content -LiteralPath $NextStderrLog -Tail 10 -ErrorAction SilentlyContinue) -join " | "
      }
      Remove-Item -LiteralPath $PidFile -ErrorAction SilentlyContinue
      Fail-Startup -Message "Next.js dev process (PID $($proc.Id)) exited unexpectedly with code $($proc.ExitCode). Stderr tail: $stderrTail"
    }

    $readyBaseUrl = Test-NextServerReady -TargetPort $Port -TimeoutSec 8
    if ($readyBaseUrl) {
      break
    }
    Start-Sleep -Seconds 2
  }

  if (-not $readyBaseUrl) {
    Fail-Startup -Message "Timed out after ${NextTimeoutSeconds}s waiting for CareerOS Next.js on http://localhost:$Port/login."
  }

  $listenerAfter = Get-ListeningPortInfo -TargetPort $Port
  if ($listenerAfter) {
    $pidPayload.listeningPid = $listenerAfter.Pid
    $pidPayload | ConvertTo-Json | Set-Content -LiteralPath $PidFile -Encoding UTF8
  }

  $listenerDisplay = if ($listenerAfter) { $listenerAfter.Pid } else { $proc.Id }
  Write-StartupLog -Level "INFO" -Message "CareerOS Next.js dev server is ready at $readyBaseUrl (Launcher PID=$($proc.Id), Listener PID=$listenerDisplay)."
  if ($OpenBrowser) {
    Open-CareerOsBrowser -TargetPort $Port
  }
  exit 0
}
catch {
  Fail-Startup -Message "Unhandled startup exception: $($_.Exception.Message)"
}
finally {
  if ($hasLock) {
    try { $mutex.ReleaseMutex() } catch { }
  }
  if ($mutex) {
    try { $mutex.Dispose() } catch { }
  }
}
