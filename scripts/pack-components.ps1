<#
.SYNOPSIS
  Pack LibreOffice and Tesseract as add-on components for the Lite installer (D-046).

.DESCRIPTION
  Writes dist\components\:
    PDFForge-libreoffice-<version>.zip   vendor\libreoffice   + licences
    PDFForge-tesseract-<version>.zip     vendor\tesseract     + licences and the GPL/LGPL source
    components.json                      name, version, file, SHA-256 and size of each pack,
                                         and the download address ($env:PDFFORGE_COMPONENTS_URL)
  The Lite build bundles components.json, so the app accepts exactly these packs: from a file
  (Settings -> Components -> Install from file) or downloaded from <address>/<file>.
  Publish the zips at that address together with the Lite installer.
  Needs scripts\fetch-vendor.ps1 first (7-Zip comes with it).
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$vendor = Join-Path $root 'vendor'
$out = Join-Path $root 'dist\components'
$sevenZip = Join-Path $vendor '_tools\7zip\Files\7-Zip\7z.exe'
if (-not (Test-Path $sevenZip)) { throw '7-Zip missing: run scripts\fetch-vendor.ps1 first' }

if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force -Path $out | Out-Null
$staging = Join-Path $root 'vendor\_staging\components'
if (Test-Path $staging) { Remove-Item -Recurse -Force $staging }

$packs = @()
foreach ($name in @('libreoffice', 'tesseract')) {
    $dir = Join-Path $vendor $name
    $stamp = Join-Path $dir '.pdfforge-vendor'
    if (-not (Test-Path $stamp)) { throw "vendor\$name missing: run scripts\fetch-vendor.ps1" }
    $version = ((Get-Content $stamp -Raw).Trim() -split '\s+')[0]
    $file = "PDFForge-$name-$version.zip"
    $zip = Join-Path $out $file
    Write-Host "==> Packing $file" -ForegroundColor Cyan

    # Licence files go inside the component folder (<name>\licenses\...): whoever receives a
    # pack also receives the notices, the written offer and, for Tesseract, the GPL/LGPL source.
    $extra = Join-Path $staging $name
    $licenses = Join-Path $extra 'licenses'
    New-Item -ItemType Directory -Force -Path $licenses | Out-Null
    Copy-Item (Join-Path $root 'licenses\*') $licenses -Recurse -Force
    Copy-Item (Join-Path $root 'THIRD_PARTY_NOTICES.txt') $licenses -Force
    if ($name -eq 'tesseract') {
        $source = Join-Path $vendor 'source-archives'
        if (-not (Test-Path $source)) { throw 'vendor\source-archives missing: run scripts\fetch-vendor.ps1' }
        New-Item -ItemType Directory -Force -Path (Join-Path $licenses 'source') | Out-Null
        Get-ChildItem $source -File | Where-Object { $_.Name -ne '.pdfforge-vendor' } |
            Copy-Item -Destination (Join-Path $licenses 'source') -Force
    }

    # Both folders are named <name>; adding them one after the other puts both under one
    # <name>\ root in the zip (7-Zip refuses same-named folders in a single call).
    foreach ($part in @($dir, $extra)) {
        & $sevenZip a -tzip -mx=7 -bso0 -bsp0 $zip $part
        if ($LASTEXITCODE -ne 0) { throw "7-Zip failed for $file" }
    }
    $item = Get-Item $zip
    $packs += [ordered]@{
        name    = $name
        version = $version
        file    = $file
        sha256  = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant()
        bytes   = $item.Length
    }
    Write-Host ("    {0}: {1:N1} MB" -f $file, ($item.Length / 1MB)) -ForegroundColor Green
}
Remove-Item -Recurse -Force $staging

$manifest = [ordered]@{
    baseUrl    = if ($env:PDFFORGE_COMPONENTS_URL) { $env:PDFFORGE_COMPONENTS_URL } else { '' }
    components = $packs
}
$json = $manifest | ConvertTo-Json -Depth 5
# UTF-8 without BOM (serde_json does not skip a BOM).
[IO.File]::WriteAllText((Join-Path $out 'components.json'), $json, (New-Object Text.UTF8Encoding $false))
Write-Host "==> $out\components.json" -ForegroundColor Green
