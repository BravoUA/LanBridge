$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$destRoot = Join-Path $env:ProgramData "obs-studio\plugins\obs-lanbridge"
$destBin = Join-Path $destRoot "bin\64bit"
$destData = Join-Path $destRoot "data\locale"

$srcDll = Join-Path $scriptDir "obs-lanbridge\bin\64bit\obs-lanbridge.dll"
if (-not (Test-Path $srcDll)) {
    $srcDll = Join-Path $scriptDir "obs-lanbridge.dll"
}
if (-not (Test-Path $srcDll)) {
    throw "obs-lanbridge.dll not found next to install-windows.ps1"
}

New-Item -ItemType Directory -Force -Path $destBin | Out-Null
New-Item -ItemType Directory -Force -Path $destData | Out-Null
Copy-Item -Force $srcDll (Join-Path $destBin "obs-lanbridge.dll")

$srcLocale = Join-Path $scriptDir "obs-lanbridge\data\locale\en-US.ini"
if (Test-Path $srcLocale) {
    Copy-Item -Force $srcLocale (Join-Path $destData "en-US.ini")
}

Write-Host "Installed obs-lanbridge to: $destRoot" -ForegroundColor Green
Write-Host "Restart OBS Studio and add source: BravoUA: LanBridge Audio Input" -ForegroundColor Cyan
