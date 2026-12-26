# Publishing a draft / Публикация черновика

The router validates the request and owns the session and database lifetime. publishPoll takes the validated draft, checked clock and synchronous rate-limit callback. One BEGIN IMMEDIATE serializes receipt lookup and creation. A skipped insert could previously acknowledge an incomplete meeting. Require one changed row for the poll and each slot. Any failure rolls back the receipt and all slots. A failed attempt can still consume rate-limit quota. A lost response can be retried with the original session and request ID. Replay bypasses the clock and quota. Legacy requests without IDs have no replay guarantee.

A new meeting with an ID prepares three statements (slot insert reused), replay prepares two reads. No extra reads or network calls. Separate commits would permit partial meetings. Revisit for asynchronous writers or external effects.

Router проверяет запрос и управляет сессией и соединением. Одна транзакция BEGIN IMMEDIATE объединяет поиск квитанции, запись опроса и слотов. Пропущенная вставка раньше могла привести к подтверждению неполной встречи. Теперь каждая вставка должна изменить одну строку, иначе все записи откатываются. Лимит попыток при этом может расходоваться. После потери ответа повтор с той же сессией и request ID возвращает исходный ID без проверки часов и расхода лимита. Для старых запросов без ID такой гарантии нет.

Для новой встречи с ID готовятся три SQL-выражения с повторным использованием вставки слотов, для повтора два чтения. Раздельные коммиты допустили бы частичные данные. Пересмотреть при асинхронных записях или внешних эффектах.
