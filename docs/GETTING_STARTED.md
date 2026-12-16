# Getting started / Запуск

Crowd Decides runs on Node.js 24+ with native ES modules and built-in SQLite. It has no runtime package dependencies.

```sh
npm run build
npm start
# http://localhost:3000
```

```sh
npm test
npm run check
```

The build generates localized assets from source. GitHub Pages serves the static project preview, not the voting backend. A separate Node.js server is required for shared voting. Anonymous browser voting is not identity verification.

## Stack / Engineering

| Layer | Technologies |
| --- | --- |
| UI | HTML5, CSS3, native JavaScript ES modules, responsive and accessible controls |
| Backend | Node.js 24+, built-in HTTP, JSON API |
| Data | SQLite, transactions, backup/restore |
| Quality | Node test runner, Chromium browser tests, GitHub Actions |

## Transfer / handoff

For a new repository owner, audit deployment URLs and repository-specific settings before publishing, including root index.html links and the README preview link. Set up GitHub Pages and Actions on the destination repository. Deploy the backend separately; configure PUBLIC_ORIGIN and DATA_DIR per [Operations](../OPERATIONS.md). Do not copy production data or secrets by default. Verify a fresh poll, link sharing, and voting on the destination.

## Links

[Operations and deploy](../OPERATIONS.md) · [Roadmap](ROADMAP.md) · [Changelog](../CHANGELOG.md) · [License](../LICENSE)
