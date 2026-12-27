# My-BBPlayer

**[下载最新版本](https://github.com/lsj4396/my-bbplayer/releases/latest) · [历史版本](https://github.com/lsj4396/my-bbplayer/releases) · [反馈问题](https://github.com/lsj4396/my-bbplayer/issues)**

[2.11.0](https://github.com/lsj4396/my-bbplayer/releases/tag/v2.11.0) · Windows x64 / Android ARM64 · [MIT](LICENSE)

My-BBPlayer 是基于 BBPlayer 独立维护的音乐播放器。这个分支把原有的移动端收听体验带到 Windows，在两端统一搜索、收藏和排队操作。你可以通过歌曲名或歌手查找音乐信息，再从可访问的 B 站视频中选择版本。

当前仓库公开，可直接下载附件。如果以后改为私有，需使用获授权的 GitHub 账号登录。

## 下载与更新

| 使用环境 | 选择附件 | 安装方式 |
| --- | --- | --- |
| Windows 10 / 11，64 位 Intel 或 AMD | [Windows x64 便携版](https://github.com/lsj4396/my-bbplayer/releases/download/v2.11.0/My-BBPlayer-2.11.0-win-x64.zip) | 将 ZIP **完整解压**至可写目录，运行 `BBPlayer-win-x64\BBPlayer.exe`。请保留同目录的运行库、授权文件和 resources。 |
| Android 8.0 及以上，支持 arm64-v8a | [Android ARM64 APK](https://github.com/lsj4396/my-bbplayer/releases/download/v2.11.0/My-BBPlayer-2.11.0-android-arm64-v8a.apk) | 下载 APK，确认来源及校验值，按系统提示允许当前文件管理器安装应用。安装完成后可收回该权限。 |

Windows 包未做 Authenticode 签名。升级前在系统托盘退出旧版，备份歌单，再将新版解压到新目录。桌面版沿用原有的 BBPlayer Desktop 本机数据目录。Android 使用独立签名和包名 `com.lsj4396.mybbplayer`，可与原版或预览版共存。首次切换请先在旧应用中备份，再在新应用里恢复兼容的数据。后续升级使用同一签名的较新 APK 覆盖安装。请通过本仓库 Releases 更新。

## 使用指南

### 从 BBPlayer 继承

Android 客户端延续了原项目的 B 站账号、视频和分 P 搜索、收藏夹、稍后再看、播放队列、历史记录、下载、歌词、主题、播放设置和数据备份。继续使用原有的 Orpheus 播放引擎、歌单管理及外部歌单匹配能力。游客可先使用搜索和本地歌单，账号关联操作需要登录。

### 这个分支新增

- Windows Electron 客户端提供音乐库、本地音乐、B 站相关、我的歌单和设置五个入口。点击底栏封面展开播放页，按 Esc 收起。按 Ctrl + K 聚焦搜索，Alt + 方向键前进或返回。
- 音乐库提供紧凑型榜单。B 站榜可选近 7 天或 30 天，按播放 45%、收藏 30%、点赞 15%、投币 10% 综合排序。这个榜单由客户端根据可获取的投稿计算。外部平台榜单显示来源，匹配后由 B 站播放。过期缓存带有提示。
- 聚合搜索并发查找 B 站视频、QQ 音乐、网易云音乐、酷狗音乐。可单独选择平台或切换到 UP 主查找投稿。点击播放页中的作者可搜索该作者，已识别的 UP 主优先打开 UP 主结果。部分平台失败时仍展示其他结果。
- 播放页的赞用于 B 站账号，红心切换本机「我喜欢」，下载按钮反馈等待、下载中、完成或失败。列表中可直接收藏、安排下一首或下载。首次收藏时 Android 自动创建「我喜欢」。

### 改进的操作

- 从列表点歌时，以该列表中已加载且可播放的曲目替换队列，按列表顺序定位到所选歌曲。「下一首播放」把已有项移动到当前曲目之后。顺序、随机、单曲循环和列表循环仍受当前模式控制。
- 导入外部歌单保留原始曲名。歌词自动匹配只接受格式规范化后相同的曲名，保留 Live、翻唱等版本标记。没有可用同名歌词时尝试 B 站字幕。Windows 在歌词页集中提供视频字幕和章节。
- 设置可以直接从主导航进入。Windows 可调音质、均衡器、倍速、主题、定时播放和备份。Android 沿用分区设置，支持深浅主题和大屏分栏。
- Windows 改进了音频流的 Range 请求处理，包括 CDN 忽略 Range 或拒绝首条线路时的回退。

## 平台能力与限制

| 来源 | 可用内容 | 播放与操作 |
| --- | --- | --- |
| B 站 | 视频、UP 主、投稿、分 P 和账号相关内容 | 视账号、地区、视频权限和接口可用性播放、点赞或下载。部分投稿列表需要登录，可打开原空间。 |
| QQ 音乐、网易云音乐、酷狗音乐 | 歌名、歌手及接口提供的专辑、封面、时长等信息 | 仅用于检索和匹配。播放、下载、点赞对应选中的 B 站视频。匹配不确定时需要手动选择。 |

- 桌面端按需匹配队列中的外部曲目。Android 原生队列只接收当前列表中已经匹配的曲目和 B 站可播放项。不会为了排队批量请求未翻到的页面。
- 榜单、歌词和搜索依赖第三方接口。接口可能限流、返回空数据、要求登录或暂时失败。可稍后重试或切换平台。同名歌曲可能存在多个版本，字幕也可能缺失或不同步。
- 「我喜欢」是本地歌单。两端的操作方式一致，各自维护本地数据。Windows JSON 与移动端备份格式不同，无法直接互相导入。登录凭证与下载的音频不随桌面歌单备份迁移。
- 本次发布仅提供上述两个架构。没有提供 iOS、macOS、Linux、32 位或 Android x86 安装包。

## 实际界面

Windows 的音乐库与搜索页，内容随平台返回结果变化。

![Windows 热门榜单](docs/screenshots/win-chart.png)
![Windows 聚合搜索](docs/screenshots/win-search.png)

Android 16 模拟器上的搜索和独立设置页。

<img src="docs/screenshots/android-search.png" width="320" alt="Android 聚合搜索"> <img src="docs/screenshots/android-settings.png" width="320" alt="Android 设置">

## 开发和构建

项目使用 pnpm 工作区。Windows 客户端使用 Electron、JavaScript、CSS 和 esbuild，移动端使用 React Native、Expo、TypeScript 及 Kotlin 原生模块。

| 路径 | 作用 |
| --- | --- |
| `apps/desktop/src`、`apps/desktop/ui` | 桌面主进程、音频转发、界面和样式 |
| `apps/mobile/src/app`、`apps/mobile/src/features` | 移动端导航、搜索、播放页与歌单 |
| `apps/mobile/src/lib/services/musicSearch.ts` | 两端复用的搜索适配、并发、超时及分页 |
| `apps/mobile/src/lib/utils/listQueue.ts` | 列表去重与下一首插入 |
| `scripts` | Windows 上的 Android 构建与发布签名配置 |

在仓库根目录使用 Node.js 24、pnpm 11.25.0 和 PowerShell 7。

```powershell
pnpm install --frozen-lockfile
pnpm type-check
pnpm lint
node --test apps/desktop/regression.test.mjs
pnpm desktop:win
```

桌面产物在 `apps/desktop/out`。打包会校验 Electron 运行时的 SHA-256，离线用法见[桌面端说明](apps/desktop/README.md)。

Android 构建需配置 JDK 21、Android SDK、平台 37、Build Tools、NDK 和 CMake。设置 `ANDROID_HOME`，将 JDK 工具加入 PATH。首次在独立开发环境中签名可执行以下命令。

```powershell
pwsh -NoProfile -File scripts/android-release.ps1 -CreateKey
```

已有签名时去掉 `-CreateKey`。脚本会在缺少原生项目时执行 Expo prebuild，然后生成 `apps/mobile/android/app/build/outputs/apk/release` 下的 ARM64 APK。请使用本分支生成的 Android 项目，避免沿用其他 variant 的资源。签名材料位于当前 Windows 用户的 `.android/my-bbplayer` 目录，密码由 DPAPI 保护。请安全离线保管签名及恢复所需凭据，勿提交仓库。自行生成的证书无法覆盖安装本仓库签名版本。

## 版本与反馈

[2.11.0 更新日志](CHANGELOG.md)记录此次调整、构建校验和测试范围。[提交问题](https://github.com/lsj4396/my-bbplayer/issues)时请附应用版本、系统、来源和复现步骤，截图和日志应去除账号、Cookie、令牌及签名信息。

## 原项目与致谢

本项目基于 [BBPlayer](https://github.com/bbplayer-app/BBPlayer) 二次开发，感谢原作者 Roitium 和所有贡献者。此分支由 [lsj4396/my-bbplayer](https://github.com/lsj4396/my-bbplayer) 独立维护，版本、下载及问题反馈由本仓库负责。原项目版权声明保留如下。

> Copyright (c) 2025 Roitium.

源码遵循 [MIT 许可证](LICENSE)。依赖、图标和运行时遵循各自许可，Windows 包包含 Electron 与 Chromium 的授权文件。

## 免责声明

本项目与所列音乐平台无官方合作关系。请仅访问、播放或保存有权使用的内容，并遵守平台条款和适用法律。第三方服务可能调整或终止接口。项目不提供付费内容解锁、DRM 绕过或音乐文件分发服务。
