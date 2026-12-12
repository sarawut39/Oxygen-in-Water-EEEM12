$ErrorActionPreference = 'Stop'
$OutputEncoding = [Text.UTF8Encoding]::new($false)
$tempRoot = (Resolve-Path -LiteralPath $env:TEMP).Path
$target = Join-Path $tempRoot 'eeem12-test-api.json'
$entry = Get-Item -LiteralPath $target -Force
if ($entry.FullName -ne $target -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Unexpected temporary TEST configuration path'
}

$material = @{}
$result = 1
try {
    $inputConfig = Get-Content -Raw -LiteralPath $target | ConvertFrom-Json
    foreach ($field in @('api_url', 'spreadsheet_id')) { $material[$field] = $inputConfig.$field }
    foreach ($field in @('password', 'device_token')) {
        $secret = ConvertTo-SecureString -String $inputConfig.$field
        $buffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        try {
            $material[$field] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($buffer)
        } finally {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($buffer)
            $secret.Dispose()
        }
    }
    $probe = Join-Path $PSScriptRoot '../tests/private-cloud-google.mjs'
    $material | ConvertTo-Json -Compress | node $probe
    $result = $LASTEXITCODE
} catch {
    Write-Output 'NOT TESTED Secure TEST configuration could not be read'
} finally {
    $material.Clear()
    $inputConfig = $null
    Remove-Item -LiteralPath $target -Force
    if (Test-Path -LiteralPath $target) { throw 'Temporary TEST input still exists' }
    Write-Output 'PASS Temporary DPAPI TEST configuration removed'
}
exit $result
