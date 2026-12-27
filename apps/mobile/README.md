# @bbplayer/mobile

BBPlayer 移动端应用的主程序。

## 简介

此目录包含 BBPlayer 移动端应用的核心源代码。基于 React Native 和 Expo 构建，旨在提供从 Bilibili 同步音频并在本地流畅播放的体验。

## Android 本地调试

在仓库根目录执行：

```bash
mise -C apps/mobile run android
```

此命令为 prebuild 和运行阶段统一设置 `APP_VARIANT=development`，使用开发包名
`com.roitium.bbplayer.dev` 和 debug 签名，可以与正式版共存，数据各自独立。
单独启动 Metro 时使用 `mise -C apps/mobile run start`。
任务和环境变量统一定义在 `mise.toml`；原有 pnpm Android / Metro 命令仅转发到 mise。
在 `apps/mobile` 目录内执行时，可以省略 `-C apps/mobile`。

需要覆盖正式版并沿用其数据调试时，先在 `apps/mobile` 中执行 `eas credentials`，
选择生产 Android 凭据，使用下载到 `credentials.json` 的选项，同时保存对应 keystore。
`keystorePath` 相对于 `apps/mobile/credentials.json` 所在目录解析，也支持绝对路径。
凭据文件、`.jks` 和 `.keystore` 文件已被 Git 忽略，请勿提交。

```bash
mise -C apps/mobile run android:production-debug
# 如需单独重启 Metro：
mise -C apps/mobile run start:production-debug
```

该命令使用生产包名，仅将本地 debug 构建切换为生产签名，配置会在 clean prebuild
时重新生成。EAS 构建仍使用原来的签名流程。切换模式时先停止正在运行的 Metro。
覆盖安装还需要兼容的 `versionCode`；调试版本如果升级了数据库，旧正式版可能无法读取，
建议先使用应用的备份功能保留数据。

## Windows 本地构建 Android 预览包

在较短的工作区路径下使用 Node.js 24、项目指定的 pnpm、JDK 21 和 Android SDK。当前工程使用 Android SDK Platform 37.0、Build Tools 37.0.0、NDK 27.1.12297006 和 CMake 3.22.1。在项目根目录打开 PowerShell，按实际安装位置设置 SDK 路径。

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:APP_VARIANT = "preview"
$env:ABI_FILTERS = "arm64-v8a"
$env:SENTRY_DISABLE_AUTO_UPLOAD = "true"
pnpm install --frozen-lockfile
$env:NODE_ENV = "production"
if (!(Test-Path apps/mobile/android/gradlew.bat)) {
    pnpm --filter @bbplayer/mobile exec expo prebuild --platform android --no-install
}
$init = (Resolve-Path scripts/windows-android.gradle).Path
.\apps\mobile\android\gradlew.bat -p apps/mobile/android :app:assembleRelease --max-workers=2 -I $init '-Pkotlin.compiler.execution.strategy=in-process' -PreactNativeArchitectures=arm64-v8a
```

已有 Android 工程时先核对 `apps/mobile/android/app/build.gradle` 的应用 ID 为 `com.roitium.bbplayer.preview`。切换变体前请备份本地原生改动并重新生成工程。Windows 专用的 Gradle 初始化脚本缩短 pnpm 路径和 CMake 目录，避免 Ninja 的长路径错误。

APK 输出到 `apps/mobile/android/app/build/outputs/apk/release/`。预览包使用本地 debug 签名，供 ARM64 设备测试，和正式版数据独立。

## EAS 构建和模拟器

在仓库根目录执行，`<version>` 为输出 APK 的文件名前缀：

```bash
mise -C apps/mobile run buildprod <version>
mise -C apps/mobile run builddev <version>
mise -C apps/mobile run buildpreview <version>
mise -C apps/mobile run emulator
```

构建产物保存在 `apps/mobile/temp-builds/`。这些任务沿用原来的 EAS profile 和签名流程。

## 官方构建与热更新

安装包更新检查和热更新（OTA）默认关闭，只有官方构建会打开。官方打包流程通过
`BBPLAYER_OFFICIAL_BUILD=1` 注入：

- `eas.json` 的 `preview` / `prod-*` profile
- `.github/workflows/update.yml` 和 `apps/hot-update-cli`（发布热更新时必须带上，
  否则热更新包里的 public config 会缺少更新服务地址）

从源码直接构建、或在其上二次开发时不要设置这个变量：产物不会请求官方更新接口，
也不会被官方 OTA 覆盖。需要发布自己的更新时，在 `app.config.ts` 里把
`UPDATE_SERVER_URL` 和 `updateManifestUrl` 换成自己的服务。

## 更多文档

所有的开发指南、架构说明以及最佳实践都位于仓库 GitHub Wiki 中： https://github.com/bbplayer-app/BBPlayer/wiki
