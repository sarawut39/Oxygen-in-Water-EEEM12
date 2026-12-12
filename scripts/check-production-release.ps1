[CmdletBinding()]
param(
    [switch]$VerifyBindings,
    [switch]$RequireHttpsRevision
)

$ErrorActionPreference = 'Stop'
$config = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../public/config.json') | ConvertFrom-Json
if ($config.deviceId -cne 'eem12-01' -or
    $config.appsScriptUrl -cnotmatch '^https://script\.google\.com/macros/s/[\w-]+/exec$') {
    throw 'Public configuration is not the expected EEEM12 HTTPS shape'
}

function Get-Sha256Hex([string]$Text) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $bytes = [Text.Encoding]::UTF8.GetBytes($Text)
    try {
        [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant()
    } finally {
        [Array]::Clear($bytes, 0, $bytes.Length)
        $sha.Dispose()
    }
}

function Read-PrivateValue([string]$Prompt) {
    $secure = Read-Host -Prompt $Prompt -AsSecureString
    $buffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        [Runtime.InteropServices.Marshal]::PtrToStringBSTR($buffer)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($buffer)
        $secure.Dispose()
    }
}

if ($VerifyBindings) {
    $deployment = Read-Host 'Production /exec URL from Manage deployments'
    if ($deployment -cne $config.appsScriptUrl) { throw 'Production deployment URL does not match public/config.json' }
    Write-Output 'PASS Production deployment URL matches public/config.json'

    $sheet = Read-PrivateValue 'SPREADSHEET_ID from Production Script Properties'
    $knownWorkbook = '5ffe3e7ce24eee392528db5786546be25f76bbc4fb6b3aeb4717fbf12019a207'
    if ((Get-Sha256Hex $sheet) -cne $knownWorkbook) { throw 'SPREADSHEET_ID does not match the known Production workbook' }
    Write-Output 'PASS Script Properties reference the known Production workbook'

    $token = $null
    $verifier = $null
    try {
        $token = Read-PrivateValue 'Current Production Device Token provisioned on ESP32'
        $verifier = Read-PrivateValue 'DEVICE_TOKEN_HASH from Production Script Properties'
        if ($token -cnotmatch '^[\x21-\x7e]{32,128}$' -or
            $verifier -cnotmatch '^[0-9a-f]{64}$' -or
            (Get-Sha256Hex $token) -cne $verifier) {
            throw 'Production Device Token and verifier do not match the Apps Script contract'
        }
        Write-Output 'PASS Provisioned Device Token matches the Production verifier'
    } finally {
        $token = $null
        $verifier = $null
    }
}

try {
    $health = Invoke-RestMethod -Uri $config.appsScriptUrl -Method Get -MaximumRedirection 2 -TimeoutSec 20
} catch {
    throw 'Production HTTPS health request failed'
}
if ($health.ok -ne $true -or $health.service -cne 'Oxygen EEEM12 API' -or $health.protocol_version -ne 1) {
    throw 'Production endpoint did not return EEEM12 protocol v1 health'
}
Write-Output 'PASS Production HTTPS endpoint returns EEEM12 protocol v1 health'

if ($health.transport -ceq 'https-telemetry') {
    Write-Output 'PASS Production endpoint advertises the HTTPS telemetry revision'
} elseif ($RequireHttpsRevision) {
    throw 'Production HTTPS telemetry revision is not active'
} else {
    Write-Output 'PENDING Production endpoint does not advertise the HTTPS telemetry revision yet'
}
