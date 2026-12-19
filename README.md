# ExileWorth: free PoE & PoE 2 price checker for Mac and Windows

[![Downloads](https://img.shields.io/github/downloads/wild-butterfly/ExileWorth/total?color=d5ad6d&cacheSeconds=3600)](https://wild-butterfly.github.io/ExileWorth/#install)
[![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-151013)](#download)
[![Games](https://img.shields.io/badge/Path%20of%20Exile-1%20%26%202-151013)](#frequently-asked-questions)
[![License: MIT](https://img.shields.io/github/license/wild-butterfly/ExileWorth?color=151013)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/wild-butterfly/ExileWorth?style=social)](https://github.com/wild-butterfly/ExileWorth/stargazers)

[**ExileWorth**](https://wild-butterfly.github.io/ExileWorth/) is a free, open-source in-game item price checker for Path of Exile 1 and Path of Exile 2. Hover an item in your inventory and press **Control + E (⌃E) on Mac** or **Alt + E on Windows** to compare asking prices in your league.

[Compare gear](https://wild-butterfly.github.io/ExileWorth/guides/price-check/#item-value) by selected modifiers or unique rolls. Filter maps and waystones by tier, rarity and corruption. Reply to buyers from the Trades panel without leaving the game.

- **[PoE 2 Runeshape price checker](https://wild-butterfly.github.io/ExileWorth/guides/poe2-price-checker/#runeshapes)** compares whole stacks of runes, Expedition Sagas, currency and gems. Pin the overlay, then scroll and pause to add more offers automatically. Overlapping offers count once.
- **[Watchlist price alerts](https://wild-butterfly.github.io/ExileWorth/#watchlist)** track saved trade searches in PoE 1 and PoE 2. Set a buy target for desktop alerts or open Live Search on the official trade site.
- **[Currency tab and price history](https://wild-butterfly.github.io/ExileWorth/guides/price-check/#currency-history)** show completed Currency Exchange trades in your league. Change the pricing currency, compare 24-hour volume and open 24-hour, 7-day or 30-day charts.

> [!IMPORTANT]
> **No update alert?** Windows versions before 0.1.29 and Mac versions before 0.1.16 cannot notify you. Quit the old app and install the latest ZIP once. Follow the [Windows upgrade steps](https://wild-butterfly.github.io/ExileWorth/guides/windows/#upgrade) or [Mac upgrade steps](https://wild-butterfly.github.io/ExileWorth/guides/install/#upgrade).

<p align="center">
  <a href="https://wild-butterfly.github.io/ExileWorth/download/mac.html"><b>⬇ Download for Mac</b></a>
  &nbsp;·&nbsp;
  <a href="https://wild-butterfly.github.io/ExileWorth/download/windows.html"><b>⬇ Download for Windows</b></a>
  &nbsp;·&nbsp;
  <a href="https://wild-butterfly.github.io/ExileWorth/">ExileWorth website</a>
  &nbsp;·&nbsp;
  <a href="https://wild-butterfly.github.io/ExileWorth/guides/">Guides</a>
</p>

<p align="center">
  <a href="website/assets/poe2-mac-3024.webp"><img src="website/assets/poe2-mac-1680.webp" alt="ExileWorth checking Maelström Shard in Path of Exile 2 on macOS with three modifiers selected and one matching listing" width="900"></a>
</p>

## Why ExileWorth?

- **PoE 1 and PoE 2 in one app.** Switch games with one click; each game remembers its own league, and new leagues appear as soon as GGG opens them.
- **A native Mac app.** Runs on Apple silicon and Intel Macs, signed and notarized by Apple. No Wine, no Parallels.
- **Honest prices.** Choose which sellers count: **Instant Buyout**, **In Person**, or both. In Person listings can be bait from sellers who never answer, so PoE 2 counts Instant Buyout by default.
- **Fine-tune the search.** Tick modifiers, set minimum values, and filter by the currency listings are priced in.
- **Trade whispers in game.** Invite, trade, thank or reply to buyers with one click, without typing chat commands.
- **Updates itself.** A new version shows up in the app and in game, and installs with one click.
- **Free and private.** No account, no ads, no paid features. MIT licensed.

## What’s new

- **[Faster price checks and editable filters](https://wild-butterfly.github.io/ExileWorth/guides/price-check/#compare)** — Match rarity, adjust item level and unique rolls, or check another item while the trade site responds. See the release notes for [Windows 0.1.45](https://github.com/wild-butterfly/ExileWorth/releases/tag/v0.1.45) and [macOS 0.1.31](https://github.com/wild-butterfly/ExileWorth/releases/tag/v0.1.31-macos).
- **[PoE 2 Runeshape rewards](https://wild-butterfly.github.io/ExileWorth/guides/poe2-price-checker/#runeshapes)** — Compare visible rewards by total value. Open a pinned check with **Control + Option + E** on Mac or **Ctrl + Alt + E** on Windows.
- **Watchlist alerts** — Choose Fast or Standard checks, see the last automatic check time, and set a target in the displayed currency. Open Live Search for new listings on the trade site.

## Download

Use the links below for the latest release on each platform.

| Platform                            | Build                                                                                     | Default price check               | Setup                                                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------- |
| macOS 14+ · Apple silicon and Intel | [Download for Mac](https://wild-butterfly.github.io/ExileWorth/download/mac.html)         | <kbd>Control</kbd> + <kbd>E</kbd> | [Mac setup](https://wild-butterfly.github.io/ExileWorth/guides/install/)     |
| Windows 11 x64 · Portable ZIP       | [Download for Windows](https://wild-butterfly.github.io/ExileWorth/download/windows.html) | <kbd>Alt</kbd> + <kbd>E</kbd>     | [Windows setup](https://wild-butterfly.github.io/ExileWorth/guides/windows/) |

Already installed? ExileWorth updates itself: see [How do I update ExileWorth?](#how-do-i-update-exileworth)

## Price check in three steps

1. Open Path of Exile in **Windowed** or **Windowed Fullscreen** mode.
2. Hover an item and press <kbd>Control</kbd> + <kbd>E</kbd> on Mac or <kbd>Alt</kbd> + <kbd>E</kbd> on Windows.
3. Read the typical price and the cheapest listings, then tick modifiers to find closer matches.

Open **⚙ Item filters** to change a minimum or untick it, then click **Search**. For example, if a level 82 Heavy Belt has no matches, try 81 or untick **Item level**. The search keeps the belt’s rarity unless you change **Item rarity**.

In PoE 2, **Runic Ward** and **Total Augment Sockets** start unchecked. Tick **Total Attributes** to compare the sum of Strength, Dexterity and Intelligence. **Combine resistances** groups fire, cold and lightning into one editable minimum. A cached first ask shows the previous lowest listing and its age while a matching search refreshes.

Choose **Identified → No** to find unidentified listings. Set **Corrupted** or another condition to **Any** to compare both states. Selecting **Twice corrupted → Yes** also selects **Corrupted → Yes**. Changing rarity or selecting unidentified listings clears selected modifier rolls. Copy the item again to restore the original filters.

For identified uniques, ExileWorth selects numeric rolls, prioritizing up to three when advanced roll ranges are available. Hover the information icon or modifier to see the roll range when the copied text includes it. You can edit the selected rolls or untick them to compare a wider range of listings.

[In-game price check shortcuts](https://wild-butterfly.github.io/ExileWorth/guides/price-check/) · [PoE 2 price checker](https://wild-butterfly.github.io/ExileWorth/guides/poe2-price-checker/) · [Mac price check example](https://wild-butterfly.github.io/ExileWorth/guides/mac-price-checker/#one-match) · [Trade whisper example](https://wild-butterfly.github.io/ExileWorth/guides/trade-overlay/#two-buyers) · [Troubleshooting](https://wild-butterfly.github.io/ExileWorth/guides/troubleshooting/)

## In-game price checker and Runeshape screenshots

| [PoE item price checker](https://wild-butterfly.github.io/ExileWorth/guides/price-check/#filters)                                            | [PoE 2 Runeshape reward scanner](https://wild-butterfly.github.io/ExileWorth/guides/poe2-price-checker/#runeshapes)                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![Sapphire Ring modifier filters and Chaos Orb listings](docs/screenshots/price-check-detail.png)](docs/screenshots/price-check-detail.png) | [![Runeshape rewards across five scans with Saqawal’s Rune of the Sky highlighted](apps/macos/src/assets/runeshapes.png)](apps/macos/src/assets/runeshapes.png) |

### How do I price check a long Runeshape list in PoE 2?

Open **Runeshape Combinations** and hover over a visible reward. Press **Ctrl + Alt + E** on Windows or **Control + Option + E** on Mac to pin the overlay. Scroll the game list and pause on each page. ExileWorth compares stack totals in Exalted Orbs and keeps the highest priced offer in view.

[![PoE 2 Runeshape price check on Windows showing 18 of 19 rewards priced across six scans](website/assets/poe2-runeshape-price-check-windows.webp)](apps/windows/native/runeshapes.png)

In this Windows example, **Saqawal’s Rune of the Sky** leads at **15.41 ex**. One reward is still unpriced. [See how to read Best Seen and retry a partial scan](https://wild-butterfly.github.io/ExileWorth/guides/poe2-price-checker/#runeshape-prices).

## PoE and PoE 2 Watchlist price alerts

[Save a trade search and set a price alert](https://wild-butterfly.github.io/ExileWorth/guides/price-check/#watchlist) on Mac or Windows. In this example, a Mageblood listed for 347 Divine Orbs meets the target of 348.

<a href="https://wild-butterfly.github.io/ExileWorth/#watchlist"><img src="website/assets/poe-watchlist-price-alert.webp" width="480" alt="Illustration of a Mageblood price alert above the ExileWorth Watchlist with Standard and Fast refresh options" /></a>

## PoE and PoE 2 trade overlay

[Set up buyer alerts on Mac and Windows](https://wild-butterfly.github.io/ExileWorth/guides/trade-overlay/) to invite buyers, trade and send prepared replies from the game. An Instant Buyout can happen without a whisper, so it may leave the Trades panel empty.

![ExileWorth's Trades overlay over Path of Exile, showing a sample Goldrim trade whisper and its available actions](docs/screenshots/trades.png)

_The Trades screenshot shows a simulated whisper._

## Features

| Feature              | What you can do                                                                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Price Check**      | Compare asking prices from the official trade site for PoE 1 and PoE 2, and refine the search by modifier.                                                                                           |
| **Sellers filter**   | Count **Instant Buyout**, **In Person**, or both, from the in-game overlay or the Price Check page. Each game keeps its own choice.                                                                  |
| **Leagues**          | Pick the league from a dropdown beside the PoE 1 / PoE 2 switch. New leagues load from the trade site without an app update.                                                                         |
| **Price filters**    | Edit minimums beside modifiers, choose Exact or a percentage preset, combine elemental resistances, and show only listings priced in a chosen currency.                                              |
| **Trades**           | A buyer's whisper opens the Trades panel in game, and it stays open (through clicks and boss fights) until you close it. Invite, trade, thank or reply with a click. Edit quick replies in Settings. |
| **Currency**         | Browse every Currency Exchange item with prices from GGG's completed trades, any currency as the unit, 24-hour volume, categories, search and sparklines.                                            |
| **Currency history** | Open an item chart to inspect 24-hour, 7-day or 30-day completed-trade history.                                                                                                                      |
| **Updates**          | Windows checks on startup, on reopen and every 15 minutes. Choose **Update now** in the app or the in-game panel.                                                                                    |

## First launch

- **Mac:** Unzip the signed and notarized build, move `ExileWorth.app` to **Applications**, and open it. Grant Accessibility when prompted so ExileWorth can copy items and send the trade commands you choose. If the app still shows **Permission needed**, [refresh the permission for the installed copy](https://wild-butterfly.github.io/ExileWorth/guides/install/).
- **Windows:** Extract the entire ZIP and run `ExileWorth.exe` from the extracted folder. ExileWorth copies the item with <kbd>Ctrl</kbd> + <kbd>C</kbd> to avoid triggering the game's Alt-based tooltip pin.
- **Both:** Bring Path of Exile to the front, hover an inventory item, and press your price check shortcut. Change the shortcut in **Settings**; the defaults are **Alt + E on Windows** and **Control + E (⌃E) on Mac**. Saved shortcuts take priority. Enable **Start with Windows** or **Open at login** to keep ExileWorth ready after sign-in. See the [price check guide](https://wild-butterfly.github.io/ExileWorth/guides/price-check/) for modifier filters and search tips.

## Frequently asked questions

### Does ExileWorth support Path of Exile 2 on Mac and Windows?

Yes. ExileWorth supports [Path of Exile 2](https://wild-butterfly.github.io/ExileWorth/guides/poe2-price-checker/) and Path of Exile 1 on Windows and Mac. Both games require the English client. Select **PoE 1** or **PoE 2** at the top of the overlay or Price Check page, or under Settings → Game. On Windows 0.1.45, Home, Price Check, Currency, Trades and Settings follow the game you bring to the front. Each game remembers its own league. If the window is hidden after you exit the game, launch ExileWorth again to bring it back. On Mac, an item copied from the PoE 2 client switches to PoE 2 by itself. PoE 2 checks count Instant Buyout listings by default; change it with the sellers menu beside the currency filter. Use Windowed or Windowed Fullscreen mode for the in-game overlay.

**Open the main window with the game** — In Settings → Startup, enable **Start with Windows** or **Open at login** on Mac. While ExileWorth is running, launching PoE 1 or PoE 2 restores a closed or minimized window. You can close it again for the rest of that session. If you quit ExileWorth completely, use the Steam option below or reopen the app before playing.

**Start with Steam** — In ExileWorth, open **Settings → Startup → Copy Steam launch option**. Paste it into **Steam → Properties → Launch Options** for each game. Replace any previous ExileWorth option and copy it again if you move the app. On Windows, extract the whole ZIP so ExileWorthSteam.exe stays beside ExileWorth.exe.

On Mac and Windows, Home shows your Watchlist, play time and price checks. Choose **Standard** (5 minutes) or **Fast** (1 minute) for watchlist refreshes. Searches run one at a time, at least 30 seconds apart, and pause for trade limits. **Live Search** opens the matching official trade search in your browser. Sign in and activate live search if needed. Keep the tab open and set a maximum price there to filter cheaper offers. Your app target stays local.

To open a pinned price check, press **Ctrl + Alt + E** on Windows or **Control + Option + E** on Mac. If Ctrl + Alt + E is already your Windows price check, use **Alt + Shift + E** to pin. Show or hide the last panel with **Ctrl + Shift + Space** on Windows or **Shift + Space** on Mac.

Use **Find character** on Home to choose a character from recent local level-ups for your portrait. With automatic artwork and no detected character, class artwork rotates every 30 seconds. Select **Choose artwork** to keep a favourite or **Compact** to shrink the banner. Mac 0.1.31 checks for updates at launch and every 15 minutes while running if automatic checks are enabled.

### Where do ExileWorth's item prices come from?

Price Check compares current asking prices on the official Path of Exile trade service. Use modifier filters to compare similar items. Listings show what sellers are asking, and final sale prices can differ. The sellers menu on the in-game window and the Price Check page chooses **Instant Buyout**, **In Person**, or both, on Mac and Windows, for every game the app checks. In Person listings can be bait from sellers who never answer, so Instant Buyout is usually the more reliable price.

### Why does a price check say the base type is unknown?

Check the game and league before retrying. For example, a Harlequin Mask belongs to PoE 1 and cannot be searched in the PoE 2 catalogue. [Troubleshoot Windows price checks and missing update alerts](https://wild-butterfly.github.io/ExileWorth/guides/windows/#base-type).

### How do I update ExileWorth?

You don't need to download it again. With automatic checks enabled, Windows checks on startup, when reopened from the tray and every 15 minutes. Mac checks at launch and every 15 minutes. Both show an available update in the app and in the in-game panel. Click **Update now** and it installs in place, keeps your settings and restarts.

- **Windows (from 0.1.29):** the update is checked against the SHA-256 checksum GitHub publishes. If any file cannot be replaced, ExileWorth puts the old files back and keeps running.
- **Mac (from 0.1.16):** updates use [Sparkle](https://sparkle-project.org), the standard Mac updater. Every update is notarized by Apple and signed with ExileWorth's update key, and scheduled checks never pop up over the game.

**Settings → Updates** shows your version, has **Check now**, and can turn automatic checks off. Windows and Mac have separate version numbers. Versions before Windows 0.1.29 and Mac 0.1.16 cannot update themselves: download the latest once from the table above.

### Is there a PoE price checker for Mac?

Yes. ExileWorth runs natively on macOS 14 or later, on Apple silicon and Intel Macs, for Path of Exile 1 and Path of Exile 2. See [PoE price checkers for Mac compared](https://wild-butterfly.github.io/ExileWorth/guides/mac-price-checker/).

## Privacy

No account and no tracking. An anonymous user count (a random id, Mac or Windows, the game and the app version, every ten minutes while open) shows how many people use the app; turn it off in Settings. Item text is parsed locally, and price searches use the official trade API. Update checks ask GitHub (Windows) or this project's website (Mac) for the newest release and send nothing about you; you can turn them off in Settings. Trade watching is optional and starts off by default. When enabled, the chat log is read locally and trade buttons send one command per press.

Read the [privacy statement](docs/PRIVACY.md) for details.

## Support ExileWorth

ExileWorth is free, with no ads, accounts or paid features, and it stays that way. If it saves you time in your maps:

- ⭐ **[Star this repository](https://github.com/wild-butterfly/ExileWorth)**: stars help other players find ExileWorth.
- 👋 **[Follow wild-butterfly](https://github.com/wild-butterfly)** for new releases and tools.
- 🐞 **[Report a bug or suggest a feature](https://github.com/wild-butterfly/ExileWorth/issues/new/choose)**: feedback decides what gets built next.
- 💬 **Tell your guild or party.** Sharing is the biggest help of all.

## Development

See the [macOS build and development guide](docs/DEVELOPMENT.md), [Windows build instructions](apps/windows/README.md), and [architecture notes](docs/ARCHITECTURE.md).

```bash
npm ci
npm run typecheck && npm run lint && npm test
```

[Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)

ExileWorth was formerly called Vaaluation. It is a community project and is not affiliated with or endorsed by Grinding Gear Games. Path of Exile artwork belongs to Grinding Gear Games. IBM Plex is licensed under the SIL Open Font License.
