# Generates a local self-signed HTTPS certificate (certs/server.pfx) with Subject Alternative Names
# for localhost, 127.0.0.1, and your current Wi-Fi IPv4 address so Android devices can connect over HTTPS.
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$certsDir = Join-Path $projectRoot 'certs'
if (-not (Test-Path $certsDir)) {
  New-Item -ItemType Directory -Path $certsDir | Out-Null
}

$lanIps = node -e "const os=require('os'); const out=[]; for (const [k,v] of Object.entries(os.networkInterfaces())) { for (const x of v) { if (x.family==='IPv4' && !x.internal && !/(vethernet|wsl|hyper-v|virtualbox|vmware|docker)/i.test(k)) out.push(x.address); } } console.log([...new Set(out)].join(','));"
$ipList = @('127.0.0.1')
if ($lanIps) {
  $ipList += ($lanIps -split ',' | Where-Object { $_ -and $_ -ne '127.0.0.1' })
}

$sanParts = @('DNS=localhost')
foreach ($ip in $ipList) {
  $sanParts += "IPAddress=$ip"
}
$sanString = $sanParts -join '&'

Write-Host "Generating self-signed HTTPS certificate for: localhost, $($ipList -join ', ')" -ForegroundColor Green

$cert = New-SelfSignedCertificate `
  -Subject 'CN=FreshGuard AI Local Dev' `
  -CertStoreLocation 'Cert:\CurrentUser\My' `
  -KeyExportPolicy Exportable `
  -KeySpec Signature `
  -KeyAlgorithm RSA `
  -KeyLength 2048 `
  -HashAlgorithm SHA256 `
  -NotAfter (Get-Date).AddDays(365) `
  -TextExtension @("2.5.29.17={text}$sanString")

$pfxPath = Join-Path $certsDir 'server.pfx'
$password = ConvertTo-SecureString -String 'freshguard' -Force -AsPlainText

Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $password | Out-Null

# Keep user cert store clean
Remove-Item -Path $cert.PSPath -Force

Write-Host "Saved HTTPS certificate to: $pfxPath" -ForegroundColor Green
Write-Host "Start HTTPS server on 0.0.0.0:8765 with: npm run start:https" -ForegroundColor Cyan
