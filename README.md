# CHApoe Overlay · данные для быстрой оценки PoE 2

Публичная ветка данных [CHApoe Overlay](https://github.com/RacerCHA/ExileWorth-RU/tree/main). [Сборщик](https://github.com/RacerCHA/ExileWorth-RU/actions/workflows/daily.yml) запускается ежедневно по расписанию около 06:17 МСК.

- [market.json](market.json) содержит часовые курсы и объёмы сделок [биржи GGG](https://www.pathofexile.com/developer/docs/reference#currencyexchange) и индексы предложений уникальных предметов [poe.ninja](https://poe.ninja/docs/api). Поле at содержит время в миллисекундах UTC.
- [builds.json](builds.json) содержит агрегированные доли из [таблицы 9SKY](https://ninthskygames.com/en/poe2/guides/poe2-build-tier-list). Дата capturedAt указывает дату выборки. Независимые источники могут публиковать данные с разной частотой.

[Описание расчёта и его ограничений](https://github.com/RacerCHA/ExileWorth-RU/blob/main/docs/GEAR_VALUE.md). Личных данных и кода приложения здесь нет.
