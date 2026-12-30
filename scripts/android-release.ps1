param([switch]$CreateKey)
$ErrorActionPreference='Stop'
Set-Location (Resolve-Path "$PSScriptRoot/..")
$keyRoot=Join-Path $env:USERPROFILE '.android/my-bbplayer'
$env:MY_BBPLAYER_STORE=Join-Path $keyRoot 'release.p12'
$encrypted=Join-Path $keyRoot 'password.dpapi'
try {
    if ($CreateKey) {
        if ((Test-Path -LiteralPath $env:MY_BBPLAYER_STORE) -or (Test-Path -LiteralPath $encrypted)) { throw 'Existing signing key. Omit -CreateKey.' }
        New-Item -ItemType Directory -Force -Path $keyRoot | Out-Null
        $random=[byte[]]::new(36)
        [System.Security.Cryptography.RandomNumberGenerator]::Fill($random)
        $env:MY_BBPLAYER_PASSWORD=[Convert]::ToBase64String($random)
        ConvertTo-SecureString $env:MY_BBPLAYER_PASSWORD -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $encrypted
        & keytool.exe -genkeypair -alias mybbplayer -keystore $env:MY_BBPLAYER_STORE -storetype PKCS12 -storepass:env MY_BBPLAYER_PASSWORD -keyalg RSA -keysize 3072 -validity 10950 -dname 'CN=BBPlayer-plus'
        if ($LASTEXITCODE) { throw 'Signing key creation failed' }
    } else {
        $secure=Get-Content -LiteralPath $encrypted | ConvertTo-SecureString
        $env:MY_BBPLAYER_PASSWORD=[System.Net.NetworkCredential]::new('', $secure).Password
    }
    if (!$env:ANDROID_HOME) { $env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk" }
    $env:ANDROID_SDK_ROOT=$env:ANDROID_HOME
    $env:NODE_ENV='production'
    $env:SENTRY_DISABLE_AUTO_UPLOAD='true'
    $env:APP_VARIANT='fork'
    $env:VERSION_CODE='21400'
    $env:EXPO_NO_TELEMETRY='1'
    $env:ABI_FILTERS='arm64-v8a'
    if (!(Test-Path 'apps/mobile/android/gradlew.bat')) {
        pnpm --filter @bbplayer/mobile exec expo prebuild --platform android --no-install
        if ($LASTEXITCODE) { throw 'Prebuild failed' }
    }
    node scripts/android-icons.mjs
    if ($LASTEXITCODE) { throw "Icon generation failed" }
    # 复用旧的 Expo 工程时不会重新生成 app_name，仅更新旧品牌的显示名称。
    $strings = (Resolve-Path -LiteralPath 'apps/mobile/android/app/src/main/res/values/strings.xml').Path
    $old = [IO.File]::ReadAllText($strings)
    $updated = $old -replace '<string name="app_name">(?:My-BBPlayer|BBPlayer-plus)</string>', '<string name="app_name">BBPlayer</string>'
    $appVersion = (Get-Content apps/mobile/package.json -Raw | ConvertFrom-Json).version
    $updated = $updated -replace '<string name="expo_runtime_version">[^<]*</string>', ('<string name="expo_runtime_version">' + $appVersion + '</string>')
    if ($updated -ne $old) { [IO.File]::WriteAllText($strings, $updated) }
    & .\apps\mobile\android\gradlew.bat -p apps/mobile/android :app:assembleRelease --max-workers=2 -I "$PSScriptRoot/windows-android.gradle" -I "$PSScriptRoot/android-release.gradle" '-Pkotlin.compiler.execution.strategy=in-process' -PreactNativeArchitectures=arm64-v8a --console=plain
    if ($LASTEXITCODE) { throw 'Android build failed' }
} finally {
    $env:MY_BBPLAYER_PASSWORD=$null
}
