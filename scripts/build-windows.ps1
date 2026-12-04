$ErrorActionPreference = 'Stop'

$RootDir = Split-Path -Parent $PSScriptRoot
Push-Location $RootDir

try {
    Write-Host "Checking and downloading .spack data packs..."
    node scripts/download-packs.mjs
    if ($LASTEXITCODE -ne 0) { throw "download-packs.mjs failed" }

    if (-not (Test-Path (Join-Path $RootDir "apps\web\node_modules"))) {
        Write-Host "Installing apps/web dependencies..."
        npm --prefix apps/web ci
        if ($LASTEXITCODE -ne 0) { throw "npm --prefix apps/web ci failed" }
    }

    if (-not (Test-Path (Join-Path $RootDir "apps\desktop\node_modules"))) {
        Write-Host "Installing apps/desktop dependencies..."
        npm --prefix apps/desktop ci
        if ($LASTEXITCODE -ne 0) { throw "npm --prefix apps/desktop ci failed" }
    }

    Write-Host "Building ScriptureWorks Windows installers (NSIS .exe + WiX .msi)..."
    if ($env:TAURI_SIGNING_PRIVATE_KEY) {
        npm --prefix apps/desktop run build:windows
    } else {
        Write-Host "Note: TAURI_SIGNING_PRIVATE_KEY not set; building unsigned installers."
        npx --prefix apps/desktop tauri build --bundles nsis,msi --config '{"bundle":{"createUpdaterArtifacts":false}}'
    }
    if ($LASTEXITCODE -ne 0) { throw "Windows Tauri build failed" }

    Write-Host "`nDone! Generated Windows installers:"
    Get-ChildItem -Path (Join-Path $RootDir "target\release\bundle") -Recurse -Include *.exe, *.msi, *.sig |
        ForEach-Object { Write-Host "  $($_.FullName)" }
} finally {
    Pop-Location
}
