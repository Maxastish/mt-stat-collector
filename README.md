# Stat Collector

[![CI](https://github.com/Maxastish/mt-stat-collector/actions/workflows/ci.yml/badge.svg)](https://github.com/Maxastish/mt-stat-collector/actions/workflows/ci.yml)
![license](https://img.shields.io/badge/license-GPL--3.0-blue)
![python](https://img.shields.io/badge/python-2.7%20%7C%203.x-3776AB?logo=python&logoColor=white)
![game](https://img.shields.io/badge/Мир%20танков-.mtmod-F58220)
![platform](https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white)

Мод для «Мира танков» (Lesta): записывает подробные данные о каждом бое и показывает их в дашборде.
Дашборд открывается в браузере по **F9** или окном поверх игры по **F10**. Все данные остаются на компьютере игрока.
Настройка дашбордов и вкладок делается в браузере (**F9**); окно в игре (**F10**) работает в режиме просмотра.

**[Открыть интерактивное демо (обезличенные реальные бои)](https://maxastish.github.io/mt-stat-collector/)** · **[Скачать последний релиз](https://github.com/Maxastish/mt-stat-collector/releases/latest)**

*In English: an open-source (GPL-3.0) client mod for World of Tanks (the Lesta / RU version). It records every battle (results, both rosters,
routes, kills, spotting, FPS and ping) and shows the history in a local dashboard, in the browser (F9) or inside
the game client (F10). The mod runs on the game's embedded Python 2.7 (tested on both 2.7 and 3.x); the dashboard is plain ES5 JavaScript without
a bundler. Customization happens in the browser (synced to the mod over loopback HTTP); the in-game view is read-only.
Nothing is sent anywhere except public stat lookups of other players.*

![Главная: разбор последнего боя, сессия, цели](docs/images/dashboard-home.png)

Неофициальный мод, с разработчиками игры не связан. Лицензия: [GPL-3.0](LICENSE). Готовые сборки и установщик:
[Releases](https://github.com/Maxastish/mt-stat-collector/releases/latest).

## Что умеет

- **Каждый бой, а не только профиль:** карта, режим, результат, сторона и координаты респа, урон, фраги, ассист,
  заблокировано, засвет, опыт, серебро, WN8 за бой, награды, отметка на орудии.
- **Оба состава:** танки, уровни, классы, WN8 и процент побед игроков (данные kttc.ru), кто убил вас и кого убили вы.
- **Ход боя:** маршруты, смерти, убийства, засветы, полученный и нанесённый урон на карте, тепловые карты по картам,
  здоровье по времени, просадки FPS и пинга.
- **Шесть разделов дашборда:** Главная, Бои, Танки (гараж и отметки, ЛБЗ, мой вклад), Карты (тепловая карта, респы, бан карт,
  точки результата), Игроки (встречи, кланы и Вылазки), Аналитика (обзор, время боя, мета, FPS и пинг, удача, виджеты) и свои
  страницы. Фильтры собраны в одну панель, справка открывается кнопкой `?`. Раздел «Данные» (в браузере): редактор страниц,
  свои поля и SQL-движок.
- **Несколько аккаунтов** на одном компьютере, фильтры по карте, танку, уровню, нации, сессии, респу, дате и времени суток.
- **В ангаре:** сообщение о записанном бое, небольшой виджет (экспериментально).

| Аналитика | Карты |
|---|---|
| ![Аналитика: обзор](docs/images/dashboard-summary.png) | ![Тепловая карта](docs/images/dashboard-maps.png) |

![Игроки, с которыми пересекались](docs/images/dashboard-players.png)

## Как это устроено

```
игровой клиент (встроенный Python 2.7, пакет statcollector)
   события боя   -> battle_capture.py   запись по ходу боя: маршрут, урон, засветы
                    capture_extras.py   дополнительно: FPS, пинг, поле зрения
   итоги боя     -> results.py          разбор итогов в собственную запись боя
        |
   storage.py                           запись боя (JSON, gzip), индекс index.json, агрегаты
        |
   report_export.py                     data/report/index.html и отдельные файлы с данными по аккаунтам
        |
   дашборд: один HTML, вкладки на ES5 JavaScript без сборки
        |-- браузер по F9 (hotkey.py): открывается через 127.0.0.1, настройки пишутся в ui_prefs.json
        '-- окно в игре по F10 (ingame_dashboard.py): встроенный браузер клиента + слой совместимости gf_*.js (только просмотр)
```

- **Мод** написан на Python, совместимом с 2.7 (это интерпретатор клиента) и с 3.x: `tests/selftest.py` и `tests/python/` проходят на обоих.
  Установка собирается в чистый `.mtmod`: код компилируется в `.pyc` под 2.7 (`build.py`).
- **Дашборд** собирается из файлов вкладок `dashboard/tabs/*.js` скриптом `tools/inline_tabs.py` в один
  `dashboard.html`, который можно открыть и без игры.
- **Окно в игре** использует встроенный браузер клиента (Gameface / Cohtml): он поддерживает не весь CSS и JavaScript,
  поэтому страница проходит через слой совместимости (`package/res/gui/gameface/mods/StatCollector/gf_*.js`),
  а его правила проверяются тестами (`tests/page/gf_compat_test.js` и соседние).

## Что оказалось сложным

Подробности и подтверждённые факты лежат в [docs/KNOWLEDGE.md](docs/KNOWLEDGE.md). Коротко:

- **Недокументированные внутренности клиента.** Итоги боя приходят событием `onBattleResultsReceived`, а не тем,
  что описано в документации; ключи данных бывают то `accountDBID`, то `vehicleID`, и сравнивать их напрямую нельзя.
- **Состояние камеры подменяет «свой танк».** После гибели клиент меняет свойства игрока на данные наблюдаемого танка,
  и код, который доверяет им, начинает записывать чужую телеметрию как свою. Свой танк определяется отдельно.
- **Просмотр реплея вызывает те же события, что и настоящий бой.** Без проверки в базу попадали чужие бои.
- **Данные нельзя терять.** Запись атомарная (временный файл и переименование), для боёв, из которых вышли до конца,
  запись собирается по сервисному сообщению игры и помечается как неполная, а `missing.py` ищет пропущенные бои и
  ведёт журнал.
- **Несколько аккаунтов.** Бой принадлежит тому, кто был в игре в момент его загрузки; старые данные одним
  проходом раскладываются по аккаунтам (`accounts.py`, `migrate_accounts.py`).

## Тесты и CI

- `tests/selftest.py`: около 500 проверок логики мода без игры, на Python 2.7 и 3.x.
- `tests/python/test_*.py`: 22 файла модульных тестов (проходят на Python 2.7 и 3.x).
- `tests/page/*_test.js`: 24 теста страницы и слоя совместимости Gameface (Node.js).
- `tests/tabs/test_*.js`: 21 тест вкладок дашборда (Node.js).
- GitHub Actions (`.github/workflows/ci.yml`): `selftest` и `tests/python/` на Python 3.9, 3.11 и 3.13, проверка совместимости с
  Python 2.7 в Docker, JavaScript-тесты и сборка `.mtmod`.

## Установка

Проще всего установщик или готовый `stat_collector.mtmod` со страницы
[Releases](https://github.com/Maxastish/mt-stat-collector/releases/latest). Вручную:

1. Положите `stat_collector.mtmod` в папку модов игры: `<папка игры>\mods\<версия игры>\`.
2. Полностью перезапустите игру через лаунчер и зайдите в ангар: появится сообщение «Stat Collector загружен».
3. **F9** открывает дашборд в браузере (с настройками), **F10** окном поверх игры (только просмотр).

Мод проверялся на клиенте 1.47 (Lesta, RU), Windows. Настройки лежат в
`<папка игры>\mods\configs\statcollector\config.json` (клавиши `hotkey` и `ingame_dashboard_hotkey`, имена вида
`KEY_F9`), данные в `<папка игры>\mods\configs\statcollector\data\` и при обновлении мода не удаляются.

## Сборка и проверка

```
python tests/selftest.py            # проверки логики, Python 3.x (то же самое проходит под 2.7)
python tests/make_demo.py           # синтетические бои: demo/index.html для просмотра
python tools/inline_tabs.py         # собрать dashboard.html из dashboard/tabs/*.js
python build.py --py2 <путь к python2.7>     # dist/stat_collector.mtmod (чистая сборка)
python installer/build_installer.py # dist/StatCollector-Setup-<ver>.exe
node tests/page/gf_compat_test.js   # один из JavaScript-тестов (остальные запускаются так же)
```

Параметры `build.py`: `--wotmod` дополнительно собирает `.wotmod`, `--keep-source` оставляет `.py` рядом с `.pyc`.
`tools/dev_install.py all` собирает мод и копирует его в папки модов закрытой игры.
`tools/build_pages_demo.py --source <data.zip> --out <dir>` собирает обезличенное статическое демо для GitHub Pages.

## Структура репозитория

```
package/res/scripts/client/statcollector/    логика мода (Python 2.7 / 3.x)
package/res/statcollector_data/              dashboard.html и справочные данные (таблица WN8, названия наград)
package/res/gui/gameface/mods/StatCollector/ страница и слой совместимости для окна в игре
dashboard/tabs/                              вкладки дашборда (ES5 JavaScript)
installer/                                   установщик под Windows (C#)
tests/selftest.py                            комплексный офлайн-тест мода
tests/python/                                модульные тесты на Python (2.7 / 3.x)
tests/page/                                  тесты страницы и Gameface-слоя (Node.js)
tests/tabs/                                  тесты вкладок дашборда (Node.js)
tests/fixtures/                              фикстуры данных для тестов
tools/                                       сборка, служебные скрипты и генератор демо
docs/                                        заметки о клиенте, каталог данных, требования к интерфейсу, исследования
build.py                                     сборка .mtmod / .wotmod
LICENSE                                      лицензия GNU GPL-3.0
```

## Данные и сеть

Бои хранятся только на компьютере игрока. Мод обращается к: `kttc.ru` (WN8 и процент побед других игроков, ключ не
нужен), `static.modxvm.com` (таблица ожидаемых значений WN8), `api.github.com` (проверка новой версии, отключается
параметром `update_check`), публичным страницам клановых рейтингов на `lesta.ru` и `tanki.su` (Elo клана и очки
Спринта в режиме «Вылазка») и к локальному адресу `127.0.0.1` для браузера (F9) и окна в игре (F10). Страница дашборда подгружает иконки с CDN игры (`glossary-static-cdn.lesta.ru`).
Каталог всего, что записывается, лежит в [docs/DATA_CATALOG.md](docs/DATA_CATALOG.md).

Сторонние компоненты: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
