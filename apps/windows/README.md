> **ExileWorth RU** · [Запуск и сборка для русской PoE 2](../../README.ru.md). Ниже сохранена документация оригинала. Ссылки на релизы ведут к английским версиям.

# ExileWorth for Windows

This portable app supports the English **Path of Exile 1** and **Path of Exile 2**
clients on Windows 11 x64. Each game keeps its own trade league, and PoE 2 prices are shown in
Exalted Orbs. It includes its runtimes. Extract the entire ZIP into a folder and run
`ExileWorth.exe` from that folder. The Windows app is unsigned, so Microsoft Defender SmartScreen may show a warning.

Runeshape recognition runs offline. Keep `RewardOCR.exe` alongside the app.
It uses the English model already bundled in `runeshapes.cjs` and exits after
each full panel. No extra installation, language download or NPU is required.
Uncertain panels use the original multi-pass reader.

For long Runeshape lists, start at the top. Press **Ctrl + Alt + E** to open
a pinned check (or pin a regular check). Scroll the **game list**, pausing
on each new page until the comparison updates. Keep one or two rows in view
between pages. Scrolling inside the overlay only scrolls the results.
The count covers detected offers so far. Identical offers are listed once,
and different stack sizes stay separate. If a page is missed, press the
shortcut again with the list visible. Close the overlay before starting
a different list. Comparisons expire after five minutes without a new scan.

1. Use Windowed or Windowed Fullscreen in Path of Exile.
2. With the game in front, hover an inventory item and press **Alt + E**.
   ExileWorth sends **Ctrl + C** once. Enable **Settings → Item copy → Use advanced item copy** for extra modifier details. Advanced copy uses Alt and may pin the game’s tooltip. It leaves that text on the Windows clipboard.
3. Check the league selector. **Covens** is the PC trade league for Covens of
   Umbra. If a saved league has ended, ExileWorth selects the current league.
   A valid selection such as Standard is kept.
4. The compact overlay opens next to the item without taking focus from the
   game. It shows the typical asking price, the item's modifiers, and the
   cheapest listings. Untick or tick modifiers and select **Search** to refine
   the prices. The **All ▾** menu limits listings to Alchemy, Chaos, Exalted
   or Divine prices. Click a listing to copy its whisper. Drag the top bar to
   move the panel.
5. The overlay's **Trades** tab lists recent trade whispers from the game's
   chat log. **Invite**, **Trade**, **Thanks** and **Kick** each type exactly
   one chat command into the game; **Reply** shows your prepared replies and
   **Done** dims the request. Close game chat first.

During a trade API cooldown, the shortcut reopens the countdown. Wait for it to
finish, then hover the item and press your shortcut again. If the sidebar says
**Shortcut in use**, choose a different combination in **Settings**.

In the desktop window, **Price Check** shows the same result with modifier
filters you can adjust before clicking **Search**. **Open trade site** opens
the matching query. If the shortcut is unavailable, copy an item while hovering
it and click **Check clipboard**. Keep both apps at the same privilege level,
preferably with neither running as administrator. Closing the window hides it
to the notification area; use the tray menu to reopen it or quit.

**Trades** shows recent whispers and copies chat commands to the clipboard.
**Currency** prices every Currency Exchange item from GGG's completed trades,
with icons, in Chaos Orbs for Path of Exile 1 and Exalted Orbs for Path of
Exile 2, or in Divine or any other currency.

ExileWorth follows the game you bring to the front and keeps the last selection
when you close it. If a custom install folder prevents detection, choose **PoE 1**
or **PoE 2** on Home, Price Check, the overlay or Settings. All pages switch
together. Each game keeps its own league, watchlist, seller filter, Currency
history and trades. Check a new item after switching games.

**Settings** changes the game, the chosen game's trade league and sellers, the shortcut, overlay
placement, accent colour, the Thanks message and prepared replies, and whether
ExileWorth starts with Windows.
Changes apply immediately. Use **Ctrl + 1** through **Ctrl + 5** to switch pages.

Trade history is currently a macOS feature.

## Build from source

Install Node.js 22, the .NET 10 SDK and CMake 3.25 or newer. Windows
builds use Visual Studio with Desktop development with C++. On macOS,
put Ninja and LLVM-MinGW (x86_64-w64-mingw32-clang) on PATH.
The build downloads checksum-pinned Tesseract and Leptonica sources
and compiles a standalone x64 helper. From the repository
root, run `npm ci`, then `npm run package:windows`. The ZIP is written to
`dist/ExileWorth-Windows-x64.zip`. Publishing on macOS can compile the Windows
executable; the tray, clipboard, and game shortcut must be tested on Windows.
