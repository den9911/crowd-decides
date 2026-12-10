<div align="center">

<img src="assets/icon.svg" width="88" height="88" alt="Crowd Decides">

# Crowd Decides

**Одна ссылка — общее решение.**

Создай короткий опрос и предложи друзьям решить вместе.

[English](README.md) · **Русский** · [Español](README.es.md)

![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white) ![JavaScript ES modules](https://img.shields.io/badge/JavaScript-ES_modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black) ![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?style=flat-square&logo=sqlite&logoColor=white) ![No dependencies](https://img.shields.io/badge/dependencies-0-2E7D32?style=flat-square) [![Verify](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml/badge.svg)](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml)

**[Демо (статический фронтенд)](https://den9911.github.io/crowd-decides/)**

</div>

[Возможности](#возможности) · [Технологии](#технологии) · [Запуск](#запуск) · [Размещение](#размещение) · [Лицензия](#лицензия)

![Crowd Decides с английским интерфейсом](assets/preview.jpg)

## Возможности

- Опросы на 2–6 разных вариантов, один или несколько ответов
- **Назначить встречу**: 2–6 слотов в UTC, каждый видит их в своём часовом поясе
- Необязательный дедлайн и скрытие результатов до закрытия
- Ссылки с непредсказуемым идентификатором; создатель закрывает опрос или создаёт похожий из того же браузера
- Локальные черновики, недавние опросы в браузере, интерфейс EN/RU, системная, светлая и тёмная темы

## Технологии

| Слой | Реализация |
| --- | --- |
| Интерфейс | HTML · CSS · нативные ES-модули, без фреймворков и внешних шрифтов |
| Сервер | Встроенный HTTP Node.js 24+ и `node:sqlite` |
| Тесты | `node --test` (83 теста) и smoke-тест в Chromium на GitHub Actions |

## Запуск

```sh
npm start        # http://localhost:3000, данные в data/minute.sqlite
npm test
npm run check
```

Установка пакетов и сборка не нужны. `node server/index.mjs --check` проверяет адрес, настройки и каталог данных, не запуская сервер.

## Размещение

Задай `PUBLIC_ORIGIN` (точный HTTPS-origin) и постоянный `DATA_DIR`, поставь HTTPS reverse proxy. В репозитории есть Dockerfile, Caddy, systemd и `.env.example`. GitHub Pages публикует только статический фронтенд; Node.js-бэкенд размещается отдельно.
Резервные копии, модерация и ограничения: [OPERATIONS.md](OPERATIONS.md) (англ.) · Изменения: [CHANGELOG.ru.md](CHANGELOG.ru.md).

Анонимный голос из браузера не подтверждает личность: новая сессия браузера может проголосовать ещё раз.

## Лицензия

Полные условия — в файле [LICENSE](LICENSE).

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

---

[Другие проекты den9911](https://github.com/den9911) · [Сообщить о проблеме](https://github.com/den9911/crowd-decides/issues)
