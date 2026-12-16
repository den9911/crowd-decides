<div align="center">

<img src="assets/icon.svg" width="88" height="88" alt="Crowd Decides">

# Crowd Decides

**One link. One decision together.**

**English** · [Русский](README.ru.md) · [한국어](README.ko.md)

![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white) ![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=flat-square&logo=css3&logoColor=white) ![JavaScript](https://img.shields.io/badge/JavaScript-ES_modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black) ![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white) ![SQLite](https://img.shields.io/badge/SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white)

[![Verify](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml) [![Browser smoke](https://github.com/den9911/crowd-decides/actions/workflows/browser-smoke.yml/badge.svg?branch=main)](https://github.com/den9911/crowd-decides/actions/workflows/browser-smoke.yml) [![MIT](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)](LICENSE)

**[Project preview](https://den9911.github.io/crowd-decides/)** · [Roadmap](docs/ROADMAP.md)

</div>

![Crowd Decides interface](assets/preview.jpg)

Create a single- or multiple-choice poll, or schedule a meeting across time zones. Share a link, set a deadline, optionally hide results until closing. Local drafts and three theme modes; current app UI: EN/RU.

**Engineering:** native ES modules · responsive CSS · accessible controls · HTTP API · SQLite transactions · automated browser tests. No runtime dependencies.

## Quick start

```sh
npm run build
npm start
# http://localhost:3000
```

```sh
npm test
npm run check
```

Requires Node.js 24+. GitHub Pages is a static project preview; voting requires the separately deployed Node.js server. Anonymous browser voting is not identity verification. Korean UI is planned.

[Deployment & operations](OPERATIONS.md) · [Release notes](CHANGELOG.md) · [License](LICENSE)
