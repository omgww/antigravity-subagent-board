param(
    [switch]$Junction
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$GeminiConfig = Join-Path $env:USERPROFILE '.gemini\config'
$PluginsDir = Join-Path $GeminiConfig 'plugins'
$TargetDir = Join-Path $PluginsDir 'antigravity-subagent-board'
$PersonasDir = Join-Path $GeminiConfig 'subagent-board-personas'

New-Item -ItemType Directory -Force -Path $PluginsDir | Out-Null
New-Item -ItemType Directory -Force -Path $PersonasDir | Out-Null

if ($Junction) {
    if (Test-Path $TargetDir) {
        $item = Get-Item $TargetDir -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            $item.Delete()
        } else {
            Remove-Item -Path $TargetDir -Recurse -Force
        }
    }
    New-Item -ItemType Junction -Path $TargetDir -Target $RepoRoot | Out-Null
    Write-Output "Mounted (junction): $TargetDir -> $RepoRoot"
} else {
    # Overwrite files in-place when updating so a running sidecar's CWD lock on Windows
    # does not block directory replacement.
    if (Test-Path $TargetDir) {
        $item = Get-Item $TargetDir -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            $item.Delete()
        }
    }
    New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
    foreach ($stale in @(
        'assets\personas',
        'assets\starter-personas',
        'assets\preview.png',
        'sidecars\board\tests',
        '.github',
        '.gitignore',
        '.gitattributes'
    )) {
        $stalePath = Join-Path $TargetDir $stale
        if (Test-Path $stalePath) {
            Remove-Item -Path $stalePath -Recurse -Force
        }
    }
    $skipRoot = @('.git', '.github', '.gitignore', '.gitattributes')
    Get-ChildItem -Path $RepoRoot -Force | Where-Object { $skipRoot -notcontains $_.Name } | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination $TargetDir -Recurse -Force
    }
    foreach ($postClean in @('assets\preview.png', 'sidecars\board\tests')) {
        $cleanPath = Join-Path $TargetDir $postClean
        if (Test-Path $cleanPath) {
            Remove-Item -Path $cleanPath -Recurse -Force
        }
    }
    # Windows Antigravity host sidecar runner can fail on bare "node" command;
    # bind the installed copy's sidecar.json to the resolved node.exe path if available.
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeCmd -and $nodeCmd.Source) {
        $installedSidecar = Join-Path $TargetDir 'sidecars\board\sidecar.json'
        $sc = Get-Content -Path $installedSidecar -Raw -Encoding UTF8 | ConvertFrom-Json
        $sc.command = $nodeCmd.Source
        $jsonOut = $sc | ConvertTo-Json -Depth 10
        [System.IO.File]::WriteAllText($installedSidecar, $jsonOut + "`n", [System.Text.UTF8Encoding]::new($false))
    }
    Write-Output "Installed (copy): $TargetDir"
}

Write-Output "Custom personas folder: $PersonasDir"
Write-Output "Next: open Antigravity Customizations to verify 'Subagent Board' (antigravity-subagent-board) is enabled."
