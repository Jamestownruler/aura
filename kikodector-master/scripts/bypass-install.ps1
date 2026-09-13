$ErrorActionPreference = "Stop"

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Resolve-Path (Join-Path $scriptRoot "..")
Set-Location $repoRoot
$env:Path = "C:\Windows\System32;$env:Path"
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass

Write-Host "AURA bypass install starting..."
Write-Host "Running npm install with --legacy-peer-deps to bypass Expo 57 peer dependency issues."
npm.cmd install --legacy-peer-deps
if ($LASTEXITCODE -ne 0) {
    throw "npm install failed."
}

Write-Host "Running Gradle syntax repair..."
node .\scripts\fix-gradle-syntax.js
if ($LASTEXITCODE -ne 0) {
    throw "Gradle syntax repair failed."
}

Write-Host "Bypass install complete."
