param(
    [string]$SourceRoot = '',
    [string]$OutputRoot = '',
    [string]$DataSourceRoot = '',
    [string]$BaselineRoot = '',
    [string[]]$ExtraPmtiles = @(),
    [string]$ReleaseIncludeManifest = '__default__',
    [string]$HeadersPath = ''
)

# Assemble an isolated Cloudflare Pages Direct Upload release root without
# mutating the source work tree or copying untracked test/internal files.
# Static files come only from the Git-tracked public allowlist (plus an
# explicit release_include manifest for newly added vendor/app files).
$ErrorActionPreference = 'Stop'
$scriptDir = $PSScriptRoot
$ExtraPmtiles = @($ExtraPmtiles | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_.Length -gt 0 })
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$limit = 25 * 1024 * 1024

function Get-FullPath([string]$value) {
    if ([string]::IsNullOrWhiteSpace($value)) { return '' }
    if ([System.IO.Path]::IsPathRooted($value)) { return [System.IO.Path]::GetFullPath($value) }
    return [System.IO.Path]::GetFullPath((Join-Path (Get-Location).Path $value))
}

function Get-Sha256([string]$path) {
    return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Invoke-GitCapture([string]$repoDir, [string[]]$gitArgs) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'git'
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $psi.StandardErrorEncoding = New-Object System.Text.UTF8Encoding($false)
    $parts = @('-C', ('"' + $repoDir.Replace('"', '\"') + '"')) + $gitArgs
    $psi.Arguments = ($parts -join ' ')
    $proc = [System.Diagnostics.Process]::Start($psi)
    $stdout = $proc.StandardOutput.ReadToEnd()
    $stderr = $proc.StandardError.ReadToEnd()
    $proc.WaitForExit()
    return @{ ExitCode = $proc.ExitCode; Output = $stdout; Error = $stderr }
}

function Get-TrackedPaths([string]$repoDir) {
    $res = Invoke-GitCapture $repoDir @('-c', 'core.quotepath=false', 'ls-files', '-z')
    if ($res.ExitCode -ne 0) {
        throw ("Cannot list Git-tracked files in ${repoDir}: " + $res.Error.Trim())
    }
    $items = @()
    foreach ($part in ($res.Output -split ([string][char]0))) {
        if ($part.Length -gt 0) { $items += $part.Replace('\', '/') }
    }
    return $items
}

function Normalize-Rel([string]$rel) {
    return ($rel.Replace('\', '/')).Trim()
}

function Assert-SafeRel([string]$rel) {
    if ([string]::IsNullOrWhiteSpace($rel)) { throw 'Empty relative path.' }
    if ($rel.StartsWith('/') -or $rel -match '^[A-Za-z]:' -or $rel.Contains('\')) {
        throw "Unsafe or absolute release path: $rel"
    }
    foreach ($part in ($rel -split '/')) {
        if ($part -eq '' -or $part -eq '.' -or $part -eq '..' -or $part.StartsWith('.')) {
            throw "Unsafe path segment in release path: $rel"
        }
    }
}

function Test-AllowedAssetPath([string]$rel) {
    Assert-SafeRel $rel
    $parts = $rel -split '/'
    foreach ($part in $parts) {
        $lower = $part.ToLowerInvariant()
        if (@('__pycache__', 'node_modules', 'test', 'tests', '__tests__', 'spec', 'tmp', 'temp') -contains $lower) {
            return $false
        }
    }
    $name = $parts[$parts.Count - 1]
    $ext = [System.IO.Path]::GetExtension($name).ToLowerInvariant()
    if ($rel.StartsWith('assets/vendor/') -and $name -match '^LICENSE(\..*)?$') { return $true }
    $allowed = @('.js', '.css', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.wasm', '.json', '.geojson', '.txt')
    return ($allowed -contains $ext)
}

function Test-DeniedPath([string]$rel, [bool]$allowParquet = $false) {
    Assert-SafeRel $rel
    $parts = $rel -split '/'
    $deniedParts = @('.git', '.wrangler', 'node_modules', '__pycache__', 'test', 'tests', '__tests__', 'spec', 'tmp', 'temp', 'logs')
    foreach ($part in $parts) {
        if ($deniedParts -contains $part.ToLowerInvariant()) {
            throw "Forbidden path component in release include: $rel"
        }
    }
    $name = $parts[$parts.Count - 1]
    $lower = $name.ToLowerInvariant()
    if ($lower -match '^(credentials.*|\.env.*|.*\.bak(_|\.|$).*)') {
        throw "Forbidden filename in release include: $rel"
    }
    $ext = [System.IO.Path]::GetExtension($name).ToLowerInvariant()
    $deniedExt = @('.py', '.pyc', '.sql', '.sqlite', '.sqlite3', '.db', '.env', '.key', '.pem', '.crt', '.bak', '.orig', '.tmp', '.log', '.map')
    if ($deniedExt -contains $ext) {
        throw "Forbidden extension in release include: $rel"
    }
    if ($ext -eq '.parquet' -and -not $allowParquet) {
        throw "Parquet must not be added through the release include: $rel"
    }
}

function Ensure-ParentDir([string]$targetPath) {
    $dir = Split-Path -Parent $targetPath
    if (-not [string]::IsNullOrWhiteSpace($dir) -and -not (Test-Path -LiteralPath $dir)) {
        $null = New-Item -ItemType Directory -Path $dir -Force
    }
}

function Copy-Relative([string]$sourceBase, [string]$rel, [string]$destBase) {
    $source = Join-Path $sourceBase $rel
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        throw "Required source file missing: $source"
    }
    $target = Join-Path $destBase $rel
    Ensure-ParentDir $target
    Copy-Item -LiteralPath $source -Destination $target -Force
}

if ([string]::IsNullOrWhiteSpace($SourceRoot)) {
    $SourceRoot = (Resolve-Path -LiteralPath (Join-Path $scriptDir '../..')).Path
} else {
    $SourceRoot = (Resolve-Path -LiteralPath (Get-FullPath $SourceRoot)).Path
}
if (-not (Test-Path -LiteralPath $SourceRoot -PathType Container)) {
    throw "Source root not found: $SourceRoot"
}

if ([string]::IsNullOrWhiteSpace($OutputRoot)) {
    $parent = Split-Path -Parent $SourceRoot
    $OutputRoot = Join-Path $parent ('gtamap_pages_release_' + (Get-Date -Format 'yyyyMMdd_HHmmss'))
} else {
    $OutputRoot = Get-FullPath $OutputRoot
}
if (Test-Path -LiteralPath $OutputRoot) {
    throw "Output root already exists; choose a fresh -OutputRoot path: $OutputRoot"
}
$distRoot = Join-Path $OutputRoot 'dist'
$null = New-Item -ItemType Directory -Path $distRoot -Force

$tracked = @(Get-TrackedPaths $SourceRoot)
if ($tracked.Count -eq 0) { throw "No Git-tracked files found under $SourceRoot" }

$gitHead = Invoke-GitCapture $SourceRoot @('rev-parse', 'HEAD')
$sourceCommit = if ($gitHead.ExitCode -eq 0) { $gitHead.Output.Trim() } else { '' }
$gitBranch = Invoke-GitCapture $SourceRoot @('rev-parse', '--abbrev-ref', 'HEAD')
$sourceBranch = if ($gitBranch.ExitCode -eq 0) { $gitBranch.Output.Trim() } else { '' }
$gitStatus = Invoke-GitCapture $SourceRoot @('status', '--porcelain')
$dirtyLines = @()
if ($gitStatus.ExitCode -eq 0) {
    $dirtyLines = @($gitStatus.Output -split "`n" | Where-Object { $_.Trim().Length -gt 0 })
}
$sourceDirty = $dirtyLines.Count -gt 0

$rootExact = @{}
foreach ($name in @('favicon.ico', 'favicon.svg', 'robots.txt', 'sitemap.xml', 'llms.txt', 'dataset.json', 'catalog.json', 'openapi.json', 'api.md', 'citation.bib', 'citation.ris', 'CITATION.cff', 'LICENSE', 'README.md', 'DATA_RIGHTS.md', 'THIRD_PARTY_NOTICES.md')) {
    $rootExact[$name] = $true
}
$dataMetadataNames = @('stats.json', 'index.json', 'manifest.csv', 'country_manifest.csv', 'country_zip_contents.json', 'events_summary.csv')
$dataMetadataSet = @{}
foreach ($name in $dataMetadataNames) { $dataMetadataSet[$name] = $true }

$docsHtmlTracked = 0
$docsMdTracked = 0
$openDataFiles = New-Object System.Collections.Generic.List[string]
$rootHtmlCopied = New-Object System.Collections.Generic.List[string]

foreach ($rawRel in $tracked) {
    $rel = Normalize-Rel $rawRel
    if ($rel -notmatch '/') {
        if ($rel.EndsWith('.html', [System.StringComparison]::OrdinalIgnoreCase)) {
            Copy-Relative $SourceRoot $rel $distRoot
            $rootHtmlCopied.Add($rel)
            continue
        }
        if ($rootExact.ContainsKey($rel)) {
            Copy-Relative $SourceRoot $rel $distRoot
            continue
        }
        continue
    }
    if ($rel.StartsWith('assets/')) {
        if (Test-AllowedAssetPath $rel) { Copy-Relative $SourceRoot $rel $distRoot }
        continue
    }
    if ($rel.StartsWith('docs/')) {
        $ext = [System.IO.Path]::GetExtension($rel).ToLowerInvariant()
        if ($ext -eq '.html' -or $ext -eq '.md') {
            Copy-Relative $SourceRoot $rel $distRoot
            if ($ext -eq '.html') { $docsHtmlTracked++ } else { $docsMdTracked++ }
        }
        continue
    }
    if ($rel.StartsWith('open-data/')) {
        $ext = [System.IO.Path]::GetExtension($rel).ToLowerInvariant()
        if (@('.csv', '.json', '.md') -contains $ext) {
            Copy-Relative $SourceRoot $rel $distRoot
            $openDataFiles.Add($rel)
        }
        continue
    }
    if ($rel.StartsWith('data/')) {
        $name = $rel.Substring(5)
        if (-not $name.Contains('/') -and $dataMetadataSet.ContainsKey($name)) {
            Copy-Relative $SourceRoot $rel $distRoot
        }
        continue
    }
    # Every other tracked path (scripts/, community/, open-data scripts, etc.)
    # is intentionally excluded from the public Pages package.
}

if ($docsHtmlTracked -lt 72) { throw "Expected at least 72 tracked HTML docs, found $docsHtmlTracked" }
if ($docsMdTracked -lt 8) { throw "Expected at least 8 tracked Markdown docs, found $docsMdTracked" }

# Verified _headers: source tree wins when present, otherwise the script-dir
# copy lets older static-site fixtures be validated identically.
$headersSource = ''
if (-not [string]::IsNullOrWhiteSpace($HeadersPath)) {
    $headersSource = Get-FullPath $HeadersPath
} elseif (Test-Path -LiteralPath (Join-Path $SourceRoot '_headers')) {
    $headersSource = Join-Path $SourceRoot '_headers'
} else {
    $headersSource = Join-Path $scriptDir '_headers'
}
if (-not (Test-Path -LiteralPath $headersSource -PathType Leaf)) {
    throw "Missing _headers template/source: $headersSource"
}
Copy-Item -LiteralPath $headersSource -Destination (Join-Path $distRoot '_headers') -Force
$headersSha = Get-Sha256 (Join-Path $distRoot '_headers')

$apiDiscoveryNames = @('openapi.json', 'api.md')
$apiDiscoveryFiles = New-Object System.Collections.Generic.List[string]
foreach ($optionalRoot in @('indexnow-key.txt') + $apiDiscoveryNames) {
    $srcOptional = Join-Path $SourceRoot $optionalRoot
    if (Test-Path -LiteralPath $srcOptional -PathType Leaf) {
        $optionalSize = (Get-Item -LiteralPath $srcOptional).Length
        if ($optionalSize -gt $limit) {
            if ($apiDiscoveryNames -contains $optionalRoot) {
                throw "Public API discovery file exceeds 25 MiB Pages limit: $optionalRoot"
            }
            continue
        }
        $optionalTarget = Join-Path $distRoot $optionalRoot
        if (-not (Test-Path -LiteralPath $optionalTarget -PathType Leaf)) {
            Copy-Item -LiteralPath $srcOptional -Destination $optionalTarget -Force
        }
        if ($apiDiscoveryNames -contains $optionalRoot) {
            $apiDiscoveryFiles.Add($optionalRoot)
        }
    }
}

$dataWebFiles = New-Object System.Collections.Generic.List[string]
$skippedOversizedWeb = New-Object System.Collections.Generic.List[string]
$extraPmtileFiles = New-Object System.Collections.Generic.List[string]
$dataSourceResolved = ''
$webSourceResolved = ''

if (-not [string]::IsNullOrWhiteSpace($DataSourceRoot)) {
    $dataSourceResolved = (Resolve-Path -LiteralPath (Get-FullPath $DataSourceRoot)).Path
    if (-not (Test-Path -LiteralPath $dataSourceResolved -PathType Container)) {
        throw "Data source root not found: $dataSourceResolved"
    }
    foreach ($name in $dataMetadataNames) {
        $sourceMeta = Join-Path $SourceRoot ('data/' + $name)
        $formalMeta = Join-Path $dataSourceResolved $name
        if (-not (Test-Path -LiteralPath $formalMeta -PathType Leaf)) {
            throw "Formal data source missing metadata: $formalMeta"
        }
        if ((Get-Sha256 $sourceMeta) -ne (Get-Sha256 $formalMeta)) {
            throw "Metadata mismatch between source tree data/$name and formal data root $formalMeta"
        }
    }
    $allEvents = Join-Path $dataSourceResolved 'all_events.csv'
    if (-not (Test-Path -LiteralPath $allEvents -PathType Leaf)) {
        throw "Formal data source missing required file: $allEvents"
    }
    if ((Get-Item -LiteralPath $allEvents).Length -gt $limit) {
        throw "all_events.csv exceeds 25 MiB Pages limit: $allEvents"
    }
    Copy-Item -LiteralPath $allEvents -Destination (Join-Path $distRoot 'data/all_events.csv') -Force

    $pmIndex = Join-Path $dataSourceResolved 'pmtiles/index.json'
    if (-not (Test-Path -LiteralPath $pmIndex -PathType Leaf)) {
        throw "Formal data source missing required file: $pmIndex"
    }
    if ((Get-Item -LiteralPath $pmIndex).Length -gt $limit) {
        throw "pmtiles/index.json exceeds 25 MiB limit."
    }
    Ensure-ParentDir (Join-Path $distRoot 'data/pmtiles/index.json')
    Copy-Item -LiteralPath $pmIndex -Destination (Join-Path $distRoot 'data/pmtiles/index.json') -Force

    $webSourceResolved = Join-Path $dataSourceResolved 'web'
    if (-not (Test-Path -LiteralPath $webSourceResolved -PathType Container)) {
        throw "Formal data source missing web directory: $webSourceResolved"
    }
    foreach ($file in @(Get-ChildItem -LiteralPath $webSourceResolved -File -Recurse)) {
        $rel = $file.FullName.Substring($webSourceResolved.Length + 1).Replace('\', '/')
        $ext = $file.Extension.ToLowerInvariant()
        if (@('.geojson', '.json') -notcontains $ext) { continue }
        $distRel = 'data/web/' + $rel
        if ($file.Length -gt $limit) {
            $skippedOversizedWeb.Add($distRel)
            continue
        }
        $target = Join-Path $distRoot $distRel
        Ensure-ParentDir $target
        Copy-Item -LiteralPath $file.FullName -Destination $target -Force
        $dataWebFiles.Add($distRel)
    }
    foreach ($requiredWeb in @('data/web/events_summary.json', 'data/web/global_adm0_2000.geojson', 'data/web/global_adm0_2010.geojson', 'data/web/global_adm0_2020.geojson', 'data/web/global_adm0_2025.geojson')) {
        if (-not (Test-Path -LiteralPath (Join-Path $distRoot $requiredWeb) -PathType Leaf)) {
            throw "Required same-origin web layer missing after stage copy: $requiredWeb"
        }
    }
    foreach ($pmRelRaw in $ExtraPmtiles) {
        $pmRel = Normalize-Rel $pmRelRaw
        if ($pmRel.StartsWith('data/')) { $pmRel = $pmRel.Substring(5) }
        if (-not $pmRel.StartsWith('pmtiles/map/') -or -not $pmRel.EndsWith('.pmtiles', [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Extra pmtiles path must be under pmtiles/map/*.pmtiles: $pmRelRaw"
        }
        Assert-SafeRel $pmRel
        $srcPm = Join-Path $dataSourceResolved $pmRel
        if (-not (Test-Path -LiteralPath $srcPm -PathType Leaf)) {
            throw "Extra pmtiles source missing: $srcPm"
        }
        if ((Get-Item -LiteralPath $srcPm).Length -gt $limit) {
            throw "Extra pmtiles exceeds 25 MiB Pages limit: $srcPm"
        }
        $target = Join-Path $distRoot ('data/' + $pmRel)
        Ensure-ParentDir $target
        Copy-Item -LiteralPath $srcPm -Destination $target -Force
        $extraPmtileFiles.Add('data/' + $pmRel)
    }
} elseif ($ExtraPmtiles.Count -gt 0) {
    throw "-ExtraPmtiles requires -DataSourceRoot"
}

$pythonCmd = 'python'
if (-not (Get-Command $pythonCmd -ErrorAction SilentlyContinue)) {
    throw 'Python executable not found in PATH (needed for static baseline/config checks).'
}

$baselineIncluded = $false
$baselineSummary = $null
$baselineResolved = ''
if (-not [string]::IsNullOrWhiteSpace($BaselineRoot)) {
    $baselineResolved = (Resolve-Path -LiteralPath (Get-FullPath $BaselineRoot)).Path
    if (-not (Test-Path -LiteralPath $baselineResolved -PathType Container)) {
        throw "Baseline root not found: $baselineResolved"
    }
    $tmpSummary = Join-Path $OutputRoot 'baseline-summary.tmp.json'
    & $pythonCmd -I (Join-Path $scriptDir 'check_baseline.py') --root $baselineResolved --summary-json $tmpSummary
    if ($LASTEXITCODE -ne 0) { throw "Baseline admission check failed: $baselineResolved" }
    $baselineSummary = Get-Content -Raw -LiteralPath $tmpSummary -Encoding UTF8 | ConvertFrom-Json
    Remove-Item -LiteralPath $tmpSummary -Force

    $baselineTarget = Join-Path $distRoot 'data/community-baseline/v1.1'
    $baselineFileCount = 0
    foreach ($file in @(Get-ChildItem -LiteralPath $baselineResolved -File -Recurse)) {
        $rel = $file.FullName.Substring($baselineResolved.Length + 1).Replace('\', '/')
        Assert-SafeRel $rel
        if ($file.Length -gt $limit) {
            throw "Baseline file exceeds 25 MiB Pages limit: $rel"
        }
        $target = Join-Path $baselineTarget $rel
        Ensure-ParentDir $target
        Copy-Item -LiteralPath $file.FullName -Destination $target -Force
        $baselineFileCount++
    }
    if ($baselineFileCount -lt [int]$baselineSummary.files) {
        throw "Baseline copy incomplete: copied $baselineFileCount of $($baselineSummary.files)"
    }
    $baselineIncluded = $true
}

$manifestPath = ''
if ($ReleaseIncludeManifest -eq '__default__') {
    $defaultManifest = Join-Path $scriptDir 'release_include.txt'
    if (Test-Path -LiteralPath $defaultManifest -PathType Leaf) { $manifestPath = $defaultManifest }
} elseif (-not [string]::IsNullOrWhiteSpace($ReleaseIncludeManifest)) {
    $manifestPath = Get-FullPath $ReleaseIncludeManifest
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
        throw "Release include manifest not found: $manifestPath"
    }
}

$appFiles = New-Object System.Collections.Generic.List[string]
$seenManifestRel = @{}
$hasFunctions = $false
if (-not [string]::IsNullOrWhiteSpace($manifestPath)) {
    foreach ($lineRaw in @(Get-Content -LiteralPath $manifestPath -Encoding UTF8)) {
        $line = $lineRaw.Trim()
        if ($line.Length -eq 0 -or $line.StartsWith('#')) { continue }
        $rel = Normalize-Rel $line
        if ($rel.StartsWith('cloudflare/community/migrations/') -and $rel.EndsWith('.sql', [System.StringComparison]::OrdinalIgnoreCase)) {
            Assert-SafeRel $rel
            $migName = $rel.Substring('cloudflare/community/migrations/'.Length)
            if ($migName.Contains('/') -or $migName.ToLowerInvariant() -match '(test|tmp|temp)') {
                throw "Migration SQL release include must be a simple production file: $rel"
            }
            if ($seenManifestRel.ContainsKey($rel)) { continue }
            $seenManifestRel[$rel] = $true
            $source = Join-Path $SourceRoot $rel
            if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Release include file missing from source tree: $rel" }
            Copy-Relative $SourceRoot $rel $OutputRoot
            $appFiles.Add($rel)
            continue
        }
        Test-DeniedPath $rel
        if ($seenManifestRel.ContainsKey($rel)) { continue }
        $seenManifestRel[$rel] = $true
        $source = Join-Path $SourceRoot $rel
        if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
            throw "Release include file missing from source tree: $rel"
        }
        if ($rel.StartsWith('functions/')) {
            if (-not $rel.StartsWith('functions/api/community/')) {
                throw "Functions route outside /api/community is not allowed: $rel"
            }
            $ext = [System.IO.Path]::GetExtension($rel).ToLowerInvariant()
            if (@('.js', '.mjs') -notcontains $ext) { throw "Functions file must be .js/.mjs: $rel" }
            Copy-Relative $SourceRoot $rel $OutputRoot
            $appFiles.Add($rel)
            $hasFunctions = $true
        } elseif ($rel.StartsWith('cloudflare/')) {
            if (-not $rel.StartsWith('cloudflare/community/')) {
                throw "Shared app module outside cloudflare/community is not allowed: $rel"
            }
            $ext = [System.IO.Path]::GetExtension($rel).ToLowerInvariant()
            if (@('.js', '.mjs', '.json') -notcontains $ext) { throw "Shared app module must be .js/.mjs/.json: $rel" }
            Copy-Relative $SourceRoot $rel $OutputRoot
            $appFiles.Add($rel)
        } elseif ($rel.StartsWith('assets/')) {
            if (-not (Test-AllowedAssetPath $rel)) { throw "Asset file not allowed by static whitelist: $rel" }
            Copy-Relative $SourceRoot $rel $distRoot
        } elseif ($rel.StartsWith('docs/')) {
            $ext = [System.IO.Path]::GetExtension($rel).ToLowerInvariant()
            if (@('.html', '.md') -notcontains $ext) { throw "Docs release include must be .html/.md: $rel" }
            Copy-Relative $SourceRoot $rel $distRoot
        } elseif ($rel.StartsWith('open-data/')) {
            $ext = [System.IO.Path]::GetExtension($rel).ToLowerInvariant()
            if (@('.csv', '.json', '.md') -notcontains $ext) { throw "Open-data release include must be public text manifest: $rel" }
            Copy-Relative $SourceRoot $rel $distRoot
            $openDataFiles.Add($rel)
        } else {
            throw "Unsupported release include path: $rel"
        }
    }
}

$functionsPresentInSource = $false
$sourceFunctionsDir = Join-Path $SourceRoot 'functions'
if (Test-Path -LiteralPath $sourceFunctionsDir -PathType Container) {
    $functionsPresentInSource = @(Get-ChildItem -LiteralPath $sourceFunctionsDir -File -Recurse).Count -gt 0
}

$routesSource = ''
$routesSha = ''
if ($hasFunctions) {
    if (Test-Path -LiteralPath (Join-Path $SourceRoot '_routes.json')) {
        $routesSource = Join-Path $SourceRoot '_routes.json'
    } else {
        $routesSource = Join-Path $scriptDir '_routes.json'
    }
    if (-not (Test-Path -LiteralPath $routesSource -PathType Leaf)) {
        throw "Missing _routes.json template/source: $routesSource"
    }
    Copy-Item -LiteralPath $routesSource -Destination (Join-Path $distRoot '_routes.json') -Force
    $routesSha = Get-Sha256 (Join-Path $distRoot '_routes.json')
}

# Generate static country pages and API before inventory and SHA verification.
$countryScripts = Join-Path $SourceRoot 'scripts/countries'
$countryBuilder = Join-Path $countryScripts 'build.py'
if (-not (Test-Path -LiteralPath $countryBuilder -PathType Leaf)) {
    # Older source trees can use the tools beside this staging script.
    $countryScripts = Join-Path $scriptDir '../countries'
    $countryBuilder = Join-Path $countryScripts 'build.py'
}
$countryVerifier = Join-Path $countryScripts 'verify.py'
foreach ($requiredScript in @($countryBuilder, $countryVerifier)) {
    if (-not (Test-Path -LiteralPath $requiredScript -PathType Leaf)) {
        throw "Country build/verification script missing: $requiredScript"
    }
}
& $pythonCmd -B $countryBuilder --source-root $SourceRoot --output-root $distRoot
if ($LASTEXITCODE -ne 0) { throw 'Country static build failed.' }
& $pythonCmd -I -B $countryVerifier --source-root $SourceRoot --output-root $distRoot
if ($LASTEXITCODE -ne 0) { throw 'Country static verification failed.' }

$distFiles = @(Get-ChildItem -LiteralPath $distRoot -Recurse -File)
$distBytes = 0
foreach ($f in $distFiles) { $distBytes += $f.Length }
$docsHtmlCount = @($distFiles | Where-Object { $_.FullName.Substring($distRoot.Length + 1).Replace('\', '/').StartsWith('docs/') -and $_.Extension -ieq '.html' }).Count
$docsMdCount = @($distFiles | Where-Object { $_.FullName.Substring($distRoot.Length + 1).Replace('\', '/').StartsWith('docs/') -and $_.Extension -ieq '.md' }).Count

$info = [ordered]@{
    schema = 1
    built_at = [DateTime]::UtcNow.ToString("yyyy-MM-ddTHH:mm:ss'Z'")
    source_root = $SourceRoot
    source_commit = $sourceCommit
    source_branch = $sourceBranch
    source_dirty = $sourceDirty
    source_dirty_count = $dirtyLines.Count
    data_source_root = $dataSourceResolved
    data_web_files = @($dataWebFiles)
    skipped_oversized_web = @($skippedOversizedWeb)
    extra_pmtiles = @($extraPmtileFiles)
    baseline_included = $baselineIncluded
    baseline_summary = $baselineSummary
    functions_present_in_source = $functionsPresentInSource
    functions_included = $hasFunctions
    app_files = @($appFiles)
    headers_source = $headersSource
    headers_sha256 = $headersSha
    routes_source = $routesSource
    routes_sha256 = $routesSha
    docs_html_count = $docsHtmlCount
    docs_md_count = $docsMdCount
    open_data_manifest_files = @($openDataFiles)
    api_discovery_files = @($apiDiscoveryFiles)
    root_html_files = @($rootHtmlCopied)
    dist_file_count = $distFiles.Count
    dist_total_bytes = $distBytes
    release_include_manifest = $manifestPath
}
$infoPath = Join-Path $OutputRoot 'release-info.json'
[System.IO.File]::WriteAllText($infoPath, (($info | ConvertTo-Json -Depth 20) + "`n"), $utf8NoBom)

& $pythonCmd -I (Join-Path $scriptDir 'verify_release.py') --release-root $OutputRoot --write-sha256 (Join-Path $OutputRoot 'dist-sha256.txt')
if ($LASTEXITCODE -ne 0) { throw 'Release verification failed after assembly.' }

Write-Output "Pages stage ready: $OutputRoot"
Write-Output "Static dist: $distRoot"
Write-Output "Files: $($distFiles.Count) ($distBytes bytes); docs HTML=$docsHtmlCount MD=$docsMdCount"
Write-Output ("Baseline: " + $(if ($baselineIncluded) { "included layers=$($baselineSummary.layer_count) files=$($baselineSummary.files)" } else { 'not included' }))
Write-Output ("Functions: " + $(if ($hasFunctions) { "included app_files=$($appFiles.Count)" } else { 'not included (explicit manifest required)' }))
if ($skippedOversizedWeb.Count -gt 0) { Write-Output ("Skipped >25MiB web: " + ($skippedOversizedWeb -join ', ')) }
Write-Output "Release info: $infoPath"
