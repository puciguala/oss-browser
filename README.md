# OSS Browser (Tauri)

阿里云 OSS 桌面客户端，从 [aliyun/oss-browser](https://github.com/aliyun/oss-browser) 1.x 重写为 Tauri 2 + Rust（不再依赖 Electron，支持 macOS 与 Windows）。

![深色](docs/screenshots/dark.webp)
![浅色](docs/screenshots/light.webp)

## 功能

- 多页签浏览：每个页签是独立的「桶 + 目录」，各自拥有上传/下载目标，方便同时往多个桶传文件；页签右键菜单可关闭当前、关闭其他或关闭所有页签
- AccessKey 登录（AK Secret 存系统凭据库：macOS 钥匙串 / Windows 凭据管理器），多账号快速切换，侧边栏书签
- 上传/下载队列持久化，重启继续；分片断点续传、暂停/取消、系统通知 + Dock 进度
- 一键备份：把对象在同目录复制为 `文件名.bak.20261130-161500`（同秒冲突自动加 `-2`）
- 分享链接（签名 URL + 自定义过期）、对象元数据（HTTP 头 / 存储类型 / CRC64）编辑
- 图片缩略图网格视图、空格预览、拖拽上传、拖出到 Finder、右键菜单与快捷键
- 设置内检查更新、启动时自动检查、发现新版本自动下载并安装（通过 GitHub Releases 更新并重启）
- 完全跟随系统深浅色
- 未实现：RAM 子账号、STS、桶 ACL、全桶跨目录搜索、目录大小统计

## 开发

需要 Node.js 22.12+、pnpm 11、Rust 1.90+。

```bash
pnpm install
pnpm dev        # 前端热更新
pnpm app:dev    # Tauri 开发模式
```

安装包统一由 GitHub Actions 构建，不在本地打包。推送到 `master` 或提交 PR 会运行 [CI](.github/workflows/ci.yml)（前端构建 + macOS/Windows 的 `cargo check`）。

## GitHub 自动打包与发布

发布由 tag 触发，工作流见 [release.yml](.github/workflows/release.yml)：

1. 同步修改 [package.json](package.json)、[tauri.conf.json](src-tauri/tauri.conf.json)、[Cargo.toml](src-tauri/Cargo.toml) 的版本号（当前为 `1.0.0`）。
2. 提交并推送 `master`。
3. 推送与版本一致的 tag，例如：

   ```bash
   git tag -a v1.0.0 -m "v1.0.0"
   git push origin master refs/tags/v1.0.0
   ```

工作流先校验 tag 与版本一致并创建草稿 Release，再构建 macOS Apple Silicon（在 Intel runner 上交叉编译 arm64 目标，避开 arm64 runner 排队）、macOS Intel、Windows x64 三套包，上传 `.dmg`、NSIS `-setup.exe`、自动更新包和 `latest.json`。最后校验 `latest.json` 覆盖 `darwin-aarch64`、`darwin-x86_64`、`windows-x86_64`、签名非空且引用的资产都已上传，才把草稿发布为 latest。失败重跑同一 tag 时，会删除旧草稿并重新构建；已发布的 Release 不会被覆盖，需要提升版本号再打新 tag。

### 首次配置（只需一次）

自动更新使用 Tauri updater 的 minisign 签名，与操作系统代码签名是两回事。updater 公钥已写入 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`，配对的私钥只放在 GitHub Actions Secret 里：

- 在 GitHub 仓库 `Settings → Secrets and variables → Actions → Secrets` 新建 `TAURI_SIGNING_PRIVATE_KEY`，值为私钥文件（如 `~/.tauri/oss-browser.key`）的完整内容；生成密钥时若设置了密码，再新建 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 填入同一密码。私钥和密码都不要提交到仓库。
- 仓库需保持公开：客户端匿名访问 `https://github.com/puciguala/oss-browser/releases/latest/download/latest.json` 获取更新清单。
- 以后若要更换密钥对：用 `pnpm tauri signer generate -w ~/.tauri/oss-browser.key` 生成新密钥，把新公钥 `.key.pub` 的完整内容写入 `plugins.updater.pubkey` 并同步更新 Secret。已安装的客户端只认旧公钥，换钥后需要手动安装一次新版本。

设置里可手动“检查更新”，也可开启“启动时自动检查更新”“发现新版本时自动下载并安装（会重启应用）”。自动更新包和 `latest.json` 的签名由发布工作流在 CI 中用私钥生成，客户端用公钥校验。

### macOS 未签名包首次打开

应用不做 Developer ID 签名和公证，但通过 `bundle.macOS.signingIdentity: "-"` 对整个 `.app` 做 ad-hoc 签名（沿用 dsh-client-shell 的做法），避免下载后提示“已损坏”。从网络下载的 DMG 仍会带隔离属性，首次启动会被 Gatekeeper 拦截：

1. 把 `OSS Browser.app` 拖入“应用程序”后打开一次；
2. 按提示进入“系统设置 → 隐私与安全性”，在安全性区域点击“仍要打开”；
3. 或终端执行 `xattr -dr com.apple.quarantine "/Applications/OSS Browser.app"` 后再打开。

Windows 安装包未做 Authenticode 签名，SmartScreen 提示“未知发布者”时选择“更多信息 → 仍要运行”。

## 数据位置

- 配置/队列（macOS）：`~/Library/Application Support/com.ossbrowser.desktop/`
- 配置/队列（Windows）：`%APPDATA%\com.ossbrowser.desktop\`
- AK Secret：系统凭据库，服务名 `com.ossbrowser.desktop`（macOS 钥匙串 / Windows 凭据管理器）
- 崩溃日志：macOS `~/Library/Logs/oss-browser.log`；Windows `%LOCALAPPDATA%\oss-browser\oss-browser.log`

Windows 上关闭窗口会收起到系统托盘（点击托盘图标或菜单“显示主窗口”恢复，菜单“退出 OSS Browser”才真正退出），对应 macOS 的关窗隐藏 + 点 Dock 图标恢复。

Rust 侧依赖 OSS Signature V4（`reqsign-aliyun-oss`），自建轻量客户端以便暴露分片 `uploadId` 做真正断点续传。

## 已知取舍

- 拖出到 Finder 前会先整文件下载到缓存目录（`ponytail:` 注释标注，超大文件建议右键下载）
- 目录大小不做统计，列表按前缀分页加载
- 更新检查只跟随 GitHub Release 的 `latest.json`：仓库私有或未发布 Release 时不可用；启动时的静默检查失败不会打扰用户，手动检查会显示错误
