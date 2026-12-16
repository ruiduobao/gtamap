param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('verify', 'local', 'preview', 'production', 'list-deployments', 'download-config')]
    [string]$Mode,
    [string]$ReleaseRoot = '',
    [string]$ProjectName = 'gtamap',
    [string]$Branch = '',
    [string]$ProductionBranch = 'main',
    [string]$PreviewBranch = 'community-online-preview',
    [string]$PreviewD1Id = '',
    [string]$ProductionD1Id = '',
    [string]$PreviewD1Name = '',
    [string]$ProductionD1Name = '',
    [string]$D1Binding = 'COMMUNITY_DB',
    [string]$ExistingConfig = '',
    [string]$CompatibilityDate = '',
    [string]$WranglerPath = '',
    [string]$PythonPath = '',
    [string]$PersistTo = '',
    [string]$WorkDir = '',
    [string]$Environment = '',
    [int]$Port = 28788,
    [switch]$StaticOnly,
    [switch]$ApproveProduction,
    [switch]$AllowDirtySource,
    [switch]$AllowPartialBaseline,
    [switch]$RequireBaselineFull,
    [switch]$Json,
    [switch]$DryRun
)

# Cloudflare Pages Direct Upload wrapper:
#   verify            validate release root only (no network)
#   local             generate config, apply local D1 migrations, run wrangler pages dev
#   preview           deploy to preview branch using the preview D1 binding only
#   production        gated production deploy; requires -ApproveProduction
#   list-deployments  read deployment IDs with existing Wrangler auth (no writes)
#   download-config   fetch current project settings into a fresh -WorkDir (no deploy)
#
# This script never writes Cloudflare account/binding settings via API, never
# touches R2, and never reads or prints credentials. Authentication, if needed,
# comes from the operator's existing Wrangler login or authorized environment.
$ErrorActionPreference = 'Stop'
$scriptDir = $PSScriptRoot
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $scriptDir '../..')).Path

function Get-FullPath([string]$value) {
    if ([string]::IsNullOrWhiteSpace($value)) { return '' }
    if ([System.IO.Path]::IsPathRooted($value)) { return [System.IO.Path]::GetFullPath($value) }
    return [System.IO.Path]::GetFullPath((Join-Path (Get-Location).Path $value))
}

function Resolve-Leaf([string]$candidate) {
    if ([string]::IsNullOrWhiteSpace($candidate)) { return '' }
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return (Resolve-Path -LiteralPath $candidate).Path }
    return ''
}

function Resolve-Wrangler {
    if (-not [string]::IsNullOrWhiteSpace($WranglerPath)) {
        $resolved = Resolve-Leaf $WranglerPath
        if (-not $resolved) { throw "Wrangler path not found: $WranglerPath" }
        return $resolved
    }
    if (-not [string]::IsNullOrWhiteSpace($env:GTAMAP_WRANGLER)) {
        $resolved = Resolve-Leaf $env:GTAMAP_WRANGLER
        if ($resolved) { return $resolved }
    }
    $parent = Split-Path -Parent $repoRoot
    $candidates = @()
    if ($env:OS -eq 'Windows_NT') {
        $candidates = @(
            (Join-Path $parent 'toolchain/node_modules/.bin/wrangler.cmd'),
            (Join-Path $parent 'toolchain/node_modules/.bin/wrangler.exe'),
            (Join-Path $parent 'toolchain/node_modules/.bin/wrangler'),
            (Join-Path $repoRoot 'toolchain/node_modules/.bin/wrangler.cmd'),
            (Join-Path $repoRoot 'node_modules/.bin/wrangler.cmd')
        )
    } else {
        $candidates = @(
            (Join-Path $parent 'toolchain/node_modules/.bin/wrangler'),
            (Join-Path $repoRoot 'toolchain/node_modules/.bin/wrangler'),
            (Join-Path $repoRoot 'node_modules/.bin/wrangler')
        )
    }
    foreach ($candidate in $candidates) {
        $resolved = Resolve-Leaf $candidate
        if ($resolved) { return $resolved }
    }
    $cmd = Get-Command wrangler -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    throw 'Wrangler not found. Pass -WranglerPath <path> or reuse the installed toolchain via GTAMAP_WRANGLER.'
}

function Invoke-InDir([string]$exe, [string[]]$argumentList, [string]$dir) {
    Push-Location -LiteralPath $dir
    try {
        & $exe @argumentList
        $code = $LASTEXITCODE
    } finally {
        Pop-Location
    }
    if ($code -ne 0) { throw "Command failed with exit code ${code}: $exe" }
}

$pythonCmd = if ([string]::IsNullOrWhiteSpace($PythonPath)) { 'python' } else { $PythonPath }
$verifyScript = Join-Path $scriptDir 'verify_release.py'
$configScript = Join-Path $scriptDir 'pages_config.py'
$templatePath = Join-Path $scriptDir 'wrangler.pages.template.json'

function Invoke-Python([string[]]$pyArgs, [string]$failureMessage) {
    & $pythonCmd -I @pyArgs
    if ($LASTEXITCODE -ne 0) { throw $failureMessage }
}

function Get-ReleaseInfo([string]$rootDir) {
    $infoPath = Join-Path $rootDir 'release-info.json'
    if (-not (Test-Path -LiteralPath $infoPath -PathType Leaf)) {
        throw "release-info.json not found in $rootDir; build it with build_pages_stage.ps1"
    }
    return (Get-Content -Raw -LiteralPath $infoPath -Encoding UTF8 | ConvertFrom-Json)
}

function Invoke-ReleaseVerify([string]$rootDir, [string[]]$extraFlags) {
    $vArgs = @($verifyScript, '--release-root', $rootDir, '--verify-sha256') + $extraFlags
    Invoke-Python $vArgs 'Release verification failed.'
}

function New-ReleaseConfig([string]$rootDir, [bool]$requireProduction, [bool]$requirePreview, [bool]$localMode) {
    $existing = ''
    if (-not [string]::IsNullOrWhiteSpace($ExistingConfig)) {
        $existing = Get-FullPath $ExistingConfig
        if (-not (Test-Path -LiteralPath $existing -PathType Leaf)) {
            throw "Existing config file not found: $existing"
        }
    }
    $cfgArgs = @(
        $configScript,
        '--template', $templatePath,
        '--output', (Join-Path $rootDir 'wrangler.json'),
        '--project-name', $ProjectName,
        '--d1-binding', $D1Binding
    )
    if ($existing) { $cfgArgs += @('--existing-config', $existing) }
    if ($CompatibilityDate) { $cfgArgs += @('--compatibility-date', $CompatibilityDate) }
    if ($PreviewD1Id) { $cfgArgs += @('--preview-d1-id', $PreviewD1Id) }
    if ($PreviewD1Name) { $cfgArgs += @('--preview-d1-name', $PreviewD1Name) }
    if ($ProductionD1Id) { $cfgArgs += @('--production-d1-id', $ProductionD1Id) }
    if ($ProductionD1Name) { $cfgArgs += @('--production-d1-name', $ProductionD1Name) }
    if ($requireProduction) { $cfgArgs += '--require-production-d1' }
    if ($requirePreview) { $cfgArgs += '--require-preview-d1' }
    if ($localMode) { $cfgArgs += '--local-mode' }
    Invoke-Python $cfgArgs "Wrangler config generation failed for $rootDir"
}

function Get-DeployMetadata([string]$rootDir, [object]$info) {
    $commit = [string]$info.source_commit
    $message = "GTAmap Pages release ${commit}"
    if ([string]::IsNullOrWhiteSpace($commit)) { $message = 'GTAmap Pages release' }
    return @{ Commit = $commit; Message = $message; Dirty = [bool]$info.source_dirty }
}

if ($Mode -eq 'download-config') {
    if ([string]::IsNullOrWhiteSpace($WorkDir)) {
        throw '-Mode download-config requires -WorkDir <fresh empty directory>.'
    }
    $workResolved = Get-FullPath $WorkDir
    if (Test-Path -LiteralPath $workResolved) {
        if (Test-Path -LiteralPath (Join-Path $workResolved 'wrangler.toml')) {
            throw "Refusing to overwrite an existing config in $workResolved; choose a fresh -WorkDir."
        }
    } else {
        $null = New-Item -ItemType Directory -Path $workResolved -Force
    }
    $wranglerExe = Resolve-Wrangler
    Write-Output "Downloading current Pages project settings into: $workResolved"
    Invoke-InDir $wranglerExe @('pages', 'download', 'config', $ProjectName) $workResolved
    Write-Output "Downloaded config: $(Join-Path $workResolved 'wrangler.toml')"
    Write-Output 'Review this file (it may contain non-secret project values) before feeding it via -ExistingConfig. Do not commit it.'
    exit 0
}

if ($Mode -eq 'list-deployments') {
    $wranglerExe = Resolve-Wrangler
    $listArgs = @('pages', 'deployment', 'list', '--project-name', $ProjectName)
    if (-not [string]::IsNullOrWhiteSpace($Environment)) { $listArgs += @('--environment', $Environment) }
    if ($Json) { $listArgs += '--json' }
    $work = if ($WorkDir) { Get-FullPath $WorkDir } else { $repoRoot }
    if (-not (Test-Path -LiteralPath $work -PathType Container)) { throw "WorkDir not found: $work" }
    Invoke-InDir $wranglerExe $listArgs $work
    exit 0
}

if ([string]::IsNullOrWhiteSpace($ReleaseRoot)) {
    throw "-Mode $Mode requires -ReleaseRoot <prepared release directory>."
}
$releaseResolved = (Resolve-Path -LiteralPath (Get-FullPath $ReleaseRoot)).Path
if (-not (Test-Path -LiteralPath $releaseResolved -PathType Container)) {
    throw "Release root not found: $releaseResolved"
}

if ($Mode -eq 'verify') {
    Invoke-ReleaseVerify $releaseResolved @()
    Write-Output "Release verification passed: $releaseResolved"
    exit 0
}

$info = Get-ReleaseInfo $releaseResolved
$functionsIncluded = [bool]$info.functions_included
$baselineIncluded = [bool]$info.baseline_included

if ($StaticOnly -and $functionsIncluded) {
    throw 'Release contains Functions; rebuild the stage without the Functions manifest to use -StaticOnly.'
}

if ($Mode -eq 'local') {
    $verifyFlags = @()
    Invoke-ReleaseVerify $releaseResolved $verifyFlags

    $needD1 = $functionsIncluded -and (-not $StaticOnly)
    if ($needD1 -and [string]::IsNullOrWhiteSpace($PreviewD1Id)) {
        throw '-Mode local with Functions requires -PreviewD1Id <local-only test UUID>. Do not reuse a local test UUID remotely.'
    }
    New-ReleaseConfig $releaseResolved $false $false $true
    if ($PSBoundParameters.ContainsKey('PreviewD1Id') -and $PreviewD1Id -and $ProductionD1Id -and ($PreviewD1Id.ToLowerInvariant() -eq $ProductionD1Id.ToLowerInvariant()) -and (-not $StaticOnly)) {
        throw 'Preview and production D1 IDs must not be the same.'
    }
    if ([string]::IsNullOrWhiteSpace($PersistTo)) {
        $PersistTo = Join-Path (Split-Path -Parent $releaseResolved) 'local-preview-d1-state'
    } else {
        $PersistTo = Get-FullPath $PersistTo
    }
    if (-not (Test-Path -LiteralPath $PersistTo)) {
        $null = New-Item -ItemType Directory -Path $PersistTo -Force
    }
    $wranglerExe = Resolve-Wrangler
    $migrationsDir = Join-Path $releaseResolved 'cloudflare/community/migrations'
    if ($needD1 -and (Test-Path -LiteralPath $migrationsDir -PathType Container) -and @(Get-ChildItem -LiteralPath $migrationsDir -Filter '*.sql' -File).Count -gt 0) {
        Write-Output "Applying local D1 migrations into: $PersistTo"
        Invoke-InDir $wranglerExe @('d1', 'migrations', 'apply', $D1Binding, '--local', '--persist-to', $PersistTo, '--force') $releaseResolved
    }
    $devArgs = @('pages', 'dev', './dist', '--ip', '127.0.0.1', '--port', "$Port", '--persist-to', $PersistTo, '--show-interactive-dev-session=false')
    Write-Output "Local preview URL: http://127.0.0.1:$Port/"
    Write-Output "Local D1 state: $PersistTo"
    if ($DryRun) {
        Write-Output ("DRY RUN: wrangler " + ($devArgs -join ' ') + " (cwd=$releaseResolved)")
        exit 0
    }
    $env:WRANGLER_SEND_METRICS = 'false'
    Invoke-InDir $wranglerExe $devArgs $releaseResolved
    exit 0
}

$meta = Get-DeployMetadata $releaseResolved $info

if ($Mode -eq 'preview') {
    if ([string]::IsNullOrWhiteSpace($Branch)) { $Branch = $PreviewBranch }
    if ($Branch -eq $ProductionBranch) {
        throw "Preview deployment must not target the production branch '$ProductionBranch'."
    }
    if (-not [string]::IsNullOrWhiteSpace($PreviewD1Id) -and -not [string]::IsNullOrWhiteSpace($ProductionD1Id) -and $PreviewD1Id.ToLowerInvariant() -eq $ProductionD1Id.ToLowerInvariant()) {
        throw 'Preview and production D1 IDs must not be the same.'
    }
    $verifyFlags = @()
    if (-not $StaticOnly) { $verifyFlags += @('--require-functions', '--require-baseline') }
    Invoke-ReleaseVerify $releaseResolved $verifyFlags
    New-ReleaseConfig $releaseResolved $false (-not $StaticOnly) $false
    $wranglerExe = Resolve-Wrangler
    $deployArgs = @('pages', 'deploy', './dist', '--project-name', $ProjectName, '--branch', $Branch)
    if ($meta.Commit) { $deployArgs += @('--commit-hash', $meta.Commit) }
    $deployArgs += @('--commit-message', $meta.Message)
    if ($meta.Dirty) { $deployArgs += '--commit-dirty=true' }
    if ($DryRun) {
        Write-Output ("DRY RUN: wrangler " + ($deployArgs -join ' ') + " (cwd=$releaseResolved; branch=$Branch; D1 preview-only=yes)")
        Write-Output "Config generated: $(Join-Path $releaseResolved 'wrangler.json')"
        exit 0
    }
    $env:WRANGLER_SEND_METRICS = 'false'
    Invoke-InDir $wranglerExe $deployArgs $releaseResolved
    exit 0
}

if ($Mode -eq 'production') {
    if ([string]::IsNullOrWhiteSpace($Branch)) { $Branch = $ProductionBranch }
    if ($Branch -ne $ProductionBranch) {
        throw "Production deployment must target the project production branch '$ProductionBranch', got '$Branch'."
    }
    if (-not $ApproveProduction) {
        throw 'Production deploy requires explicit -ApproveProduction after main-review approval.'
    }
    if ([bool]$info.source_dirty -and (-not $AllowDirtySource)) {
        throw 'Release was built from a dirty source tree; commit the release source or pass -AllowDirtySource only after review.'
    }
    if (-not [string]::IsNullOrWhiteSpace($PreviewD1Id) -and -not [string]::IsNullOrWhiteSpace($ProductionD1Id) -and $PreviewD1Id.ToLowerInvariant() -eq $ProductionD1Id.ToLowerInvariant()) {
        throw 'Preview and production D1 IDs must not be the same.'
    }
    $verifyFlags = @()
    if (-not $StaticOnly) {
        $verifyFlags += @('--require-functions', '--require-baseline')
        if (-not $AllowPartialBaseline) { $verifyFlags += '--require-baseline-full' }
    }
    Invoke-ReleaseVerify $releaseResolved $verifyFlags
    New-ReleaseConfig $releaseResolved (-not $StaticOnly) (-not $StaticOnly) $false
    $wranglerExe = Resolve-Wrangler
    $deployArgs = @('pages', 'deploy', './dist', '--project-name', $ProjectName, '--branch', $Branch)
    if ($meta.Commit) { $deployArgs += @('--commit-hash', $meta.Commit) }
    $deployArgs += @('--commit-message', $meta.Message)
    if ($meta.Dirty) { $deployArgs += '--commit-dirty=true' }
    if ($DryRun) {
        Write-Output ("DRY RUN: wrangler " + ($deployArgs -join ' ') + " (cwd=$releaseResolved; branch=$Branch; production D1 required=yes; preview D1 distinct=yes)")
        Write-Output "Config generated: $(Join-Path $releaseResolved 'wrangler.json')"
        exit 0
    }
    $env:WRANGLER_SEND_METRICS = 'false'
    Invoke-InDir $wranglerExe $deployArgs $releaseResolved
    exit 0
}
