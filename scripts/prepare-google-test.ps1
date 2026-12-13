param([switch]$RequireCommandRoutes)

$ErrorActionPreference = 'Stop'
$target = Join-Path $env:TEMP 'eeem12-test-api.json'
if (Test-Path -LiteralPath $target) { throw 'A pending TEST configuration already exists' }

$apiUrl = Read-Host 'Apps Script TEST /exec URL'
$sheetId = Read-Host 'Google Sheets TEST ID'
if ($apiUrl -cnotmatch '^https://script\.google\.com/macros/s/[\w-]+/exec$' -or
    $sheetId -cnotmatch '^[\w-]{30,100}$') { throw 'Invalid Google TEST destination' }
if ($RequireCommandRoutes) {
    $OutputEncoding = [Text.UTF8Encoding]::new($false)
    @{ api_url = $apiUrl; spreadsheet_id = $sheetId } | ConvertTo-Json -Compress |
        node (Join-Path $PSScriptRoot '../tests/google-command-preflight.mjs')
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
$password = $null
$deviceToken = $null

function Read-TestCredential([string]$Label, [string]$Field, [string]$Mode) {
    while ($true) {
        $candidate = Read-Host $Label -AsSecureString
        if (!$candidate.Length) { $candidate.Dispose(); throw "$Label is required" }
        if (!$RequireCommandRoutes) { return $candidate }

        $data = @{ api_url = $apiUrl; spreadsheet_id = $sheetId }
        $buffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($candidate)
        try {
            $data[$Field] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($buffer)
            $data | ConvertTo-Json -Compress | node (Join-Path $PSScriptRoot '../tests/google-command-preflight.mjs') $Mode | Out-Host
            $status = $LASTEXITCODE
        } catch {
            $candidate.Dispose()
            throw
        } finally {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($buffer)
            $data.Clear()
        }
        if ($status -eq 0) { return $candidate }
        $candidate.Dispose()
        if ($status -ne 3) { throw "Unable to verify $Label. See the TEST result above." }
        Write-Host "$Label was rejected. Re-enter only this existing TEST credential."
    }
}

try {
    $password = Read-TestCredential 'Website Password for TEST' 'password' '--website-password'
    $deviceToken = Read-TestCredential 'Device Token for TEST' 'device_token' '--device-token'
    $record = @{
        api_url = $apiUrl
        spreadsheet_id = $sheetId
        password = ConvertFrom-SecureString -SecureString $password
        device_token = ConvertFrom-SecureString -SecureString $deviceToken
    } | ConvertTo-Json -Compress
    [IO.File]::WriteAllText($target, $record, [Text.UTF8Encoding]::new($false))
    Write-Host 'TEST configuration saved using Windows DPAPI. Send Ready in chat without the credentials.'
} finally {
    if ($password) { $password.Dispose() }
    if ($deviceToken) { $deviceToken.Dispose() }
}
