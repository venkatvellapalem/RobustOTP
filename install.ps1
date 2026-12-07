# Run from a reviewed local checkout. No download execution or policy changes.
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Install Node.js 22.12 or newer first.' }
    & node bin/robustotp.js init @args
    if ($LASTEXITCODE -ne 0) { throw 'RobustOTP setup failed. Existing files were not overwritten.' }
} finally { Pop-Location }
