<div align="center">

<img src="assets/icon.svg" width="88" height="88" alt="Crowd Decides">

# Crowd Decides

**링크 하나로 함께 결정하세요.**

간단한 투표를 만들어 친구들과 함께 결정하세요.

[English](README.md) · [Русский](README.ru.md) · **한국어**

![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white) ![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=flat-square&logo=css3&logoColor=white) ![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white) ![JavaScript ES modules](https://img.shields.io/badge/JavaScript-ES_modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black) ![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?style=flat-square&logo=sqlite&logoColor=white) ![No dependencies](https://img.shields.io/badge/dependencies-0-2E7D32?style=flat-square) [![Verify](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml/badge.svg)](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml) [![Browser smoke](https://github.com/den9911/crowd-decides/actions/workflows/browser-smoke.yml/badge.svg)](https://github.com/den9911/crowd-decides/actions/workflows/browser-smoke.yml)

**[프로젝트 미리보기(정적 프런트엔드)](https://den9911.github.io/crowd-decides/)**

</div>

[사용 방법](#사용-방법) · [주요 기능](#주요-기능) · [기술 스택](#기술-스택) · [빠른 시작](#빠른-시작) · [배포](#배포) · [라이선스](#라이선스)

![Crowd Decides 영어 인터페이스](assets/preview.jpg)

## 사용 방법

어디서 저녁을 먹을지, 어떤 영화를 볼지, 언제 만날지 고민될 때 사용할 수 있습니다.

| 질문하기 | 공유하기 | 함께 결정하기 |
| --- | --- | --- |
| 질문을 작성하고 선택지를 추가하세요. | 친구나 동료에게 투표 링크를 보내세요. | 결과를 확인할 수 있을 때 득표수를 비교하세요. |

회의 일정을 정할 때는 텍스트 대신 시간대를 제안할 수 있습니다. 각 참여자는 자신의 현지 시간으로 일정을 봅니다.

## 주요 기능

- 2~6개의 서로 다른 선택지, 단일 또는 복수 선택 투표
- 2~6개의 UTC 시간 후보로 회의 일정 정하기
- 선택적 마감 시간 및 종료 전 결과 숨기기
- 추측하기 어려운 공유 링크, 같은 브라우저에서 투표 종료 및 유사 투표 만들기
- 로컬 임시 저장과 최근 투표, 영어/러시아어 앱 UI, 시스템/라이트/다크 테마

## 기술 스택

| 계층 | 구현 |
| --- | --- |
| 인터페이스 | HTML · CSS · 네이티브 ES 모듈, 프레임워크나 외부 글꼴 없음 |
| 서버 | Node.js 24+ 내장 HTTP 및 `node:sqlite` |
| 테스트 | `node --test`, SQLite 통합 테스트 및 GitHub Actions Chromium 테스트 |

## 프로젝트 구조

| 경로 | 역할 |
| --- | --- |
| [public/](public/) | 투표 UI, 설정, 스타일 및 현지화 파일 |
| [server/](server/) | HTTP API, 검증, 투표 규칙 및 SQLite 저장소 |
| [i18n/](i18n/) | 번역 카탈로그 |
| [tests/](tests/) | 단위, 통합 및 브라우저 검증 |
| [ops/](ops/) | 현지화 빌드, 검사, 배포 및 백업 도구 |

## 빠른 시작

Node.js 24+가 필요합니다.

```sh
npm start        # http://localhost:3000
npm test
npm run check
```

별도의 패키지 설치가 필요하지 않습니다. 번역 소스를 변경한 후에는 `npm run build`를 실행하세요. 생성된 파일은 저장소에 포함되어 있습니다.

`node server/index.mjs --check` 명령은 서버를 실행하지 않고 설정과 데이터 디렉터리를 확인합니다.

## 배포

`PUBLIC_ORIGIN`을 정확한 HTTPS 주소로 설정하고 영구적인 `DATA_DIR`을 구성하세요. Dockerfile, Caddy, systemd 예제 및 .env.example이 포함되어 있습니다. GitHub Pages는 정적 미리보기만 제공하며 실제 투표에는 별도로 배포한 Node.js 서버가 필요합니다.

백업, 관리 및 제한: [OPERATIONS.md](OPERATIONS.md) · 변경 이력: [CHANGELOG.md](CHANGELOG.md).

익명 브라우저 투표는 신원을 인증하지 않습니다. 새로운 브라우저 세션에서 다시 투표할 수 있습니다. 이 문서는 한국어로 제공되며 현재 앱 인터페이스는 영어와 러시아어를 지원합니다.

## 라이선스

자세한 조건은 [LICENSE](LICENSE)를 참조하세요.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

---

[den9911의 다른 프로젝트](https://github.com/den9911) · [문제 신고](https://github.com/den9911/crowd-decides/issues)
