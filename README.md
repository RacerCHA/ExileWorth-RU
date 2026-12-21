> **ExileWorth RU** · [Запуск и сборка для русской PoE 2](README.ru.md). Ниже сохранена документация оригинала. Ссылки на релизы ведут к английским версиям.

# ExileWorth · PoE 1 and PoE 2 price checker

[![Downloads](https://img.shields.io/github/downloads/wild-butterfly/ExileWorth/total?color=d5ad6d&cacheSeconds=3600)](https://wild-butterfly.github.io/ExileWorth/#install)
[![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-151013)](#download)
[![Games](https://img.shields.io/badge/Path%20of%20Exile-1%20%26%202-151013)](#frequently-asked-questions)
[![License: MIT](https://img.shields.io/github/license/wild-butterfly/ExileWorth?color=151013)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/wild-butterfly/ExileWorth?style=social)](https://github.com/wild-butterfly/ExileWorth/stargazers)

Free, open-source price checker and trade overlay for **Path of Exile 1 and 2** on Windows and macOS. Check an item, compare modifier rolls and reply to buyers without leaving the game. Both games require the English client.

[Website](https://wild-butterfly.github.io/ExileWorth/) · [Guides](https://wild-butterfly.github.io/ExileWorth/guides/) · [What’s new](#whats-new) · [Troubleshooting](https://wild-butterfly.github.io/ExileWorth/guides/troubleshooting/) · [Report a bug](https://github.com/wild-butterfly/ExileWorth/issues/new/choose)

## Download

| Platform                            | Build                                                                                     | Default price check               | Setup                                                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------- |
| macOS 14+ · Apple silicon and Intel | [Download for Mac](https://wild-butterfly.github.io/ExileWorth/download/mac.html)         | <kbd>Control</kbd> + <kbd>E</kbd> | [Mac setup](https://wild-butterfly.github.io/ExileWorth/guides/install/)     |
| Windows 11 x64 · Portable ZIP       | [Download for Windows](https://wild-butterfly.github.io/ExileWorth/download/windows.html) | <kbd>Alt</kbd> + <kbd>E</kbd>     | [Windows setup](https://wild-butterfly.github.io/ExileWorth/guides/windows/) |

- **Mac** · Move the unzipped app to Applications and allow Accessibility when prompted.
- **Windows** · Extract the entire ZIP and run `ExileWorth.exe` from the extracted folder.

Already installed? See [how to update](#how-do-i-update-exileworth).

<p align="center">
  <a href="docs/screenshots/price-check.png"><img src="website/assets/overlay-overview.webp" alt="ExileWorth on macOS showing sample PoE 2 ring listings and a simulated Goldrim trade request" width="900"></a>
  <br><sub>Mac overlay with sample listings and a simulated trade request.</sub>
</p>

## Price check in three steps

1. Open Path of Exile in **Windowed** or **Windowed Fullscreen** mode.
2. Hover an item and press <kbd>Control</kbd> + <kbd>E</kbd> on Mac or <kbd>Alt</kbd> + <kbd>E</kbd> on Windows.
3. Read the typical price and the cheapest listings, then tick modifiers to find closer matches.

Open **⚙ Item filters** to change a minimum or untick it, then click **Search**. For example, if a level 82 Heavy Belt has no matches, try 81 or untick **Item level**. The search keeps the belt’s rarity unless you change **Item rarity**.

<details>
<summary><strong>Item conditions, unique rolls and combined stats</strong></summary>

In PoE 2, **Runic Ward** and **Total Augment Sockets** start unchecked. Tick **Total Attributes** to compare the sum of Strength, Dexterity and Intelligence. **Total Elemental Resistance** groups fire, cold and lightning into one editable minimum. A cached first ask shows the previous lowest listing and its age while a matching search refreshes.

Choose **Identified → No** to find unidentified listings. Set **Corrupted** or another condition to **Any** to compare both states. Selecting **Twice corrupted → Yes** also selects **Corrupted → Yes**. Changing rarity or selecting unidentified listings clears selected modifier rolls. Copy the item again to restore the original filters.

For identified uniques, ExileWorth selects numeric rolls, prioritizing up to three when advanced roll ranges are available. Hover the information icon or modifier to see the roll range when the copied text includes it. You can edit the selected rolls or untick them to compare a wider range of listings.

[Price check guide](https://wild-butterfly.github.io/ExileWorth/guides/price-check/) · [Mac example](https://wild-butterfly.github.io/ExileWorth/guides/mac-price-checker/#one-match)

</details>

## What’s new

- **PoE 2 tablet searches** — Magic and rare tablets start with all recognized modifiers checked. Untick a roll to broaden your search. See the release notes for [Windows 0.1.46](https://github.com/wild-butterfly/ExileWorth/releases/tag/v0.1.46) and [macOS 0.1.32](https://github.com/wild-butterfly/ExileWorth/releases/tag/v0.1.32-macos).

- **[Faster price checks and editable filters](https://wild-butterfly.github.io/ExileWorth/guides/price-check/#compare)** — Match rarity, adjust item level and unique rolls, or check another item while the trade site responds.
- **[PoE 2 Expedition price checker](https://wild-butterfly.github.io/ExileWorth/guides/poe2-expedition-price-checker/)** — Scan Runeshape Combinations and compare runes, Expedition Sagas, currency stacks and gems by total value in Exalted Orbs. Open a pinned check with **Control + Option + E** on Mac or **Ctrl + Alt + E** on Windows.
- **Watchlist alerts** — See the seller and asking price when a listing meets your target. Choose **Open Trade** to view matching listings. Open Live Search for new listings on the trade site.

## Features

| Tool                                                                                                                   | In the game                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [In-game item price checker](https://wild-butterfly.github.io/ExileWorth/guides/price-check/)                          | Compare rare gear, normal bases and unique rolls. Filter by identification, corruption, quality and sockets. |
| [Expedition Runeshape Combinations](https://wild-butterfly.github.io/ExileWorth/guides/poe2-expedition-price-checker/) | Pin the panel and scroll through rewards to find the most valuable stack.                                    |
| [Item price alerts](https://wild-butterfly.github.io/ExileWorth/guides/item-price-alerts/)                             | Save a Watchlist search for desktop alerts at your target price or open Live Search on the trade site.       |
| [Trade overlay](https://wild-butterfly.github.io/ExileWorth/guides/trade-overlay/)                                     | See buyer whispers in game, invite a player, request a trade or send a quick reply.                          |
| [Currency Exchange history](https://wild-butterfly.github.io/ExileWorth/guides/price-check/#currency-history)          | Review completed trades, 24-hour volume and price history over 24 hours, 7 days or 30 days.                  |

<details>
<summary><strong>Screenshots and examples</strong></summary>

| [PoE 2 item filters](https://wild-butterfly.github.io/ExileWorth/guides/price-check/#filters)                                                                                              | [PoE 2 Runeshape reward scanner](https://wild-butterfly.github.io/ExileWorth/guides/poe2-price-checker/#runeshapes)                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![PoE 2 Eagle Pendant price check in ExileWorth showing 8 divine orbs across 107 listings](website/assets/eagle-pendant-price-check.webp)](website/assets/eagle-pendant-price-check.webp) | [![Runeshape rewards across five scans with Saqawal’s Rune of the Sky highlighted](apps/macos/src/assets/runeshapes.png)](apps/macos/src/assets/runeshapes.png) |

This Eagle Pendant search matches amulets with at least **35% increased Spell Damage**, **+138 to maximum Life** and **+3 to Level of all Spell Skills**. Leave Strength unchecked to include amulets with other attributes.

### How do I price check a long Runeshape list in PoE 2?

Open **Runeshape Combinations** and hover over a visible reward. Press **Ctrl + Alt + E** on Windows or **Control + Option + E** on Mac to pin the overlay. Scroll the game list and pause on each page. ExileWorth compares stack totals in Exalted Orbs and keeps the highest priced offer in view.

[![PoE 2 Runeshape price check on Windows showing 18 of 19 rewards priced across six scans](website/assets/poe2-runeshape-price-check-windows.webp)](apps/windows/native/runeshapes.png)

In this Windows example, **Saqawal’s Rune of the Sky** leads at **15.41 ex**. One reward is still unpriced. [See how to read Best Seen and retry a partial scan](https://wild-butterfly.github.io/ExileWorth/guides/poe2-price-checker/#runeshape-prices).

### Watchlist alerts

[Save a trade search and set a price alert](https://wild-butterfly.github.io/ExileWorth/guides/price-check/#watchlist) on Mac or Windows. In this example, a Mageblood listed for 347 Divine Orbs meets the target of 348.

<a href="https://wild-butterfly.github.io/ExileWorth/#watchlist"><img src="website/assets/poe-watchlist-price-alert.webp" width="480" alt="Illustration of a Mageblood price alert above the ExileWorth Watchlist with Standard and Fast refresh options" /></a>

### Trades

[Set up buyer alerts on Mac and Windows](https://wild-butterfly.github.io/ExileWorth/guides/trade-overlay/) to invite buyers, trade and send prepared replies from the game. An Instant Buyout can happen without a whisper, so it may leave the Trades panel empty.

<img src="docs/screenshots/trades.png" width="480" alt="A sample Goldrim whisper with Invite, Trade, Thanks and Reply controls">

_The Trades screenshot shows a simulated whisper._

</details>

## Frequently asked questions

### How do I update ExileWorth?

You don't need to download it again. With automatic checks enabled, Windows checks on startup, when reopened from the tray and every 15 minutes. Mac checks at launch and every 15 minutes. Both show an available update in the app and in the in-game panel. Click **Update now** and it installs in place, keeps your settings and restarts.

- **Windows (from 0.1.29):** the update is checked against the SHA-256 checksum GitHub publishes. If any file cannot be replaced, ExileWorth puts the old files back and keeps running.
- **Mac (from 0.1.16):** updates use [Sparkle](https://sparkle-project.org), the standard Mac updater. Every update is notarized by Apple and signed with ExileWorth's update key, and scheduled checks never pop up over the game.

**Settings → Updates** shows your version, has **Check now**, and can turn automatic checks off. Windows and Mac have separate version numbers. Versions before Windows 0.1.29 and Mac 0.1.16 cannot update themselves: download the latest once from the table above.

<details>
<summary><strong>Game selection, startup and Steam</strong></summary>

Yes. ExileWorth supports [Path of Exile 2](https://wild-butterfly.github.io/ExileWorth/guides/poe2-price-checker/) and Path of Exile 1 on Windows and Mac. Both games require the English client. Select **PoE 1** or **PoE 2** at the top of the overlay or Price Check page, or under Settings → Game. On Windows, Home, Price Check, Currency, Trades and Settings follow the game you bring to the front. Each game remembers its own league. If the window is hidden after you exit the game, launch ExileWorth again to bring it back. On Mac, an item copied from the PoE 2 client switches to PoE 2 by itself. PoE 2 checks count Instant Buyout listings by default. Change it with the sellers menu beside the currency filter. Use Windowed or Windowed Fullscreen mode for the in-game overlay.

**Open the main window with the game** — In Settings → Startup, enable **Start with Windows** or **Open at login** on Mac. While ExileWorth is running, launching PoE 1 or PoE 2 restores a closed or minimized window. You can close it again for the rest of that session. If you quit ExileWorth completely, use the Steam option below or reopen the app before playing.

**Start with Steam** — In ExileWorth, open **Settings → Startup → Copy Steam launch option**. Paste it into **Steam → Properties → Launch Options** for each game. Replace any previous ExileWorth option and copy it again if you move the app. On Windows, extract the whole ZIP so ExileWorthSteam.exe stays beside ExileWorth.exe.

</details>

<details>
<summary><strong>Watchlist, shortcuts and Home</strong></summary>

On Mac and Windows, Home shows your Watchlist, play time and price checks. Choose **Standard** (5 minutes) or **Fast** (1 minute) for watchlist refreshes. Searches run one at a time, at least 30 seconds apart, and pause for trade limits. **Live Search** opens the matching official trade search in your browser. Sign in and activate live search if needed. Keep the tab open and set a maximum price there to filter cheaper offers. Your app target stays local.

To open a pinned price check, press **Ctrl + Alt + E** on Windows or **Control + Option + E** on Mac. If Ctrl + Alt + E is already your Windows price check, use **Alt + Shift + E** to pin. Show or hide the last panel with **Ctrl + Shift + Space** on Windows or **Shift + Space** on Mac.

Use **Find character** on Home to choose a character from recent local level-ups for your portrait. With automatic artwork and no detected character, class artwork rotates every 30 seconds. Select **Choose artwork** to keep a favourite or **Compact** to shrink the banner.

</details>

<details>
<summary><strong>Trade prices and unknown base types</strong></summary>

### Where do ExileWorth's item prices come from?

Price Check compares current asking prices on the official Path of Exile trade service. Use modifier filters to compare similar items. Listings show what sellers are asking, and final sale prices can differ. The sellers menu on the in-game window and the Price Check page chooses **Instant Buyout**, **In Person**, or both, on Mac and Windows, for every game the app checks. In Person listings can be bait from sellers who never answer, so Instant Buyout is usually the more reliable price.

### Why does a price check say the base type is unknown?

Check the game and league before retrying. For example, a Harlequin Mask belongs to PoE 1 and cannot be searched in the PoE 2 catalogue. [Troubleshoot Windows price checks and missing update alerts](https://wild-butterfly.github.io/ExileWorth/guides/windows/#base-type).

</details>

## Privacy

Item text and optional trade chat logs are processed locally. Price searches use the official trade API. You can disable anonymous usage counts and automatic update checks in Settings. [Read the privacy statement](docs/PRIVACY.md).

## Development

### Build it yourself

See the [macOS build and development guide](docs/DEVELOPMENT.md), [Windows build instructions](apps/windows/README.md), and [architecture notes](docs/ARCHITECTURE.md).

```bash
npm ci
npm run typecheck && npm run lint && npm test
```

[Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)

ExileWorth was formerly called Vaaluation. It is a community project and is not affiliated with or endorsed by Grinding Gear Games. Path of Exile artwork belongs to Grinding Gear Games. IBM Plex is licensed under the SIL Open Font License.
