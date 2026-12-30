param([string]$Archive)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$version = '45.8.2'
$out = Join-Path $PSScriptRoot 'out'
$stage = Join-Path $out ("stage-" + [guid]::NewGuid())
$target = Join-Path $stage 'BBPlayer-plus-win-x64'
New-Item -ItemType Directory -Path $out -Force | Out-Null
if (!$Archive) {
    $name = "electron-v$version-win32-x64.zip"
    $Archive = Join-Path $out $name
    if (!(Test-Path -LiteralPath $Archive)) {
        curl.exe -fL --retry 3 "https://github.com/electron/electron/releases/download/v$version/$name" -o $Archive
        if ($LASTEXITCODE) { throw 'Electron download failed' }
    }
}
if ((Get-FileHash -LiteralPath $Archive).Hash -ne '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3') { throw 'Invalid Electron archive' }
Expand-Archive -LiteralPath $Archive -DestinationPath $target -Force
Move-Item -LiteralPath "$target\electron.exe" -Destination "$target\BBPlayer-plus.exe" -Force
& "$PSScriptRoot/set-icon.ps1" -Executable "$target\BBPlayer-plus.exe" -Icon "$PSScriptRoot/icon.ico"
New-Item -ItemType Directory -Path "$target\resources\app" -Force | Out-Null
Copy-Item -Path ".\dist\*" -Destination "$target\resources\app" -Recurse -Force
Write-Output "$target\BBPlayer-plus.exe"

$appVersion = (Get-Content -LiteralPath "$PSScriptRoot/package.json" -Raw | ConvertFrom-Json).version
$zip = Join-Path $out "BBPlayer-plus-$appVersion-win-x64.zip"
tar.exe -a -cf $zip -C $stage BBPlayer-plus-win-x64
if ($LASTEXITCODE) { throw 'ZIP packaging failed' }
Write-Output $zip

$compiler = @($env:ISCC, "${env:ProgramFiles(x86)}/Inno Setup 6/ISCC.exe", "$env:LOCALAPPDATA/Programs/Inno Setup 6/ISCC.exe") | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (!$compiler) { throw 'Install Inno Setup 6 or set ISCC to the compiler executable' }
& $compiler /Qp "/DAppVersion=$appVersion" "/DSourceRoot=$target" setup.iss
if ($LASTEXITCODE) { throw 'EXE packaging failed' }
Write-Output "$out/BBPlayer-plus-$appVersion-win-x64-setup.exe"
