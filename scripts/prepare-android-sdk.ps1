$ErrorActionPreference = 'Stop'
# Windows runner 预装了 Android 命令行工具，但没有把它们加入 PATH。
$tools = Join-Path $env:ANDROID_HOME 'cmdline-tools'
$manager = Join-Path $tools 'latest/bin/sdkmanager.bat'
if (!(Test-Path -LiteralPath $manager)) {
    $manager = Get-ChildItem -Path "$tools/*/bin/sdkmanager.bat" -File |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (!$manager) { throw 'Android command line tools unavailable' }
& $manager "--sdk_root=$env:ANDROID_HOME" 'platforms;android-37.0' 'build-tools;37.0.0' 'ndk;27.1.12297006' 'cmake;3.22.1'
if ($LASTEXITCODE) { throw 'Android SDK setup failed' }
foreach ($relative in 'platforms/android-37.0/android.jar','build-tools/37.0.0/aapt.exe','build-tools/37.0.0/apksigner.bat','ndk/27.1.12297006/source.properties','cmake/3.22.1/bin/cmake.exe') {
    if (!(Test-Path -LiteralPath (Join-Path $env:ANDROID_HOME $relative))) { throw "Missing $relative" }
}
