param(
  [int]$Port = 5180,
  [switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'
try {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  [Console]::InputEncoding = [System.Text.Encoding]::UTF8
  $OutputEncoding = [System.Text.Encoding]::UTF8
} catch { }

Add-Type -AssemblyName System.Data
Add-Type -AssemblyName System.Net

$root = Join-Path $PSScriptRoot 'public'
$databaseName = 'ErgoNetwork'
$localDbInstance = 'MSSQLLocalDB'
$masterConnectionString = "Server=(localdb)\$localDbInstance;Integrated Security=true;Database=master;Connect Timeout=15;"
$appConnectionString = "Server=(localdb)\$localDbInstance;Integrated Security=true;Database=$databaseName;Connect Timeout=15;"
$sessionCookieName = 'ergo_session'
$sessionLifetimeDays = 7
$maxBodyBytes = 3 * 1024 * 1024
$maxUploadBytes = 22 * 1024 * 1024
$maxPhotoBytes = 1200 * 1024
$maxProjectPhotoBytes = 2 * 1024 * 1024
$maxProjectPhotos = 6
$maxProjectAttachments = 8
$maxProjectAttachmentBytes = 15 * 1024 * 1024
$profileEditTokenMinutes = 15
$verificationLifetimeMinutes = 30
$verificationResendSeconds = 30
$verificationMaxAttempts = 6

# ---------------------------------------------------------------------------
# SQL helpers
# ---------------------------------------------------------------------------

function New-SqlConnection {
  param([string]$ConnectionString)
  $connection = New-Object System.Data.SqlClient.SqlConnection($ConnectionString)
  $connection.Open()
  return $connection
}

function Add-SqlParameters {
  param(
    $Command,
    [hashtable]$Parameters
  )
  foreach ($key in $Parameters.Keys) {
    $value = $Parameters[$key]
    if ($null -eq $value) { $value = [System.DBNull]::Value }
    [void]$Command.Parameters.AddWithValue("@$key", $value)
  }
}

function Invoke-SqlNonQuery {
  param(
    $Connection,
    [string]$Sql,
    [hashtable]$Parameters = @{}
  )
  $command = $Connection.CreateCommand()
  $command.CommandText = $Sql
  Add-SqlParameters -Command $command -Parameters $Parameters
  return $command.ExecuteNonQuery()
}

function Invoke-SqlScalar {
  param(
    $Connection,
    [string]$Sql,
    [hashtable]$Parameters = @{}
  )
  $command = $Connection.CreateCommand()
  $command.CommandText = $Sql
  Add-SqlParameters -Command $command -Parameters $Parameters
  return $command.ExecuteScalar()
}

function Invoke-SqlTable {
  param(
    $Connection,
    [string]$Sql,
    [hashtable]$Parameters = @{}
  )
  $command = $Connection.CreateCommand()
  $command.CommandText = $Sql
  Add-SqlParameters -Command $command -Parameters $Parameters
  $adapter = New-Object System.Data.SqlClient.SqlDataAdapter($command)
  $table = New-Object System.Data.DataTable
  [void]$adapter.Fill($table)
  return ,$table
}

# ---------------------------------------------------------------------------
# Password and profile helpers
# ---------------------------------------------------------------------------

function New-PasswordSalt {
  $salt = New-Object byte[] 16
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($salt) } finally { $rng.Dispose() }
  return $salt
}

function Get-PasswordHash {
  param(
    [string]$Password,
    [byte[]]$Salt
  )
  $kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($Password, $Salt, 100000, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
  try { return $kdf.GetBytes(32) } finally { $kdf.Dispose() }
}

function Test-PasswordHash {
  param(
    [string]$Password,
    [string]$SaltBase64,
    [string]$HashBase64
  )
  try {
    $salt = [Convert]::FromBase64String($SaltBase64)
    $expected = [Convert]::FromBase64String($HashBase64)
    $actual = Get-PasswordHash -Password $Password -Salt $salt
    if ($actual.Length -ne $expected.Length) { return $false }
    $difference = 0
    for ($index = 0; $index -lt $actual.Length; $index += 1) {
      $difference = $difference -bor ($actual[$index] -bxor $expected[$index])
    }
    return ($difference -eq 0)
  } catch {
    return $false
  }
}

function New-SecureToken {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

function New-VerificationCode {
  $bytes = New-Object byte[] 4
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $value = [BitConverter]::ToUInt32($bytes, 0) % 1000000
  return $value.ToString('000000')
}

function Test-EmailDeliveryConfigured {
  return (-not [string]::IsNullOrWhiteSpace($env:ERGO_SMTP_HOST))
}

function Send-VerificationEmail {
  param(
    [string]$Email,
    [string]$CompanyName,
    [string]$Code
  )
  if (-not (Test-EmailDeliveryConfigured)) { return $false }

  $smtpHost = $env:ERGO_SMTP_HOST
  $smtpPort = 587
  $parsedPort = 0
  if ([int]::TryParse([string]$env:ERGO_SMTP_PORT, [ref]$parsedPort) -and $parsedPort -gt 0) {
    $smtpPort = $parsedPort
  }
  $smtpUser = [string]$env:ERGO_SMTP_USER
  $smtpPassword = [string]$env:ERGO_SMTP_PASSWORD
  $from = [string]$env:ERGO_SMTP_FROM
  if ([string]::IsNullOrWhiteSpace($from)) { $from = $smtpUser }
  if ([string]::IsNullOrWhiteSpace($from)) { return $false }

  $useSsl = $true
  if ([string]$env:ERGO_SMTP_SSL -eq '0' -or [string]$env:ERGO_SMTP_SSL -eq 'false') { $useSsl = $false }

  $safeCompany = [System.Net.WebUtility]::HtmlEncode($CompanyName)
  $body = @"
<div style="font-family:Arial,Helvetica,sans-serif;color:#18181B;line-height:1.6;max-width:560px">
  <p style="font-size:12px;letter-spacing:.12em;color:#008271;text-transform:uppercase">BiToBi</p>
  <h2 style="font-size:22px;margin:12px 0">Επαλήθευση εταιρικού email</h2>
  <p>Καλώς ήρθατε, <strong>$safeCompany</strong>.</p>
  <p>Ο κωδικός επαλήθευσης για τον λογαριασμό σας είναι:</p>
  <p style="font-size:30px;font-weight:700;letter-spacing:8px;margin:22px 0;color:#1E3A5F">$Code</p>
  <p>Ο κωδικός ισχύει για $verificationLifetimeMinutes λεπτά. Αν δεν δημιουργήσατε εσείς τον λογαριασμό, αγνοήστε αυτό το μήνυμα.</p>
  <p style="margin-top:24px;font-size:12px;color:#6B6B73">BiToBi — Επαληθευμένες ελληνικές επιχειρήσεις</p>
</div>
"@

  $mailParams = @{
    To = $Email
    From = $from
    Subject = 'Ο κωδικός επαλήθευσης email σας — BiToBi'
    Body = $body
    BodyAsHtml = $true
    SmtpServer = $smtpHost
    Port = $smtpPort
    UseSsl = $useSsl
    Encoding = [System.Text.Encoding]::UTF8
  }
  if (-not [string]::IsNullOrWhiteSpace($smtpUser)) {
    $secure = ConvertTo-SecureString $smtpPassword -AsPlainText -Force
    $mailParams.Credential = New-Object System.Management.Automation.PSCredential($smtpUser, $secure)
  }

  try {
    Send-MailMessage @mailParams -ErrorAction Stop
    return $true
  } catch {
    Write-Host "  Αποτυχία αποστολής email επαλήθευσης: $($_.Exception.Message)" -ForegroundColor Yellow
    return $false
  }
}

function Set-VerificationCode {
  param(
    $Connection,
    [int]$ProfileId,
    [string]$Email,
    [string]$CompanyName
  )
  $code = New-VerificationCode
  $salt = New-PasswordSalt
  $hash = Get-PasswordHash -Password $code -Salt $salt
  $expiresAt = [datetime]::UtcNow.AddMinutes($verificationLifetimeMinutes)
  Invoke-SqlNonQuery -Connection $Connection -Sql @'
UPDATE dbo.Profiles
SET VerificationSalt = @salt,
    VerificationCodeHash = @hash,
    VerificationExpiresAt = @expiresAt,
    VerificationAttempts = 0,
    VerificationSentAt = SYSUTCDATETIME(),
    UpdatedAt = SYSUTCDATETIME()
WHERE Id = @id
'@ -Parameters @{
    id = $ProfileId
    salt = [Convert]::ToBase64String($salt)
    hash = [Convert]::ToBase64String($hash)
    expiresAt = $expiresAt
  } | Out-Null

  $sent = Send-VerificationEmail -Email $Email -CompanyName $CompanyName -Code $code
  if (-not $sent) {
    Write-Host "  Demo κωδικός επαλήθευσης για $Email : $code" -ForegroundColor DarkGray
  }
  return [ordered]@{
    code = $code
    sent = $sent
    expiresAt = $expiresAt.ToString('o')
  }
}

function New-EditTokenForProfile {
  param($Connection, [int]$ProfileId)
  $token = New-SecureToken
  $expiresAt = [datetime]::UtcNow.AddMinutes($profileEditTokenMinutes)
  Invoke-SqlNonQuery -Connection $Connection -Sql @'
DELETE FROM dbo.ProfileEditTokens WHERE ExpiresAt <= SYSUTCDATETIME() OR ProfileId = @id;
INSERT INTO dbo.ProfileEditTokens (Token, ProfileId, ExpiresAt)
VALUES (@token, @id, @expiresAt);
'@ -Parameters @{ id = $ProfileId; token = $token; expiresAt = $expiresAt } | Out-Null
  return [ordered]@{
    token = $token
    expiresAt = $expiresAt.ToString('o')
  }
}

function Get-EditTokenProfileId {
  param($Connection, [string]$Token)
  if ([string]::IsNullOrWhiteSpace($Token)) { return 0 }
  $value = Invoke-SqlScalar -Connection $Connection -Sql @'
SELECT TOP 1 ProfileId FROM dbo.ProfileEditTokens
WHERE Token = @token AND ExpiresAt > SYSUTCDATETIME()
'@ -Parameters @{ token = $Token }
  if ($null -eq $value -or $value -is [System.DBNull]) { return 0 }
  return [int]$value
}

function Test-ImageSignature {
  param([byte[]]$Bytes, [string]$ContentType)
  if ($null -eq $Bytes -or $Bytes.Length -lt 12) { return $false }
  if ($ContentType -eq 'image/jpeg') {
    return ($Bytes[0] -eq 0xFF -and $Bytes[1] -eq 0xD8 -and $Bytes[2] -eq 0xFF)
  }
  if ($ContentType -eq 'image/png') {
    return ($Bytes[0] -eq 0x89 -and $Bytes[1] -eq 0x50 -and $Bytes[2] -eq 0x4E -and $Bytes[3] -eq 0x47)
  }
  if ($ContentType -eq 'image/webp') {
    $riff = [System.Text.Encoding]::ASCII.GetString($Bytes, 0, 4)
    $webp = [System.Text.Encoding]::ASCII.GetString($Bytes, 8, 4)
    return ($riff -eq 'RIFF' -and $webp -eq 'WEBP')
  }
  return $false
}

function Get-CompanyInitials {
  param([string]$Name)
  if ([string]::IsNullOrWhiteSpace($Name)) { return 'ΕΤ' }
  $letters = -join ([char[]]$Name | Where-Object { [char]::IsLetter($_) })
  if ($letters.Length -eq 0) { return 'ΕΤ' }
  if ($letters.Length -eq 1) { return $letters.ToUpperInvariant() }
  return $letters.Substring(0, 2).ToUpperInvariant()
}

function Format-VatDisplay {
  param([string]$Vat)
  if ([string]::IsNullOrWhiteSpace($Vat) -or $Vat.Length -ne 9) { return $Vat }
  return "$($Vat.Substring(0,3)) $($Vat.Substring(3,3)) $($Vat.Substring(6,3))"
}

function Get-RowString {
  param($Row, [string]$Column)
  if ($Row.IsNull($Column)) { return '' }
  return [string]$Row[$Column]
}

function ConvertTo-ProfileDto {
  param($Row)
  $createdAt = [datetime]$Row['CreatedAt']
  $updatedAt = [datetime]$Row['UpdatedAt']
  $vat = Get-RowString $Row 'VatNumber'
  $profileId = [int]$Row['Id']
  $hasPhoto = $false
  $photoUrl = ''
  if (-not $Row.IsNull('PhotoData')) {
    $photoBytes = [byte[]]$Row['PhotoData']
    $hasPhoto = ($photoBytes.Length -gt 0)
  }
  if ($hasPhoto) {
    $version = 0
    if (-not $Row.IsNull('PhotoUpdatedAt')) { $version = ([datetime]$Row['PhotoUpdatedAt']).Ticks }
    $photoUrl = "/api/profile/photo/$profileId`?v=$version"
  }
  $verified = [bool]$Row['Verified']
  $emailVerifiedAt = ''
  if (-not $Row.IsNull('EmailVerifiedAt')) { $emailVerifiedAt = ([datetime]$Row['EmailVerifiedAt']).ToString('o') }
  $culture = [System.Globalization.CultureInfo]::GetCultureInfo('el-GR')
  return [ordered]@{
    id = $profileId
    email = Get-RowString $Row 'Email'
    companyName = Get-RowString $Row 'CompanyName'
    vat = $vat
    vatDisplay = Format-VatDisplay $vat
    sector = Get-RowString $Row 'Sector'
    city = Get-RowString $Row 'City'
    phone = Get-RowString $Row 'Phone'
    contactName = Get-RowString $Row 'ContactName'
    description = Get-RowString $Row 'Description'
    verified = $verified
    emailVerified = $verified
    emailVerifiedAt = $emailVerifiedAt
    hasPhoto = $hasPhoto
    photoUrl = $photoUrl
    initials = Get-CompanyInitials (Get-RowString $Row 'CompanyName')
    memberSince = $createdAt.ToString('MM/yyyy', $culture)
    createdAt = $createdAt.ToString('o')
    updatedAt = $updatedAt.ToString('o')
    reference = "ERG-$($createdAt.Year)-$($profileId.ToString('0000'))"
  }
}

function Get-ProfileRowById {
  param($Connection, [int]$ProfileId)
  return Invoke-SqlTable -Connection $Connection -Sql 'SELECT TOP 1 * FROM dbo.Profiles WHERE Id = @id' -Parameters @{ id = $ProfileId }
}

function Get-ProfileRowByEmail {
  param($Connection, [string]$Email)
  return Invoke-SqlTable -Connection $Connection -Sql 'SELECT TOP 1 * FROM dbo.Profiles WHERE Email = @email' -Parameters @{ email = $Email }
}

function ConvertTo-ProjectDto {
  param($Row, [bool]$RevealIdentity = $false)
  $postedAt = [datetime]$Row['PostedAt']
  $deliveryDate = [datetime]$Row['DeliveryDate']
  $description = Get-RowString $Row 'Description'
  $summary = $description
  if ($summary.Length -gt 190) {
    $summary = $summary.Substring(0, 187).TrimEnd() + '…'
  }
  $materials = Get-RowString $Row 'Materials'
  $materialsList = @()
  if (-not [string]::IsNullOrWhiteSpace($materials)) {
    $materialsList = @($materials -split '[,·\n]' | ForEach-Object { $_.Trim() } | Where-Object { $_.Length -gt 0 })
  }

  $attachments = @()
  if (-not $Row.IsNull('Attachments')) {
    $rawAttachments = [string]$Row['Attachments']
    if (-not [string]::IsNullOrWhiteSpace($rawAttachments)) {
      try {
        $parsed = $rawAttachments | ConvertFrom-Json
        if ($null -ne $parsed) { $attachments = @($parsed) }
      } catch {
        $attachments = @()
      }
    }
  }

  $epoch = New-Object System.DateTime(1970, 1, 1, 0, 0, 0, ([System.DateTimeKind]::Utc))
  $postedUtc = [datetime]::SpecifyKind($postedAt, [System.DateTimeKind]::Utc)
  $deliveryUtc = [datetime]::SpecifyKind($deliveryDate, [System.DateTimeKind]::Utc)
  $postedMs = [long]($postedUtc - $epoch).TotalMilliseconds
  $deliveryWeeks = [int][Math]::Max(1, [Math]::Ceiling(($deliveryUtc - [datetime]::UtcNow).TotalDays / 7))
  $bidsDeadline = $postedUtc.AddDays(14)
  if ($bidsDeadline -gt $deliveryUtc) { $bidsDeadline = $deliveryUtc.AddDays(-1) }
  if ($bidsDeadline -lt $postedUtc) { $bidsDeadline = $postedUtc }

  $company = if ($RevealIdentity) {
    $profileId = [int]$Row['ProfileId']
    $companyName = Get-RowString $Row 'CompanyName'
    $vat = Get-RowString $Row 'VatNumber'
    $profileCreatedAt = [datetime]$Row['ProfileCreatedAt']
    $companyDescription = Get-RowString $Row 'CompanyDescription'
    $companyPhotoUrl = ''
    $hasCompanyPhoto = ([int]$Row['HasPhoto'] -eq 1)
    if ($hasCompanyPhoto) {
      $photoVersion = 0
      if (-not $Row.IsNull('ProfilePhotoUpdatedAt')) { $photoVersion = ([datetime]$Row['ProfilePhotoUpdatedAt']).Ticks }
      $companyPhotoUrl = "/api/profile/photo/$profileId`?v=$photoVersion"
    }
    [ordered]@{
      id = "profile-$profileId"
      profileId = $profileId
      name = $companyName
      monogram = Get-CompanyInitials $companyName
      initials = Get-CompanyInitials $companyName
      field = Get-RowString $Row 'Sector'
      sector = Get-RowString $Row 'Sector'
      city = Get-RowString $Row 'City'
      taxId = Format-VatDisplay $vat
      vat = $vat
      vatDisplay = Format-VatDisplay $vat
      verified = [bool]$Row['Verified']
      emailVerified = [bool]$Row['Verified']
      hasPhoto = $hasCompanyPhoto
      photoUrl = $companyPhotoUrl
      description = $companyDescription
      since = $profileCreatedAt.Year
    }
  } else {
    @{ masked = $true }
  }

  return [ordered]@{
    id = Get-RowString $Row 'Reference'
    dbId = [int]$Row['Id']
    isRemote = $true
    photos = @()
    companyId = $company.id
    company = $company
    category = Get-RowString $Row 'Category'
    title = Get-RowString $Row 'Title'
    summary = $summary
    details = $description
    requirements = @()
    materials = $materials
    materialsList = @($materialsList)
    attachments = @($attachments)
    budgetMin = [int]$Row['BudgetMin']
    budgetMax = [int]$Row['BudgetMax']
    deliveryWeeks = $deliveryWeeks
    deliveryDate = $deliveryUtc.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
    bidsDeadline = $bidsDeadline.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
    location = Get-RowString $Row 'Location'
    eco = [bool]$Row['Eco']
    offers = [int]$Row['Offers']
    postedAt = $postedMs
    isNew = ($postedUtc -gt [datetime]::UtcNow.AddDays(-3))
  }
}

function Get-ProjectRowById {
  param($Connection, [int]$ProjectId)
  return Invoke-SqlTable -Connection $Connection -Sql @'
SELECT TOP 1 p.*, pr.CompanyName, pr.Sector, pr.City, pr.VatNumber,
       pr.Description AS CompanyDescription, pr.CreatedAt AS ProfileCreatedAt, pr.Verified,
       CASE WHEN pr.PhotoData IS NULL THEN 0 ELSE 1 END AS HasPhoto,
       pr.PhotoUpdatedAt AS ProfilePhotoUpdatedAt
FROM dbo.Projects AS p
INNER JOIN dbo.Profiles AS pr ON pr.Id = p.ProfileId
WHERE p.Id = @id
'@ -Parameters @{ id = $ProjectId }
}

function Format-FileSizeLabel {
  param([long]$Bytes)
  if ($Bytes -ge 1048576) { return ('{0:0.0} MB' -f ($Bytes / 1048576.0)) }
  if ($Bytes -ge 1024) { return ('{0:0} KB' -f ($Bytes / 1024.0)) }
  return "$Bytes B"
}

function Get-ProjectPhotoDtos {
  param($Connection, [int]$ProjectId)
  $table = Invoke-SqlTable -Connection $Connection -Sql @'
SELECT Id FROM dbo.ProjectPhotos WHERE ProjectId = @projectId ORDER BY SortOrder, Id
'@ -Parameters @{ projectId = $ProjectId }
  $photos = @()
  foreach ($row in $table.Rows) {
    $photoId = [int]$row['Id']
    $photos += [ordered]@{
      id = $photoId
      url = "/api/projects/photo/$photoId"
    }
  }
  return @($photos)
}

function Get-ProjectAttachmentDtos {
  param($Connection, [int]$ProjectId)
  $table = Invoke-SqlTable -Connection $Connection -Sql @'
SELECT Id, FileName, ContentType, FileSize
FROM dbo.ProjectAttachments
WHERE ProjectId = @projectId
ORDER BY SortOrder, Id
'@ -Parameters @{ projectId = $ProjectId }
  $files = @()
  foreach ($row in $table.Rows) {
    $attachmentId = [int]$row['Id']
    $bytes = 0L
    if (-not $row.IsNull('FileSize')) { $bytes = [long]$row['FileSize'] }
    $files += [ordered]@{
      id = $attachmentId
      name = Get-RowString $row 'FileName'
      contentType = Get-RowString $row 'ContentType'
      bytes = $bytes
      size = Format-FileSizeLabel $bytes
      url = "/api/projects/$ProjectId/attachments/$attachmentId"
    }
  }
  return @($files)
}

function Add-ProjectMediaToDto {
  param($Connection, $Project)
  $Project.photos = @(Get-ProjectPhotoDtos -Connection $Connection -ProjectId ([int]$Project.dbId))
  $files = @(Get-ProjectAttachmentDtos -Connection $Connection -ProjectId ([int]$Project.dbId))
  if ($files.Count -gt 0) { $Project.attachments = $files }
  $Project.attachmentCount = $Project.attachments.Count
  if ($Project.company.masked) { $Project.attachments = @() }
  return $Project
}

function Get-AuthenticatedProfile {
  param($Context)
  $cookie = $Context.Request.Cookies[$sessionCookieName]
  if ($null -eq $cookie -or [string]::IsNullOrWhiteSpace($cookie.Value)) { return $null }
  $connection = New-SqlConnection $appConnectionString
  try {
    $table = Invoke-SqlTable -Connection $connection -Sql @'
SELECT TOP 1 p.*
FROM dbo.Sessions AS s
INNER JOIN dbo.Profiles AS p ON p.Id = s.ProfileId
WHERE s.Token = @token AND s.ExpiresAt > SYSUTCDATETIME()
'@ -Parameters @{ token = $cookie.Value }
    if ($table.Rows.Count -eq 0) { return $null }
    return ConvertTo-ProfileDto $table.Rows[0]
  } finally {
    $connection.Close()
  }
}

function New-SessionForProfile {
  param($Context, [int]$ProfileId)
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $token = -join ($bytes | ForEach-Object { $_.ToString('x2') })
  $expiresAt = [datetime]::UtcNow.AddDays($sessionLifetimeDays)

  $connection = New-SqlConnection $appConnectionString
  try {
    Invoke-SqlNonQuery -Connection $connection -Sql 'DELETE FROM dbo.Sessions WHERE ExpiresAt <= SYSUTCDATETIME()' | Out-Null
    Invoke-SqlNonQuery -Connection $connection -Sql @'
INSERT INTO dbo.Sessions (Token, ProfileId, ExpiresAt)
VALUES (@token, @profileId, @expiresAt)
'@ -Parameters @{ token = $token; profileId = $ProfileId; expiresAt = $expiresAt } | Out-Null
  } finally {
    $connection.Close()
  }

  $cookie = "$sessionCookieName=$token; Path=/; HttpOnly; SameSite=Lax; Max-Age=$($sessionLifetimeDays * 86400)"
  $Context.Response.AppendHeader('Set-Cookie', $cookie)
  return $token
}

function Clear-SessionCookie {
  param($Context)
  $Context.Response.AppendHeader('Set-Cookie', "$sessionCookieName=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
}

# ---------------------------------------------------------------------------
# Database initialization
# ---------------------------------------------------------------------------

function Initialize-Database {
  Write-Host '  Εκκίνηση SQL Server LocalDB…' -ForegroundColor DarkGray
  try {
    & sqllocaldb start $localDbInstance | Out-Null
  } catch {
    throw "Δεν ήταν δυνατή η εκκίνηση του SQL Server LocalDB. Ελέγξτε την εγκατάσταση SQL Server Express LocalDB."
  }

  $master = New-SqlConnection $masterConnectionString
  try {
    $databaseExists = Invoke-SqlScalar -Connection $master -Sql 'SELECT DB_ID(@name)' -Parameters @{ name = $databaseName }
    if ($null -eq $databaseExists -or $databaseExists -is [System.DBNull]) {
      Write-Host "  Δημιουργία βάσης $databaseName…" -ForegroundColor DarkGray
      Invoke-SqlNonQuery -Connection $master -Sql "CREATE DATABASE [$databaseName]" | Out-Null
    }
  } finally {
    $master.Close()
  }

  $connection = New-SqlConnection $appConnectionString
  try {
    Invoke-SqlNonQuery -Connection $connection -Sql @'
IF OBJECT_ID(N'dbo.Profiles', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Profiles (
    Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Profiles PRIMARY KEY,
    Email NVARCHAR(254) NOT NULL CONSTRAINT UQ_Profiles_Email UNIQUE,
    PasswordSalt NVARCHAR(80) NOT NULL,
    PasswordHash NVARCHAR(120) NOT NULL,
    CompanyName NVARCHAR(160) NOT NULL,
    VatNumber NVARCHAR(9) NULL,
    Sector NVARCHAR(120) NOT NULL,
    City NVARCHAR(120) NULL,
    Phone NVARCHAR(40) NULL,
    ContactName NVARCHAR(120) NULL,
    Description NVARCHAR(1200) NULL,
    Verified BIT NOT NULL CONSTRAINT DF_Profiles_Verified DEFAULT(0),
    EmailVerifiedAt DATETIME2(0) NULL,
    VerificationSalt NVARCHAR(80) NULL,
    VerificationCodeHash NVARCHAR(120) NULL,
    VerificationExpiresAt DATETIME2(0) NULL,
    VerificationAttempts INT NOT NULL CONSTRAINT DF_Profiles_VerificationAttempts DEFAULT(0),
    VerificationSentAt DATETIME2(0) NULL,
    PhotoData VARBINARY(MAX) NULL,
    PhotoContentType NVARCHAR(64) NULL,
    PhotoUpdatedAt DATETIME2(0) NULL,
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Profiles_CreatedAt DEFAULT(SYSUTCDATETIME()),
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Profiles_UpdatedAt DEFAULT(SYSUTCDATETIME())
  );
END
ELSE
BEGIN
  IF EXISTS (SELECT 1 FROM sys.key_constraints WHERE parent_object_id = OBJECT_ID(N'dbo.Profiles') AND name = N'UQ_Profiles_Vat')
  BEGIN
    ALTER TABLE dbo.Profiles DROP CONSTRAINT UQ_Profiles_Vat;
  END
  IF EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.Profiles') AND name = N'UQ_Profiles_Vat')
  BEGIN
    DROP INDEX UQ_Profiles_Vat ON dbo.Profiles;
  END
  IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Profiles') AND name = N'VatNumber' AND is_nullable = 0)
  BEGIN
    ALTER TABLE dbo.Profiles ALTER COLUMN VatNumber NVARCHAR(9) NULL;
  END
  IF COL_LENGTH(N'dbo.Profiles', N'EmailVerifiedAt') IS NULL
  BEGIN
    ALTER TABLE dbo.Profiles ADD EmailVerifiedAt DATETIME2(0) NULL;
  END
  IF COL_LENGTH(N'dbo.Profiles', N'VerificationSalt') IS NULL
  BEGIN
    ALTER TABLE dbo.Profiles ADD VerificationSalt NVARCHAR(80) NULL;
  END
  IF COL_LENGTH(N'dbo.Profiles', N'VerificationCodeHash') IS NULL
  BEGIN
    ALTER TABLE dbo.Profiles ADD VerificationCodeHash NVARCHAR(120) NULL;
  END
  IF COL_LENGTH(N'dbo.Profiles', N'VerificationExpiresAt') IS NULL
  BEGIN
    ALTER TABLE dbo.Profiles ADD VerificationExpiresAt DATETIME2(0) NULL;
  END
  IF COL_LENGTH(N'dbo.Profiles', N'VerificationAttempts') IS NULL
  BEGIN
    ALTER TABLE dbo.Profiles ADD VerificationAttempts INT NOT NULL CONSTRAINT DF_Profiles_VerificationAttempts DEFAULT(0) WITH VALUES;
  END
  IF COL_LENGTH(N'dbo.Profiles', N'VerificationSentAt') IS NULL
  BEGIN
    ALTER TABLE dbo.Profiles ADD VerificationSentAt DATETIME2(0) NULL;
  END
  IF COL_LENGTH(N'dbo.Profiles', N'PhotoData') IS NULL
  BEGIN
    ALTER TABLE dbo.Profiles ADD PhotoData VARBINARY(MAX) NULL;
  END
  IF COL_LENGTH(N'dbo.Profiles', N'PhotoContentType') IS NULL
  BEGIN
    ALTER TABLE dbo.Profiles ADD PhotoContentType NVARCHAR(64) NULL;
  END
  IF COL_LENGTH(N'dbo.Profiles', N'PhotoUpdatedAt') IS NULL
  BEGIN
    ALTER TABLE dbo.Profiles ADD PhotoUpdatedAt DATETIME2(0) NULL;
  END
  EXEC(N'UPDATE dbo.Profiles
         SET EmailVerifiedAt = COALESCE(EmailVerifiedAt, CreatedAt)
         WHERE Verified = 1 AND EmailVerifiedAt IS NULL;');
END
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.Profiles') AND name = N'UX_Profiles_VatNumber')
BEGIN
  CREATE UNIQUE INDEX UX_Profiles_VatNumber ON dbo.Profiles(VatNumber)
  WHERE VatNumber IS NOT NULL AND VatNumber <> '';
END
IF OBJECT_ID(N'dbo.ProfileEditTokens', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.ProfileEditTokens (
    Token CHAR(64) NOT NULL CONSTRAINT PK_ProfileEditTokens PRIMARY KEY,
    ProfileId INT NOT NULL,
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_ProfileEditTokens_CreatedAt DEFAULT(SYSUTCDATETIME()),
    ExpiresAt DATETIME2(0) NOT NULL,
    CONSTRAINT FK_ProfileEditTokens_Profiles FOREIGN KEY (ProfileId) REFERENCES dbo.Profiles(Id) ON DELETE CASCADE
  );
  CREATE INDEX IX_ProfileEditTokens_ProfileId ON dbo.ProfileEditTokens(ProfileId);
  CREATE INDEX IX_ProfileEditTokens_ExpiresAt ON dbo.ProfileEditTokens(ExpiresAt);
END
IF OBJECT_ID(N'dbo.Sessions', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Sessions (
    Token CHAR(64) NOT NULL CONSTRAINT PK_Sessions PRIMARY KEY,
    ProfileId INT NOT NULL,
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Sessions_CreatedAt DEFAULT(SYSUTCDATETIME()),
    ExpiresAt DATETIME2(0) NOT NULL,
    CONSTRAINT FK_Sessions_Profiles FOREIGN KEY (ProfileId) REFERENCES dbo.Profiles(Id) ON DELETE CASCADE
  );
  CREATE INDEX IX_Sessions_ProfileId ON dbo.Sessions(ProfileId);
  CREATE INDEX IX_Sessions_ExpiresAt ON dbo.Sessions(ExpiresAt);
END
IF OBJECT_ID(N'dbo.Projects', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Projects (
    Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Projects PRIMARY KEY,
    Reference NVARCHAR(20) NOT NULL CONSTRAINT UQ_Projects_Reference UNIQUE,
    ProfileId INT NOT NULL,
    Title NVARCHAR(160) NOT NULL,
    Category NVARCHAR(32) NOT NULL,
    Description NVARCHAR(1200) NOT NULL,
    Materials NVARCHAR(180) NULL,
    BudgetMin INT NOT NULL,
    BudgetMax INT NOT NULL,
    DeliveryDate DATE NOT NULL,
    Location NVARCHAR(80) NOT NULL,
    Eco BIT NOT NULL CONSTRAINT DF_Projects_Eco DEFAULT(0),
    Attachments NVARCHAR(MAX) NULL,
    Offers INT NOT NULL CONSTRAINT DF_Projects_Offers DEFAULT(0),
    PostedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Projects_PostedAt DEFAULT(SYSUTCDATETIME()),
    CONSTRAINT FK_Projects_Profiles FOREIGN KEY (ProfileId) REFERENCES dbo.Profiles(Id) ON DELETE CASCADE
  );
  CREATE INDEX IX_Projects_ProfileId ON dbo.Projects(ProfileId);
  CREATE INDEX IX_Projects_PostedAt ON dbo.Projects(PostedAt DESC);
END
IF OBJECT_ID(N'dbo.ProjectPhotos', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.ProjectPhotos (
    Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ProjectPhotos PRIMARY KEY,
    ProjectId INT NOT NULL,
    PhotoData VARBINARY(MAX) NOT NULL,
    ContentType NVARCHAR(40) NOT NULL,
    SortOrder INT NOT NULL CONSTRAINT DF_ProjectPhotos_SortOrder DEFAULT(0),
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_ProjectPhotos_CreatedAt DEFAULT(SYSUTCDATETIME()),
    CONSTRAINT FK_ProjectPhotos_Projects FOREIGN KEY (ProjectId) REFERENCES dbo.Projects(Id) ON DELETE CASCADE
  );
  CREATE INDEX IX_ProjectPhotos_ProjectId ON dbo.ProjectPhotos(ProjectId);
END
IF OBJECT_ID(N'dbo.ProjectAttachments', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.ProjectAttachments (
    Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ProjectAttachments PRIMARY KEY,
    ProjectId INT NOT NULL,
    FileName NVARCHAR(160) NOT NULL,
    ContentType NVARCHAR(100) NOT NULL,
    FileSize BIGINT NOT NULL,
    FileData VARBINARY(MAX) NOT NULL,
    SortOrder INT NOT NULL CONSTRAINT DF_ProjectAttachments_SortOrder DEFAULT(0),
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_ProjectAttachments_CreatedAt DEFAULT(SYSUTCDATETIME()),
    CONSTRAINT FK_ProjectAttachments_Projects FOREIGN KEY (ProjectId) REFERENCES dbo.Projects(Id) ON DELETE CASCADE
  );
  CREATE INDEX IX_ProjectAttachments_ProjectId ON dbo.ProjectAttachments(ProjectId);
END
IF OBJECT_ID(N'dbo.ProjectOffers', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.ProjectOffers (
    Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ProjectOffers PRIMARY KEY,
    Reference NVARCHAR(20) NOT NULL CONSTRAINT UQ_ProjectOffers_Reference UNIQUE,
    ProjectId INT NOT NULL,
    ProfileId INT NOT NULL,
    Price INT NOT NULL,
    DeliveryWeeks INT NOT NULL,
    Note NVARCHAR(600) NOT NULL,
    Certified BIT NOT NULL CONSTRAINT DF_ProjectOffers_Certified DEFAULT(0),
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_ProjectOffers_CreatedAt DEFAULT(SYSUTCDATETIME()),
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_ProjectOffers_UpdatedAt DEFAULT(SYSUTCDATETIME()),
    CONSTRAINT FK_ProjectOffers_Projects FOREIGN KEY (ProjectId) REFERENCES dbo.Projects(Id) ON DELETE CASCADE,
    CONSTRAINT FK_ProjectOffers_Profiles FOREIGN KEY (ProfileId) REFERENCES dbo.Profiles(Id),
    CONSTRAINT UQ_ProjectOffers_ProjectProfile UNIQUE (ProjectId, ProfileId)
  );
  CREATE INDEX IX_ProjectOffers_ProfileId ON dbo.ProjectOffers(ProfileId);
  CREATE INDEX IX_ProjectOffers_ProjectId ON dbo.ProjectOffers(ProjectId);
END
IF OBJECT_ID(N'dbo.ChatMessages', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.ChatMessages (
    Id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    SenderId INT NOT NULL REFERENCES dbo.Profiles(Id),
    RecipientId INT NOT NULL REFERENCES dbo.Profiles(Id),
    Body NVARCHAR(2000) NOT NULL CHECK (LEN(Body) > 0),
    CreatedAt DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    ReadAt DATETIME2(3) NULL,
    CHECK (SenderId <> RecipientId)
  );
  CREATE INDEX IX_ChatSender ON dbo.ChatMessages(SenderId, RecipientId, Id DESC);
  CREATE INDEX IX_ChatRecipient ON dbo.ChatMessages(RecipientId, SenderId, Id DESC);
END
'@ | Out-Null

    $demoEmail = 'demo@archeton.gr'
    $existing = Invoke-SqlScalar -Connection $connection -Sql 'SELECT COUNT(*) FROM dbo.Profiles WHERE Email = @email' -Parameters @{ email = $demoEmail }
    if ([int]$existing -eq 0) {
      $salt = New-PasswordSalt
      $hash = Get-PasswordHash -Password 'Demo1234!' -Salt $salt
      Invoke-SqlNonQuery -Connection $connection -Sql @'
INSERT INTO dbo.Profiles
  (Email, PasswordSalt, PasswordHash, CompanyName, VatNumber, Sector, City, Phone, ContactName, Description, Verified, EmailVerifiedAt)
VALUES
  (@email, @salt, @hash, @companyName, @vat, @sector, @city, @phone, @contact, @description, 1, SYSUTCDATETIME())
'@ -Parameters @{
        email = $demoEmail
        salt = [Convert]::ToBase64String($salt)
        hash = [Convert]::ToBase64String($hash)
        companyName = 'ARCHETON Architects Μ.Ι.Κ.Ε.'
        vat = '801745672'
        sector = 'Αρχιτεκτονικό γραφείο'
        city = 'Θεσσαλονίκη'
        phone = '+30 2310 000 000'
        contact = 'Αλέξανδρος Μιχαηλίδης'
        description = 'Αρχιτεκτονικό γραφείο με έμφαση σε boutique ξενοδοχεία, κατοικίες και χώρους εστίασης. Συντονίζουμε μελετητικές ομάδες και εξειδικευμένους κατασκευαστές σε έργα υψηλών προδιαγραφών σε όλη την Ελλάδα.'
      } | Out-Null
      Write-Host '  Δημιουργήθηκε demo προφίλ: demo@archeton.gr / Demo1234!' -ForegroundColor DarkGray
    }
  } finally {
    $connection.Close()
  }
}

# ---------------------------------------------------------------------------
# HTTP helpers
# ---------------------------------------------------------------------------

function Write-JsonResponse {
  param($Context, [int]$StatusCode, $Payload)
  $json = $Payload | ConvertTo-Json -Depth 10 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $Context.Response.StatusCode = $StatusCode
  $Context.Response.ContentType = 'application/json; charset=utf-8'
  $Context.Response.Headers['Cache-Control'] = 'no-store'
  $Context.Response.ContentLength64 = $bytes.Length
  $Context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  $Context.Response.OutputStream.Close()
}

function Write-ApiError {
  param($Context, [int]$StatusCode, [string]$Message, [string]$Field = $null)
  $payload = [ordered]@{ ok = $false; error = $Message }
  if (-not [string]::IsNullOrWhiteSpace($Field)) { $payload.field = $Field }
  Write-JsonResponse -Context $Context -StatusCode $StatusCode -Payload $payload
}

function Read-JsonBody {
  param($Context, [int]$MaxBytes = $maxBodyBytes)
  if ($Context.Request.ContentLength64 -gt $MaxBytes) { return $null }
  $reader = New-Object System.IO.StreamReader($Context.Request.InputStream, [System.Text.Encoding]::UTF8)
  try { $raw = $reader.ReadToEnd() } finally { $reader.Close() }
  if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
  if ([System.Text.Encoding]::UTF8.GetByteCount($raw) -gt $MaxBytes) { return $null }
  try { return ($raw | ConvertFrom-Json) } catch { return $null }
}

function Get-BodyString {
  param($Body, [string]$Name)
  if ($null -eq $Body) { return '' }
  $value = $Body.$Name
  if ($null -eq $value) { return '' }
  return ([string]$value).Trim()
}

function Get-BodyInt {
  param($Body, [string]$Name)
  if ($null -eq $Body) { return 0 }
  $value = $Body.$Name
  if ($null -eq $value) { return 0 }
  $number = 0
  if ([int]::TryParse(([string]$value), [ref]$number)) { return $number }
  return 0
}

function Test-EmailAddress {
  param([string]$Email)
  return ($Email -match '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$')
}

function Get-ContentType {
  param([string]$Extension)
  switch ($Extension.ToLowerInvariant()) {
    '.html' { return 'text/html; charset=utf-8' }
    '.css' { return 'text/css; charset=utf-8' }
    '.js' { return 'application/javascript; charset=utf-8' }
    '.svg' { return 'image/svg+xml' }
    '.png' { return 'image/png' }
    '.ico' { return 'image/x-icon' }
    '.woff2' { return 'font/woff2' }
    default { return $null }
  }
}

function Send-StaticFile {
  param($Context, [string]$RequestPath)
  $relative = if ($RequestPath -eq '/' -or [string]::IsNullOrWhiteSpace($RequestPath)) { 'index.html' } else { $RequestPath.TrimStart('/') }
  try { $relative = [System.Uri]::UnescapeDataString($relative) } catch { }
  $relative = $relative -replace '\\', '/'
  if ($relative -match '(^|/)\.\.?($|/)') {
    Write-JsonResponse -Context $Context -StatusCode 404 -Payload @{ ok = $false; error = 'Δεν βρέθηκε.' }
    return
  }
  $extension = [System.IO.Path]::GetExtension($relative)
  $contentType = Get-ContentType $extension
  if ($null -eq $contentType) {
    Write-JsonResponse -Context $Context -StatusCode 404 -Payload @{ ok = $false; error = 'Δεν βρέθηκε.' }
    return
  }
  $fullPath = [System.IO.Path]::GetFullPath((Join-Path $root $relative))
  $rootPath = [System.IO.Path]::GetFullPath($root).TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
  if (-not $fullPath.StartsWith($rootPath, [System.StringComparison]::OrdinalIgnoreCase)) {
    Write-JsonResponse -Context $Context -StatusCode 404 -Payload @{ ok = $false; error = 'Δεν βρέθηκε.' }
    return
  }
  if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
    Write-JsonResponse -Context $Context -StatusCode 404 -Payload @{ ok = $false; error = 'Δεν βρέθηκε.' }
    return
  }
  $bytes = [System.IO.File]::ReadAllBytes($fullPath)
  $Context.Response.StatusCode = 200
  $Context.Response.ContentType = $contentType
  $Context.Response.Headers['Cache-Control'] = 'no-store'
  $Context.Response.ContentLength64 = $bytes.Length
  $Context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  $Context.Response.OutputStream.Close()
}

# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------

function ConvertTo-ChatMessage {
  param($Row, [int]$Me)
  $mine = [int]$Row['SenderId'] -eq $Me
  return [ordered]@{
    id = [long]$Row['Id']
    mine = $mine
    text = Get-RowString $Row 'Body'
    createdAt = ([datetime]$Row['CreatedAt']).ToString('o') + 'Z'
    unread = (-not $mine -and $Row.IsNull('ReadAt'))
  }
}

function Handle-ChatRequest {
  param($Context, $Method, $PeerId, [bool]$MarkRead)
  $current = Get-AuthenticatedProfile -Context $Context
  if ($null -eq $current) {
    Write-ApiError $Context 401 'Απαιτείται σύνδεση.'
    return
  }
  $me = [int]$current.id
  $connection = New-SqlConnection $appConnectionString
  try {
    if (!$PeerId) {
      $rows = Invoke-SqlTable $connection -Parameters @{ me = $me } -Sql @'
WITH Sides AS (
  SELECT Id, RecipientId AS PeerId, Body, CreatedAt, 1 AS Mine, 0 AS Unread
  FROM dbo.ChatMessages WHERE SenderId = @me
  UNION ALL
  SELECT Id, SenderId, Body, CreatedAt, 0, CASE WHEN ReadAt IS NULL THEN 1 ELSE 0 END
  FROM dbo.ChatMessages WHERE RecipientId = @me
), Ranked AS (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY PeerId ORDER BY Id DESC) AS Pos,
         SUM(Unread) OVER (PARTITION BY PeerId) AS UnreadCount FROM Sides
)
SELECT r.PeerId, r.Mine, r.CreatedAt, LEFT(r.Body, 140) AS Preview, r.UnreadCount,
       p.CompanyName, p.PhotoUpdatedAt, CASE WHEN p.PhotoData IS NULL THEN 0 ELSE 1 END AS HasPhoto
FROM Ranked r JOIN dbo.Profiles p ON p.Id = r.PeerId
WHERE r.Pos = 1 ORDER BY r.Id DESC
'@
      $chats = foreach ($row in $rows.Rows) {
        $id = [int]$row['PeerId']
        $name = Get-RowString $row 'CompanyName'
        $photo = ''
        if ([int]$row['HasPhoto']) {
          $v = if ($row.IsNull('PhotoUpdatedAt')) { 0 } else { ([datetime]$row['PhotoUpdatedAt']).Ticks }
          $photo = "/api/profile/photo/$id`?v=$v"
        }
        [ordered]@{
          profileId = $id
          name = $name
          initials = Get-CompanyInitials $name
          photoUrl = $photo
          preview = Get-RowString $row 'Preview'
          mine = [bool]$row['Mine']
          updatedAt = ([datetime]$row['CreatedAt']).ToString('o') + 'Z'
          unread = [int]$row['UnreadCount']
        }
      }
      Write-JsonResponse $Context 200 @{ ok = $true; chats = @($chats) }
      return
    }

    $peer = 0
    if (![int]::TryParse($PeerId, [ref]$peer) -or $peer -le 0 -or $peer -eq $me) {
      Write-ApiError $Context 400 'Μη έγκυρος παραλήπτης.'
      return
    }
    $params = @{ me = $me; peer = $peer }
    if ($Method -eq 'POST') {
      $body = Read-JsonBody -Context $Context -MaxBytes 16384
      if ($MarkRead) {
        $through = 0L
        if (![long]::TryParse([string]$body.through, [ref]$through) -or $through -le 0) {
          Write-ApiError $Context 400 'Μη έγκυρο μήνυμα.'
          return
        }
        $params.through = $through
        Invoke-SqlNonQuery $connection -Parameters $params -Sql @'
UPDATE dbo.ChatMessages SET ReadAt = SYSUTCDATETIME()
WHERE RecipientId = @me AND SenderId = @peer AND ReadAt IS NULL AND Id <= @through
'@ | Out-Null
        Write-JsonResponse $Context 200 @{ ok = $true }
        return
      }
      $text = Get-BodyString $body 'text'
      if ($body.text -isnot [string] -or !$text -or $text.Length -gt 2000 -or $text.Contains([char]0)) {
        Write-ApiError $Context 400 'Γράψτε μήνυμα έως 2.000 χαρακτήρες.'
        return
      }
      $params.text = $text
      $result = Invoke-SqlTable $connection -Parameters $params -Sql @'
INSERT INTO dbo.ChatMessages (SenderId, RecipientId, Body)
OUTPUT inserted.*
SELECT @me, Id, @text FROM dbo.Profiles WHERE Id = @peer AND Verified = 1
'@
      if (!$result.Rows.Count) {
        Write-ApiError $Context 404 'Η επιχείρηση δεν είναι διαθέσιμη.'
        return
      }
      Write-JsonResponse $Context 201 @{ ok = $true; message = ConvertTo-ChatMessage $result.Rows[0] $me }
      return
    }

    foreach ($key in @('before', 'after')) {
      $raw = $Context.Request.QueryString[$key]
      $cursor = 0L
      if ($raw -and (![long]::TryParse($raw, [ref]$cursor) -or $cursor -lt 0)) {
        Write-ApiError $Context 400 'Μη έγκυρο όριο μηνυμάτων.'
        return
      }
      $params[$key] = $cursor
    }
    if ($params.before -and $params.after) {
      Write-ApiError $Context 400 'Μη έγκυρο όριο μηνυμάτων.'
      return
    }
    $order = if ($params.after) { 'ASC' } else { 'DESC' }
    $rows = Invoke-SqlTable $connection -Parameters $params -Sql @"
SELECT TOP (51) * FROM dbo.ChatMessages
WHERE ((SenderId = @me AND RecipientId = @peer) OR (SenderId = @peer AND RecipientId = @me))
  AND Id > @after AND (@before = 0 OR Id < @before)
ORDER BY Id $order
"@
    $messages = @()
    foreach ($row in $rows.Rows) {
      if ($messages.Count -eq 50) { break }
      $messages += ConvertTo-ChatMessage $row $me
    }
    if (!$params.after) { [array]::Reverse($messages) }
    Write-JsonResponse $Context 200 @{ ok = $true; messages = $messages; hasMore = ($rows.Rows.Count -gt 50) }
  } finally {
    $connection.Close()
  }
}

function Handle-ApiRequest {
  param($Context, [string]$RequestPath, [string]$Method)
  $route = "$Method $RequestPath"

  if ($route -eq 'GET /api/chats') {
    Handle-ChatRequest $Context $Method $null $false
    return
  }
  if ($RequestPath -match '^/api/chats/([0-9]+)(/read)?$' -and
      ($Method -eq 'POST' -or ($Method -eq 'GET' -and !$Matches[2]))) {
    Handle-ChatRequest $Context $Method $Matches[1] ([bool]$Matches[2])
    return
  }

  if ($Method -eq 'GET' -and $RequestPath -match '^/api/profile/photo/(\d+)$') {
    $photoProfileId = [int]$Matches[1]
    if ($null -eq (Get-AuthenticatedProfile -Context $Context)) {
      Write-ApiError -Context $Context -StatusCode 401 -Message 'Απαιτείται σύνδεση.'
      return
    }
    $connection = New-SqlConnection $appConnectionString
    try {
      $table = Invoke-SqlTable -Connection $connection -Sql @'
SELECT TOP 1 PhotoData, PhotoContentType FROM dbo.Profiles WHERE Id = @id
'@ -Parameters @{ id = $photoProfileId }
      if ($table.Rows.Count -eq 0 -or $table.Rows[0].IsNull('PhotoData')) {
        Write-ApiError -Context $Context -StatusCode 404 -Message 'Η φωτογραφία δεν βρέθηκε.'
        return
      }
      $bytes = [byte[]]$table.Rows[0]['PhotoData']
      if ($bytes.Length -eq 0) {
        Write-ApiError -Context $Context -StatusCode 404 -Message 'Η φωτογραφία δεν βρέθηκε.'
        return
      }
      $contentType = 'image/jpeg'
      if (-not $table.Rows[0].IsNull('PhotoContentType')) {
        $storedType = [string]$table.Rows[0]['PhotoContentType']
        if (-not [string]::IsNullOrWhiteSpace($storedType)) { $contentType = $storedType }
      }
      $Context.Response.StatusCode = 200
      $Context.Response.ContentType = $contentType
      $Context.Response.Headers['Cache-Control'] = 'private, no-store'
      $Context.Response.ContentLength64 = $bytes.Length
      $Context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
      $Context.Response.OutputStream.Close()
      return
    } finally {
      $connection.Close()
    }
  }

  if ($Method -eq 'GET' -and $RequestPath -match '^/api/projects/photo/(\d+)$') {
    $projectPhotoId = [int]$Matches[1]
    $connection = New-SqlConnection $appConnectionString
    try {
      $table = Invoke-SqlTable -Connection $connection -Sql @'
SELECT TOP 1 PhotoData, ContentType FROM dbo.ProjectPhotos WHERE Id = @id
'@ -Parameters @{ id = $projectPhotoId }
      if ($table.Rows.Count -eq 0 -or $table.Rows[0].IsNull('PhotoData')) {
        Write-ApiError -Context $Context -StatusCode 404 -Message 'Η φωτογραφία δεν βρέθηκε.'
        return
      }
      $bytes = [byte[]]$table.Rows[0]['PhotoData']
      if ($bytes.Length -eq 0) {
        Write-ApiError -Context $Context -StatusCode 404 -Message 'Η φωτογραφία δεν βρέθηκε.'
        return
      }
      $contentType = 'image/jpeg'
      if (-not $table.Rows[0].IsNull('ContentType')) {
        $storedType = [string]$table.Rows[0]['ContentType']
        if (-not [string]::IsNullOrWhiteSpace($storedType)) { $contentType = $storedType }
      }
      $Context.Response.StatusCode = 200
      $Context.Response.ContentType = $contentType
      $Context.Response.Headers['Cache-Control'] = 'public, max-age=3600'
      $Context.Response.ContentLength64 = $bytes.Length
      $Context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
      $Context.Response.OutputStream.Close()
      return
    } finally {
      $connection.Close()
    }
  }

  if ($Method -eq 'GET' -and $RequestPath -match '^/api/projects/(\d+)/attachments/(\d+)$') {
    $attachmentProjectId = [int]$Matches[1]
    $attachmentId = [int]$Matches[2]
    $current = Get-AuthenticatedProfile -Context $Context
    if ($null -eq $current) {
      Write-ApiError -Context $Context -StatusCode 401 -Message 'Συνδεθείτε για να κατεβάσετε τα αρχεία της αγγελίας.'
      return
    }
    $connection = New-SqlConnection $appConnectionString
    try {
      $table = Invoke-SqlTable -Connection $connection -Sql @'
SELECT TOP 1 FileName, ContentType, FileData
FROM dbo.ProjectAttachments
WHERE Id = @id AND ProjectId = @projectId
'@ -Parameters @{ id = $attachmentId; projectId = $attachmentProjectId }
      if ($table.Rows.Count -eq 0 -or $table.Rows[0].IsNull('FileData')) {
        Write-ApiError -Context $Context -StatusCode 404 -Message 'Το αρχείο δεν βρέθηκε.'
        return
      }
      $bytes = [byte[]]$table.Rows[0]['FileData']
      $fileName = Get-RowString $table.Rows[0] 'FileName'
      if ([string]::IsNullOrWhiteSpace($fileName)) { $fileName = 'archive.bin' }
      $contentType = 'application/octet-stream'
      if (-not $table.Rows[0].IsNull('ContentType')) {
        $storedType = [string]$table.Rows[0]['ContentType']
        if (-not [string]::IsNullOrWhiteSpace($storedType)) { $contentType = $storedType }
      }
      $extension = [System.IO.Path]::GetExtension($fileName)
      if ([string]::IsNullOrWhiteSpace($extension)) { $extension = '.bin' }
      $fallbackName = 'download' + $extension
      $encodedName = [System.Uri]::EscapeDataString($fileName)
      $Context.Response.StatusCode = 200
      $Context.Response.ContentType = $contentType
      $Context.Response.Headers['Content-Disposition'] = "attachment; filename=""$fallbackName""; filename*=UTF-8''$encodedName"
      $Context.Response.Headers['Cache-Control'] = 'private, no-store'
      $Context.Response.ContentLength64 = $bytes.Length
      $Context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
      $Context.Response.OutputStream.Close()
      return
    } finally {
      $connection.Close()
    }
  }

  if ($Method -eq 'POST' -and $RequestPath -match '^/api/projects/(\d+)/photos$') {
    $photoProjectId = [int]$Matches[1]
    $current = Get-AuthenticatedProfile -Context $Context
    if ($null -eq $current) {
      Write-ApiError -Context $Context -StatusCode 401 -Message 'Απαιτείται σύνδεση.'
      return
    }
    $body = Read-JsonBody -Context $Context -MaxBytes (3 * 1024 * 1024)
    if ($null -eq $body) {
      Write-ApiError -Context $Context -StatusCode 400 -Message 'Η φωτογραφία είναι πολύ μεγάλη ή μη έγκυρη.'
      return
    }
    $connection = New-SqlConnection $appConnectionString
    try {
      $ownerId = Invoke-SqlScalar -Connection $connection -Sql 'SELECT TOP 1 ProfileId FROM dbo.Projects WHERE Id = @id' -Parameters @{ id = $photoProjectId }
      if ($null -eq $ownerId -or $ownerId -is [System.DBNull]) {
        Write-ApiError -Context $Context -StatusCode 404 -Message 'Η αγγελία δεν βρέθηκε.'
        return
      }
      if ([int]$ownerId -ne [int]$current.id) {
        Write-ApiError -Context $Context -StatusCode 403 -Message 'Μπορείτε να προσθέσετε φωτογραφίες μόνο σε δική σας αγγελία.'
        return
      }
      $existingCount = Invoke-SqlScalar -Connection $connection -Sql 'SELECT COUNT(*) FROM dbo.ProjectPhotos WHERE ProjectId = @id' -Parameters @{ id = $photoProjectId }
      if ([int]$existingCount -ge $maxProjectPhotos) {
        Write-ApiError -Context $Context -StatusCode 400 -Message "Μπορείτε να προσθέσετε έως $maxProjectPhotos φωτογραφίες."
        return
      }
      $dataUrl = [string]$body.dataUrl
      if ($dataUrl -notmatch '^data:(image/(?:png|jpeg|webp));base64,(.+)$') {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Η φωτογραφία πρέπει να είναι JPG, PNG ή WebP.' -Field 'photo'
        return
      }
      $contentType = $Matches[1]
      $base64 = $Matches[2] -replace '\s', ''
      try { $photoBytes = [Convert]::FromBase64String($base64) } catch {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Η φωτογραφία δεν είναι έγκυρη.' -Field 'photo'
        return
      }
      if ($photoBytes.Length -eq 0 -or $photoBytes.Length -gt $maxProjectPhotoBytes) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Η φωτογραφία δεν μπορεί να ξεπερνά τα 2 MB.' -Field 'photo'
        return
      }
      if (-not (Test-ImageSignature -Bytes $photoBytes -ContentType $contentType)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Το αρχείο δεν είναι έγκυρη εικόνα JPG, PNG ή WebP.' -Field 'photo'
        return
      }
      $photoId = Invoke-SqlScalar -Connection $connection -Sql @'
INSERT INTO dbo.ProjectPhotos (ProjectId, PhotoData, ContentType, SortOrder)
VALUES (@projectId, @photoData, @contentType, @sortOrder);
SELECT CAST(SCOPE_IDENTITY() AS INT);
'@ -Parameters @{
        projectId = $photoProjectId
        photoData = $photoBytes
        contentType = $contentType
        sortOrder = [int]$existingCount
      }
      $photo = [ordered]@{ id = [int]$photoId; url = "/api/projects/photo/$([int]$photoId)" }
      Write-JsonResponse -Context $Context -StatusCode 201 -Payload @{ ok = $true; photo = $photo }
      return
    } finally {
      $connection.Close()
    }
  }

  if ($Method -eq 'POST' -and $RequestPath -match '^/api/projects/(\d+)/attachments$') {
    $attachmentProjectId = [int]$Matches[1]
    $current = Get-AuthenticatedProfile -Context $Context
    if ($null -eq $current) {
      Write-ApiError -Context $Context -StatusCode 401 -Message 'Απαιτείται σύνδεση.'
      return
    }
    if ($Context.Request.ContentLength64 -gt $maxUploadBytes) {
      Write-ApiError -Context $Context -StatusCode 413 -Message 'Το αρχείο δεν μπορεί να ξεπερνά τα 15 MB.'
      return
    }
    $body = Read-JsonBody -Context $Context -MaxBytes $maxUploadBytes
    if ($null -eq $body) {
      Write-ApiError -Context $Context -StatusCode 400 -Message 'Το αρχείο είναι πολύ μεγάλο ή μη έγκυρο.'
      return
    }
    $connection = New-SqlConnection $appConnectionString
    try {
      $ownerId = Invoke-SqlScalar -Connection $connection -Sql 'SELECT TOP 1 ProfileId FROM dbo.Projects WHERE Id = @id' -Parameters @{ id = $attachmentProjectId }
      if ($null -eq $ownerId -or $ownerId -is [System.DBNull]) {
        Write-ApiError -Context $Context -StatusCode 404 -Message 'Η αγγελία δεν βρέθηκε.'
        return
      }
      if ([int]$ownerId -ne [int]$current.id) {
        Write-ApiError -Context $Context -StatusCode 403 -Message 'Μπορείτε να προσθέσετε αρχεία μόνο σε δική σας αγγελία.'
        return
      }
      $existingCount = Invoke-SqlScalar -Connection $connection -Sql 'SELECT COUNT(*) FROM dbo.ProjectAttachments WHERE ProjectId = @id' -Parameters @{ id = $attachmentProjectId }
      if ([int]$existingCount -ge $maxProjectAttachments) {
        Write-ApiError -Context $Context -StatusCode 400 -Message "Μπορείτε να επισυνάψετε έως $maxProjectAttachments αρχεία."
        return
      }
      $fileName = (Get-BodyString $body 'name')
      if ([string]::IsNullOrWhiteSpace($fileName)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Το όνομα αρχείου είναι υποχρεωτικό.' -Field 'file'
        return
      }
      if ($fileName.Length -gt 140) { $fileName = $fileName.Substring(0, 140) }
      $extension = [System.IO.Path]::GetExtension($fileName).ToLowerInvariant()
      $allowedExtensions = @('.pdf', '.dwg', '.dxf', '.step', '.stp', '.iges', '.igs', '.3dm', '.zip', '.jpg', '.jpeg', '.png')
      if (-not ($allowedExtensions -contains $extension)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Ο τύπος αρχείου δεν υποστηρίζεται.' -Field 'file'
        return
      }
      $contentType = Get-BodyString $body 'contentType'
      if ([string]::IsNullOrWhiteSpace($contentType) -or $contentType.Length -gt 100) { $contentType = 'application/octet-stream' }
      $base64 = [string]$body.data
      $base64 = $base64 -replace '\s', ''
      if ([string]::IsNullOrWhiteSpace($base64)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Το αρχείο είναι κενό.' -Field 'file'
        return
      }
      try { $fileBytes = [Convert]::FromBase64String($base64) } catch {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Το αρχείο δεν είναι έγκυρο.' -Field 'file'
        return
      }
      if ($fileBytes.Length -eq 0 -or $fileBytes.Length -gt $maxProjectAttachmentBytes) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Κάθε αρχείο μπορεί να είναι έως 15 MB.' -Field 'file'
        return
      }
      $attachmentId = Invoke-SqlScalar -Connection $connection -Sql @'
INSERT INTO dbo.ProjectAttachments (ProjectId, FileName, ContentType, FileSize, FileData, SortOrder)
VALUES (@projectId, @fileName, @contentType, @fileSize, @fileData, @sortOrder);
SELECT CAST(SCOPE_IDENTITY() AS INT);
'@ -Parameters @{
        projectId = $attachmentProjectId
        fileName = $fileName
        contentType = $contentType
        fileSize = [long]$fileBytes.Length
        fileData = $fileBytes
        sortOrder = [int]$existingCount
      }
      $attachment = [ordered]@{
        id = [int]$attachmentId
        name = $fileName
        contentType = $contentType
        bytes = [long]$fileBytes.Length
        size = Format-FileSizeLabel ([long]$fileBytes.Length)
        url = "/api/projects/$attachmentProjectId/attachments/$([int]$attachmentId)"
      }
      Write-JsonResponse -Context $Context -StatusCode 201 -Payload @{ ok = $true; attachment = $attachment }
      return
    } finally {
      $connection.Close()
    }
  }

  if ($Method -eq 'POST' -and $RequestPath -match '^/api/projects/(\d+)/offers$') {
    $offerProjectId = [int]$Matches[1]
    $current = Get-AuthenticatedProfile -Context $Context
    if ($null -eq $current) {
      Write-ApiError -Context $Context -StatusCode 401 -Message 'Συνδεθείτε για να υποβάλετε προσφορά.'
      return
    }
    $body = Read-JsonBody -Context $Context
    if ($null -eq $body) {
      Write-ApiError -Context $Context -StatusCode 400 -Message 'Μη έγκυρο αίτημα.'
      return
    }
    $price = Get-BodyInt $body 'price'
    $weeks = Get-BodyInt $body 'weeks'
    $note = Get-BodyString $body 'note'
    $certified = $false
    if ($null -ne $body.cert) { $certified = [bool]$body.cert }
    if ($price -lt 100 -or $price -gt 100000000) {
      Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε έγκυρη τιμή προσφοράς.' -Field 'price'
      return
    }
    if ($weeks -lt 1 -or $weeks -gt 104) {
      Write-ApiError -Context $Context -StatusCode 400 -Message 'Επιλέξτε έγκυρο χρόνο παράδοσης.' -Field 'weeks'
      return
    }
    if ($note.Length -lt 20 -or $note.Length -gt 600) {
      Write-ApiError -Context $Context -StatusCode 400 -Message 'Η σημείωση πρέπει να έχει από 20 έως 600 χαρακτήρες.' -Field 'note'
      return
    }
    $connection = New-SqlConnection $appConnectionString
    try {
      $projectTable = Invoke-SqlTable -Connection $connection -Sql @'
SELECT TOP 1 Id, ProfileId, Eco, Reference FROM dbo.Projects WHERE Id = @id
'@ -Parameters @{ id = $offerProjectId }
      if ($projectTable.Rows.Count -eq 0) {
        Write-ApiError -Context $Context -StatusCode 404 -Message 'Η αγγελία δεν βρέθηκε.'
        return
      }
      $projectRow = $projectTable.Rows[0]
      if ([int]$projectRow['ProfileId'] -eq [int]$current.id) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Δεν μπορείτε να υποβάλετε προσφορά σε δική σας αγγελία.' -Field 'project'
        return
      }
      if ([bool]$projectRow['Eco'] -and -not $certified) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Επιβεβαιώστε τη συμμόρφωση με τις Eco-Verified προδιαγραφές.' -Field 'cert'
        return
      }

      $existingOffer = Invoke-SqlTable -Connection $connection -Sql @'
SELECT TOP 1 Id, Reference FROM dbo.ProjectOffers WHERE ProjectId = @projectId AND ProfileId = @profileId
'@ -Parameters @{ projectId = $offerProjectId; profileId = [int]$current.id }
      $created = ($existingOffer.Rows.Count -eq 0)
      if ($created) {
        $year = [datetime]::UtcNow.Year
        $reference = ''
        $attempt = 0
        do {
          $reference = "OF-$year-$((Get-Random -Minimum 1000 -Maximum 10000))"
          $referenceExists = Invoke-SqlScalar -Connection $connection -Sql 'SELECT COUNT(*) FROM dbo.ProjectOffers WHERE Reference = @reference' -Parameters @{ reference = $reference }
          $attempt += 1
        } while ([int]$referenceExists -gt 0 -and $attempt -lt 30)
        $offerId = Invoke-SqlScalar -Connection $connection -Sql @'
INSERT INTO dbo.ProjectOffers (Reference, ProjectId, ProfileId, Price, DeliveryWeeks, Note, Certified)
VALUES (@reference, @projectId, @profileId, @price, @weeks, @note, @certified);
SELECT CAST(SCOPE_IDENTITY() AS INT);
'@ -Parameters @{
          reference = $reference
          projectId = $offerProjectId
          profileId = [int]$current.id
          price = $price
          weeks = $weeks
          note = $note
          certified = $certified
        }
      } else {
        $offerId = [int]$existingOffer.Rows[0]['Id']
        $reference = [string]$existingOffer.Rows[0]['Reference']
        Invoke-SqlNonQuery -Connection $connection -Sql @'
UPDATE dbo.ProjectOffers
SET Price = @price, DeliveryWeeks = @weeks, Note = @note, Certified = @certified, UpdatedAt = SYSUTCDATETIME()
WHERE Id = @id
'@ -Parameters @{ id = $offerId; price = $price; weeks = $weeks; note = $note; certified = $certified } | Out-Null
      }

      Invoke-SqlNonQuery -Connection $connection -Sql @'
UPDATE dbo.Projects
SET Offers = (SELECT COUNT(*) FROM dbo.ProjectOffers WHERE ProjectId = @projectId)
WHERE Id = @projectId
'@ -Parameters @{ projectId = $offerProjectId } | Out-Null
      $offersCount = Invoke-SqlScalar -Connection $connection -Sql 'SELECT COUNT(*) FROM dbo.ProjectOffers WHERE ProjectId = @projectId' -Parameters @{ projectId = $offerProjectId }
      $offer = [ordered]@{
        id = $reference
        projectId = [string]$projectRow['Reference']
        price = $price
        weeks = $weeks
        note = $note
        cert = $certified
        updatedAt = [datetime]::UtcNow.ToString('o')
      }
      Write-JsonResponse -Context $Context -StatusCode $(if ($created) { 201 } else { 200 }) -Payload @{
        ok = $true
        offer = $offer
        offers = [int]$offersCount
        created = $created
        message = $(if ($created) { 'Η προσφορά σας υποβλήθηκε.' } else { 'Η προσφορά σας ενημερώθηκε.' })
      }
      return
    } finally {
      $connection.Close()
    }
  }

  switch ($route) {
    'GET /api/health' {
      Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true; database = $databaseName; time = [datetime]::UtcNow.ToString('o') }
      return
    }

    'GET /api/auth/me' {
      $profile = Get-AuthenticatedProfile -Context $Context
      if ($null -eq $profile) {
        Write-ApiError -Context $Context -StatusCode 401 -Message 'Δεν υπάρχει ενεργή σύνδεση.'
        return
      }
      Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true; profile = $profile }
      return
    }

    'POST /api/auth/login' {
      $body = Read-JsonBody -Context $Context
      if ($null -eq $body) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Μη έγκυρο αίτημα.'
        return
      }
      $email = (Get-BodyString $body 'email').ToLowerInvariant()
      $password = [string]$body.password
      if (-not (Test-EmailAddress $email)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε έγκυρο εταιρικό email.' -Field 'email'
        return
      }
      if ([string]::IsNullOrWhiteSpace($password)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε τον κωδικό πρόσβασης.' -Field 'password'
        return
      }

      $connection = New-SqlConnection $appConnectionString
      try {
        $table = Get-ProfileRowByEmail -Connection $connection -Email $email
        if ($table.Rows.Count -eq 0) {
          Write-ApiError -Context $Context -StatusCode 401 -Message 'Λανθασμένο email ή κωδικός πρόσβασης.'
          return
        }
        $row = $table.Rows[0]
        $valid = Test-PasswordHash -Password $password -SaltBase64 ([string]$row['PasswordSalt']) -HashBase64 ([string]$row['PasswordHash'])
        if (-not $valid) {
          Write-ApiError -Context $Context -StatusCode 401 -Message 'Λανθασμένο email ή κωδικός πρόσβασης.'
          return
        }
        if (-not [bool]$row['Verified']) {
          Write-JsonResponse -Context $Context -StatusCode 403 -Payload ([ordered]@{
            ok = $false
            error = 'Το email σας δεν έχει επαληθευτεί. Συμπληρώστε τον 6ψήφιο κωδικό που στάλθηκε στο email σας.'
            code = 'EMAIL_NOT_VERIFIED'
            email = $email
          })
          return
        }
        $profile = ConvertTo-ProfileDto $row
        New-SessionForProfile -Context $Context -ProfileId ([int]$row['Id']) | Out-Null
        Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true; profile = $profile }
        return
      } finally {
        $connection.Close()
      }
    }

    'POST /api/auth/register' {
      $body = Read-JsonBody -Context $Context
      if ($null -eq $body) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Μη έγκυρο αίτημα.'
        return
      }
      $companyName = Get-BodyString $body 'companyName'
      $vat = (Get-BodyString $body 'vat') -replace '\D', ''
      $sector = Get-BodyString $body 'sector'
      $email = (Get-BodyString $body 'email').ToLowerInvariant()
      $phone = Get-BodyString $body 'phone'
      $contactName = Get-BodyString $body 'contactName'
      $description = Get-BodyString $body 'description'
      $password = [string]$body.password

      if ($companyName.Length -lt 3) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε την πλήρη επωνυμία της εταιρείας.' -Field 'companyName'
        return
      }
      if ($vat.Length -gt 0 -and ($vat.Length -ne 9 -or $vat -notmatch '^\d{9}$')) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Το ΑΦΜ, αν δηλωθεί, πρέπει να αποτελείται από 9 ψηφία.' -Field 'vat'
        return
      }
      if ([string]::IsNullOrWhiteSpace($sector)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Επιλέξτε κατηγορία δραστηριότητας.' -Field 'sector'
        return
      }
      if (-not (Test-EmailAddress $email)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε έγκυρο εταιρικό email.' -Field 'email'
        return
      }
      if (($phone -replace '\D', '').Length -lt 10) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε έγκυρο τηλέφωνο επικοινωνίας.' -Field 'phone'
        return
      }
      if ($contactName.Length -lt 3) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε τον υπεύθυνο επικοινωνίας.' -Field 'contactName'
        return
      }
      if ($password.Length -lt 8) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Ο κωδικός πρόσβασης πρέπει να έχει τουλάχιστον 8 χαρακτήρες.' -Field 'password'
        return
      }

      $salt = New-PasswordSalt
      $hash = Get-PasswordHash -Password $password -Salt $salt
      $connection = New-SqlConnection $appConnectionString
      try {
        $emailExists = Invoke-SqlScalar -Connection $connection -Sql 'SELECT COUNT(*) FROM dbo.Profiles WHERE Email = @email' -Parameters @{ email = $email }
        if ([int]$emailExists -gt 0) {
          Write-ApiError -Context $Context -StatusCode 409 -Message 'Υπάρχει ήδη λογαριασμός με αυτό το email.' -Field 'email'
          return
        }
        if ($vat.Length -gt 0) {
          $vatExists = Invoke-SqlScalar -Connection $connection -Sql 'SELECT COUNT(*) FROM dbo.Profiles WHERE VatNumber = @vat' -Parameters @{ vat = $vat }
          if ([int]$vatExists -gt 0) {
            Write-ApiError -Context $Context -StatusCode 409 -Message 'Υπάρχει ήδη εγγεγραμμένη εταιρεία με αυτό το ΑΦΜ.' -Field 'vat'
            return
          }
        }

        $profileId = Invoke-SqlScalar -Connection $connection -Sql @'
INSERT INTO dbo.Profiles
  (Email, PasswordSalt, PasswordHash, CompanyName, VatNumber, Sector, City, Phone, ContactName, Description, Verified)
VALUES
  (@email, @salt, @hash, @companyName, @vat, @sector, @city, @phone, @contactName, @description, 0);
SELECT CAST(SCOPE_IDENTITY() AS INT);
'@ -Parameters @{
          email = $email
          salt = [Convert]::ToBase64String($salt)
          hash = [Convert]::ToBase64String($hash)
          companyName = $companyName
          vat = $(if ($vat.Length -gt 0) { $vat } else { $null })
          sector = $sector
          city = ''
          phone = $phone
          contactName = $contactName
          description = $description
        }

        if ($null -eq $profileId -or $profileId -is [System.DBNull]) {
          Write-ApiError -Context $Context -StatusCode 500 -Message 'Δεν ήταν δυνατή η δημιουργία του λογαριασμού.'
          return
        }

        $verification = Set-VerificationCode -Connection $connection -ProfileId ([int]$profileId) -Email $email -CompanyName $companyName
        $payload = [ordered]@{
          ok = $true
          requiresVerification = $true
          email = $email
          emailSent = [bool]$verification.sent
          verificationExpiresAt = $verification.expiresAt
          message = 'Ο λογαριασμός δημιουργήθηκε. Ελέγξτε το email σας για τον 6ψήφιο κωδικό επαλήθευσης.'
        }
        if (-not $verification.sent -and -not (Test-EmailDeliveryConfigured)) {
          $payload.demoCode = $verification.code
          $payload.demoMode = $true
        }
        Write-JsonResponse -Context $Context -StatusCode 201 -Payload $payload
        return
      } finally {
        $connection.Close()
      }
    }

    'POST /api/auth/verify-email' {
      $body = Read-JsonBody -Context $Context
      if ($null -eq $body) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Μη έγκυρο αίτημα.'
        return
      }
      $email = (Get-BodyString $body 'email').ToLowerInvariant()
      $code = (Get-BodyString $body 'code') -replace '\s', ''
      if (-not (Test-EmailAddress $email)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε έγκυρο εταιρικό email.' -Field 'email'
        return
      }
      if ($code -notmatch '^\d{6}$') {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Ο κωδικός επαλήθευσης πρέπει να έχει 6 ψηφία.' -Field 'code'
        return
      }

      $connection = New-SqlConnection $appConnectionString
      try {
        $table = Get-ProfileRowByEmail -Connection $connection -Email $email
        if ($table.Rows.Count -eq 0) {
          Write-ApiError -Context $Context -StatusCode 400 -Message 'Δεν βρέθηκε λογαριασμός με αυτό το email.' -Field 'email'
          return
        }
        $row = $table.Rows[0]
        if ([bool]$row['Verified']) {
          Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true; alreadyVerified = $true; message = 'Το email είναι ήδη επαληθευμένο. Μπορείτε να συνδεθείτε.' }
          return
        }
        if ($row.IsNull('VerificationCodeHash') -or $row.IsNull('VerificationSalt') -or $row.IsNull('VerificationExpiresAt')) {
          Write-ApiError -Context $Context -StatusCode 400 -Message 'Δεν υπάρχει ενεργός κωδικός. Ζητήστε νέο κωδικό επαλήθευσης.' -Field 'code'
          return
        }
        if ([datetime]$row['VerificationExpiresAt'] -le [datetime]::UtcNow) {
          Write-ApiError -Context $Context -StatusCode 400 -Message 'Ο κωδικός έχει λήξει. Ζητήστε νέο κωδικό επαλήθευσης.' -Field 'code'
          return
        }
        if ([int]$row['VerificationAttempts'] -ge $verificationMaxAttempts) {
          Write-ApiError -Context $Context -StatusCode 429 -Message 'Πολλές αποτυχημένες προσπάθειες. Ζητήστε νέο κωδικό επαλήθευσης.' -Field 'code'
          return
        }

        $valid = Test-PasswordHash -Password $code -SaltBase64 ([string]$row['VerificationSalt']) -HashBase64 ([string]$row['VerificationCodeHash'])
        if (-not $valid) {
          Invoke-SqlNonQuery -Connection $connection -Sql 'UPDATE dbo.Profiles SET VerificationAttempts = VerificationAttempts + 1 WHERE Id = @id' -Parameters @{ id = [int]$row['Id'] } | Out-Null
          Write-ApiError -Context $Context -StatusCode 400 -Message 'Ο κωδικός επαλήθευσης δεν είναι σωστός.' -Field 'code'
          return
        }

        Invoke-SqlNonQuery -Connection $connection -Sql @'
UPDATE dbo.Profiles
SET Verified = 1,
    EmailVerifiedAt = SYSUTCDATETIME(),
    VerificationSalt = NULL,
    VerificationCodeHash = NULL,
    VerificationExpiresAt = NULL,
    VerificationAttempts = 0,
    VerificationSentAt = NULL,
    UpdatedAt = SYSUTCDATETIME()
WHERE Id = @id
'@ -Parameters @{ id = [int]$row['Id'] } | Out-Null

        $updated = Get-ProfileRowById -Connection $connection -ProfileId ([int]$row['Id'])
        $profile = ConvertTo-ProfileDto $updated.Rows[0]
        New-SessionForProfile -Context $Context -ProfileId ([int]$row['Id']) | Out-Null
        Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true; profile = $profile; message = 'Το email επαληθεύτηκε και η σύνδεση ολοκληρώθηκε.' }
        return
      } finally {
        $connection.Close()
      }
    }

    'POST /api/auth/resend-verification' {
      $body = Read-JsonBody -Context $Context
      if ($null -eq $body) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Μη έγκυρο αίτημα.'
        return
      }
      $email = (Get-BodyString $body 'email').ToLowerInvariant()
      if (-not (Test-EmailAddress $email)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε έγκυρο εταιρικό email.' -Field 'email'
        return
      }

      $connection = New-SqlConnection $appConnectionString
      try {
        $table = Get-ProfileRowByEmail -Connection $connection -Email $email
        if ($table.Rows.Count -eq 0) {
          Write-ApiError -Context $Context -StatusCode 400 -Message 'Δεν βρέθηκε λογαριασμός με αυτό το email.' -Field 'email'
          return
        }
        $row = $table.Rows[0]
        if ([bool]$row['Verified']) {
          Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true; alreadyVerified = $true; message = 'Το email είναι ήδη επαληθευμένο.' }
          return
        }
        if (-not $row.IsNull('VerificationSentAt')) {
          $elapsed = ([datetime]::UtcNow - [datetime]$row['VerificationSentAt']).TotalSeconds
          if ($elapsed -lt $verificationResendSeconds) {
            $retryAfter = [int][Math]::Ceiling($verificationResendSeconds - $elapsed)
            Write-JsonResponse -Context $Context -StatusCode 429 -Payload ([ordered]@{
              ok = $false
              error = "Περιμένετε $retryAfter δευτερόλεπτα πριν ζητήσετε νέο κωδικό."
              code = 'RESEND_TOO_SOON'
              retryAfter = $retryAfter
            })
            return
          }
        }

        $verification = Set-VerificationCode -Connection $connection -ProfileId ([int]$row['Id']) -Email $email -CompanyName ([string]$row['CompanyName'])
        $payload = [ordered]@{
          ok = $true
          email = $email
          emailSent = [bool]$verification.sent
          verificationExpiresAt = $verification.expiresAt
          message = 'Στάλθηκε νέος κωδικός επαλήθευσης.'
        }
        if (-not $verification.sent -and -not (Test-EmailDeliveryConfigured)) {
          $payload.demoCode = $verification.code
          $payload.demoMode = $true
        }
        Write-JsonResponse -Context $Context -StatusCode 200 -Payload $payload
        return
      } finally {
        $connection.Close()
      }
    }

    'POST /api/auth/logout' {
      $cookie = $Context.Request.Cookies[$sessionCookieName]
      if ($null -ne $cookie -and -not [string]::IsNullOrWhiteSpace($cookie.Value)) {
        $connection = New-SqlConnection $appConnectionString
        try {
          $profileId = Invoke-SqlScalar -Connection $connection -Sql @'
SELECT TOP 1 ProfileId FROM dbo.Sessions WHERE Token = @token
'@ -Parameters @{ token = $cookie.Value }
          Invoke-SqlNonQuery -Connection $connection -Sql 'DELETE FROM dbo.Sessions WHERE Token = @token' -Parameters @{ token = $cookie.Value } | Out-Null
          if ($null -ne $profileId -and $profileId -isnot [System.DBNull]) {
            Invoke-SqlNonQuery -Connection $connection -Sql 'DELETE FROM dbo.ProfileEditTokens WHERE ProfileId = @id' -Parameters @{ id = [int]$profileId } | Out-Null
          }
        } finally {
          $connection.Close()
        }
      }
      Clear-SessionCookie -Context $Context
      Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true }
      return
    }

    'GET /api/projects' {
      $connection = New-SqlConnection $appConnectionString
      try {
        $current = Get-AuthenticatedProfile -Context $Context
        $revealIdentity = $null -ne $current
        $listSql = if ($revealIdentity) {
          @'
SELECT p.*, pr.CompanyName, pr.Sector, pr.City, pr.VatNumber,
       pr.Description AS CompanyDescription, pr.CreatedAt AS ProfileCreatedAt, pr.Verified,
       CASE WHEN pr.PhotoData IS NULL THEN 0 ELSE 1 END AS HasPhoto,
       pr.PhotoUpdatedAt AS ProfilePhotoUpdatedAt
FROM dbo.Projects AS p
INNER JOIN dbo.Profiles AS pr ON pr.Id = p.ProfileId
ORDER BY p.PostedAt DESC
'@
        } else {
          'SELECT * FROM dbo.Projects ORDER BY PostedAt DESC'
        }
        $table = Invoke-SqlTable -Connection $connection -Sql $listSql
        $projects = @()
        $owners = @{}
        foreach ($row in $table.Rows) {
          $owners[[int]$row['ProfileId']] = $true
          $project = ConvertTo-ProjectDto $row -RevealIdentity:$revealIdentity
          $projects += (Add-ProjectMediaToDto -Connection $connection -Project $project)
        }
        Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true; projects = @($projects); companyCount = $owners.Count }
        return
      } finally {
        $connection.Close()
      }
    }

    'POST /api/projects' {
      $current = Get-AuthenticatedProfile -Context $Context
      if ($null -eq $current) {
        Write-ApiError -Context $Context -StatusCode 401 -Message 'Απαιτείται σύνδεση για τη δημοσίευση έργου.'
        return
      }
      $body = Read-JsonBody -Context $Context
      if ($null -eq $body) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Μη έγκυρο αίτημα.'
        return
      }

      $title = Get-BodyString $body 'title'
      $category = (Get-BodyString $body 'category').ToLowerInvariant()
      $location = Get-BodyString $body 'location'
      $description = Get-BodyString $body 'description'
      $materials = Get-BodyString $body 'materials'
      $budgetMin = Get-BodyInt $body 'budgetMin'
      $budgetMax = Get-BodyInt $body 'budgetMax'
      $eco = $false
      if ($null -ne $body.eco) { $eco = [bool]$body.eco }

      $deadlineRaw = Get-BodyString $body 'deadline'
      $deadline = [datetime]::MinValue
      $deadlineValid = $false
      try {
        $deadlineValid = [datetime]::TryParse(
          $deadlineRaw,
          [System.Globalization.CultureInfo]::InvariantCulture,
          [System.Globalization.DateTimeStyles]::AllowWhiteSpaces,
          [ref]$deadline
        )
      } catch {
        $deadlineValid = $false
      }

      if ($title.Length -lt 8 -or $title.Length -gt 160) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Ο τίτλος πρέπει να έχει από 8 έως 160 χαρακτήρες.' -Field 'title'
        return
      }
      if (-not (@('lighting', 'metal', 'wood', 'marble', 'renovation') -contains $category)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Επιλέξτε έγκυρη κατηγορία έργου.' -Field 'category'
        return
      }
      if ([string]::IsNullOrWhiteSpace($location) -or $location.Length -gt 80) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Επιλέξτε περιοχή έργου.' -Field 'location'
        return
      }
      if ($description.Length -lt 60 -or $description.Length -gt 1200) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Η περιγραφή πρέπει να έχει από 60 έως 1.200 χαρακτήρες.' -Field 'description'
        return
      }
      if ($materials.Length -gt 180) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Τα υλικά δεν μπορούν να ξεπερνούν τους 180 χαρακτήρες.' -Field 'materials'
        return
      }
      if ($budgetMin -le 0 -or $budgetMax -le 0 -or $budgetMax -lt $budgetMin) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε έγκυρο εύρος budget.' -Field 'budget'
        return
      }
      if (-not $deadlineValid -or $deadline.Date -lt [datetime]::Today) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Επιλέξτε μελλοντική προθεσμία παράδοσης.' -Field 'deadline'
        return
      }

      $attachments = @()
      if ($null -ne $body.attachments) {
        $incoming = @($body.attachments)
        if ($incoming.Count -gt 8) {
          Write-ApiError -Context $Context -StatusCode 400 -Message 'Μπορείτε να επισυνάψετε έως 8 αρχεία.'
          return
        }
        foreach ($item in $incoming) {
          if ($null -eq $item) { continue }
          $name = ([string]$item.name).Trim()
          if ([string]::IsNullOrWhiteSpace($name)) { continue }
          if ($name.Length -gt 140) { $name = $name.Substring(0, 140) }
          $size = ([string]$item.size).Trim()
          if ($size.Length -gt 20) { $size = $size.Substring(0, 20) }
          $attachments += [ordered]@{ name = $name; size = $size }
        }
      }
      $attachmentsJson = $null
      if ($attachments.Count -gt 0) {
        $attachmentsJson = ConvertTo-Json -InputObject @($attachments) -Compress -Depth 4
      }

      $connection = New-SqlConnection $appConnectionString
      try {
        $year = [datetime]::UtcNow.Year
        $reference = ''
        $attempt = 0
        do {
          $reference = "ER-$year-$((Get-Random -Minimum 1000 -Maximum 10000))"
          $referenceExists = Invoke-SqlScalar -Connection $connection -Sql 'SELECT COUNT(*) FROM dbo.Projects WHERE Reference = @reference' -Parameters @{ reference = $reference }
          $attempt += 1
        } while ([int]$referenceExists -gt 0 -and $attempt -lt 30)

        $projectId = Invoke-SqlScalar -Connection $connection -Sql @'
INSERT INTO dbo.Projects
  (Reference, ProfileId, Title, Category, Description, Materials, BudgetMin, BudgetMax, DeliveryDate, Location, Eco, Attachments)
VALUES
  (@reference, @profileId, @title, @category, @description, @materials, @budgetMin, @budgetMax, @deliveryDate, @location, @eco, @attachments);
SELECT CAST(SCOPE_IDENTITY() AS INT);
'@ -Parameters @{
          reference = $reference
          profileId = [int]$current.id
          title = $title
          category = $category
          description = $description
          materials = $materials
          budgetMin = $budgetMin
          budgetMax = $budgetMax
          deliveryDate = $deadline.Date
          location = $location
          eco = $eco
          attachments = $attachmentsJson
        }

        if ($null -eq $projectId -or $projectId -is [System.DBNull]) {
          Write-ApiError -Context $Context -StatusCode 500 -Message 'Δεν ήταν δυνατή η δημοσίευση του έργου.'
          return
        }

        $table = Get-ProjectRowById -Connection $connection -ProjectId ([int]$projectId)
        $project = Add-ProjectMediaToDto -Connection $connection -Project (ConvertTo-ProjectDto $table.Rows[0] -RevealIdentity $true)
        Write-JsonResponse -Context $Context -StatusCode 201 -Payload @{ ok = $true; project = $project; message = 'Το έργο δημοσιεύθηκε.' }
        return
      } finally {
        $connection.Close()
      }
    }

    'POST /api/profile/unlock' {
      $current = Get-AuthenticatedProfile -Context $Context
      if ($null -eq $current) {
        Write-ApiError -Context $Context -StatusCode 401 -Message 'Απαιτείται σύνδεση.'
        return
      }
      $body = Read-JsonBody -Context $Context
      if ($null -eq $body) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Μη έγκυρο αίτημα.'
        return
      }
      $password = [string]$body.password
      if ([string]::IsNullOrWhiteSpace($password)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε τον κωδικό πρόσβασης.' -Field 'password'
        return
      }
      $connection = New-SqlConnection $appConnectionString
      try {
        $table = Get-ProfileRowById -Connection $connection -ProfileId ([int]$current.id)
        if ($table.Rows.Count -eq 0) {
          Write-ApiError -Context $Context -StatusCode 401 -Message 'Το προφίλ δεν βρέθηκε.'
          return
        }
        $row = $table.Rows[0]
        $valid = Test-PasswordHash -Password $password -SaltBase64 ([string]$row['PasswordSalt']) -HashBase64 ([string]$row['PasswordHash'])
        if (-not $valid) {
          Start-Sleep -Milliseconds 350
          Write-ApiError -Context $Context -StatusCode 403 -Message 'Ο κωδικός πρόσβασης δεν είναι σωστός.' -Field 'password'
          return
        }
        $edit = New-EditTokenForProfile -Connection $connection -ProfileId ([int]$current.id)
        Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true; editToken = $edit.token; expiresAt = $edit.expiresAt; message = 'Η επεξεργασία ξεκλείδωσε.' }
        return
      } finally {
        $connection.Close()
      }
    }

    'POST /api/profile/lock' {
      $current = Get-AuthenticatedProfile -Context $Context
      if ($null -eq $current) {
        Write-ApiError -Context $Context -StatusCode 401 -Message 'Απαιτείται σύνδεση.'
        return
      }
      $editToken = [string]$Context.Request.Headers['X-Edit-Token']
      if (-not [string]::IsNullOrWhiteSpace($editToken)) {
        $connection = New-SqlConnection $appConnectionString
        try {
          Invoke-SqlNonQuery -Connection $connection -Sql 'DELETE FROM dbo.ProfileEditTokens WHERE Token = @token AND ProfileId = @id' -Parameters @{ token = $editToken; id = [int]$current.id } | Out-Null
        } finally {
          $connection.Close()
        }
      }
      Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true }
      return
    }

    'GET /api/profile/offers' {
      $current = Get-AuthenticatedProfile -Context $Context
      if ($null -eq $current) {
        Write-ApiError -Context $Context -StatusCode 401 -Message 'Απαιτείται σύνδεση.'
        return
      }
      $connection = New-SqlConnection $appConnectionString
      try {
        $myProjects = @()
        $receivedTotal = 0
        $projectTable = Invoke-SqlTable -Connection $connection -Sql @'
SELECT p.*, pr.CompanyName, pr.Sector, pr.City, pr.VatNumber,
       pr.Description AS CompanyDescription, pr.CreatedAt AS ProfileCreatedAt, pr.Verified,
       CASE WHEN pr.PhotoData IS NULL THEN 0 ELSE 1 END AS HasPhoto,
       pr.PhotoUpdatedAt AS ProfilePhotoUpdatedAt
FROM dbo.Projects AS p
INNER JOIN dbo.Profiles AS pr ON pr.Id = p.ProfileId
WHERE p.ProfileId = @profileId
ORDER BY p.PostedAt DESC
'@ -Parameters @{ profileId = [int]$current.id }
        foreach ($row in $projectTable.Rows) {
          $project = Add-ProjectMediaToDto -Connection $connection -Project (ConvertTo-ProjectDto $row -RevealIdentity $true)
          $offerTable = Invoke-SqlTable -Connection $connection -Sql @'
SELECT o.*, pr.CompanyName, pr.ContactName, pr.Email, pr.Phone, pr.City, pr.VatNumber,
       pr.Sector, pr.Description AS CompanyDescription, pr.CreatedAt AS ProfileCreatedAt,
       CASE WHEN pr.PhotoData IS NULL THEN 0 ELSE 1 END AS HasPhoto,
       pr.PhotoUpdatedAt AS PhotoUpdatedAt
FROM dbo.ProjectOffers AS o
INNER JOIN dbo.Profiles AS pr ON pr.Id = o.ProfileId
WHERE o.ProjectId = @projectId
ORDER BY o.Price ASC, o.UpdatedAt DESC
'@ -Parameters @{ projectId = [int]$project.dbId }
          $receivedOffers = @()
          foreach ($offerRow in $offerTable.Rows) {
            $offerProfileId = [int]$offerRow['ProfileId']
            $offerCompanyName = Get-RowString $offerRow 'CompanyName'
            $offerPhotoUrl = ''
            if (-not $offerRow.IsNull('HasPhoto') -and [int]$offerRow['HasPhoto'] -eq 1) {
              $version = 0
              if (-not $offerRow.IsNull('PhotoUpdatedAt')) { $version = ([datetime]$offerRow['PhotoUpdatedAt']).Ticks }
              $offerPhotoUrl = "/api/profile/photo/$offerProfileId`?v=$version"
            }
            $receivedOffers += [ordered]@{
              id = Get-RowString $offerRow 'Reference'
              projectId = [string]$project.id
              price = [int]$offerRow['Price']
              weeks = [int]$offerRow['DeliveryWeeks']
              note = Get-RowString $offerRow 'Note'
              cert = [bool]$offerRow['Certified']
              createdAt = ([datetime]$offerRow['CreatedAt']).ToString('o')
              updatedAt = ([datetime]$offerRow['UpdatedAt']).ToString('o')
              company = [ordered]@{
                id = "profile-$offerProfileId"
                profileId = $offerProfileId
                name = $offerCompanyName
                initials = Get-CompanyInitials $offerCompanyName
                sector = Get-RowString $offerRow 'Sector'
                description = Get-RowString $offerRow 'CompanyDescription'
                since = ([datetime]$offerRow['ProfileCreatedAt']).Year
                contactName = Get-RowString $offerRow 'ContactName'
                email = Get-RowString $offerRow 'Email'
                phone = Get-RowString $offerRow 'Phone'
                city = Get-RowString $offerRow 'City'
                vatDisplay = Format-VatDisplay (Get-RowString $offerRow 'VatNumber')
                photoUrl = $offerPhotoUrl
              }
            }
          }
          $receivedTotal += $receivedOffers.Count
          $project['receivedOffers'] = @($receivedOffers)
          $myProjects += $project
        }

        $sentOffers = @()
        $sentTable = Invoke-SqlTable -Connection $connection -Sql @'
SELECT o.*, p.Reference AS ProjectReference, p.Title AS ProjectTitle, p.Category, p.Location,
       p.BudgetMin, p.BudgetMax, owner.CompanyName AS OwnerCompanyName, owner.City AS OwnerCity
FROM dbo.ProjectOffers AS o
INNER JOIN dbo.Projects AS p ON p.Id = o.ProjectId
INNER JOIN dbo.Profiles AS owner ON owner.Id = p.ProfileId
WHERE o.ProfileId = @profileId
ORDER BY o.UpdatedAt DESC
'@ -Parameters @{ profileId = [int]$current.id }
        foreach ($row in $sentTable.Rows) {
          $sentOffers += [ordered]@{
            id = Get-RowString $row 'Reference'
            projectId = Get-RowString $row 'ProjectReference'
            price = [int]$row['Price']
            weeks = [int]$row['DeliveryWeeks']
            note = Get-RowString $row 'Note'
            cert = [bool]$row['Certified']
            createdAt = ([datetime]$row['CreatedAt']).ToString('o')
            updatedAt = ([datetime]$row['UpdatedAt']).ToString('o')
            project = [ordered]@{
              id = Get-RowString $row 'ProjectReference'
              title = Get-RowString $row 'ProjectTitle'
              category = Get-RowString $row 'Category'
              location = Get-RowString $row 'Location'
              budgetMin = [int]$row['BudgetMin']
              budgetMax = [int]$row['BudgetMax']
              ownerName = Get-RowString $row 'OwnerCompanyName'
              ownerCity = Get-RowString $row 'OwnerCity'
            }
          }
        }

        Write-JsonResponse -Context $Context -StatusCode 200 -Payload ([ordered]@{
          ok = $true
          myProjects = @($myProjects)
          sentOffers = @($sentOffers)
          stats = [ordered]@{
            projects = $myProjects.Count
            receivedOffers = $receivedTotal
            sentOffers = $sentOffers.Count
          }
        })
        return
      } finally {
        $connection.Close()
      }
    }

    'GET /api/profile' {
      $profile = Get-AuthenticatedProfile -Context $Context
      if ($null -eq $profile) {
        Write-ApiError -Context $Context -StatusCode 401 -Message 'Απαιτείται σύνδεση.'
        return
      }
      Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true; profile = $profile }
      return
    }

    'PUT /api/profile' {
      $current = Get-AuthenticatedProfile -Context $Context
      if ($null -eq $current) {
        Write-ApiError -Context $Context -StatusCode 401 -Message 'Απαιτείται σύνδεση.'
        return
      }
      $body = Read-JsonBody -Context $Context
      if ($null -eq $body) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Μη έγκυρο αίτημα.'
        return
      }

      $editToken = [string]$Context.Request.Headers['X-Edit-Token']
      $companyName = Get-BodyString $body 'companyName'
      $sector = Get-BodyString $body 'sector'
      $city = Get-BodyString $body 'city'
      $phone = Get-BodyString $body 'phone'
      $contactName = Get-BodyString $body 'contactName'
      $description = Get-BodyString $body 'description'
      $vat = (Get-BodyString $body 'vat') -replace '\D', ''
      $removePhoto = $false
      if ($null -ne $body.removePhoto) { $removePhoto = [bool]$body.removePhoto }

      if ($companyName.Length -lt 3) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Η επωνυμία πρέπει να έχει τουλάχιστον 3 χαρακτήρες.' -Field 'companyName'
        return
      }
      if ([string]::IsNullOrWhiteSpace($sector)) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Επιλέξτε κατηγορία δραστηριότητας.' -Field 'sector'
        return
      }
      if (($phone -replace '\D', '').Length -lt 10) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε έγκυρο τηλέφωνο επικοινωνίας.' -Field 'phone'
        return
      }
      if ($contactName.Length -lt 3) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Συμπληρώστε τον υπεύθυνο επικοινωνίας.' -Field 'contactName'
        return
      }
      if ($description.Length -gt 1200) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Η περιγραφή δεν μπορεί να ξεπερνά τους 1.200 χαρακτήρες.' -Field 'description'
        return
      }
      if ($vat.Length -gt 0 -and ($vat.Length -ne 9 -or $vat -notmatch '^\d{9}$')) {
        Write-ApiError -Context $Context -StatusCode 400 -Message 'Το ΑΦΜ, αν δηλωθεί, πρέπει να αποτελείται από 9 ψηφία.' -Field 'vat'
        return
      }

      $photoPayload = Get-BodyString $body 'photo'
      $photoBytes = $null
      $photoContentType = ''
      if (-not [string]::IsNullOrWhiteSpace($photoPayload)) {
        if ($photoPayload -notmatch '^data:(image/(?:png|jpeg|webp));base64,(.+)$') {
          Write-ApiError -Context $Context -StatusCode 400 -Message 'Η φωτογραφία πρέπει να είναι JPG, PNG ή WebP.' -Field 'photo'
          return
        }
        $photoContentType = $Matches[1]
        $base64 = $Matches[2] -replace '\s', ''
        try {
          $photoBytes = [Convert]::FromBase64String($base64)
        } catch {
          Write-ApiError -Context $Context -StatusCode 400 -Message 'Η φωτογραφία δεν είναι έγκυρη.' -Field 'photo'
          return
        }
        if ($photoBytes.Length -gt $maxPhotoBytes) {
          Write-ApiError -Context $Context -StatusCode 400 -Message 'Η φωτογραφία δεν μπορεί να ξεπερνά το 1,2 MB.' -Field 'photo'
          return
        }
        if (-not (Test-ImageSignature -Bytes $photoBytes -ContentType $photoContentType)) {
          Write-ApiError -Context $Context -StatusCode 400 -Message 'Το αρχείο δεν είναι έγκυρη εικόνα JPG, PNG ή WebP.' -Field 'photo'
          return
        }
      }

      $connection = New-SqlConnection $appConnectionString
      try {
        $editProfileId = Get-EditTokenProfileId -Connection $connection -Token $editToken
        if ($editProfileId -ne [int]$current.id) {
          Write-ApiError -Context $Context -StatusCode 403 -Message 'Το προφίλ είναι κλειδωμένο. Επιβεβαιώστε τον κωδικό πρόσβασης για να συνεχίσετε.' -Field 'editToken'
          return
        }

        if ($vat.Length -gt 0) {
          $vatExists = Invoke-SqlScalar -Connection $connection -Sql 'SELECT COUNT(*) FROM dbo.Profiles WHERE VatNumber = @vat AND Id <> @id' -Parameters @{ vat = $vat; id = [int]$current.id }
          if ([int]$vatExists -gt 0) {
            Write-ApiError -Context $Context -StatusCode 409 -Message 'Υπάρχει ήδη εγγεγραμμένη εταιρεία με αυτό το ΑΦΜ.' -Field 'vat'
            return
          }
        }

        $setClauses = @(
          'CompanyName = @companyName',
          'Sector = @sector',
          'City = @city',
          'Phone = @phone',
          'ContactName = @contactName',
          'Description = @description',
          'VatNumber = @vat',
          'UpdatedAt = SYSUTCDATETIME()'
        )
        $parameters = @{
          id = [int]$current.id
          companyName = $companyName
          sector = $sector
          city = $city
          phone = $phone
          contactName = $contactName
          description = $description
          vat = $(if ($vat.Length -gt 0) { $vat } else { $null })
        }
        if ($null -ne $photoBytes) {
          $setClauses += 'PhotoData = @photoData'
          $setClauses += 'PhotoContentType = @photoContentType'
          $setClauses += 'PhotoUpdatedAt = SYSUTCDATETIME()'
          $parameters.photoData = $photoBytes
          $parameters.photoContentType = $photoContentType
        } elseif ($removePhoto) {
          $setClauses += 'PhotoData = NULL'
          $setClauses += 'PhotoContentType = NULL'
          $setClauses += 'PhotoUpdatedAt = SYSUTCDATETIME()'
        }

        $sql = "UPDATE dbo.Profiles SET $($setClauses -join ', ') WHERE Id = @id"
        Invoke-SqlNonQuery -Connection $connection -Sql $sql -Parameters $parameters | Out-Null

        $table = Get-ProfileRowById -Connection $connection -ProfileId ([int]$current.id)
        $profile = ConvertTo-ProfileDto $table.Rows[0]
        Write-JsonResponse -Context $Context -StatusCode 200 -Payload @{ ok = $true; profile = $profile; message = 'Το προφίλ ενημερώθηκε.' }
        return
      } finally {
        $connection.Close()
      }
    }

    default {
      Write-ApiError -Context $Context -StatusCode 404 -Message 'Η διαδρομή δεν βρέθηκε.'
    }
  }
}

# ---------------------------------------------------------------------------
# Server
# ---------------------------------------------------------------------------

Write-Host ''
Write-Host '  BiToBi' -ForegroundColor Cyan
Write-Host '  Τοπικός server & βάση δεδομένων' -ForegroundColor DarkGray
Write-Host ''

try {
  $Host.UI.RawUI.WindowTitle = 'BiToBi — Server'
} catch { }

Initialize-Database

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try {
  $listener.Start()
} catch {
  Write-Host "  Δεν ήταν δυνατή η εκκίνηση του server στη θύρα $Port." -ForegroundColor Red
  Write-Host "  $($_.Exception.Message)" -ForegroundColor DarkRed
  Write-Host ''
  Write-Host '  Πιθανή αιτία: η θύρα χρησιμοποιείται ήδη. Κλείστε την άλλη εφαρμογή και δοκιμάστε ξανά.'
  Read-Host 'Πατήστε Enter για έξοδο'
  exit 1
}

$url = "http://localhost:$Port/"
Write-Host "  Server:  $url" -ForegroundColor Green
Write-Host "  Βάση:    SQL Server LocalDB / $databaseName" -ForegroundColor Green
Write-Host '  Demo:    demo@archeton.gr / Demo1234!' -ForegroundColor Yellow
Write-Host ''
Write-Host '  Πατήστε Ctrl+C για τερματισμό.' -ForegroundColor DarkGray
Write-Host ''

if ($OpenBrowser) {
  Start-Process $url
}

try {
  while ($listener.IsListening) {
    $context = $null
    try {
      $context = $listener.GetContext()
      $request = $context.Request
      $method = $request.HttpMethod.ToUpperInvariant()
      $path = $request.Url.AbsolutePath
      if ($path.Length -gt 1) { $path = $path.TrimEnd('/') }

      if ($path.StartsWith('/api/')) {
        Handle-ApiRequest -Context $context -RequestPath $path -Method $method
      } else {
        Send-StaticFile -Context $context -RequestPath $path
      }
    } catch {
      Write-Host "  Σφάλμα: $($_.Exception.Message)" -ForegroundColor Red
      if ($null -ne $context) {
        try { Write-ApiError -Context $context -StatusCode 500 -Message 'Σφάλμα διακομιστή.' } catch { }
      }
    } finally {
      if ($null -ne $context) {
        try { $context.Response.OutputStream.Close() } catch { }
      }
    }
  }
} finally {
  if ($listener.IsListening) { $listener.Stop() }
  $listener.Close()
  Write-Host ''
  Write-Host '  Ο server τερματίστηκε.' -ForegroundColor DarkGray
}
