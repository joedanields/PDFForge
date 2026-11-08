<#
.SYNOPSIS
  Build the PDFForge Android app (docs/06 §9, D-047).

.DESCRIPTION
  Release (default): a signed universal APK for phones (arm64) and emulators (x86_64).
  -DebugApk: a debug APK for the emulator (WebView debugging on; needed by e2e/android-smoke.mjs).

  Signing: set PDFFORGE_ANDROID_KEYSTORE to a .properties file with storeFile, keyAlias and
  password (see docs/06 §9). Without it the release APK is unsigned and phones refuse it.

  Needs the Android SDK + NDK (Android Studio) and Rust's Android targets
  (rustup target add aarch64-linux-android x86_64-linux-android).
#>
[CmdletBinding()]
param(
    [switch]$DebugApk
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not (Test-Path $sdk)) { throw "Android SDK not found at $sdk (install Android Studio)" }
$ndk = Get-ChildItem (Join-Path $sdk 'ndk') -Directory -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | Select-Object -First 1
if (-not $ndk) { throw 'Android NDK missing: install it from Android Studio -> SDK Manager -> SDK Tools' }
$env:ANDROID_HOME = $sdk
$env:NDK_HOME = $ndk.FullName
if (-not $env:JAVA_HOME) {
    $jbr = 'C:\Program Files\Android\Android Studio\jbr'
    if (Test-Path $jbr) { $env:JAVA_HOME = $jbr }
}
if (-not $DebugApk -and -not $env:PDFFORGE_ANDROID_KEYSTORE) {
    $default = Join-Path $root '.keys\android-keystore.properties'
    if (Test-Path $default) { $env:PDFFORGE_ANDROID_KEYSTORE = $default }
    else { Write-Warning 'No signing key (PDFFORGE_ANDROID_KEYSTORE): the release APK will be unsigned' }
}

Push-Location (Join-Path $root 'app')
try {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    if ($DebugApk) {
        & pnpm tauri android build --debug --apk --target x86_64 2>&1 | ForEach-Object { "$_" }
    }
    else {
        & pnpm tauri android build --apk --target aarch64 --target x86_64 2>&1 | ForEach-Object { "$_" }
    }
    $ErrorActionPreference = $previous
    if ($LASTEXITCODE -ne 0) { throw "Android build failed (exit $LASTEXITCODE)" }
}
finally {
    Pop-Location
}

$kind = if ($DebugApk) { 'debug' } else { 'release' }
$apk = Get-ChildItem (Join-Path $root "app\src-tauri\gen\android\app\build\outputs\apk\universal\$kind") -Filter '*.apk' |
    Select-Object -First 1
if (-not $apk) { throw "APK not found in outputs/apk/universal/$kind" }
Write-Host ("==> APK: {0} ({1:N1} MB)" -f $apk.FullName, ($apk.Length / 1MB)) -ForegroundColor Green
