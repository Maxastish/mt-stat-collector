# Stat Collector

[![CI](https://github.com/Maxastish/mt-stat-collector/actions/workflows/ci.yml/badge.svg)](https://github.com/Maxastish/mt-stat-collector/actions/workflows/ci.yml)
![license](https://img.shields.io/badge/license-GPL--3.0-blue)
![python](https://img.shields.io/badge/python-2.7%20%7C%203.x-3776AB?logo=python&logoColor=white)
![game](https://img.shields.io/badge/Мир%20танков-.mtmod-F58220)
![platform](https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white)

Мод для «Мира танков» (Lesta), который записывает подробную статистику каждого боя и показывает её в локальном дашборде. Открыть его можно в обычном браузере по **F9** или окном прямо поверх игры по **F10**. Вся история хранится только на компьютере игрока. Настройка страниц, сборка своих карточек из блоков и управление сбором данных работают в браузере (F9) и автоматически синхронизируются с игрой, а окно F10 открывается в режиме просмотра.

**[Интерактивное демо на обезличенных реальных боях](https://maxastish.github.io/mt-stat-collector/)** (заработает после перевода репозитория в Public и включения GitHub Pages на ветке `gh-pages`) · **[Последний релиз](https://github.com/Maxastish/mt-stat-collector/releases/latest)**

*In English: Stat Collector is an open-source (GPL-3.0) client mod for World of Tanks (Lesta / RU). It records detailed telemetry for every battle (results, both rosters, movement routes, kills, spotting, FPS, and ping) and displays it in a local dashboard either in the system browser (F9) or inside the game client (F10). The mod targets the client's embedded Python 2.7 and is tested on both Python 2.7 and 3.x; the dashboard is plain ES5 JavaScript with zero build step. Editing and visual block-based card building happen in the browser and sync to the mod over loopback HTTP, while the in-game Gameface view stays read-only. No personal battle history leaves the machine.*

![Главная: разбор последнего боя и текущая сессия](docs/images/dashboard-home.png)

Проект неофициальный и не связан с разработчиками игры. Распространяется под лицензией [GNU GPL-3.0](LICENSE). Готовые сборки `.mtmod` и установщик для Windows лежат в [Releases](https://github.com/Maxastish/mt-stat-collector/releases/latest).

## Возможности

- **Подробная запись каждого боя:** карта, режим, исход, сторона и координаты респа, урон, фраги, ассист, заблокированный урон, засвет, опыт, чистое серебро, WN8 за бой, медали, очки боевого пропуска и прогресс отметки на орудии.
- **Полные составы обеих команд:** техника, уровни, классы, личная статистика игроков с `kttc.ru` (WN8 и процент побед), кто кого уничтожил.
- **Ход боя на карте:** собственный маршрут, маршруты союзников, места засветов противника, точки попаданий и выстрелов, тепловые карты по картам, график прочности и секундные логи FPS/пинга.
- **Шесть разделов вместо громоздкого меню:** «Главная», «Бои», «Танки» (гараж и отметки, ЛБЗ, личный вклад), «Карты» (тепловые карты, респы, бан карт, точки результата), «Игроки» (встречи, кланы и Вылазки), «Аналитика» (обзор, время боя, мета, FPS и пинг, удача, виджеты). Шапка компактная, в две строки, все фильтры убраны в выдвижную панель, справка открывается кнопкой `?`.
- **Свои дашборды и блочный конструктор (в браузере):** карточки и пользовательские поля собираются из визуальных блоков в духе Scratch и DataLens, без кода и ручных формул. Есть общие фильтры-селекторы на страницу, импорт и экспорт дашбордов файлом, а для продвинутых пользователей оставлена вкладка SQL.
- **Несколько аккаунтов и гибкий сбор данных:** бои раскладываются по аккаунтам автоматически, а в разделе «Данные» можно отключать тяжёлые слои записи, если они не используются на дашбордах.
- **Обратная связь в ангаре:** уведомление после записанного боя и экспериментальный компактный виджет.

| Аналитика | Карты |
|---|---|
| ![Аналитика: обзор](docs/images/dashboard-summary.png) | ![Тепловая карта](docs/images/dashboard-maps.png) |

![Игроки, с которыми пересекались в боях](docs/images/dashboard-players.png)

## Как это устроено

```
Клиент игры (встроенный Python 2.7, пакет statcollector)
  события в бою   battle_capture.py   маршрут, урон, засветы, убийства
                  capture_extras.py   FPS, пинг, снаряды, расходники, угол обзора
  итоги боя       results.py          преобразование ответа сервера в единую схему
       |
  storage.py                          атомарная запись (JSON + gzip), индекс и агрегаты
       |
  report_export.py                    data/report/index.html и ленивые JS-файлы по дням и картам
       |
  Дашборд (один HTML-файл, ES5 JavaScript без сборщика)
       |-- F9: браузер (hotkey.py) через 127.0.0.1, настройки пишутся в ui_prefs.json
       '-- F10: окно в игре (ingame_dashboard.py), Gameface + слой gf_*.js (только просмотр)
```

- **Серверная часть мода** написана на Python, совместимом одновременно с 2.7 (интерпретатор клиента) и 3.x. Перед упаковкой в `.mtmod` исходники компилируются в `.pyc` под Python 2.7 скриптом `build.py`.
- **Фронтенд дашборда** разбит на модули в `dashboard/tabs/*.js` и собирается скриптом `tools/inline_tabs.py` в единый шаблон `package/res/statcollector_data/dashboard.html`.
- **Внутриигровое окно** работает на встроенном движке Gameface (Cohtml), который поддерживает не весь CSS и JavaScript. За совместимость отвечает слой `package/res/gui/gameface/mods/StatCollector/gf_*.js`, прикрытый автотестами.

## Подводные камни клиента

Подробный разбор найденных особенностей «Мира танков» собран в [docs/KNOWLEDGE.md](docs/KNOWLEDGE.md). Если коротко:

- Итоги боя приходят через `onBattleResultsReceived`, а не через методы, описанные в старых гайдах. В ответе перемешаны ключи `accountDBID` и `vehicleID`, сравнивать их напрямую нельзя.
- После гибели камера переходит в режим наблюдателя и подменяет «свой» танк в стандартных свойствах клиента. Без отдельной привязки к `accountDBID` мод начинал бы писать чужую телеметрию как свою.
- Просмотр реплея запускает те же события, что и живой бой. Перед сохранением обязательно проверяется `BattleReplay.g_replayCtrl.isPlaying`.
- Чтобы не терять бои, файлы пишутся атомарно через временный файл и переименование. Бои, из которых игрок вышел до финала, дособираются по сервисным сообщениям и помечаются как неполные, а пропущенные записи ищет `missing.py`.
- Если на одном ПК играют с нескольких аккаунтов, каждый бой привязывается к текущему пользователю, а старый архив раскладывается по папкам аккаунтов автоматически.

## Тесты и CI

- `tests/selftest.py`: около 500 проверок логики мода без запуска игры (Python 2.7 и 3.x).
- `tests/python/test_*.py`: 22 модульных теста (Python 2.7 и 3.x).
- `tests/page/*_test.js`: 29 тестов вёрстки, логики страницы и слоя совместимости Gameface (Node.js).
- `tests/tabs/test_*.js`: 25 тестов отдельных вкладок и блочного конструктора (Node.js).
- GitHub Actions (`.github/workflows/ci.yml`): гоняет `selftest.py` и `tests/python/` на Python 3.9, 3.11 и 3.13, проверяет совместимость с Python 2.7 в Docker, запускает все JS-тесты и собирает `.mtmod`.

## Установка

Проще всего скачать установщик или готовый `stat_collector.mtmod` со страницы [Releases](https://github.com/Maxastish/mt-stat-collector/releases/latest).

Вручную:
1. Скопируйте `stat_collector.mtmod` в папку `<папка игры>\mods\<версия игры>\`.
2. Полностью перезапустите игру через лаунчер и зайдите в ангар: появится сообщение о загрузке мода.
3. Нажмите **F9**, чтобы открыть дашборд в браузере (там же доступны все настройки и редактор), или **F10** для окна поверх игры.

Мод проверен на клиенте 1.47 (Lesta, RU) под Windows. Конфиг хранится в `<папка игры>\mods\configs\statcollector\config.json` (клавиши `hotkey` и `ingame_dashboard_hotkey`, формат вида `KEY_F9`), а накопленные бои лежат в подпапке `data\` и не затираются при обновлении.

## Сборка и запуск тестов

```bash
python tests/selftest.py                        # офлайн-тесты мода (Python 2.7 / 3.x)
python tests/make_demo.py                       # генерация демо на синтетических боях в demo/
python tools/inline_tabs.py                     # пересборка dashboard.html из dashboard/tabs/*.js
python build.py --py2 <путь к python2.7>        # чистая сборка dist/stat_collector.mtmod
python installer/build_installer.py             # сборка dist/StatCollector-Setup-<ver>.exe
node tests/page/gf_compat_test.js               # запуск любого JS-теста напрямую
```

Дополнительные флаги `build.py`: `--wotmod` собирает также классический `.wotmod`, `--keep-source` кладёт исходники `.py` рядом с `.pyc`. Скрипт `tools/dev_install.py all` собирает мод и копирует его в папки версий игры (удобно, когда клиент закрыт). Утилита `tools/build_pages_demo.py --source <data.zip> --out <dir>` готовит обезличенное статическое демо для GitHub Pages и автоматически проверяет, что ни один реальный ник или клан не просочился в выходные файлы.

## Структура репозитория

```
package/res/scripts/client/statcollector/    ядро мода (Python 2.7 / 3.x)
package/res/statcollector_data/              шаблон dashboard.html и справочники (WN8, награды)
package/res/gui/gameface/mods/StatCollector/ загрузчик и слой совместимости для окна F10
dashboard/tabs/                              модули вкладок, блочный конструктор и SQL-движок (ES5)
installer/                                   установщик под Windows (C#) и текст соглашения
tests/selftest.py                            комплексный офлайн-тест мода
tests/python/                                модульные тесты Python (2.7 / 3.x)
tests/page/                                  тесты страницы и Gameface (Node.js)
tests/tabs/                                  тесты вкладок и конструктора (Node.js)
tests/fixtures/                              тестовые фикстуры
tools/                                       скрипты сборки, установки, аудита UI и генерации демо
docs/                                        технические заметки, каталог данных, гайды и исследования
build.py                                     сборка .mtmod / .wotmod
LICENSE                                      лицензия GNU GPL-3.0
```

## Приватность и сеть

История боёв хранится локально. В интернет мод обращается только за справочной и публичной информацией:
- `kttc.ru` — статистика других игроков (WN8 и процент побед, без ключа API);
- `static.modxvm.com` — таблица ожидаемых значений WN8;
- `api.github.com` — проверка новых версий (отключается параметром `update_check`);
- `lesta.ru` и `tanki.su` — публичные клановые рейтинги (Эло и очки Спринта в Вылазках);
- `127.0.0.1` — локальный сервер мода для связи с браузером (F9) и окном в игре (F10).

Иконки техники, медалей и миникарт страница дашборда загружает с CDN игры (`glossary-static-cdn.lesta.ru`). Полный список того, что записывается на диск, описан в [docs/DATA_CATALOG.md](docs/DATA_CATALOG.md). Сторонние компоненты перечислены в [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
