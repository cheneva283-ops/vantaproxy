# VantaProxy

[简体中文](README.md) | [English](README.en.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Русский](README.ru.md)

블루블랙 미니멀 UI의 Windows + Android 프록시 클라이언트입니다(플랫한 레이아웃, 얇은 구분선, 불필요한 장식 없음). 알림이 끊기지 않는 것을 중요하게 생각합니다: 푸시 채널(APNs / FCM)은 직접 연결되고, 노드를 전환해도 기존 연결이 끊기지 않습니다.

> [!WARNING]
> **Alpha 테스트 버전 경고: 정식 버전이 아닙니다.** 이 버전에는 버그, 충돌, 연결 실패 또는 미완성 기능이 있을 수 있습니다. 중요한 용도로 의존하지 마세요. 문제가 있으면 Issues에 보고해 주세요. 다운로드와 설치는 Alpha 테스트 버전의 위험을 이해하고 수용한 것으로 간주됩니다.
>
> **베타 커널 안내: sing-box 커널은 1.15.0-beta.3(베타 버전)입니다.** SSTP 지원(1.15에서 추가)을 위해 베타 커널을 사용했으며, 발견되지 않은 문제가 있을 수 있습니다. 걱정되시면 정식 커널을 기다려 주세요.

## 기능

- **듀얼 커널(Windows)**: 설정에서 sing-box / Clash (mihomo)를 전환할 수 있으며 선택이 저장됩니다. Android는 이 버전에서 sing-box만 제공되며, Clash (mihomo)는 다음 버전입니다.
- **pool-filter 원클릭 가져오기**: 가져오기 대화상자에서 공개 무료 노드 풀을 원클릭으로 가져올 수 있습니다(SSTP 노드, sing-box 커널로 연결; mihomo 커널에서는 SSTP 노드를 사용할 수 없으며 UI에 표시됩니다). 노드는 자원봉사자가 제공하므로 품질과 가용성은 보장되지 않습니다. 민감한 용도로 사용하지 마세요.
- **다국어 UI**: 中文 / English / 日本語 / 한국어 / Русский.
- **구독 가져오기**: 구독 URL, 노드 링크 붙여넣기(vmess / vless / trojan / ss / hysteria2 / tuic / sstp), Clash YAML.
- **구독 자동 업데이트**: 6시간마다 자동 새로고침(끌 수 있음). 실패 시 이전 노드를 유지합니다.
- **Windows 부팅 시 자동 실행**(끌 수 있음), 시스템 프록시 자동 설정 및 복원, 트레이 아이콘.
- **정보 페이지**: 버전, 프로젝트 페이지, 문제 보고, 라이선스와 면책 조항.

## 다운로드

[Releases](https://github.com/vantaproxy/vantaproxy/releases)에서 다운로드하세요:

- **Windows**: 설치 버전(Setup)과 휴대용 버전. 서명되지 않아 첫 실행 시 SmartScreen 경고가 나타날 수 있습니다. 출처를 확인한 뒤 "실행"을 선택하세요.
- **Android**: APK는 아키텍처별로 나뉩니다(arm64-v8a / armeabi-v7a / x86_64 / universal). 대부분의 휴대폰은 **arm64-v8a**를 선택하세요. 확실하지 않으면 universal을 선택하세요. APK는 정식 keystore로 서명되어 있어 업그레이드 시 제거 없이 덮어 설치할 수 있습니다. 첫 연결 시 시스템 VPN 권한 대화상자를 승인하세요.

## 사용법

1. VantaProxy를 열고 "구독 가져오기"를 눌러 구독 URL을 입력하거나 노드 링크를 붙여넣으세요. pool-filter 노드 풀 원클릭 가져오기도 사용할 수 있습니다.
2. 노드 목록에서 노드를 선택하세요.
3. 연결 스위치를 누르세요. Windows에서는 시스템 프록시가 자동 설정되고 연결 해제 시 복원됩니다.

> [!IMPORTANT]
> VantaProxy는 프록시 도구일 뿐이며 **내장 노드를 제공하지 않습니다**. 노드와 구독은 직접 구하고 현지 법규를 준수하세요.

## 커널과 라이선스

이 프로젝트는 **GPL-3.0** 라이선스로 오픈소스 공개됩니다([LICENSE](LICENSE) 참조).

- **mihomo**(Clash Meta, GPL-3.0): https://github.com/MetaCubeX/mihomo — Windows 버전에는 공식 amd64-v1 바이너리가 포함됩니다.
- **sing-box**: https://github.com/SagerNet/sing-box — 버전 1.15.0-beta.3(베타).

커널 바이너리는 빌드 시 업스트림 공식 Release에서 다운로드되며 이 저장소에 커밋되지 않습니다.

## 미완성

- Android 듀얼 커널 Clash (mihomo)(다음 버전; 이 버전 설정에서는 비활성 표시)
- Windows 코드 서명(Android APK는 정식 서명 완료; Windows는 미서명, SignPath 무료 서명 신청 미승인. 프로젝트가 더 널리 알려지면 재신청 예정)
- 트래픽 통계와 구독 사용량/만료 표시
- 노드 지연 테스트와 정렬
- QR 코드 가져오기
- 설정 백업 / 가져오기 / 내보내기
- Windows TUN 모드
- 앱별 프록시 / 사용자 지정 라우팅 편집
- 앱 내 업데이트 확인
- 로그 뷰어
- 다크 모드(현재 블루블랙 테마)
- iOS 버전

## 제작자에게 밀크티 한 잔

요즘 좀 힘들어서, 여유가 되시는 분은 제작자에게 밀크티 한 잔 부탁드립니다. 부담 갖지 마세요. 감사합니다.

USDT(TRC20): `TQeLTmvy2UdTZgmjM48YZR9ZvXontHFJhS`

> [!WARNING]
> 송금 시 반드시 **TRC20** 네트워크를 선택하세요. 네트워크를 잘못 선택하면 도착하지 않을 수 있습니다.

## 코드 서명 정책

Windows 버전은 아직 서명되지 않았습니다. SignPath Foundation 무료 서명 신청은 승인되지 않았으며, 프로젝트가 더 널리 알려지면 재신청할 예정입니다. 서명 정책(역할, 빌드와 수동 승인 절차)은 [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md)를 참조하세요.
