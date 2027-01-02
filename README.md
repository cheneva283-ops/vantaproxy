# VantaProxy

[简体中文](README.md) | [English](README.en.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Русский](README.ru.md)

蓝黑极简界面的 Windows + Android 代理客户端（扁平排版、细线分隔、无多余装饰），注重通知不异常：推送通道（APNs / FCM）直连、切换节点不断开已有连接。

> [!WARNING]
> **Alpha 测试版警告：这不是正式版。** 本版本可能存在 Bug、闪退、连接失败或功能不完整等问题，请勿在重要场景中依赖它；遇到问题请到 Issues 反馈。下载和安装即表示你了解并接受 Alpha 测试版的风险。
>
> **beta 内核提示：sing-box 内核为 1.15.0-beta.3（beta 版）。** 选用 beta 内核是为了 SSTP 支持（1.15 才加入），beta 内核可能存在未发现的问题；介意的话请等正式版内核。

## 功能

- **双内核（Windows）**：设置中可切换 sing-box / Clash (mihomo)，选择会保存。安卓本版只有 sing-box，Clash (mihomo) 为下个版本。
- **pool-filter 一键导入**：导入对话框内一键导入公开免费节点池（SSTP 节点，sing-box 内核连接；mihomo 内核下 SSTP 节点不可用，界面会提示）。节点由志愿者提供，质量与可用性不保证，请勿用于敏感用途。
- **界面多语言**：中文 / English / 日本語 / 한국어 / Русский。
- **订阅导入**：订阅 URL、粘贴节点链接（vmess / vless / trojan / ss / hysteria2 / tuic / sstp）、Clash YAML。
- **订阅自动更新**：每 6 小时自动刷新（可关），失败保留旧节点。
- **Windows 开机自启**（可关）、系统代理自动设置与恢复、托盘。
- **关于页面**：版本、项目主页、问题反馈、许可证与免责声明。

## 下载

到 [Releases](https://github.com/vantaproxy/vantaproxy/releases) 下载：

- **Windows**：安装版（Setup）与便携版，未签名，首次运行 SmartScreen 可能弹出提示，确认来源后选择“仍要运行”。
- **Android**：APK 按架构拆分（arm64-v8a / armeabi-v7a / x86_64 / universal），大多数手机选 **arm64-v8a**；不确定就选 universal。APK 已用正式 keystore 签名，升级安装无需先卸载。首次连接需同意系统 VPN 授权弹窗。

## 使用

1. 打开 VantaProxy，点「导入订阅」，填订阅 URL 或粘贴节点链接；也可以一键导入 pool-filter 节点池。
2. 在节点列表选择一个节点。
3. 点连接开关。Windows 会自动设置系统代理，断开时恢复。

> [!IMPORTANT]
> VantaProxy 只是一款代理工具，**不提供任何内置节点**。节点与订阅请自行获取，并遵守当地法律法规。

## 内核与许可证

本项目以 **GPL-3.0** 许可证开源（见 [LICENSE](LICENSE)）。

- **mihomo**（Clash Meta，GPL-3.0）：https://github.com/MetaCubeX/mihomo ，Windows 版打包官方 amd64-v1 二进制。
- **sing-box**：https://github.com/SagerNet/sing-box ，版本 1.15.0-beta.3（beta）。

内核二进制在构建时从上游官方 Release 下载，不提交进本仓库。

## 未完成

- 安卓双内核 Clash (mihomo)（下个版本；本版设置中为禁用态）
- Windows 代码签名（Android APK 已正式签名；Windows 暂未签名，SignPath 免费签名申请暂未通过，待项目获得更广认可后重新申请）
- 流量统计与订阅用量/到期显示
- 节点延迟测速与排序
- 二维码导入
- 配置备份 / 导入 / 导出
- Windows TUN 模式
- 分应用代理 / 自定义路由编辑
- 应用内更新检查
- 日志查看器
- 深色模式（当前为蓝黑主题）
- iOS 版本

## 请作者喝杯奶茶

最近要死鱼了，有能力的话请作者喝杯奶茶吧，不强求，谢谢大家。

USDT（TRC20）：`TQeLTmvy2UdTZgmjM48YZR9ZvXontHFJhS`

> [!WARNING]
> 转账时请务必选择 **TRC20** 网络，选错网络可能到不了账。

## 代码签名政策

Windows 版暂未签名；SignPath Foundation 免费签名申请暂未通过，待项目获得更广认可后重新申请。签名政策（角色、构建与人工批准流程）见 [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md)。


