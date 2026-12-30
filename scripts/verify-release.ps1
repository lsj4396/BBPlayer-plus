param([Parameter(Mandatory)][string]$Tag, [string]$Zip, [string]$Apk, [string]$Setup)
$ErrorActionPreference = 'Stop'
$version = (Get-Content apps/desktop/package.json -Raw | ConvertFrom-Json).version
$android = (Get-Content apps/mobile/package.json -Raw | ConvertFrom-Json).version
if ($version -ne $android -or $Tag -cne "v$version" -or $version -notmatch '^(\d+)\.(\d{1,2})\.(\d{1,2})$') { throw "Version mismatch: $Tag / $version / $android" }
$code = [int]$Matches[1]*10000 + [int]$Matches[2]*100 + [int]$Matches[3]
if (!(Select-String -LiteralPath scripts/android-release.ps1 -SimpleMatch -Pattern ("VERSION_CODE='$code'"))) { throw 'Android versionCode mismatch' }
$notes = Get-Content apps/mobile/src/releaseNotes.json -Raw | ConvertFrom-Json
if ($notes.version -ne $version -or !$notes.common -or !$notes.windows -or !$notes.android) { throw 'Missing current release notes' }
if (!$Zip -and !$Apk -and !$Setup) { return $code }
if ((Split-Path $Zip -Leaf) -cne "BBPlayer-plus-$version-win-x64.zip" -or (Split-Path $Apk -Leaf) -cne "BBPlayer-plus-$version-android-arm64-v8a.apk") { throw 'Unexpected release filename' }
$installer = Get-Item -LiteralPath $Setup
if ($installer.Name -cne "BBPlayer-plus-$version-win-x64-setup.exe" -or $installer.Length -lt 1MB -or $installer.VersionInfo.FileVersion.Trim() -ne "$version.0") { throw 'Invalid Windows setup' }
$archive = [IO.Compression.ZipFile]::OpenRead((Resolve-Path $Zip).Path)
try {
    $prefix = 'BBPlayer-plus-win-x64/'
    if ($archive.GetEntry($prefix+'BBPlayer-plus.exe').Length -lt 1MB) { throw 'Missing executable' }
    foreach ($name in 'main.cjs','preload.cjs','index.html','app.js','mini.html','mini.js','package.json') {
        $entry = $archive.GetEntry($prefix+'resources/app/'+$name)
        if (!$entry.Length) { throw "Missing $name" }
        $stream = $entry.Open()
        try {
            if ($name -eq 'package.json') {
                $pkg = [IO.StreamReader]::new($stream).ReadToEnd() | ConvertFrom-Json
                if ($pkg.version -ne $version) { throw 'Incorrect packaged version' }
            } elseif ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash "apps/desktop/dist/$name").Hash) { throw "Wrong bundle: $name" }
        } finally { $stream.Dispose() }
    }
} finally { $archive.Dispose() }
$tools = Join-Path $env:ANDROID_HOME 'build-tools/37.0.0'
$badging = & "$tools/aapt.exe" dump badging $Apk
if ($LASTEXITCODE -or !($badging -match "name='com\.lsj4396\.mybbplayer' versionCode='$code' versionName='$([regex]::Escape($version))'") -or !($badging -match "^native-code: 'arm64-v8a'\s*$")) { throw 'Invalid APK identity or ABI' }
$cert = & "$tools/apksigner.bat" verify --print-certs $Apk
if ($LASTEXITCODE -or !($cert -match 'certificate SHA-256 digest: c8444d5272317b61077d57432f4c08b4b00be51d628b80ca734d2add586088a1$')) { throw 'Incorrect signing certificate' }
Get-FileHash -LiteralPath $Zip,$Apk,$Setup | ForEach-Object { "$($_.Hash)  $(Split-Path $_.Path -Leaf)" }
