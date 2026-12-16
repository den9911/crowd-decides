<div align="center">

<img src="assets/icon.svg" width="88" height="88" alt="Crowd Decides">

# Crowd Decides

**Одна ссылка — общее решение.**

[English](README.md) · **Русский** · [한국어](README.ko.md)

![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white) ![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=flat-square&logo=css3&logoColor=white) ![JavaScript](https://img.shields.io/badge/JavaScript-ES_modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black) ![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white) ![SQLite](https://img.shields.io/badge/SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white)

[![Verify](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml) [![Browser smoke](https://github.com/den9911/crowd-decides/actions/workflows/browser-smoke.yml/badge.svg?branch=main)](https://github.com/den9911/crowd-decides/actions/workflows/browser-smoke.yml) [![MIT](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)](LICENSE)

**[Превью проекта](https://den9911.github.io/crowd-decides/)** · [План развития](docs/ROADMAP.md)

</div>

![Интерфейс Crowd Decides](assets/preview.jpg)

Создай опрос с одним или несколькими ответами либо назначь встречу с учётом часовых поясов. Поделись ссылкой, задай дедлайн и при необходимости скрой результаты до закрытия. Локальные черновики, три режима темы; текущий интерфейс EN/RU.

**Инженерные навыки:** нативные ES-модули · адаптивный CSS · доступность · HTTP API · транзакции SQLite · автоматизированные браузерные тесты. Без runtime-зависимостей.

## Запуск

```sh
npm run build
npm start
# http://localhost:3000
```

```sh
npm test
npm run check
```

Требуется Node.js 24+. GitHub Pages — статическое превью; голосование требует отдельно размещённого Node.js-сервера. Анонимный голос из браузера не подтверждает личность. Корейский интерфейс запланирован.

[Развёртывание](OPERATIONS.md) · [История версий](CHANGELOG.ru.md) · [Лицензия](LICENSE)
