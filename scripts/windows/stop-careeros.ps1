[CmdletBinding()]
param(
  [int]$Port = 3000,
  [switch]$StopDocker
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
$PidFile = Join-Path $LogDir "nextjs-dev-$Port.pid.json"
$EnvLocalPath = Join-Path $RepoRoot ".env.local"

function Write-StopLog {
  param(
    [string]$Level,
    [string]$Message
  )
  $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
  $line = "[$ts] [$Level] [STOP] $Message"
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

function Stop-ProcessTreeSafely {
  param(
    [int]$RootPid,
    [string]$RepoRootPath
  )
  $allProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
  $rootProc = $allProcs | Where-Object { [int]$_.ProcessId -eq $RootPid } | Select-Object -First 1
  if (-not $rootProc) {
    return $false
  }

  $childrenByParent = @{}
  foreach ($p in $allProcs) {
    $ppid = [int]$p.ParentProcessId
    if (-not $childrenByParent.ContainsKey($ppid)) {
      $childrenByParent[$ppid] = New-Object System.Collections.Generic.List[object]
    }
    $childrenByParent[$ppid].Add($p)
  }

  $orderedIds = New-Object System.Collections.Generic.List[int]
  $matchesCareerOs = $false
  $stack = New-Object System.Collections.Generic.Stack[int]
  $stack.Push($RootPid)
  $visited = New-Object System.Collections.Generic.HashSet[int]

  while ($stack.Count -gt 0) {
    $currId = $stack.Pop()
    if (-not $visited.Add($currId)) { continue }
    $currObj = $allProcs | Where-Object { [int]$_.ProcessId -eq $currId } | Select-Object -First 1
    if ($currObj -and $currObj.CommandLine -and ($currObj.CommandLine -like "*$RepoRootPath*")) {
      $matchesCareerOs = $true
    }
    $orderedIds.Add($currId)
    if ($childrenByParent.ContainsKey($currId)) {
      foreach ($child in $childrenByParent[$currId]) {
        $stack.Push([int]$child.ProcessId)
      }
    }
  }

  # Guard against recycled OS PIDs: require at least one process in tree to reference CareerOS repo
  if (-not $matchesCareerOs) {
    Write-StopLog -Level "WARN" -Message "PID $RootPid tree did not match CareerOS repo path ($RepoRootPath); skipping kill to avoid touching unrelated processes."
    return $false
  }

  for ($i = $orderedIds.Count - 1; $i -ge 0; $i--) {
    $targetId = $orderedIds[$i]
    Stop-Process -Id $targetId -Force -ErrorAction SilentlyContinue
  }
  return $true
}

Add-ToolDirectoriesToPath
Set-Location -LiteralPath $RepoRoot
Write-StopLog -Level "INFO" -Message "=== Stopping CareerOS automation services (Port=$Port, StopDocker=$($StopDocker.IsPresent)) ==="

# 1. Stop Next.js dev server started by automation
if (Test-Path -LiteralPath $PidFile) {
  try {
    $pidData = Get-Content -LiteralPath $PidFile -Raw | ConvertFrom-Json
    $stoppedAny = $false

    if ($pidData.pid) {
      if (Stop-ProcessTreeSafely -RootPid ([int]$pidData.pid) -RepoRootPath $RepoRoot) {
        $stoppedAny = $true
        Write-StopLog -Level "INFO" -Message "Stopped CareerOS Next.js launcher tree (PID=$($pidData.pid), Port=$Port)."
      }
    }

    if ($pidData.listeningPid) {
      $stillAlive = Get-Process -Id ([int]$pidData.listeningPid) -ErrorAction SilentlyContinue
      if ($stillAlive) {
        if (Stop-ProcessTreeSafely -RootPid ([int]$pidData.listeningPid) -RepoRootPath $RepoRoot) {
          $stoppedAny = $true
          Write-StopLog -Level "INFO" -Message "Stopped CareerOS Next.js listener process (PID=$($pidData.listeningPid), Port=$Port)."
        }
      }
    }

    if (-not $stoppedAny) {
      Write-StopLog -Level "INFO" -Message "Recorded Next.js PIDs in $PidFile were already stopped."
    }
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
  } catch {
    Write-StopLog -Level "WARN" -Message "Failed reading PID file ${PidFile}: $($_.Exception.Message)"
  }
} else {
  Write-StopLog -Level "INFO" -Message "No automation PID file found at $PidFile. Leaving any manually started servers untouched."
}

# 2. Optionally stop ONLY CareerOS Docker Compose services (preserving volumes & unrelated containers)
if ($StopDocker) {
  $dockerCmd = Get-Command "docker.exe" -ErrorAction SilentlyContinue
  if (-not $dockerCmd) {
    $dockerCmd = Get-Command "docker" -ErrorAction SilentlyContinue
  }
  if (-not $dockerCmd) {
    Write-StopLog -Level "ERROR" -Message "Docker CLI not found; cannot stop CareerOS containers."
    exit 1
  }

  $envArgs = @()
  if (Test-Path -LiteralPath $EnvLocalPath) {
    $envArgs = @("--env-file", $EnvLocalPath)
  }

  Write-StopLog -Level "INFO" -Message "Stopping CareerOS DSA Runner Compose containers (volumes & unrelated containers untouched)..."
  $dsaStopArgs = @("compose") + $envArgs + @("-f", (Join-Path $RepoRoot "compose.yaml"), "stop")
  $dsaStop = Invoke-NativeQuiet -FilePath $dockerCmd.Source -Arguments $dsaStopArgs
  if ($dsaStop.ExitCode -ne 0) {
    Write-StopLog -Level "ERROR" -Message "Failed to stop DSA Runner Compose containers: $($dsaStop.Output)"
    exit 1
  }
  Write-StopLog -Level "INFO" -Message "Stopped CareerOS DSA Runner containers."

  $latexCompose = Join-Path $RepoRoot "docker\latex-worker\docker-compose.yml"
  $latexRunning = Invoke-NativeQuiet -FilePath $dockerCmd.Source -Arguments @(
    "ps", "-q", "--filter", "name=^careeros-latex-worker"
  )
  if ($latexRunning.ExitCode -eq 0 -and $latexRunning.Output -and (Test-Path -LiteralPath $latexCompose)) {
    Write-StopLog -Level "INFO" -Message "Stopping CareerOS LaTeX Worker Compose containers..."
    $latexStopArgs = @("compose") + $envArgs + @("-f", $latexCompose, "--profile", "local-gateway", "stop")
    $latexStop = Invoke-NativeQuiet -FilePath $dockerCmd.Source -Arguments $latexStopArgs
    if ($latexStop.ExitCode -ne 0) {
      Write-StopLog -Level "WARN" -Message "LaTeX Worker compose stop returned non-zero: $($latexStop.Output)"
    } else {
      Write-StopLog -Level "INFO" -Message "Stopped CareerOS LaTeX Worker containers."
    }
  }
}

Write-StopLog -Level "INFO" -Message "CareerOS stop sequence finished cleanly."
exit 0
