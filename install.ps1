# Starling installer for Windows: the PowerShell counterpart of install.sh. Idempotent, never prompts.
#
#   .\install.ps1                 check tools, build patched hcom, write runtime\, link the CLI and the skill,
#                                 then run the smoke check and doctor
#   .\install.ps1 -HcomBin PATH   use an existing patched hcom.exe instead of building one
#   .\install.ps1 -RebuildHcom    rebuild hcom-swarm\ from the pinned commit + the current patch
#   .\install.ps1 -NoLink         skip the %USERPROFILE%\.local\bin\starling shims
#   .\install.ps1 -NoSkill        skip the per-user starling-swarm skill links
#   .\install.ps1 -NoVerify       skip the smoke check
#
# Needs: Node >= 22.13, git >= 2.38, and Claude Code or Codex. Building hcom needs Rust (cargo) and the
# "Desktop development with C++" Build Tools for Visual Studio.
param([string]$HcomBin = '', [switch]$RebuildHcom, [switch]$NoLink, [switch]$NoSkill, [switch]$NoVerify)
$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
function Ok($m) { Write-Host "  ok   $m" -ForegroundColor Green }
function Warn($m) { Write-Host "  warn $m" -ForegroundColor Yellow }
function Die($m) { Write-Host "  fail $m" -ForegroundColor Red; exit 1 }
function Have($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }

Write-Host "Starling install in $Root"

# 1. Tools
if (-not (Have node)) { Die 'Node.js not found. Install Node >= 22.13 (https://nodejs.org).' }
& node -e "process.exit(process.getBuiltinModule?.('node:sqlite')?.DatabaseSync ? 0 : 1)"
if ($LASTEXITCODE -ne 0) { Die "Node $(node -v) has no built-in node:sqlite; Starling needs Node >= 22.13." }
Ok "node $(node -v)"
if (-not (Have git)) { Die 'git not found.' }
Ok (git --version)
if (-not (Have claude)) { Warn 'Claude Code not found (npm i -g @anthropic-ai/claude-code)' } else { Ok 'Claude Code found' }
if (-not (Have codex)) { Warn 'Codex not found (npm i -g @openai/codex)' } else { Ok 'Codex found' }
if (-not (Have claude) -and -not (Have codex)) { Die 'Install at least one harness (Claude Code or Codex) and log in to it first.' }

# 2. hcom, pinned and patched exactly as install.sh does it
$release = Get-Content (Join-Path $Root 'install\hcom-release.sh') -Raw
$HcomRepo = [regex]::Match($release, 'HCOM_REPO="([^"]+)"').Groups[1].Value
$HcomCommit = [regex]::Match($release, 'HCOM_COMMIT="([0-9a-f]{40})"').Groups[1].Value
$Patch = Join-Path $Root 'install\hcom-starling.patch'
$Src = Join-Path $Root 'hcom-swarm'
$Built = Join-Path $Src 'target\release\hcom.exe'
if ($HcomBin) {
  if (-not (Test-Path $HcomBin)) { Die "-HcomBin $HcomBin does not exist" }
  Warn "using your hcom at $HcomBin; Starling is tested with hcom $HcomCommit + install\hcom-starling.patch"
} elseif ((Test-Path $Built) -and -not $RebuildHcom) {
  $HcomBin = $Built
  Ok "hcom already built: $Built"
} else {
  if (-not (Have cargo)) { Die 'Building hcom needs Rust: https://rustup.rs (or pass -HcomBin PATH).' }
  # LF line endings, or the patch does not apply.
  if (-not (Test-Path (Join-Path $Src '.git'))) { git clone --quiet -c core.autocrlf=false $HcomRepo $Src }
  git -C $Src config core.autocrlf false
  git -C $Src -c advice.detachedHead=false checkout --quiet --force $HcomCommit
  git -C $Src apply $Patch
  if ($LASTEXITCODE -ne 0) { Die "install\hcom-starling.patch does not apply to $Src; move that folder aside and rerun." }
  Write-Host '  building hcom (cargo build --release, about 5 minutes the first time)'
  cargo build --release --locked --quiet --manifest-path (Join-Path $Src 'Cargo.toml')
  if ($LASTEXITCODE -ne 0) { Die 'cargo build failed. It needs Build Tools for Visual Studio with the C++ workload.' }
  $HcomBin = $Built
  Ok "built $Built"
}

# 3. runtime\: Windows has no unprivileged symlinks, so hcom is copied and the other tools stay on the PATH.
$Bin = Join-Path $Root 'runtime\bin'
New-Item -ItemType Directory -Force $Bin, (Join-Path $Root 'runtime\hcom-state') | Out-Null
Copy-Item $HcomBin (Join-Path $Bin 'hcom.exe') -Force
Ok "runtime\bin\hcom.exe"

# 4. Per-user links
$cli = (Join-Path $Root 'starling') -replace '\\', '/'
if (-not $NoLink) {
  $userBin = Join-Path $env:USERPROFILE '.local\bin'
  New-Item -ItemType Directory -Force $userBin | Out-Null
  [IO.File]::WriteAllText((Join-Path $userBin 'starling.cmd'), "@echo off`r`nnode `"$cli`" %*`r`n")
  [IO.File]::WriteAllText((Join-Path $userBin 'starling'), "#!/bin/sh`nexec node `"$cli`" `"`$@`"`n")
  Ok "wrote $userBin\starling.cmd and starling (for Git Bash)"
  # A desktop shortcut that opens the board's "New swarm" page: a folder, a goal, one button, no command line.
  $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Starling.lnk'
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
  $shortcut.TargetPath = (Get-Command node).Source
  $shortcut.Arguments = "`"$cli`" new"
  $shortcut.WorkingDirectory = $Root
  $shortcut.WindowStyle = 7
  $shortcut.Description = 'Starling: start a swarm'
  $shortcut.Save()
  Ok "wrote $lnk"
  if (-not (($env:PATH -split ';') -contains $userBin)) { Warn "add $userBin to your PATH to run starling from any directory" }
}
if (-not $NoSkill) {
  $skill = Join-Path $Root '.agents\skills\starling-swarm'
  foreach ($dest in @((Join-Path $env:USERPROFILE '.claude\skills\starling-swarm'), (Join-Path $env:USERPROFILE '.agents\skills\starling-swarm'))) {
    if (Test-Path $dest) { Warn "leaving existing entry at $dest"; continue }
    New-Item -ItemType Directory -Force (Split-Path $dest) | Out-Null
    New-Item -ItemType Junction -Path $dest -Target $skill | Out-Null
    Ok "linked $dest -> $skill"
  }
}

# 5. Prove it
if (-not $NoVerify) {
  & node (Join-Path $Root 'starling') verify --smoke
  if ($LASTEXITCODE -ne 0) { Die 'The smoke check failed (above). Run: starling doctor' }
}
& node (Join-Path $Root 'starling') doctor
Write-Host "`nReady. Next:`n  starling up --goal `"<what finished means>`"`n  starling board`n  starling demo"
