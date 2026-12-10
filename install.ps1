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
$gitVerLine = (git --version) -join ' '
$gitVerMatch = [regex]::Match($gitVerLine, '(\d+\.\d+(?:\.\d+)?)')
if ($gitVerMatch.Success) {
  $gitParts = $gitVerMatch.Groups[1].Value.Split('.') | ForEach-Object { [int]$_ }
  $gitMaj = $gitParts[0]; $gitMin = if ($gitParts.Count -gt 1) { $gitParts[1] } else { 0 }
  if ($gitMaj -lt 2 -or ($gitMaj -eq 2 -and $gitMin -lt 38)) {
    Die "git $($gitVerMatch.Groups[1].Value) is too old; bird worktree merges need >= 2.38 (merge-tree --write-tree)."
  }
}
Ok $gitVerLine
if (-not (Have claude)) { Warn 'Claude Code not found (npm i -g @anthropic-ai/claude-code)' } else { Ok 'Claude Code found' }
if (-not (Have codex)) { Warn 'Codex not found (npm i -g @openai/codex)' } else { Ok 'Codex found' }
if (-not (Have claude) -and -not (Have codex)) { Die 'Install at least one harness (Claude Code or Codex) and log in to it first.' }

# 2. hcom, pinned and patched exactly as install.sh does it
$release = Get-Content (Join-Path $Root 'install\hcom-release.sh') -Raw
$HcomRepo = [regex]::Match($release, 'HCOM_REPO="([^"]+)"').Groups[1].Value
$HcomCommit = [regex]::Match($release, 'HCOM_COMMIT="([0-9a-f]{40})"').Groups[1].Value
if (-not $HcomRepo -or -not $HcomCommit) { Die 'Could not read HCOM_REPO / HCOM_COMMIT from install\hcom-release.sh' }
$Patch = Join-Path $Root 'install\hcom-starling.patch'
$Src = Join-Path $Root 'hcom-swarm'
$Built = Join-Path $Src 'target\release\hcom.exe'
function Test-HcomInstanceName($ExePath) {
  $probeDir = Join-Path ([IO.Path]::GetTempPath()) ("starling-hcom-probe-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force $probeDir | Out-Null
  $prevDir = $env:HCOM_DIR; $prevVerify = $env:HCOM_UPDATE_VERIFY
  try {
    $env:HCOM_DIR = $probeDir; $env:HCOM_UPDATE_VERIFY = '0'
    $help = (& $ExePath claude --help 2>$null) -join "`n"
    return ($LASTEXITCODE -eq 0 -and $help -match '--instance-name')
  } catch {
    return $false
  } finally {
    if ($null -eq $prevDir) { Remove-Item Env:HCOM_DIR -ErrorAction SilentlyContinue } else { $env:HCOM_DIR = $prevDir }
    if ($null -eq $prevVerify) { Remove-Item Env:HCOM_UPDATE_VERIFY -ErrorAction SilentlyContinue } else { $env:HCOM_UPDATE_VERIFY = $prevVerify }
    Remove-Item -LiteralPath $probeDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
if ($HcomBin) {
  if (-not (Test-Path $HcomBin)) { Die "-HcomBin $HcomBin does not exist" }
  Warn "using your hcom at $HcomBin; Starling is tested with hcom $HcomCommit + install\hcom-starling.patch"
  if (-not (Test-HcomInstanceName $HcomBin)) { Warn 'this hcom lacks --instance-name; spawn --name needs install\hcom-starling.patch' }
} elseif ((Test-Path $Built) -and -not $RebuildHcom) {
  $HcomBin = $Built
  Ok "hcom already built: $Built"
  if (-not (Test-HcomInstanceName $HcomBin)) { Warn 'this hcom was built from an older install\hcom-starling.patch; rerun .\install.ps1 -RebuildHcom' }
} else {
  if (-not (Have cargo)) { Die 'Building hcom needs Rust: https://rustup.rs (or pass -HcomBin PATH).' }
  & cargo --version *> $null
  if ($LASTEXITCODE -ne 0) { Die "cargo is present but cannot run (check 'rustup default stable' or pass -HcomBin PATH)." }
  # LF line endings, or the patch does not apply; normalize CRLF from core.autocrlf=true Starling clones too.
  if (-not (Test-Path (Join-Path $Src '.git'))) {
    git clone --quiet -c core.autocrlf=false $HcomRepo $Src
    if ($LASTEXITCODE -ne 0) { Die "git clone $HcomRepo failed." }
  }
  git -C $Src config core.autocrlf false
  if ($LASTEXITCODE -ne 0) { Die "git config core.autocrlf failed in $Src." }
  git -C $Src -c advice.detachedHead=false checkout --quiet --force $HcomCommit
  if ($LASTEXITCODE -ne 0) { Die "git checkout $HcomCommit failed in $Src." }
  $lfPatch = Join-Path ([IO.Path]::GetTempPath()) ("starling-hcom-" + [Guid]::NewGuid().ToString('N') + '.patch')
  try {
    [IO.File]::WriteAllText($lfPatch, ((Get-Content $Patch -Raw) -replace "`r`n", "`n"))
    git -C $Src apply --check $lfPatch *> $null
    if ($LASTEXITCODE -eq 0) {
      git -C $Src apply $lfPatch
      if ($LASTEXITCODE -ne 0) { Die "install\hcom-starling.patch could not be applied to $Src." }
    } else {
      git -C $Src apply --reverse --check $lfPatch *> $null
      if ($LASTEXITCODE -eq 0) { Ok 'Starling patch already applied to hcom' }
      else { Die "install\hcom-starling.patch does not apply to $Src; move that folder aside and rerun." }
    }
  } finally {
    Remove-Item -LiteralPath $lfPatch -Force -ErrorAction SilentlyContinue
  }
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
function Install-Shim($Path, $Content) {
  $existing = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
  if ($null -ne $existing) {
    $raw = if (-not $existing.PSIsContainer) { try { [IO.File]::ReadAllText($Path) } catch { '' } } else { '' }
    if ($raw -like "*`"$cli`"*") { Ok "already linked: $Path"; return }
    Warn "leaving existing entry at $Path"
    return
  }
  [IO.File]::WriteAllText($Path, $Content)
  Ok "wrote $Path"
}
if (-not $NoLink) {
  $userBin = Join-Path $env:USERPROFILE '.local\bin'
  New-Item -ItemType Directory -Force $userBin | Out-Null
  Install-Shim (Join-Path $userBin 'starling.cmd') "@echo off`r`nnode `"$cli`" %*`r`n"
  Install-Shim (Join-Path $userBin 'starling') "#!/bin/sh`nexec node `"$cli`" `"`$@`"`n"
  # A desktop shortcut that opens the board's "New swarm" page: a folder, a goal, one button, no command line.
  try {
    $desktop = [Environment]::GetFolderPath('Desktop')
    if ($desktop) {
      $nodeExe = (Get-Command node).Source
      if ($nodeExe -notmatch '\.exe$') { $nodeExe = (& node -p 'process.execPath') }
      $lnk = Join-Path $desktop 'Starling.lnk'
      $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
      $shortcut.TargetPath = $nodeExe
      $shortcut.Arguments = "`"$cli`" new"
      $shortcut.WorkingDirectory = $Root
      $shortcut.WindowStyle = 7
      $shortcut.Description = 'Starling: start a swarm'
      $shortcut.Save()
      Ok "wrote $lnk"
    }
  } catch {
    Warn "could not write Desktop shortcut: $_"
  }
  $normUserBin = $userBin.TrimEnd('\', '/').ToLowerInvariant()
  $pathEntries = ($env:PATH -split ';') | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\', '/').ToLowerInvariant() }
  if (-not ($pathEntries -contains $normUserBin)) { Warn "add $userBin to your PATH to run starling from any directory" }
}
if (-not $NoSkill) {
  $skill = Join-Path $Root '.agents\skills\starling-swarm'
  $claudeDir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $env:USERPROFILE '.claude' }
  $codexDir = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
  foreach ($dest in @((Join-Path $claudeDir 'skills\starling-swarm'), (Join-Path $codexDir 'skills\starling-swarm'), (Join-Path $env:USERPROFILE '.agents\skills\starling-swarm'))) {
    $item = Get-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue
    if ($null -ne $item) {
      $target = if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { ($item.Target -join '') } else { '' }
      if ($target -and ($target.TrimEnd('\', '/') -ieq $skill.TrimEnd('\', '/'))) {
        Ok "already linked: $dest -> $skill"
      } else {
        Warn "leaving existing entry at $dest"
      }
      continue
    }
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
if ($LASTEXITCODE -ne 0) {
  Warn 'Installed. Fix the problem(s) above before up/spawn. starling demo works now.'
}
Write-Host "`nReady. Next:`n  starling up --goal `"<what finished means>`"`n  starling board`n  starling demo"
