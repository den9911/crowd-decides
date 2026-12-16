<div align="center">

<img src="assets/icon.svg" width="88" height="88" alt="Crowd Decides">

# Crowd Decides

**링크 하나로 함께 결정하세요.**

[English](README.md) · [Русский](README.ru.md) · **한국어**

![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white) ![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=flat-square&logo=css3&logoColor=white) ![JavaScript](https://img.shields.io/badge/JavaScript-ES_modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black) ![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white) ![SQLite](https://img.shields.io/badge/SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white)

[![Verify](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml) [![Browser smoke](https://github.com/den9911/crowd-decides/actions/workflows/browser-smoke.yml/badge.svg?branch=main)](https://github.com/den9911/crowd-decides/actions/workflows/browser-smoke.yml) [![MIT](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)](LICENSE)

**[프로젝트 미리보기](https://den9911.github.io/crowd-decides/)** · [개발 로드맵](docs/ROADMAP.md)

</div>

![Crowd Decides 인터페이스](assets/preview.jpg)

단일 또는 복수 선택 투표를 만들거나 시간대가 다른 사람들과 회의 일정을 정하세요. 링크를 공유하고 마감 시간을 지정하며, 필요에 따라 종료 전까지 결과를 숨길 수 있습니다. 로컬 임시 저장 및 세 가지 테마 모드를 지원합니다. 현재 앱 UI는 영어와 러시아어를 지원합니다.

**기술 역량:** 네이티브 ES 모듈 · 반응형 CSS · 접근성 · HTTP API · SQLite 트랜잭션 · 자동 브라우저 테스트. 런타임 의존성 없음.

## 빠른 시작

```sh
npm run build
npm start
# http://localhost:3000
```

```sh
npm test
npm run check
```

Node.js 24+가 필요합니다. GitHub Pages는 정적 프로젝트 미리보기이며, 실제 투표에는 별도로 배포한 Node.js 서버가 필요합니다. 익명 브라우저 투표는 신원 확인을 제공하지 않습니다. 한국어 UI는 개발 계획에 포함되어 있습니다.

[배포 및 운영](OPERATIONS.md) · [변경 내역](CHANGELOG.md) · [라이선스](LICENSE)
