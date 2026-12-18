[CmdletBinding()]
param(
  [string]$ShortcutName = "CareerOS.lnk",
  [int]$Port = 3000
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$StartScript = Join-Path $RepoRoot "scripts\windows\start-careeros.ps1"
$IconPath = Join-Path $RepoRoot "src\app\favicon.ico"
$DesktopDir = [Environment]::GetFolderPath("Desktop")

if (-not (Test-Path -LiteralPath $DesktopDir)) {
  throw "Desktop directory not found: $DesktopDir"
}

if (-not (Test-Path -LiteralPath $StartScript)) {
  throw "Startup script not found: $StartScript"
}

if (-not $ShortcutName.EndsWith(".lnk")) {
  $ShortcutName = "$ShortcutName.lnk"
}

$ShortcutPath = Join-Path $DesktopDir $ShortcutName

$wshShell = New-Object -ComObject WScript.Shell
$shortcut = $wshShell.CreateShortcut($ShortcutPath)
$shortcut.TargetPath = "powershell.exe"
$shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$StartScript`" -Port $Port -OpenBrowser -PauseOnError"
$shortcut.WorkingDirectory = $RepoRoot
$shortcut.WindowStyle = 1
$shortcut.Description = "Start CareerOS (Docker + Next.js) and open in browser"
if (Test-Path -LiteralPath $IconPath) {
  $shortcut.IconLocation = "$IconPath,0"
}
$shortcut.Save()

Write-Host "Created Desktop shortcut: $ShortcutPath"
