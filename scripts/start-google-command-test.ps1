param(
    [switch]$UpdateTestSource,
    [switch]$PrepareOnly,
    [string]$Compiler = 'C:/msys64/ucrt64/bin/g++.exe',
    [string]$ArduinoJson = (Join-Path $PSScriptRoot '../../phase06d5a-integration/development/.pio/libdeps/esp32dev/ArduinoJson/src')
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$release = '263b46f832deb2dc953e5a0d3303ad4d4bc09bd2 with the Apps Script syntax fix'
$sources = [ordered]@{
    'Code.gs' = '2d877becb2f1464da310670805f08a4982bffaaba093f072346adf53f281a2fc'
    'Commands.gs' = 'cd75f759349d71c85ea94b3faa913661386245d2560f0d335858d38166daa100'
}
foreach ($file in $sources.Keys) {
    $source = Join-Path $root "google-apps-script/$file"
    if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ine $sources[$file]) {
        throw "$file differs from release $release"
    }
}
$ArduinoJson = (Resolve-Path -LiteralPath $ArduinoJson).Path
if (!(Test-Path -LiteralPath $Compiler -PathType Leaf) -or
    !(Test-Path -LiteralPath (Join-Path $ArduinoJson 'ArduinoJson.h') -PathType Leaf) -or
    !(Get-Command node.exe -ErrorAction SilentlyContinue)) {
    throw 'G++, ArduinoJson headers and Node are required for Firmware SIL'
}
$Compiler = (Resolve-Path -LiteralPath $Compiler).Path
node --test (Join-Path $root 'tests/apps-script-compat.test.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Apps Script source compatibility check failed' }

if ($UpdateTestSource) {
    Write-Host 'Open the existing Google Apps Script TEST project in your browser.'
    if ((Read-Host 'Confirm the editor is the TEST project by typing TEST') -cne 'TEST') { exit 2 }
    foreach ($file in $sources.Keys) {
        Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root "google-apps-script/$file") | Set-Clipboard
        [void](Read-Host "$file is on the clipboard. Paste it into the TEST editor (create the file if needed), save, then press Enter here")
    }
    Set-Clipboard -Value 'EEEM12 Google TEST'
    Write-Host 'Verify the TEST project uses the V8 runtime. Keep PasswordKdf.gs, the existing TEST workbook and the existing login/device credentials.'
    Write-Host 'In TEST Script Properties set VERIFICATION_SPREADSHEET_ID to the same TEST workbook ID as SPREADSHEET_ID.'
    Write-Host 'Set COMMAND_CONTROL_ENABLED=true on TEST only.'
    Write-Host 'Deploy > Manage deployments > select the existing TEST deployment > Edit > New version > Deploy.'
    Write-Host 'Keep the existing /exec URL and execution/access settings.'
    if ((Read-Host 'After saving the new version of the existing TEST deployment, type DEPLOYED-TEST') -cne 'DEPLOYED-TEST') { exit 2 }
}

$target = Join-Path (Resolve-Path -LiteralPath $env:TEMP).Path 'eeem12-test-api.json'
$powershell = Join-Path $PSHOME 'powershell.exe'
if (!(Test-Path -LiteralPath $powershell -PathType Leaf)) {
    $powershell = (Get-Command powershell.exe -ErrorAction Stop).Source
}
if (!(Test-Path -LiteralPath $target -PathType Leaf)) {
    & $powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'prepare-google-test.ps1') -RequireCommandRoutes
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $target -PathType Leaf)) {
        throw 'Secure TEST input is missing'
    }
}
if ($PrepareOnly) {
    Write-Host 'TEST inputs are ready for the local agent. Send Ready in chat without the credentials.'
    exit 0
}

$archive = Join-Path $root 'archive'
New-Item -ItemType Directory -Force -Path $archive | Out-Null
$stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')
$log = Join-Path $archive "google-command-sil-$stamp.log"
& $powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'run-google-test.ps1') `
    -CommandSil -Compiler $Compiler -ArduinoJson $ArduinoJson -KeepInputOnFailure | Tee-Object -FilePath $log
$result = $LASTEXITCODE
Write-Host "Result evidence saved to $log"
exit $result
