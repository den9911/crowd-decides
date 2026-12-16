# Crowd Decides — engineering roadmap

**Status:** proposed for review · 2026-12-16 · Baseline: [4271cd7](https://github.com/den9911/crowd-decides/commit/4271cd761aca3b4bee52c040709e554da0c2bfbb)

EN summary: Preserve the working release; first fix interaction feedback and language loading, then strengthen localization, UI, modularity, data integrity, tests and operations. The 42 tasks below are proposed, not implemented. See [architecture decisions](adr/0001-incremental-evolution.md).

**Текущий checkpoint:** [Preference feedback](progress/preferences-feedback.md) — реализация CD-004–006 начата, измерения и полная браузерная приёмка пока открыты.

## 1. Исходная точка

- [Verify](https://github.com/den9911/crowd-decides/actions/runs/49756952774), [Browser smoke](https://github.com/den9911/crowd-decides/actions/runs/49756953018) и [Pages](https://github.com/den9911/crowd-decides/actions/runs/49756951373) успешны на baseline main. Не считать другие ветки или будущие коммиты автоматически проверенными.
- Node.js 24+, встроенный HTTP, SQLite, native ES modules, без runtime-зависимостей. Сейчас уже есть чтение результатов через poll-service, идемпотентность, восстановление, дедлайны и тесты. Не дублировать их.
- Два разных интерфейса: корневой [index.html](../index.html) — статическое превью Pages; [public](../public) — настоящее приложение, обслуживаемое Node. Превью не голосует.
- В [settings.js](../public/shared/settings.js) смена языка вызывает location.reload(), затем [boot.js](../public/shared/boot.js) загружает локализованный HTML и заменяет body. Это вероятная причина задержки/потери визуальной обратной связи, но конкретный рывок нужно воспроизвести. Тема меняется без reload, а у preference-switch уже отключён transform; не путать эти два сценария.
- В сервере уже есть in-memory cache файлов, gzip, ETag и 304, но статические ресурсы требуют revalidation. API использует no-store. Корневое превью переключает текст локально; ему не нужен сетевой запрос при переключении.
- В baseline текущий UI EN/RU (preferences-model, settings, boot, генератор и тесты). KO README не означает, что Korean UI уже выпущен. Для проекта целевые языки EN (default), RU, KO; системная тема по умолчанию, затем доступные light/dark. Испанский не входит в целевой UI.

## 2. Целевая архитектура

```mermaid
flowchart TD
    G["GitHub Pages: static project preview"] -->|Documentation| D["README / docs"]
    B["Browser: shell + theme + locale + poll state"] -->|Same-origin HTTP| H["Node.js HTTP router"]
    B --> L["Versioned locale and static assets"]
    H --> S["Poll domain: rules and read service"]
    H --> W["Write transactions / session ownership"]
    S --> DB[("SQLite")]
    W --> DB
    DB --> BK["Backup / restore"]
```

Стабильный shell, единое состояние предпочтений, чистые доменные функции, точечное обновление DOM. Транспорт не принимает решения о состоянии голосования; сервер — источник истины. Применять SOLID прагматично, без искусственных классов и абстракций. Архитектурные решения пока proposed; см. ADR.

## 3. Целевые показатели (не измеренные результаты)

| Метрика | Цель / способ проверки |
| --- | --- |
| Визуальный отклик на переключатель | p95 ≤ 100 ms от click до paint, 20 повторов, фиксированный профиль Chromium; холодный/тёплый кэш отдельно |
| Тема | Без reload, без сетевого запроса и заметной вспышки; OS changes только в System |
| Язык | Без полной перезагрузки после этапа B; тёплый p95 ≤ 250 ms, холодный ≤ 1 s при документированном профиле сети |
| Геометрия элементов | Не меняется при смене selected/hover; 320–1440 px, без горизонтального overflow |
| Web performance | LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1 на репрезентативном профиле; lab proxy не выдавать за field data |
| Размер ресурсов | Сохранить действующие гейты ops/check: shared ≤ 18 KB gzip, initial per locale ≤ 34 KB gzip; измерять отдельно Pages и сервер |
| API / SQLite | Предлагаемый p95 read ≤ 200 ms и vote ≤ 300 ms при 25 одновременных клиентах; зафиксировать среду, dataset и ошибки |
| Надёжность | Нет дублей голосов при retry; скрытые результаты не попадают в API до закрытия; предложить RPO 24h / RTO 1h и подтвердить restore drill |
| Доступность | WCAG 2.2 AA как цель; ручная клавиатура и screen reader в дополнение к автоматическим проверкам |

## 4. Backlog: 42 проверяемые задачи

P0 — блокирует следующее улучшение; P1 — следующий релиз качества; P2 — после измерений. Все задачи открыты. В каждом PR указывать ID, доказательство, риск и способ отката; закрывать только после проверки.

### A — Baseline и обратная связь (P0)

- [ ] CD-001. Зафиксировать baseline SHA, Node/SQLite окружение, команды и результаты CI; сохранить таблицу timings и скриншоты двух интерфейсов, не изменяя production.
- [ ] CD-002. Воспроизвести рывок на Pages и сервере: light/dark/system, EN/RU, mouse/touch/keyboard, 320px и desktop, slow network, cold/warm; приложить trace и видео.
- [ ] CD-003. Разделить измерения press feedback, active-state paint, theme paint и locale ready; собрать p50/p95 из 20 переключений.
- [ ] CD-004. У переключателей обеспечить немедленный pressed-feedback; визуально сжимать только содержимое (scale около .96, 80–120 ms), не hitbox; fixed geometry, без конфликтующих hover/active правил.
- [ ] CD-005. Обновлять aria-pressed и визуальный selection одновременно: старый сегмент сразу неактивен, новый активен; при ошибке асинхронного выбора откатить состояние и сообщить причину.
- [ ] CD-006. Добавить тесты быстрых повторных кликов, reduced-motion, клавиатуры, pointercancel, touch; при reduced-motion нет анимации, фокус сохранён.

**Gate A:** воспроизведение и тест ловят исходную проблему; p95 feedback ≤ 100 ms; кнопки не скачут. Тема остаётся System по умолчанию.

### B — Предпочтения, локализация и кэш (P0/P1)

- [ ] CD-007. Согласовать модель language/theme/default: EN при отсутствии явного выбора, System при первом запуске; миграция старых сохранённых EN/RU и legacy ES без потери темы. Изменить ожидания старых browser-negotiation тестов осознанно.
- [ ] CD-008. Свести правила preferences.js, preferences-model.js, settings.js и inline Pages code к единому контракту; ранний boot остаётся небольшим; валидировать corrupt/blocked storage.
- [ ] CD-009. Перевести изменяемые системные строки на стабильные ключи; миграция от regex catalog.tsv по модулям, с контролем отсутствующих ключей. Не переводить пользовательский текст.
- [ ] CD-010. Реализовать locale loader с in-flight deduplication (один Promise на locale+version), abort/sequence token для last-click-wins; повторная загрузка не нужна после успешного кэша.
- [ ] CD-011. Убрать reload в settings.js после подготовки стабильного shell; обновлять только подписанные компоненты, сохраняя drawer, фокус, URL, черновик, выбранные ответы и pending requests. Не вызывать повторную мутацию API.
- [ ] CD-012. При отказе загрузки оставить старый читаемый UI, предложить retry, очистить failed Promise; при гонке EN→RU→KO отображается только последний выбранный язык.
- [ ] CD-013. Добавить KO во все словари, labels, language models, generator, API error mapping, Pages copy и aria; Intl для даты/числа, проверить переносы и системные шрифты. Проверка полного набора ключей EN/RU/KO в CI.
- [ ] CD-014. Версионировать статические JS/CSS/locale по content hash; только immutable assets получают долгий max-age, HTML/wrappers сохраняют revalidate, API/no-store не менять. Сначала использовать HTTP/browser cache, не service worker.
- [ ] CD-015. Добавить тест смены версии, ETag/304, warm cache, отсутствия старой локали после деплоя, отказа сети и отсутствия клиентских данных в кэше. Записывать количество запросов и bytes transferred.
- [ ] CD-016. Синхронизировать выбранные theme/language между вкладками без reload loop; системные изменения влияют только на System. Проверять светлую/тёмную тему после reload, blocked storage и при OS change.

**Gate B:** EN/RU/KO во всех проверяемых экранах, EN default и System default; нет blank flash, потерянных черновиков, повторных голосов и устаревших словарей. Если safe in-place locale migration пока не готова, оставить загружающийся старый UI + контролируемый reload как промежуточный шаг.

### C — UI/UX и accessibility (P1)

- [ ] CD-017. Вынести единые semantic tokens surface/text/border/accent/focus/scrollbar; сохранить узнаваемый дизайн; убрать конфликтующие правила style.css/themes.css только после visual diff.
- [ ] CD-018. Сделать минимальный тематический scrollbar (6px где поддерживается, thin fallback); проверять контраст/forced-colors. Не скрывать скролл и не ломать клавиатуру.
- [ ] CD-019. Привести размеры и состояния button/input/panel к одному контракту; минимум 44px для основных touch-кнопок, без скачков геометрии переключателей.
- [ ] CD-020. Проверить создание опроса на 320/375/768/1440px, длинный русский и корейские строки; сохранить логическую структуру формы.
- [ ] CD-021. Разделить skeleton/loading/empty/error/success; исключить мерцание старых результатов, ошибочные optimistic totals и двойной submit.
- [ ] CD-022. Проверить keyboard navigation, accessible names, live region для результата, focus после изменения экрана и contrast в трёх режимах; добавить ручной чек-лист screen reader.
- [ ] CD-023. Результаты: ясное число голосов, корректный denominator для multiple-choice, статус закрытия, равенство первых мест; скрытые данные не показывать ни через DOM, ни через accessibility tree.

### D — Качество кода и данные (P1)

- [ ] CD-024. Снять карту ответственности 31 KB public/decide/app.js; выделять только тестируемые seams: poll editor, vote form, result presentation, lifecycle/async coordination. Один модуль за PR.
- [ ] CD-025. Ввести один явный state model (draft/loading/open/closed/error + pending command), чистые selectors и переходы; убрать дублирующие ветки после parity tests.
- [ ] CD-026. Разграничить view и effects: API, clipboard, storage, timer; injectable boundary для тестов, один владелец каждого listener и его teardown.
- [ ] CD-027. Описать HTTP request/response DTO в JSDoc, единый error contract и domain errors; validation на границе запроса. Не менять существующие поля без совместимости.
- [ ] CD-028. Выделить локальные poll routes из общего server/index.mjs после characterization tests; сохранить router как composition root и текущие transaction/session границы. Не копировать code из уже выделенных poll-* модулей.
- [ ] CD-029. Укрепить модель read/write: deadline sample, hidden results, close-vote race, single/multiple choice invariants, replay semantics; дополнить существующие тесты на пробелы, а не создавать дубль.
- [ ] CD-030. Проверять SQL constraints и migration history на копии старой БД; EXPLAIN QUERY PLAN для фактических hot queries; индексы только с измерением выигрыша и цены записи.
- [ ] CD-031. Задокументировать privacy boundary и retention; тестировать cross-session access, rate/body limits, XSS на user text и CSV injection, если появится экспорт; не логировать токены/текст опросов.

### E — CI, производительность и эксплуатация (P1)

- [ ] CD-032. Audit существующих node --test и poll-browser-*; матрица рисков вместо счётчика тестов: unit, SQLite integration, HTTP, Chromium; сохранить Windows/macOS portability.
- [ ] CD-033. Расширить browser matrix Chromium + WebKit (Safari-профиль), EN/RU/KO, light/dark/system; snapshots и trace только при fail. Не ослаблять старый CI.
- [ ] CD-034. Добавить проверку ссылок docs/README, отсутствие пропущенных locale keys и deterministic build; тестировать Pages отдельно от backend.
- [ ] CD-035. Развить ops/performance.mjs: отчёт по реально загружаемым ресурсам, per-locale budgets, cold/warm waterfall; regression порог на измерениях с одинаковым профилем.
- [ ] CD-036. Добавить контролируемый load test локально/на staging (25 клиентов; смешанные read/write, deadline); отчёт p95, busy/errors, event-loop lag, CPU и SQLite latency.
- [ ] CD-037. Structured diagnostics без poll ID/session secrets и текста; health/readiness с проверкой хранилища; агрегированные latency/errors/backup age, без персональных данных.
- [ ] CD-038. Проверить restore drill по существующему ops/backup-contract.md: восстановление на отдельный data dir, integrity_check, smoke poll; предложенные RPO/RTO подтвердить фактически.
- [ ] CD-039. Release checklist: version, CHANGELOG, green CI, staging check, Pages preview, backup, rollback to last verified SHA. Не деплоить сервер из Pages.

### F — Продукт после стабилизации (P2)

- [ ] CD-040. Уточнить реальные сценарии опросов: новый пользователь, команда, встреча; ввести reusable templates только при подтверждённой потребности; не ломать существующую функцию похожего опроса.
- [ ] CD-041. Исследовать безопасный экспорт результатов и share card, доступные после закрытия согласно visibility; ничего приватного в preview, URL или кэше. Реализовать отдельным PR после согласования.
- [ ] CD-042. Решить, нужна ли real-time синхронизация или серверное масштабирование, по load report и обратной связи; сначала измеряемый polling/refresh, SSE только по необходимости. PostgreSQL рассматривать только при доказанной конкуренции записей или необходимости нескольких writers.

## 5. Выполнение и Definition of Done

Очередь: A → B → C; D–E небольшими независимыми PR после baseline и по зависимостям; F только после стабильного релиза. Начать с CD-001–006, затем CD-007–012. Нет требования выполнить весь план за один коммит.

Для каждой задачи:
1. Указать до/после, риск и acceptance test. Для дефекта сначала failing regression.
2. Изменять source, пересобирать generated locales командой npm run build; не редактировать generated файлы вручную.
3. Выполнить npm test, npm run check, npm run build, проверить отсутствие незакоммиченных generated изменений; дождаться Verify и Browser smoke. Для Pages проверить опубликованный preview, для сервера — отдельный smoke.
4. Проверить неизменность существующих poll/session/backup контрактов, клавиатуру, 320px, reduced-motion, все выпущенные locales/themes. Для browser-only задачи не менять схему БД.
5. Закрыть checkbox только с ссылкой на commit/PR и результат. Ошибки, незавершённые работы и отложенные решения обозначать явно.

Откат: revert отдельного PR до последнего проверенного SHA; у миграций обязательны backup и проверенный forward/restore путь. Не force-push main и не удалять рабочие функции ради рефакторинга.

## 6. Документы

[Architecture decisions](adr/0001-incremental-evolution.md) · [Poll read boundary](../server/poll-service.md) · [Backup contract](../ops/backup-contract.md) · [Operations](../OPERATIONS.md) · [Changelog](../CHANGELOG.md)
