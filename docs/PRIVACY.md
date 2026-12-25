# CHApoe Overlay 0.5.1 для Windows

Сведения ниже описывают оригинальный ExileWorth. В этой Windows-сборке отключён счётчик пользователей оригинала. Профиль, настройки и история текущего крафта не отправляются разработчику. Программа обновляет общую сводку биржи GGG в фоне. При оценке биржевого предмета читается локальный снимок без автоматического запроса на торговлю. Отдельно могут загружаться иконки с CDN игры. Для уникальных вещей запрашивается общая категория [экономики poe.ninja](https://poe.ninja/docs/api) для соответствующей публичной лиги. Как и при открытии сайта, сервисы получают IP и сведения о программе. Оверлей не запрашивает профили игроков.

«Поиск», автоматическое уточнение, если оно включено, и «По рынку» запрашивают предложения по фильтрам у GGG. В локальной папке `%LOCALAPPDATA%\Vaaluation\Catalogs\Quick` сохраняются общие снимки цен и признаки объявлений с псевдонимным ключом продавца для исключения повторов. В расчёт берётся до 1 200 записей за 24 часа. Можно удалить папку при закрытом приложении. [Подробнее об оценке](GEAR_VALUE.md).

### Разметка инвентаря

Разметка PoE 2 включается отдельно на вкладке «Инвентарь». Пока игра активна, программа опрашивает клавиши, кнопку мыши и выбранный контроллер XInput. Открытие по назначенной клавише (по умолчанию I), кнопке мыши или геймпада, обновление по F8 (или показанной на вкладке клавише), включение разметки и ручное обновление используют по одному кадру клиентской области игры. При навигации геймпадом один кадр области сетки считывается после отпускания направления или возврата стика в нейтральное положение. Фоновой съёмки по таймеру нет. Кадры обрабатываются локально в памяти и освобождаются.

Для следующего открытия в памяти остаются компактные признаки ячеек, позиция, результат проверки и метка времени. При обновлении позиций отбрасываются записи старше 30 минут. При смене лиги или игры, отключении режима или выходе записи очищаются. На диске сохраняются выбор режима, порог для продажи и привязки открытия инвентаря в файле `%LOCALAPPDATA%\Vaaluation\inventory.json`. Изображения и позиции не отправляются в сеть.

# ExileWorth Privacy Statement

ExileWorth is designed so that there is almost nothing to have a privacy policy
about.

## What ExileWorth collects

Only an anonymous user count. ExileWorth has **no accounts, no analytics, no
crash reporting and no tracking**. To show how many people use the app, it
sends one small count while it is open (from Mac 0.1.20 and Windows 0.1.32);
you can turn it off in Settings:

- **What is sent**, every ten minutes while ExileWorth is open: a random id
  made on first launch, the platform (Mac or Windows), the selected game
  (PoE 1 or PoE 2) and the app version. Nothing else: no item, league, chat,
  account, character name or computer name.
- **What is kept**: the counter (a Cloudflare Worker whose source is in
  [`services/usage-counter`](../services/usage-counter)) stores only those four
  values and the time. It does not store IP addresses. Records of open copies
  are deleted after two days, and daily records after 90 days.
- **What it shows**: how many copies are open right now and each day, split by
  Mac and Windows. The random id has no link to you or your computer; it only
  stops one copy from being counted twice.
- **Turning it off**: Settings → Privacy on Mac, Settings → Data on Windows
  ("Count me as an ExileWorth user"). Nothing is sent while it is off.

## Website analytics

The statements above describe the desktop apps. The ExileWorth website separately
uses optional Google Analytics to measure visits and download-link clicks, only
after a visitor accepts analytics. It does not measure app installations or app
usage. See the [website privacy notice](https://wild-butterfly.github.io/ExileWorth/privacy/).

## Network requests

ExileWorth talks to official Path of Exile services, RePoE for item metadata, poe.ninja for some PoE 2 icons, and GitHub to look for updates:

| Request          | When                                                                                                                 | What is sent                                                                                                                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| League list      | On launch and on manual refresh                                                                                      | Nothing personal — a plain GET request.                                                                                                                                                                               |
| Trade search     | Only when you run a price check search                                                                               | The item filters you confirmed (base type, modifiers, ranges) and the selected league.                                                                                                                                |
| Currency history | When you open Currency or change its history period                                                                  | Completed-hour timestamps requested from GGG's public `web.poecdn.com/api/currency-exchange` feed. Currency and league selection are applied locally.                                                                 |
| Item names       | The first time you open Currency in a session                                                                        | A plain GET for `repoe-fork.github.io/base_items.min.json`, the community RePoE table of item names extracted from the game (data owned by GGG). Nothing personal is sent.                                            |
| Currency icons   | When loading item images                                                                                             | Image requests to GGG or, for missing PoE 2 artwork, assets.poe.ninja.                                                                                                                                                |
| Update check     | On launch and every 15 minutes while running, unless turned off in Settings → Updates; also when you press Check now | Windows: a plain GET for the public GitHub releases list (`api.github.com/repos/wild-butterfly/ExileWorth/releases`). Mac: Sparkle reads `wild-butterfly.github.io/ExileWorth/appcast.xml`. Nothing personal is sent. |
| Usage count      | On launch and every ten minutes while open, unless turned off in Settings                                            | A random id, the platform, the selected game and the app version, as described above. No IP address is stored.                                                                                                        |
| Update download  | Only when you choose to update                                                                                       | A plain GET for the release ZIP from GitHub Releases. Windows checks its SHA-256 checksum; on Mac, Sparkle checks its signature before installing.                                                                    |

The Currency page prices every Currency Exchange item from completed trades in
GGG's hourly digests: the price is the volume-weighted average over the last 24
hours, and Divine-side trades are converted at the same hours' Divine price. The
item name table is downloaded at runtime rather than shipped with the app, so no
GGG-owned data is redistributed.

Currency history uses completed trades from GGG's hourly digests. Digests are
cached in memory and reused when you change currency pairs. The 7-day and 30-day
views sample hourly digests once per day and include the latest completed hour;
missing hours remain gaps. Live currency offers and historical traded averages
are labelled separately.

Every request carries a descriptive `User-Agent` identifying ExileWorth, as
required by Grinding Gear Games' developer policy.

## Currency icons

The Currency page loads icons from GGG's trade catalogue when available.
For some PoE 2 items without a catalogue image, the app requests the artwork
from `assets.poe.ninja`. The host receives the item class and image filename
in the URL and standard network information such as your IP address. These
requests include no game account, session token or clipboard text. Prices
still come from GGG. ExileWorth does not bundle the artwork.

## Runeshape rewards (PoE 2)

If the price-check shortcut cannot copy an item in PoE 2, ExileWorth can read
a single area near the pointer to detect English Runeshape rewards. Windows
reads visible pixels within the game window bounds, which may include other
windows on top. Mac reads the game window with Screen Recording permission.
Text recognition runs on your computer. No images or recognized text are saved
to disk or uploaded. The app requests the same market data as the Currency page
and matches names and quantities locally. On both platforms, each recognized Runeshape
gem can trigger a trade search with its catalog name, league and level when
readable. Unconfirmed levels use all-level estimates. No raw screen text is sent. You can also enter rewards manually
under Currency → Runeshapes.

## Clipboard

- ExileWorth reads the clipboard when you use the price-check shortcut or
  explicitly ask it to check copied text.
- Text that does not look like a Path of Exile item is discarded immediately.
- On macOS, previous clipboard contents are restored where reasonably safe.
  On Windows, the game’s copied item text stays on the clipboard.
- Clipboard contents are never stored, never logged (unless you explicitly
  enable debug logging, which is local-only), and never uploaded.

## Character lookup (macOS)

Selecting **Find character → Scan game log** reads up to the last 8 MB of the
selected game's local log, which may include private chat. Only recent English
level-up events are shown for review. The scan uploads nothing. Pinning saves
the character locally. While trade tracking is active, Home also remembers
the latest matching level-up per game and tracks time in areas locally.

## Trade whispers (macOS, optional and off by default)

The Trades feature watches the Path of Exile client log for incoming trade
whispers. It is **disabled until you turn it on**, because that log also
contains your private conversations.

When enabled:

- Reading begins at the **end** of the log. This live watcher skips earlier entries.
- Only trade requests are kept from chat. Personal whispers and guild, party
  and global chat are discarded
  immediately and is never stored, logged, or displayed.
- Recognized requests live in memory only, and are lost when you quit.
- Nothing from the log is ever uploaded.

Chat commands (invite, trade, kick, whisper, hideout) are sent only when you
press the corresponding button, and each press sends exactly one command —
the same one you would have typed. ExileWorth never sends a command on its
own, never chains commands together, and never replies automatically.

## Local data

Settings (league, shortcuts, overlay position) are stored locally in
`~/Library` under the app's own container. Logs are local, rotated, and never
contain full item text unless debug logging is explicitly enabled. On Windows,
only the selected league is stored in `%LOCALAPPDATA%\Vaaluation\league.txt`.

## Credentials

The MVP requires no authentication at all. ExileWorth will never ask for your
Path of Exile password or your `POESESSID` cookie. If account features are ever
added, they will use the official OAuth flow, and tokens will be stored in the
macOS Keychain.

## macOS permissions

| Permission    | Purpose                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Accessibility | Send the single item-copy keystroke when you press the price-check shortcut, and send a single chat command when you press a trade button. |

Screen Recording is optional for reading Runeshape offers on Mac.
ExileWorth does not request Input Monitoring, camera,
microphone, location, or contacts access.
