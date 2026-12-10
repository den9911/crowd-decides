<div align="center">

<img src="assets/icon.svg" width="88" height="88" alt="Crowd Decides">

# Crowd Decides

**Send a link. Settle the question.**

Create a quick poll and let your friends decide together.

**English** · [Русский](README.ru.md) · [Español](README.es.md)

![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white) ![JavaScript ES modules](https://img.shields.io/badge/JavaScript-ES_modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black) ![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?style=flat-square&logo=sqlite&logoColor=white) ![No dependencies](https://img.shields.io/badge/dependencies-0-2E7D32?style=flat-square) [![Verify](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml/badge.svg)](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml)

**[Live demo (static frontend)](https://den9911.github.io/crowd-decides/)**

</div>

[Features](#features) · [Stack](#technology-stack) · [Quick start](#quick-start) · [Deploy](#deploy) · [License](#license)

![Crowd Decides with the English interface](assets/preview.jpg)

## Features

- Polls with 2–6 distinct options, single or multiple choice
- **Schedule a meeting**: 2–6 UTC time slots, shown in each visitor's local time
- Optional voting deadline and results hidden until closing
- Unguessable share links; the creator closes voting or creates a similar poll from the same browser
- Local drafts, recent polls in the browser, English and Russian UI, system/light/dark theme

## Technology stack

| Layer | Implementation |
| --- | --- |
| Interface | HTML · CSS · native ES modules, no frameworks or remote fonts |
| Server | Node.js 24+ built-in HTTP and `node:sqlite` |
| Tests | `node --test` (83 tests) and a Chromium smoke test in GitHub Actions |

## Quick start

```sh
npm start        # http://localhost:3000, data in data/minute.sqlite
npm test
npm run check
```

No install or build step. `node server/index.mjs --check` validates the address, configuration and data folder without starting the server.

## Deploy

Set `PUBLIC_ORIGIN` (exact HTTPS origin) and a persistent `DATA_DIR`, and run behind an HTTPS reverse proxy. Dockerfile, Caddy, systemd and `.env.example` are included. GitHub Pages hosts only the static frontend; the Node.js backend is deployed separately.
Backups, moderation and limits: [OPERATIONS.md](OPERATIONS.md) · Release notes: [CHANGELOG.md](CHANGELOG.md).

Anonymous browser voting is not identity verification: a new browser session can vote again.

## License

Read the complete terms in [LICENSE](LICENSE).

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

---

[More by den9911](https://github.com/den9911) · [Report an issue](https://github.com/den9911/crowd-decides/issues)
