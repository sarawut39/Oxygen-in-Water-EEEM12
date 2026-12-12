$ErrorActionPreference = 'Stop'
$target = Join-Path $env:TEMP 'eeem12-test-api.json'
if (Test-Path -LiteralPath $target) { throw 'A pending TEST configuration already exists' }

$apiUrl = Read-Host 'Apps Script TEST /exec URL'
$sheetId = Read-Host 'Google Sheets TEST ID'
if ($apiUrl -cnotmatch '^https://script\.google\.com/macros/s/[\w-]+/exec$' -or
    $sheetId -cnotmatch '^[\w-]{30,100}$') { throw 'Invalid Google TEST destination' }
$password = Read-Host 'Website Password for TEST' -AsSecureString
$deviceToken = Read-Host 'Device Token for TEST' -AsSecureString
try {
    if (!$password.Length -or !$deviceToken.Length) { throw 'Both TEST credentials are required' }
    $record = @{
        api_url = $apiUrl
        spreadsheet_id = $sheetId
        password = ConvertFrom-SecureString -SecureString $password
        device_token = ConvertFrom-SecureString -SecureString $deviceToken
    } | ConvertTo-Json -Compress
    [IO.File]::WriteAllText($target, $record, [Text.UTF8Encoding]::new($false))
    Write-Host 'TEST configuration saved using Windows DPAPI. Send Ready in chat without the credentials.'
} finally {
    $password.Dispose()
    $deviceToken.Dispose()
}
