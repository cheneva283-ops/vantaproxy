# VantaProxy

[简体中文](README.md) | [English](README.en.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Русский](README.ru.md)

A minimal blue-black Windows + Android proxy client that keeps notifications working: push channels (APNs / FCM) go direct, and switching nodes does not drop existing connections.

> [!WARNING]
> **Alpha warning: this is not a stable release.** It may contain bugs, crashes, connection failures, or incomplete features. Do not rely on it for anything important, and please report problems in Issues. Downloading and installing means you understand and accept the risks of an Alpha build.
>
> **Beta core notice: the sing-box core is 1.15.0-beta.3 (beta).** The beta core is used for SSTP support (added in 1.15) and may contain undiscovered issues; wait for a stable core if that concerns you.

## Features

- **Dual core (Windows)**: switch between sing-box and Clash (mihomo) in Settings; the choice is saved. Android ships sing-box only in this version; Clash (mihomo) comes in the next version.
- **pool-filter one-click import**: import the public free node pool from the import dialog (SSTP nodes, connected via the sing-box core; SSTP nodes are unavailable under the mihomo core and the UI says so). Nodes are volunteer-provided; quality and availability are not guaranteed. Do not use them for sensitive purposes.
- **Multilingual UI**: Chinese / English / Japanese / Korean / Russian.
- **Subscription import**: subscription URL, pasted node links (vmess / vless / trojan / ss / hysteria2 / tuic / sstp), Clash YAML.
- **Subscription auto-update**: refreshes every 6 hours (can be turned off); old nodes are kept if a refresh fails.
- **Windows start on boot** (can be turned off), automatic system-proxy set/restore, tray icon.
- **About page**: version, project page, issue reporting, license, and disclaimer.

## Download

Get builds from [Releases](https://github.com/vantaproxy/vantaproxy/releases):

- **Windows**: Setup installer and portable build, unsigned. SmartScreen may warn on first run; verify the source, then choose "Run anyway".
- **Android**: APKs split by architecture (arm64-v8a / armeabi-v7a / x86_64 / universal). Most phones should pick **arm64-v8a**; pick universal if unsure. APKs are signed with the release keystore, so upgrades install over the old version. Accept the system VPN permission prompt on first connection.

## Usage

1. Open VantaProxy, tap "Import subscription", and enter a subscription URL or paste node links; or use the pool-filter one-click import.
2. Pick a node from the list.
3. Tap the connect switch. On Windows the system proxy is set automatically and restored on disconnect.

> [!IMPORTANT]
> VantaProxy is only a proxy tool and **provides no built-in nodes**. Get your own nodes/subscription and follow your local laws and regulations.

## Cores and license

This project is open source under **GPL-3.0** (see [LICENSE](LICENSE)).

- **mihomo** (Clash Meta, GPL-3.0): https://github.com/MetaCubeX/mihomo — the official amd64-v1 binary is bundled on Windows.
- **sing-box**: https://github.com/SagerNet/sing-box — version 1.15.0-beta.3 (beta).

Core binaries are downloaded from upstream official releases at build time and are not committed to this repository.

## Not yet done

- Android dual core Clash (mihomo) (next version; shown disabled in Settings in this version)
- Windows code signing (Android APKs are release-signed; Windows is not signed yet, SignPath free signing application not approved yet; will reapply after broader recognition)
- Traffic statistics and subscription usage/expiry display
- Node latency testing and sorting
- QR-code import
- Config backup / import / export
- Windows TUN mode
- Per-app proxy / custom routing editor
- In-app update checking
- Log viewer
- Dark mode (current theme is blue-black)
- iOS version

## Buy the author a milk tea

If you are able, please buy the author a milk tea. No pressure, and thank you.

USDT (TRC20): `TQeLTmvy2UdTZgmjM48YZR9ZvXontHFJhS`

> [!WARNING]
> Make sure to choose the **TRC20** network when sending; the wrong network may lose the funds.

## Code signing policy

Windows builds are not signed yet. The SignPath Foundation free-signing application was not approved yet; we will reapply after broader recognition. Original plan: SignPath Foundation free
open-source program. See [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md) for
the signing roles, build process, and manual approval flow.


