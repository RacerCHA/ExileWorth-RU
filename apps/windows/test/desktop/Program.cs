using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Automation;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        if (args is not ["--checks-only"]) ApplicationConfiguration.Initialize();
        if (args is ["--focus-fixture"])
        {
            Application.Run(new Form { Text = "Game focus fixture" });
            return;
        }
        VerifyShortcutDefaults();
        BindingChecks.Run();
        VerifyRussianWhispers();
        VerifyRussianLevelUp();
        WatchTimingChecks.Run();
        OverlayPlacementChecks.Run();
        foreach (var header in new[] {
            "Класс предмета: Кольца\r\nРедкость: Редкий",
            "Класс предметов: Кольца",
            "\uFEFFРедкость: Валюта",
            "Rarity: Currency",
            "Item Class: Body Parts",
        })
            if (ExileWorth.Windows.Runeshapes.NeedsScan(header))
                throw new Exception($"Item copy incorrectly routed to OCR: {header}");
        if (!ExileWorth.Windows.Runeshapes.NeedsScan("1x Greater Resolve Rune"))
            throw new Exception("Non-item text must preserve the reward scanner fallback.");
        var russianStack = ExileWorth.Windows.Runeshapes.Compare("2х Сфера хаоса", [("Сфера хаоса", 3)]);
        if (!russianStack.StartsWith("2× Сфера хаоса") || !russianStack.EndsWith("6 ex всего"))
            throw new Exception("Russian quantity prefix not recognized.");
        var offers = ExileWorth.Windows.Runeshapes.Compare(
            "Ix Greater Resolve Rune;6x Arcanist’s Etcher\r\nResolve Rune;1x Resolv",
            [("Greater Resolve Rune", 2.51), ("Arcanist's Etcher", 0.78), ("Resolve Rune", 2.63)]);
        if (!offers.StartsWith("6× Arcanist's Etcher") ||
            !offers.Contains("1× Greater Resolve Rune") || !offers.EndsWith("Нет точного курса"))
            throw new InvalidOperationException("Runeshape comparison failed.");
        var ranked = ExileWorth.Windows.Runeshapes.Rank(
            ["Skill Level 17: Skyfall", "Support: Healing Runes", "2x Storm Rune", "1x Unknown"],
            [("Regal Orb", 0.7), ("Storm Rune", 0.5)],
            new() {
                ["Skill Level 17: Skyfall"] = new([new(1, "exalted")], "skyfall"),
                ["Support: Healing Runes"] = new([new(1, "regal")], "healing")
            }, true);
        if (ranked.Priced != 3 || ranked.Text.Split("★ ЛУЧШЕЕ ИЗ ВИДИМЫХ").Length != 3 ||
            ranked.Url != "skyfall" || !ranked.Partial || !ranked.Text.Contains("Неполный скан"))
            throw new InvalidOperationException("Runeshape bundle, conversion or tie failed.");
        var orbs = ExileWorth.Windows.Runeshapes.Rank(
            ["?x Perfect Chaos Orb", "1x Perfect Chaos Or", "1x Perfect Chaos Orb", "3x Chaos Orb"],
            [("Perfect Chaos Orb", 80), ("Chaos Orb", 7)], new(), true);
        if (orbs.Priced != 2 || !orbs.Text.Contains("1× Perfect Chaos Orb  ·  80 ex") ||
            !orbs.Text.Contains("3× Chaos Orb  ·  21 ex") || orbs.Partial)
            throw new Exception("Perfect and ordinary Chaos Orb stacks must rank separately.");
        var missingOrb = ExileWorth.Windows.Runeshapes.Rank(
            ["1x Perfect Chaos Orb"], [("Chaos Orb", 7)], new(), true);
        if (missingOrb.Priced != 0 || !missingOrb.Text.Contains("Perfect Chaos Orb · нет курса"))
            throw new Exception("Never substitute an ordinary orb price.");
        var clippedOrb = ExileWorth.Windows.Runeshapes.Rank(
            ["1x Perfect Chaos Or"], [("Perfect Chaos Orb", 80)], new(), true);
        if (clippedOrb.Priced != 1 || !clippedOrb.Partial) throw new Exception("Mark clipped Orb for review.");
        var runePanel = ExileWorth.Windows.Runeshapes.Rank(
            ["?x Rune of Reach", "1x Lesser Ward Rune", "1x lesser ward rune", "1x Rune of Renown", "1x Rune of"],
            [("Rune of Reach", 35), ("Lesser Ward Rune", 24.84), ("Rune of Renown", 23.68)],
            new(), true);
        if (runePanel.Priced != 2 || runePanel.Text.Contains("★ ЛУЧШЕЕ") || !runePanel.Text.StartsWith("1× Lesser Ward Rune") ||
            !runePanel.Text.Contains("сверьте количество"))
            throw new InvalidOperationException("Uncertain rune quantity must not win a stack comparison.");
        (string Name, double Rate)[] thanes = [
            ("Thane Girt's Rune of Wildness", 1.094), ("Thane Grannell's Rune of Mastery", 5.72),
            ("Thane Leld's Rune of Spring", 2.645), ("Thane Myrk's Rune of Summer", 2)];
        var named = ExileWorth.Windows.Runeshapes.Rank(
            ["#visible=4", "1x Thane Girt's Rune of Wildness", "1x Thane Grannell's Rune of Masiery",
             "1x Thane Leld's Rune of Spring", "1x Thane Myrk's Rune of Summer"], thanes, new(), true);
        if (named.Priced != 4 || !named.Text.StartsWith("★ ЛУЧШЕЕ ИЗ ВИДИМЫХ   1× Thane Grannell's Rune of Mastery") ||
            !named.Text.Contains("проверьте")) throw new Exception("Verify named runes against their complete owner.");
        var missing = ExileWorth.Windows.Runeshapes.Rank(
            ["?x Thane Grannell's Rune of Mastery", "1x Thane Leld's Rune of Spring"], thanes, new(), true);
        if (missing.Text.Contains("ЛУЧШЕЕ") || missing.Priced != 1 || !missing.Partial || missing.Url != null)
            throw new Exception("An unknown stack must block the winner highlight.");
        var pages = new ExileWorth.Windows.RewardPages();
        pages.Add(["#visible=2","1x Adept Rune","3x Artificer's Orb"], false, "A", 0, 1, 0);
        var merged = pages.Add(["#visible=2","1x Adept Rune","2x Artificer's Orb"], true, "A", 0, 1, 10);
        if (merged.Length != 4 || pages.Scans != 2 || pages.Add([], true, "A", 0, 1, 20) != merged)
            throw new Exception("Overlapping pages must retain distinct stacks and survive a failed scan.");
        if (pages.Add([], true, "B", 0, 1, 30).Length != 0)
            throw new Exception("New league must discard previous pages.");
        // First page has an uncertain stack. The next page overlaps it, so
        // one readable quantity resolves it without creating an 18th offer.
        var longList = new ExileWorth.Windows.RewardPages();
        var longMarket = Enumerable.Range(1, 17).Select(i => ($"Reward {i}", (double)i)).ToArray();
        string[] RewardPage(int start) => ["#visible=9", .. Enumerable.Range(start, 9).Select(i => $"1x Reward {i}")];
        var firstPage = RewardPage(1);
        firstPage[9] = "?x Reward 9";
        var seen = longList.Add(firstPage, false, "A", 7, 1, 0);
        var initialRank = ExileWorth.Windows.Runeshapes.Rank(seen, longMarket, new(), true);
        if (initialRank.Priced != 8 || initialRank.Detected != 9 || initialRank.Text.Contains("ЛУЧШЕЕ"))
            throw new Exception("A missing quantity cannot be ranked.");
        var lastPage = RewardPage(9);
        if (longList.AppendScroll(lastPage, "B", 7, 1, 10) != null ||
            longList.AppendScroll(lastPage, "A", 8, 1, 10) != null ||
            longList.AppendScroll(lastPage, "A", 7, 2, 10) != null ||
            longList.AppendScroll([], "A", 7, 1, 10) != null ||
            longList.AppendScroll(["1x Reward 17"], "A", 7, 1, 10) != null)
            throw new Exception("Scroll checks must stay on the same list and scope.");
        var allOffers = longList.AppendScroll(lastPage, "A", 7, 1, 20) ?? throw new Exception("Missed second page.");
        var allPrices = ExileWorth.Windows.Runeshapes.Rank(allOffers, longMarket, new(), true);
        if (allPrices.Priced != 17 || allPrices.Detected != 17 || allPrices.Partial ||
            !allPrices.Text.StartsWith("★ ЛУЧШЕЕ   1× Reward 17"))
            throw new Exception("Expected all 17 rewards and the winner from the last page.");
        if (longList.AppendScroll(lastPage, "A", 7, 1, 30) != null ||
            longList.AppendScroll(firstPage, "A", 7, 1, 40) != null || longList.Scans != 2 ||
            longList.CanContinue("A", 7, 1, 300020))
            throw new Exception("Repeated or expired pages must not extend the scan.");
        var alternate = lastPage.Select(row => row.Replace("1x ", "I× ")).ToArray();
        if (longList.AppendScroll(alternate, "A", 7, 1, 50) != null || longList.Scans != 2)
            throw new Exception("Equivalent stack prefixes must not trigger a new comparison.");
        alternate[1] = "2x Reward 9";
        var distinct = longList.AppendScroll(alternate, "A", 7, 1, 60);
        if (distinct?.Length != allOffers.Length + 1 || !distinct.Contains("2x Reward 9"))
            throw new Exception("Keep distinct quantities when overlapping pages use different prefixes.");
        longList.Reset();
        if (longList.CanContinue("A", 7, 1, 50)) throw new Exception("Reset must stop scroll checks.");
        var loading = ExileWorth.Windows.Runeshapes.Rank(
            ["#visible=3", "1x Adept Rune", "Support: Healing Runes"], [], new(), false);
        if (loading.Partial || loading.Text != "Проверка цен наград…")
            throw new InvalidOperationException("Pending rates must not display an empty result.");
        var inProgress = ExileWorth.Windows.Runeshapes.Rank(
            ["#visible=3", "1x Adept Rune", "Support: Healing Runes"], [("Adept Rune", 3)], new(), false);
        if (!inProgress.Text.Contains("3 ex всего") || !inProgress.Text.Contains("Проверка") ||
            inProgress.Text.Contains("ЛУЧШЕЕ") || inProgress.Text.Contains("Не распознано строк"))
            throw new InvalidOperationException("Show confirmed prices while gem checks are pending.");
        var coverage = ExileWorth.Windows.Runeshapes.Rank(
            ["#visible=4", "1x Resolve Rune", "Support: Healing Runes", "1x Greater Resolv"],
            [("Resolve Rune", 2), ("Greater Resolve Rune", 100)], new(), true);
        if (coverage.Detected != 4 || coverage.Priced != 1 || !coverage.Partial ||
            !coverage.Text.Contains("Не распознано строк: 2") || !coverage.Text.Contains("Нет данных"))
            throw new InvalidOperationException("Incomplete scans should separate unread rows from missing prices.");
        string[] photographed = ["#visible=9", "1x Olroth's Saga", "1x Vorana's Saga", "1x Uhtred's Saga",
            "1x Medved Saga", "3x Artificer", "3x Artificer's Orb", "1x Greater Robust Rene", "?x Greater Robust Rune",
            "?x Greater Resolve Rune", "1x Greater Adept Rune"];
        var offline = ExileWorth.Windows.Runeshapes.Rank(photographed, [], new(), true);
        if (!offline.Partial || offline.Priced != 0 || !offline.Text.Contains("Курсы недоступны")
            || !offline.Text.Contains("olroth's saga") || offline.Text.Contains("ЛУЧШЕЕ"))
            throw new Exception("Missing exchange prices must retain readable labels without guessing values.");
        var recovered = ExileWorth.Windows.Runeshapes.Rank(photographed,
            [("Olroth's Saga", 31), ("Vorana's Saga", 23), ("Uhtred's Saga", 52), ("Medved's Saga", 16),
             ("Artificer's Shard", 5), ("Artificer's Orb", 1.3), ("Greater Robust Rune", 4), ("Greater Resolve Rune", 60), ("Greater Adept Rune", 3)],
            new(), true);
        if (recovered.Text.Contains("Shard") || recovered.Priced != 7 || recovered.Detected != 9 || recovered.Text.Contains("★ ЛУЧШЕЕ") || !recovered.Text.StartsWith("1× Uhtred's Saga")
            || !recovered.Text.Contains("сверьте количество") || !recovered.Text.Contains("Не распознано строк: 1"))
            throw new Exception("Saga and Greater Rune recovery must preserve quantities and gaps.");
        var repaired = ExileWorth.Windows.Runeshapes.Rank(
            ["1x Rune of the Hun", "3x Regal Or", "1x Rune of Accumulaiion"],
            [("Rune of the Hunt", 1), ("Regal Orb", 2), ("Rune of Accumulation", 3)], new(), true);
        if (!repaired.Partial || repaired.Priced != 3 || !repaired.Text.Contains("6 ex всего (проверьте)"))
            throw new Exception("Clipped offer recovery failed.");
        var ambiguous = ExileWorth.Windows.Runeshapes.Rank(
            ["#visible=2", "3x Regal Or", "1x Rune of Accumulaiion"],
            [("Regal Orb", 2), ("Regal Orb Shard", 1), ("Rune of Accumulation", 3), ("Rune of Accumulasion", 4)], new(), true);
        if (ambiguous.Priced != 0) throw new Exception("Ambiguous rewards cannot be ranked.");
        var sagaPanel = ExileWorth.Windows.Runeshapes.Rank(
            ["1x Clroth's Saga", "1x Uhtrd's Saga", "1x Vorana's Saga", "1x Medved's", "?x Olroth's Saga", "3x Artifice"],
            [("Olroth's Saga", 25), ("Uhtred's Saga", 39), ("Vorana's Saga", 18), ("Medved's Saga", 15), ("Artificer's Orb", 99)],
            new(), true);
        if (!sagaPanel.Partial || sagaPanel.Priced != 3 || !sagaPanel.Text.StartsWith("★ ЛУЧШЕЕ ИЗ ВИДИМЫХ   1× Uhtred's Saga")
            || !sagaPanel.Text.Contains("Возможно, Medved's Saga") || sagaPanel.Text.Contains("Artificer's Orb"))
            throw new InvalidOperationException("Saga scan correction or ambiguity handling failed.");
        if (args is ["--checks-only"])
        {
            Console.WriteLine("PASS: shortcuts, input bindings, Russian logs, watch timing, overlay placement and reward parsing.");
            return;
        }
        if (args.Length >= 3 && args[0] == "--capture")
        {
            Environment.ExitCode = CaptureDesktop(args[1], args[2], args.Skip(3).ToArray()).GetAwaiter().GetResult();
            return;
        }
        if (args.Length >= 3 && args[0] == "--update")
        {
            Environment.ExitCode = UpdateBanner(args[1], args[2]).GetAwaiter().GetResult();
            return;
        }
        // A new buy whisper in Client.txt must open the Trades panel and keep it open: --trades <exe> <png>.
        bool tradesPopup = args.Length > 0 && args[0] == "--trades";
        if (tradesPopup) args = args.Skip(1).ToArray();
        bool exchangeCapture = args.Length > 0 && args[0] == "--exchange";
        if (exchangeCapture) args = args.Skip(1).ToArray();
        // Captures the overlay's sellers menu open for one game: --sellers poe1|poe2 <exe> <png>.
        bool sellersCapture = args.Length > 1 && args[0] == "--sellers";
        string sellersGame = sellersCapture ? args[1] : "poe1";
        if (sellersCapture)
        {
            args = args.Skip(2).ToArray();
            // Start the app on that game, as a player who picked it earlier would.
            string settings = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Vaaluation", "desktop-settings.json");
            if (File.Exists(settings))
            {
                var saved = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(settings))!.AsObject();
                saved["Game"] = sellersGame;
                File.WriteAllText(settings, saved.ToJsonString());
            }
        }
        using var game = new GameFixture { Text = "ExileWorth game fixture", WindowState = FormWindowState.Maximized, BackColor = Color.FromArgb(38, 34, 31), KeyPreview = true };
        game.Controls.Add(new Label
        {
            Text = "Windows overlay test fixture", AutoSize = true,
            Location = new Point(24, 24), ForeColor = Color.White,
        });
        string item = exchangeCapture
            ? "Item Class: Stackable Currency\r\nRarity: Currency\r\nBetrayal Thread\r\n--------\r\nStack Size: 20/100"
            : "Item Class: Stackable Currency\r\nRarity: Currency\r\nDivine Orb";
        int copies = 0;
        int gameClicks = 0;
        game.MouseDown += (_, _) => gameClicks++;
        game.ItemCopied += () =>
        {
            Clipboard.SetText(item);
            copies++;
            Console.WriteLine($"Fixture received copy #{copies}.");
        };

        game.Shown += async (_, _) =>
        {
            Process? app = null;
            try
            {
                string logFolder = Path.Combine(AppContext.BaseDirectory, "logs");
                Directory.CreateDirectory(logFolder);
                File.WriteAllText(Path.Combine(logFolder, "Client.txt"),
                    $"{DateTime.Now:yyyy/MM/dd HH:mm:ss} 123456 cffb0716 [INFO Client 1234] @From FixtureBuyer: Hi, I would like to buy your Goldrim listed for 1 chaos in Covens");
                string verifiedReplies = Path.Combine(logFolder, "replies-verified");
                File.Delete(verifiedReplies);
                var start = new ProcessStartInfo(args[0]);
                if (exchangeCapture) start.Environment["EXILEWORTH_TEST_EXCHANGE"] = "1";
                // A newer English release must not appear over the game.
                if (tradesPopup) start.Environment["EXILEWORTH_TEST_UPDATE"] = "1";
                start.Environment["EXILEWORTH_TEST_REPLIES"] = verifiedReplies;
                string verifiedFilters = Path.Combine(logFolder, "filters-verified");
                File.Delete(verifiedFilters);
                start.Environment["EXILEWORTH_TEST_FILTERS"] = verifiedFilters;
                app = Process.Start(start) ?? throw new Exception("App could not start.");
                await Until(() => FindAppWindow(app.Id) != 0, "app window");
                if (Environment.GetEnvironmentVariable("EXILEWORTH_VERIFY_STANDALONE") == "1")
                {
                    // The runner has .NET installed, so successful startup alone isn't proof.
                    string folder = Path.GetDirectoryName(Path.GetFullPath(args[0]))!;
                    var modules = app.Modules.Cast<ProcessModule>().Select(m => m.FileName).ToArray();
                    foreach (string file in new[] { "hostfxr.dll", "hostpolicy.dll", "coreclr.dll" })
                        Assert(modules.Contains(Path.Combine(folder, file), StringComparer.OrdinalIgnoreCase),
                            $"Expected {file} to load from the extracted app folder.");
                    Assert(Directory.EnumerateFiles(folder, "*.resources.dll", SearchOption.AllDirectories)
                        .All(path => Path.GetFileName(Path.GetDirectoryName(path)) is "ru" or "en"),
                        "Unexpected language packages in portable app.");
                }
                nint desktop = FindAppWindow(app.Id);
                nint overlay = 0;
                await Task.Delay(1600); // Let the packaged worker load the fixture league.
                Foreground(desktop);
                await Until(() => GetForegroundWindow() == desktop, "app focus");
                SendChord(Keys.E);
                await Task.Delay(750);
                Assert(copies == 0 && !IsTopmost(desktop), "Shortcut ran outside the game.");

                if (tradesPopup)
                {
                    Assert(FindButton(desktop, "Обновить") is null, "No English update should be offered on launch.");
                    Foreground(game.Handle);
                    await Until(() => GetForegroundWindow() == game.Handle, "game focus");
                    // The whisper already in the log is old: it must not open anything.
                    await Task.Delay(2500);
                    Assert(FindAppWindow(app.Id, desktop) == 0, "An old whisper in the log opened the overlay.");
                    nint launcher = FindAppWindow(app.Id, desktop, launcher: true);
                    Assert(launcher != 0 && IsTopmost(launcher), "Missing Trades launcher before the first whisper.");
                    Assert(FindButton(launcher, "Открыть сделки") is not null, "Missing Open Trades button.");
                    Cursor.Position = GameBackground(game.Handle);
                    await Until(() => GetWindowRect(launcher, out var rect) && rect.Right - rect.Left == rect.Bottom - rect.Top,
                        "compact square Trades logo");
                    Assert(GetWindowRect(launcher, out var launcherBounds), "Could not locate the Trades launcher.");
                    var logo = new Point((launcherBounds.Left + launcherBounds.Right) / 2, (launcherBounds.Top + launcherBounds.Bottom) / 2);
                    Cursor.Position = logo;
                    await Until(() => GetWindowRect(launcher, out var rect) && rect.Left < launcherBounds.Left &&
                        rect.Right == launcherBounds.Right, "Trades expands left on hover");
                    Cursor.Position = GameBackground(game.Handle);
                    await Until(() => GetWindowRect(launcher, out var rect) && rect.Left == launcherBounds.Left,
                        "Trades collapses on mouse exit");
                    Cursor.Position = logo;
                    await Task.Delay(200);
                    mouse_event(0x0002, 0, 0, 0, 0);
                    await Task.Delay(150);
                    var movedLogo = new Point(Screen.FromHandle(game.Handle).WorkingArea.Left + 24, logo.Y + 100);
                    Cursor.Position = movedLogo;
                    await Task.Delay(250);
                    mouse_event(0x0004, 0, 0, 0, 0);
                    await Task.Delay(900);
                    Assert(FindAppWindow(app.Id, desktop) == 0, "Dragging the logo opened Trades.");
                    Cursor.Position = GameBackground(game.Handle);
                    await Until(() => GetWindowRect(launcher, out var rect) &&
                        Math.Abs((rect.Left + rect.Right) / 2 - movedLogo.X) <= 1 &&
                        Math.Abs((rect.Top + rect.Bottom) / 2 - movedLogo.Y) <= 1, "logo stays at the drop point");
                    Cursor.Position = movedLogo;
                    await Until(() => GetWindowRect(launcher, out var rect) && rect.Right - rect.Left > rect.Bottom - rect.Top &&
                        rect.Left >= Screen.FromHandle(game.Handle).WorkingArea.Left, "hover expands inward at the left edge");
                    Click(movedLogo);
                    await Until(() => (overlay = FindAppWindow(app.Id, desktop)) != 0 &&
                        FindButton(overlay, "В убежище") is not null, "launcher opens Trades");
                    void AssertAnchored()
                    {
                        Assert(GetWindowRect(overlay, out var panel) &&
                            Math.Abs(panel.Left - (movedLogo.X - (logo.X - launcherBounds.Left))) <= 1 &&
                            Math.Abs(panel.Top - (movedLogo.Y - (logo.Y - launcherBounds.Top))) <= 1,
                            "Trades did not open at the dragged logo.");
                    }
                    AssertAnchored();
                    Assert(!IsWindowVisible(launcher) && GetForegroundWindow() == game.Handle, "Launcher remained visible or stole focus.");
                    // UI Automation Invoke can activate the window. Exercise the player's actual mouse path.
                    var closeBounds = FindButton(overlay, "Скрыть оверлей")?.Current.BoundingRectangle
                        ?? throw new InvalidOperationException("Missing close button.");
                    Click(new Point((int)(closeBounds.Left + closeBounds.Width / 2), (int)(closeBounds.Top + closeBounds.Height / 2)));
                    await Until(() => !IsWindowVisible(overlay), "click closes Trades");
                    Assert(GetForegroundWindow() == game.Handle, "Closing Trades took focus from the game.");
                    await Until(() => IsWindowVisible(launcher), "launcher returns after closing Trades");
                    Foreground(desktop);
                    await Until(() => !IsWindowVisible(launcher), "launcher hides outside the game");
                    Foreground(game.Handle);
                    await Until(() => IsWindowVisible(launcher), "launcher returns to the game");
                    Assert(GetWindowRect(launcher, out var restored) && Math.Abs((restored.Left + restored.Right) / 2 - movedLogo.X) <= 1,
                        "Switching away lost the Trades logo position.");
                    Console.WriteLine("PASS: Trades logo drags without opening, expands inward and stays in place.");
                    Console.WriteLine("PASS: Trades launcher opens before any whisper and follows game focus.");
                    string log = Path.Combine(logFolder, "Client.txt");
                    void SendLogLine(string message) => File.AppendAllText(log,
                        $"\r\n{DateTime.Now:yyyy/MM/dd HH:mm:ss} 123450 cffb0716 [INFO Client 1234] {message}\r\n");
                    SendLogLine("@To SomeSeller: Would you like to buy your ring back?");
                    SendLogLine("@To SomeSeller: Hi, I would like to buy your Tabula Rasa listed for 5 chaos in Standard");
                    await Task.Delay(1600);
                    Assert(FindAppWindow(app.Id, desktop) == 0, "Ordinary chat or a different league opened Trades.");
                    SendLogLine("@To SomeSeller: Hi, I would like to buy your Tabula Rasa listed for 5 chaos in Covens");
                    await Until(() => (overlay = FindAppWindow(app.Id, desktop)) != 0 && IsTopmost(overlay), "Trades panel opened by a sent whisper");
                    Assert(GetForegroundWindow() == game.Handle, "The Trades panel took focus from the game.");
                    await Until(() => FindButton(overlay, "Сделки") is not null, "Trades tab");
                    await Task.Delay(1200); // Let the trade list load.
                    AssertAnchored();
                    // A click in the game and Escape (closing game panels) must not put it away.
                    Click(GameBackground(game.Handle));
                    await Task.Delay(800);
                    Assert(IsWindowVisible(overlay), "A click in the game closed the pinned Trades panel.");
                    SendKey(Keys.Escape, 0); SendKey(Keys.Escape, 2);
                    await Task.Delay(800);
                    Assert(IsWindowVisible(overlay), "Escape closed the pinned Trades panel.");
                    Assert(GetForegroundWindow() == game.Handle, "The pinned Trades panel took focus from the game.");
                    if (args.Length > 1) CaptureOverlay(overlay, args[1]);
                    Assert(FindButton(overlay, "Обновить") is null, "The overlay must not offer an English update.");
                    // One whisper should take only a short strip of buttons.
                    int Px(int points) => (int)Math.Round(points * GetDpiForWindow(overlay) / 96.0);
                    Assert(GetWindowRect(overlay, out var popup) && popup.Bottom - popup.Top < Px(258),
                        $"The Trades popup is {popup.Bottom - popup.Top}px tall for one whisper; it should fit its rows.");
                    // Done on the last open request puts the popup away.
                    var row = new WindowPoint { X = Px(8), Y = Px(66) + Px(30) + Px(4) };
                    Assert(ClientToScreen(overlay, ref row), "Could not find the Trades list on screen.");
                    int doneChip = Math.Min(Px(72), (Px(430) - Px(12) - Px(8) - 2 * Px(10) - 5 * Px(4)) / 6);
                    Click(new Point(row.X + Px(10) + 5 * (doneChip + Px(4)) + doneChip / 2, row.Y + Px(50)));
                    await Until(() => !IsWindowVisible(overlay), "Done on the last buy request hides the Trades popup");
                    await Task.Delay(1500);
                    Assert(!IsWindowVisible(overlay), "The Trades popup came back after Done.");
                    Console.WriteLine("PASS: A sent trade whisper opened Trades and Done dismissed it.");
                    // The next buyer opens it again; the close button still works.
                    Foreground(game.Handle);
                    await Until(() => GetForegroundWindow() == game.Handle, "game focus");
                    File.AppendAllText(Path.Combine(logFolder, "Client.txt"),
                        $"{DateTime.Now:yyyy/MM/dd HH:mm:ss} 123458 cffb0716 [INFO Client 1234] @From SecondBuyer: Hi, I would like to buy your Tabula Rasa listed for 5 chaos in Covens\r\n");
                    await Until(() => IsWindowVisible(overlay), "Trades popup reopened by the next buy whisper");
                    AssertAnchored();
                    var workArea = Screen.FromHandle(game.Handle).WorkingArea;
                    Cursor.Position = new Point(workArea.Right - 60, workArea.Top + 90);
                    SendChord(Keys.E);
                    await Until(() => copies > 0 && GetWindowRect(overlay, out var priceBounds) &&
                        priceBounds.Left > movedLogo.X, "price check leaves Trades for the inventory");
                    var tradeBounds = FindButton(overlay, "Сделки")!.Current.BoundingRectangle;
                    Click(new Point((int)(tradeBounds.Left + tradeBounds.Width / 2), (int)(tradeBounds.Top + tradeBounds.Height / 2)));
                    await Until(() => FindButton(overlay, "В убежище") is not null, "Trades after a price check");
                    Assert(GetWindowRect(overlay, out var manualTrades) && manualTrades.Left > movedLogo.X,
                        "Manual tab changes must not snap the price panel back to the launcher.");
                    Console.WriteLine("PASS: Price shortcut uses the inventory and manual tabs keep that position.");
                    InvokeButton(overlay, "Скрыть оверлей");
                    await Until(() => !IsWindowVisible(overlay), "close button hides the Trades panel");
                    // Once closed it is an ordinary overlay again: it stays hidden.
                    await Task.Delay(1500);
                    Assert(!IsWindowVisible(overlay), "The closed Trades panel came back by itself.");
                    Console.WriteLine("PASS: A buy whisper opened the Trades panel, which stayed through game clicks and Escape until closed.");
                    return;
                }

                if (!exchangeCapture && !sellersCapture) {
                await Until(() => FindButton(desktop, "+ Добавить")?.Current.IsEnabled == true, "Home watchlist");
                await Until(() => FindButton(desktop, "Портрет ▾") != null, "Home artwork picker");
                InvokeButton(desktop, "Свернуть ▴");
                await Until(() => FindButton(desktop, "Развернуть ▾") != null, "compact Home banner");
                InvokeButton(desktop, "Развернуть ▾");
                InvokeButton(desktop, "PoE 2");
                await Until(() => FindButton(desktop, "Завоеватели Рэкласта ▾") != null &&
                    FindButton(desktop, "Портрет ▾") != null, "PoE 2 Home league and artwork");
                InvokeButton(desktop, "Оценка");
                await Until(() => FindButton(desktop, "Продавцы: Мгновенный выкуп") != null, "Home to PoE 2 Price Check");
                InvokeButton(desktop, "Path of Exile 1");
                await Until(() => FindButton(desktop, "Лига")?.Current.IsEnabled == true &&
                    FindButton(desktop, "Продавцы: Все предложения") != null, "Price Check switch");
                InvokeButton(desktop, "Настройки");
                await Until(() => FindButton(desktop, "Covens") != null, "Price Check to PoE 1 Settings");
                InvokeButton(desktop, "Path of Exile 2");
                await Until(() => FindButton(desktop, "Завоеватели Рэкласта") != null, "PoE 2 Settings league");
                InvokeButton(desktop, "Сделки");
                await Until(() => HasLabel(desktop, "Сделки · Path of Exile 2 · Завоеватели Рэкласта"), "Settings to Trades");
                InvokeButton(desktop, "Главная");
                await Until(() => FindButton(desktop, "Завоеватели Рэкласта ▾") != null, "Settings to Home");
                await VerifyForegroundSwitches(desktop, args[0]);
                InvokeButton(desktop, "Валюта");
                await Until(() => HasLabel(desktop, "Валюта · Path of Exile 1"), "automatic switch to Currency");
                InvokeButton(desktop, "Главная");
                await Until(() => FindButton(desktop, "Covens ▾") != null, "PoE 1 Home league");
                Console.WriteLine("PASS: Home opens with a watchlist and follows both games.");
                InvokeButton(desktop, "Настройки");
                InvokeButton(desktop, "+ Добавить ответ");
                await Until(() => FindButton(desktop, "Удалить ответ 4") is not null, "added reply in Settings");
                InvokeButton(desktop, "Удалить ответ 1");
                await Until(() => FindButton(desktop, "Удалить ответ 4") is null, "removed reply in Settings");
                InvokeButton(desktop, "Оценка");
                }

                if (exchangeCapture || sellersCapture) InvokeButton(desktop, "Оценка");

                await HideDesktopToTray(desktop, "hide to tray");
                Foreground(game.Handle);
                await Until(() => GetForegroundWindow() == game.Handle, "game focus");
                await Task.Delay(750);
                SendChord(Keys.E);
                await Until(() => (overlay = FindAppWindow(app.Id, desktop)) != 0 && IsTopmost(overlay),
                    "visible compact overlay");
                await Until(() => copies >= 1, "game copy chord");
                Assert(!IsWindowVisible(desktop), "Game shortcut showed the desktop window.");
                var work = Screen.FromHandle(overlay).WorkingArea;
                int defaultHeight = (int)(860 * GetDpiForWindow(overlay) / 96);
                Assert(GetWindowRect(overlay, out var bounds) &&
                    work.Contains(Rectangle.FromLTRB(bounds.Left, bounds.Top, bounds.Right, bounds.Bottom)) &&
                    bounds.Bottom - bounds.Top == Math.Min(defaultHeight, work.Height),
                    "The initial panel must use double height, limited to the display working area.");
                Assert(copies == 1, "Expected exactly one copy.");
                Assert(GetForegroundWindow() == game.Handle, "Overlay stole game focus.");
                Assert(Clipboard.GetText() == item, "Clipboard did not contain the captured item.");
                if (exchangeCapture)
                    await Until(() => FindButton(overlay, "Exchange site") is not null, "exchange quote in overlay");

                if (sellersCapture)
                {
                    await Until(() => FindButton(overlay, "Сайт торговли")?.Current.IsEnabled == true, $"{sellersGame} result");
                    VerifyOverlayHeader(overlay, sellersGame);
                    InvokeSellers(overlay);
                    await Task.Delay(500);
                    CaptureOverlay(overlay, args[1]);
                    Console.WriteLine($"PASS: Captured the overlay sellers menu on {sellersGame}.");
                    return;
                }

                if (args.Length > 1)
                {
                    await Task.Delay(350);
                    CaptureOverlay(overlay, args[1]);
                }

                if (exchangeCapture)
                {
                    ShowWindow(desktop, 4);
                    Foreground(desktop);
                    await Until(() => IsWindowVisible(desktop) && GetForegroundWindow() == desktop, "desktop exchange quote");
                    await Task.Delay(350);
                    CaptureOverlay(desktop, args[2]);
                    Console.WriteLine("PASS: Captured actual Exchange desktop and compact overlay with the same recorded quote.");
                    return;
                }

                // A click inside the panel (its status line) must not close it or take focus.
                Click(new Point(bounds.Left + 60, bounds.Bottom - 12));
                await Task.Delay(500);
                Assert(IsWindowVisible(overlay), "A click inside the overlay closed it.");
                Assert(GetForegroundWindow() == game.Handle, "A click inside the overlay took game focus.");

                var craft = FindButton(overlay, "Крафт")?.Current.BoundingRectangle
                    ?? throw new InvalidOperationException("Missing Craft tab.");
                Click(new Point((int)(craft.Left + craft.Width / 2), (int)(craft.Top + craft.Height / 2)));
                await Until(() => FindButton(overlay, "Рассчитать крафт") != null, "Craft page");
                Assert(GetForegroundWindow() == game.Handle && GetWindowRect(overlay, out var craftBounds) && craftBounds.Equals(bounds),
                    "Changing tabs moved the panel or stole game focus.");
                var prices = FindButton(overlay, "Цена")!.Current.BoundingRectangle;
                Click(new Point((int)(prices.Left + prices.Width / 2), (int)(prices.Top + prices.Height / 2)));
                await Until(() => FindButton(overlay, "Поиск") != null, "Price page after Craft");

                // Only clicking a numeric input may activate the panel. Actual typing
                // must reach that input, and Enter must return focus to the game.
                var minimum = AutomationElement.FromHandle(overlay).FindFirst(TreeScope.Descendants,
                    new PropertyCondition(AutomationElement.NameProperty, "Минимум +80 to maximum Life"))
                    ?? throw new InvalidOperationException("Missing modifier minimum input.");
                var inputBounds = minimum.Current.BoundingRectangle;
                Click(new Point((int)(inputBounds.Left + inputBounds.Width / 2), (int)(inputBounds.Top + inputBounds.Height / 2)));
                await Until(() => GetForegroundWindow() == overlay, "input editing focus");
                SendKey(Keys.LControlKey, 0); SendKey(Keys.A, 0); SendKey(Keys.A, 2); SendKey(Keys.LControlKey, 2);
                SendKey(Keys.D7, 0); SendKey(Keys.D7, 2); SendKey(Keys.D2, 0); SendKey(Keys.D2, 2);
                await Until(() => ((ValuePattern)minimum.GetCurrentPattern(ValuePattern.Pattern)).Current.Value == "72", "typed minimum value");
                SendKey(Keys.Enter, 0); SendKey(Keys.Enter, 2);
                await Until(() => GetForegroundWindow() == game.Handle, "game focus after editing");
                InvokeButton(overlay, "Поиск");
                await Until(() => File.Exists(verifiedFilters), "edited minimum sent to trade worker");
                await Task.Delay(250);
                Assert(GetForegroundWindow() == game.Handle, "Search took focus from the game.");
                Console.WriteLine("PASS: Numeric editing and minimum search request.");

                int clicksBeforeDismissal = gameClicks;
                Click(GameBackground(game.Handle));
                await Task.Delay(280);
                Assert(IsWindowVisible(overlay), "A game click dismissed the minute-long price check.");
                SendChord(Keys.E);
                await Until(() => !IsWindowVisible(overlay), "repeat check dismisses the price");
                await Until(() => gameClicks > clicksBeforeDismissal, "outside click delivered to game");
                Assert(GetForegroundWindow() == game.Handle, "Outside click changed game focus.");

                // The fixture worker answers this second lookup late. Dismiss the panel
                // while it is pending; the answer must not bring the panel back.
                await Task.Delay(400);
                SendChord(Keys.E);
                await Until(() => copies >= 2, "second game copy chord");
                await Until(() => IsWindowVisible(overlay), "overlay for the pending lookup");
                Assert(GetWindowRect(overlay, out var secondBounds) && secondBounds.Equals(bounds),
                    "A second lookup followed the cursor instead of restoring the saved placement.");
                Click(GameBackground(game.Handle));
                await Task.Delay(180);
                Assert(IsWindowVisible(overlay), "Outside click dismissed the pending price.");
                SendChord(Keys.E);
                await Until(() => !IsWindowVisible(overlay), "repeat check dismisses a pending lookup");
                await Task.Delay(3500); // Longer than the fixture's delayed answer.
                Assert(!IsWindowVisible(overlay), "A pending lookup reopened the dismissed overlay.");
                Assert(GetForegroundWindow() == game.Handle, "The pending lookup took game focus.");

                SendChord(Keys.E);
                await Until(() => copies >= 3 && IsWindowVisible(overlay), "price overlay before opening Trades");
                var tab = FindButton(overlay, "Сделки") ?? throw new InvalidOperationException("Missing Trades tab.");
                var tabBounds = tab.Current.BoundingRectangle;
                Click(new Point((int)(tabBounds.Left + tabBounds.Width / 2), (int)(tabBounds.Top + tabBounds.Height / 2)));
                await Until(() => File.Exists(verifiedReplies), "edited replies reaching the overlay trade worker");
                await Task.Delay(350);
                Assert(GetForegroundWindow() == game.Handle, "Trades took focus from the game.");
                int Scale(int points) => (int)Math.Round(points * GetDpiForWindow(overlay) / 96.0);
                var list = new WindowPoint { X = Scale(8), Y = Scale(66) + Scale(30) + Scale(4) };
                Assert(ClientToScreen(overlay, ref list), "Could not find the Trades list on screen.");
                int chip = Math.Min(Scale(72), (bounds.Right - bounds.Left - Scale(12) - Scale(8) - 2 * Scale(10) - 5 * Scale(4)) / 6);
                Click(new Point(list.X + Scale(10) + 4 * (chip + Scale(4)) + chip / 2, list.Y + Scale(50)));
                await Task.Delay(250);
                Click(new Point(list.X + Scale(40), list.Y + Scale(72 - 4 + 2 * 24 + 10)));
                await Until(() => game.SubmittedChat.Count > 0, "added reply typed and submitted to the game fixture");
                Assert(game.SubmittedChat.SequenceEqual(["@FixtureBuyer Hi, are you still interested?"]),
                    "The overlay did not send exactly the added reply.");
                Console.WriteLine("PASS: Settings add and remove propagated to the Trades overlay.");
                Click(GameBackground(game.Handle));
                await Until(() => !IsWindowVisible(overlay), "dismiss the Trades overlay");

                ShowWindow(desktop, 4);
                Foreground(desktop);
                await Until(() => GetForegroundWindow() == desktop && !IsWindowVisible(overlay),
                    "overlay hidden after switching away");
                SendChord(Keys.E);
                await Task.Delay(750);
                Assert(copies == 3, "Shortcut fired outside the game.");
                if (args.Length > 2)
                {
                    // Hover the second sidebar row so the capture shows hovered and selected states.
                    var row = new WindowPoint { X = 107, Y = 130 };
                    ClientToScreen(desktop, ref row);
                    Cursor.Position = new Point(row.X, row.Y);
                    await Task.Delay(600);
                    CaptureOverlay(desktop, args[2]);
                }
                Foreground(game.Handle);
                await Until(() => GetForegroundWindow() == game.Handle, "game focus for cooldown");
                await Task.Delay(750);
                SendChord(Keys.E);
                await Until(() => copies == 4 && IsWindowVisible(overlay) &&
                    FindButton(overlay, "Лимит запросов")?.Current.IsEnabled == false, "trade cooldown");
                Click(GameBackground(game.Handle));
                await Task.Delay(180);
                Assert(IsWindowVisible(overlay), "Outside click dismissed the price cooldown.");
                SendChord(Keys.E);
                await Until(() => !IsWindowVisible(overlay), "dismiss cooldown");
                SendChord(Keys.E);
                await Until(() => IsWindowVisible(overlay) &&
                    FindButton(overlay, "Лимит запросов")?.Current.IsEnabled == false, "reopen countdown");
                Assert(GetForegroundWindow() == game.Handle, "Cooldown panel stole focus.");
                await Until(() => FindButton(overlay, "Поиск")?.Current.IsEnabled == true &&
                    FindButton(overlay, "Сайт торговли")?.Current.IsEnabled == true, "automatic retry after cooldown");
                Assert(copies == 4, "Reopening the countdown copied a new item.");
                SendChord(Keys.E);
                await Until(() => copies == 5 && IsWindowVisible(overlay) && FindButton(overlay, "Сайт торговли")?.Current.IsEnabled == true,
                    "normal lookup after cooldown");
                Console.WriteLine("PASS: shortcut showed cooldown and recovered without an extra copy.");
                Console.WriteLine("PASS: compact overlay kept game focus and hid after switching away.");
                var switchBounds = FindButton(overlay, "Path of Exile 2")!.Current.BoundingRectangle;
                Click(new Point((int)(switchBounds.Left + switchBounds.Width / 2),
                    (int)(switchBounds.Top + switchBounds.Height / 2)));
                await Until(() => IsWindowVisible(overlay) && FindButton(overlay, "Продавцы: Мгновенный выкуп") != null,
                    "visible PoE 2 overlay after clicking its selector");
                await Until(() => FindButton(overlay, "Path of Exile 2")?.Current.IsEnabled == true,
                    "PoE 2 league loaded");
                Assert(FindButton(overlay, "Сайт торговли")?.Current.IsEnabled == false &&
                    FindButton(overlay, "Поиск")?.Current.IsEnabled == false, "Previous game's item still active.");
                Assert(GetForegroundWindow() == game.Handle, "Game switch stole focus.");
                InvokeButton(overlay, "Скрыть оверлей");
                Foreground(desktop);
                await Until(() => FindButton(desktop, "Продавцы: Мгновенный выкуп") != null, "overlay to desktop Price Check");
                InvokeButton(desktop, "Главная");
                await Until(() => FindButton(desktop, "Завоеватели Рэкласта ▾") != null, "overlay to Home");
                InvokeButton(desktop, "PoE 1");
                await Until(() => FindButton(desktop, "Covens ▾") != null, "restore PoE 1");
                Console.WriteLine("PASS: overlay selection updates the desktop and clears the previous item.");
            }
            catch (Exception error)
            {
                Console.Error.WriteLine($"copies={copies}; foreground={GetForegroundWindow()}; game={game.Handle}; app={app?.Id}; exited={app?.HasExited}; exitCode={(app?.HasExited == true ? app.ExitCode : null)}");
                Console.Error.WriteLine(error);
                if (app is { HasExited: false }) DescribeWindows(app.Id);
                if (args.Length > 1 && app is { HasExited: false })
                {
                    nint shown = FindAppWindow(app.Id);
                    if (shown != 0)
                        CaptureOverlay(shown, Path.Combine(Path.GetDirectoryName(args[1])!, "windows-overlay-failure.png"));
                }
                Environment.ExitCode = 1;
            }
            finally
            {
                if (app is not null)
                {
                    if (!app.HasExited) app.Kill(entireProcessTree: true);
                    app.Dispose();
                }
                game.Close();
            }
        };
        Application.Run(game);
    }

    /// <summary>Reject a newer upstream release and only expose our localized feed.</summary>
    private static async Task<int> UpdateBanner(string exe, string path)
    {
        var start = new ProcessStartInfo(exe);
        start.Environment["EXILEWORTH_TEST_UPDATE"] = "1";
        using var app = Process.Start(start) ?? throw new Exception("App could not start.");
        try
        {
            await Until(() => FindAppWindow(app.Id) != 0, "app window");
            nint desktop = FindAppWindow(app.Id);
            Foreground(desktop);
            await Until(() => FindButton(desktop, "Настройки") != null, "settings available");
            InvokeButton(desktop, "Настройки");
            await Until(() => FindButton(desktop, "Обновить с GitHub") is not null, "localized update button");
            InvokeButton(desktop, "Обновить с GitHub");
            await Until(() => HasLabel(desktop, "Выпуск не прошёл проверку источника или файлов."), "upstream release rejected");
            Assert(FindButton(desktop, "Выпуски на GitHub ↗") is not null, "Our release page should remain available.");
            CaptureOverlay(desktop, path);
            foreach (var page in new[] { "Главная", "Оценка" })
            {
                InvokeButton(desktop, page);
                Assert(FindButton(desktop, "Обновить") == null, $"English update unexpectedly shown on {page}.");
            }
            Console.WriteLine("PASS: Localized feed refuses foreign updates.");
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error);
            if (!app.HasExited) DescribeWindows(app.Id);
            return 1;
        }
        finally
        {
            if (!app.HasExited) app.Kill(entireProcessTree: true);
        }
    }

    private static async Task<int> CaptureDesktop(string exe, string path, string[] pages)
    {
        using var app = Process.Start(exe) ?? throw new Exception("App could not start.");
        try
        {
            await Until(() => FindAppWindow(app.Id) != 0, "app window");
            nint desktop = FindAppWindow(app.Id);
            await Task.Delay(2500); // Let the window lay out and the fixture league load.
            Foreground(desktop);
            var row = new WindowPoint { X = 107, Y = 130 };
            ClientToScreen(desktop, ref row);
            Cursor.Position = new Point(row.X, row.Y);
            await Task.Delay(700);
            CaptureOverlay(desktop, path);
            Console.WriteLine($"Captured {exe} to {path}.");
            if (pages.Length > 0)
            {
                // Only the branch capture runs with our current fixture worker.
                // Exercise the real editor without making any live trade requests.
                if (Environment.GetEnvironmentVariable("GITHUB_ACTIONS") == "true")
                {
                    InvokeButton(desktop, "PoE 2");
                    await Until(() => FindButton(desktop, "Завоеватели Рэкласта ▾") != null, "PoE 2 Home");
                    // InvokePattern blocks until a modal dialog closes. Click as a user would.
                    var add = FindButton(desktop, "+ Добавить")!.Current.BoundingRectangle;
                    Click(new Point((int)(add.Left + add.Width / 2), (int)(add.Top + add.Height / 2)));
                    nint dialog = 0;
                    await Until(() => (dialog = FindAppWindow(app.Id, desktop)) != 0 &&
                        FindButton(dialog, "Проверить цену") != null, "Watchlist editor");
                    var input = AutomationElement.FromHandle(dialog).FindFirst(TreeScope.Descendants,
                        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit));
                    ((ValuePattern)input.GetCurrentPattern(ValuePattern.Pattern)).SetValue(
                        "https://pathofexile2.com/trade/search/poe2/Conquerors%20of%20Wraeclast/H4sIFixture");
                    InvokeButton(dialog, "Проверить цену");
                    await Until(() => FindButton(dialog, "Сохранить") != null, "watch price preview");
                    InvokeButton(dialog, "Сохранить");
                    await Until(() => FindButton(desktop, "Изменить") != null, "watchlist row");
                    InvokeButton(desktop, "Продавцы: Все");
                    await Task.Delay(300);
                    SendKey(Keys.Down, 0); SendKey(Keys.Down, 2);
                    SendKey(Keys.Enter, 0); SendKey(Keys.Enter, 2);
                    await Until(() => FindButton(desktop, "Продавцы: Выкуп") != null, "watchlist seller dropdown");
                    await Until(() => AutomationElement.FromHandle(desktop).FindFirst(TreeScope.Descendants,
                        new PropertyCondition(AutomationElement.NameProperty, "155 div")) != null, "Instant watchlist price");
                    await Task.Delay(400);
                    CaptureOverlay(desktop, Path.Combine(Path.GetDirectoryName(path)!, "watchlist.png"));
                    InvokeButton(desktop, "PoE 1");
                    await Until(() => FindButton(desktop, "Covens ▾") != null &&
                        FindButton(desktop, "Изменить") == null, "separate PoE 1 watchlist");
                }
                InvokeButton(desktop, "Валюта");
                await Task.Delay(3000);
                CaptureOverlay(desktop, pages[0]);
                Console.WriteLine($"Captured the Currency page to {pages[0]}.");
            }
            if (pages.Length > 1)
            {
                // Locate the table after layout: the startup banner can move
                // it down, so fixed window coordinates can hit a sort header.
                var table = AutomationElement.FromHandle(desktop).FindFirst(TreeScope.Descendants,
                    new PropertyCondition(AutomationElement.NameProperty, "Валютная биржа"))
                    ?? throw new InvalidOperationException("Missing Currency market table.");
                var bounds = table.Current.BoundingRectangle;
                Click(new Point((int)bounds.Left + 120, (int)bounds.Top + 60));
                await Until(() => FindButton(desktop, "←  Все предметы") is not null, "Currency item detail page");
                await Task.Delay(2500);
                CaptureOverlay(desktop, pages[1]);
                Console.WriteLine($"Captured an item detail page to {pages[1]}.");
            }
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error);
            return 1;
        }
        finally
        {
            if (!app.HasExited) app.Kill(entireProcessTree: true);
        }
    }

    private static void CaptureOverlay(nint overlay, string path)
    {
        if (!GetWindowRect(overlay, out var window))
            throw new InvalidOperationException("Could not locate the overlay for capture.");
        var overlayBounds = Rectangle.FromLTRB(window.Left, window.Top, window.Right, window.Bottom);
        var bounds = Rectangle.Intersect(Screen.FromHandle(overlay).Bounds,
            Rectangle.Inflate(overlayBounds, 28, 28));
        using var image = new Bitmap(bounds.Width, bounds.Height);
        using var graphics = Graphics.FromImage(image);
        graphics.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
        image.Save(path, System.Drawing.Imaging.ImageFormat.Png);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowRect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] private static extern bool GetWindowRect(nint window, out WindowRect bounds);

    private sealed class GameFixture : Form
    {
        public event Action? ItemCopied;
        public List<string> SubmittedChat { get; } = [];
        private System.Text.StringBuilder? chat;
        private const int CopyReceived = 0x8001;
        private KeyboardHook? keyboardHook;
        private nint hook;
        private bool leftControl, rightControl, shift, alt;

        protected override void OnShown(EventArgs e)
        {
            // Observe keyboard input before WinForms can consume the chord.
            // The fixture only supplies item text for plain Ctrl+C sent to the game.
            keyboardHook = ObserveKeyboard;
            hook = SetWindowsHookExW(13, keyboardHook, GetModuleHandleW(null), 0);
            if (hook == 0) throw new System.ComponentModel.Win32Exception();
            base.OnShown(e);
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            if (hook != 0) UnhookWindowsHookEx(hook);
            base.OnFormClosed(e);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == CopyReceived)
            {
                ItemCopied?.Invoke();
                return;
            }
            base.WndProc(ref m);
        }

        private nint ObserveKeyboard(int code, nint message, nint data)
        {
            if (code == 0)
            {
                Keys key = (Keys)Marshal.ReadInt32(data);
                bool down = (int)message is 0x0100 or 0x0104;
                switch (key)
                {
                    case Keys.LControlKey: leftControl = down; break;
                    case Keys.RControlKey: rightControl = down; break;
                    case Keys.LShiftKey or Keys.RShiftKey: shift = down; break;
                    case Keys.LMenu or Keys.RMenu: alt = down; break;
                    case Keys.Enter when down && GetForegroundWindow() == Handle:
                        if (chat is null) chat = new System.Text.StringBuilder();
                        else
                        {
                            SubmittedChat.Add(chat.ToString());
                            chat = null;
                        }
                        break;
                    case (Keys)0xe7 when down && chat is not null && GetForegroundWindow() == Handle:
                        chat.Append((char)Marshal.ReadInt32(data, sizeof(int)));
                        break;
                    case Keys.C when down && GetForegroundWindow() == Handle:
                        Console.WriteLine($"Fixture observed C: Ctrl={leftControl || rightControl}, Shift={shift}, Alt={alt}.");
                        if ((leftControl || rightControl) && !shift && !alt)
                            PostMessageW(Handle, CopyReceived, 0, 0);
                        break;
                }
            }
            return CallNextHookEx(hook, code, message, data);
        }
    }

    private delegate nint KeyboardHook(int code, nint message, nint data);
    [DllImport("kernel32.dll")] private static extern nint GetModuleHandleW(string? module);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern nint SetWindowsHookExW(int type, KeyboardHook callback, nint module, uint thread);
    [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(nint hook);
    [DllImport("user32.dll")] private static extern nint CallNextHookEx(nint hook, int code, nint message, nint data);

    private static AutomationElement? FindButton(nint window, string name) =>
        AutomationElement.FromHandle(window).FindFirst(TreeScope.Descendants, new AndCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
            new PropertyCondition(AutomationElement.NameProperty, name)));

    private static bool HasLabel(nint window, string text) =>
        AutomationElement.FromHandle(window).FindFirst(TreeScope.Descendants,
            new PropertyCondition(AutomationElement.NameProperty, text)) != null;

    private static async Task HideDesktopToTray(nint desktop, string description)
    {
        // Use the title-bar command. A raw WM_CLOSE can mean Task Manager exit.
        Assert(SendMessageTimeoutW(desktop, 0x0112, 0xF060, 0, 2, 3000, out _) != 0,
            $"Desktop failed to process SC_CLOSE for {description}.");
        await Until(() => !IsWindowVisible(desktop), description);
    }

    private static async Task VerifyForegroundSwitches(nint desktop, string executable)
    {
        // Same executable name for both installations. Close each client before
        // launching the next one, with the desktop still on the Home page.
        foreach (int version in new[] { 1, 2, 1 })
        {
            string folder = Path.Combine(AppContext.BaseDirectory, version == 1 ? "Path of Exile" : "Path of Exile 2");
            Directory.CreateDirectory(folder);
            foreach (string file in Directory.GetFiles(AppContext.BaseDirectory, "PathOfExile_x64.*"))
                File.Copy(file, Path.Combine(folder, Path.GetFileName(file)), true);
            string league = version == 1 ? "Covens" : "Завоеватели Рэкласта";
            if (version == 2)
            {
                await HideDesktopToTray(desktop, "tray before game launch");
            }
            else
            {
                ShowWindow(desktop, 6);
                await Until(() => IsIconic(desktop), "minimized before game launch");
            }
            using var client = Process.Start(Path.Combine(folder, "PathOfExile_x64.exe"), "--focus-fixture")!;
            try
            {
                await Until(() => FindAppWindow(client.Id) != 0, "game fixture launch");
                var handle = FindAppWindow(client.Id);
                Foreground(handle);
                await Until(() => GetForegroundWindow() == handle &&
                    IsWindowVisible(desktop) && !IsIconic(desktop) && FindButton(desktop, league + " ▾") != null, $"automatic PoE {version} window restore and selection");
                if (version == 2)
                {
                    await HideDesktopToTray(desktop, "hide to tray during PoE 2");
                    Foreground(handle);
                    await Task.Delay(700);
                    Assert(!IsWindowVisible(desktop), "Returning to the same game reopened the desktop.");
                }
                PostMessageW(handle, 0x0010, 0, 0);
                await Until(() => client.HasExited, "game fixture exit");
                if (version == 2)
                {
                    using var background = Process.Start(executable, "--tray")!;
                    await Until(() => background.HasExited, "quiet sign-in launch");
                    Assert(!IsWindowVisible(desktop), "Sign-in launch opened the desktop.");
                    using var steam = Process.Start(executable, "--with-game")!;
                    await Until(() => steam.HasExited && IsWindowVisible(desktop) && !IsIconic(desktop),
                        "Steam restores the existing desktop");
                }
                else
                {
                    Assert(IsWindowVisible(desktop), "Game exit hid the visible desktop.");
                    ShowWindow(desktop, 6);
                    await Until(() => IsIconic(desktop), "minimize after PoE 1");
                }
                using var launcher = Process.Start(executable)!;
                await Until(() => launcher.HasExited && IsWindowVisible(desktop) && !IsIconic(desktop),
                    $"restore original desktop after PoE {version} exit");
                Foreground(desktop);
                await Until(() => GetForegroundWindow() == desktop && FindButton(desktop, league + " ▾") != null,
                    "keep the last game when no client is active");
            }
            finally { if (!client.HasExited) client.Kill(); }
        }
        Console.WriteLine("PASS: Relaunch restored the original tray and minimized windows after game exits.");
        Console.WriteLine("PASS: Windows foreground detection followed PoE 1 → PoE 2 → PoE 1 across client exits.");
    }

    private static void VerifyOverlayHeader(nint overlay, string game)
    {
        System.Windows.Rect BoundsOf(string name) =>
            FindButton(overlay, name)?.Current.BoundingRectangle ?? throw new Exception($"Missing {name}");
        var trades = BoundsOf("Сделки");
        var craft = BoundsOf("Крафт");
        var first = BoundsOf("Path of Exile 1");
        var second = BoundsOf("Path of Exile 2");
        var close = BoundsOf("Скрыть оверлей");
        var league = BoundsOf("Лига");
        double scale = GetDpiForWindow(overlay) / 96.0;
        Assert(first.Width >= 40 * scale && second.Width >= 40 * scale &&
            trades.Right <= craft.Left && craft.Right <= close.Left && first.Right <= second.Left,
            "The overlay tabs or game selectors are clipped or overlap another control.");
        if (game == "poe2")
        {
            var bag = BoundsOf("Инвентарь");
            Assert(craft.Right <= bag.Left && bag.Right <= close.Left, "Inventory tab is clipped.");
        }
        Assert(first.Top >= craft.Bottom && league.Left >= second.Right &&
            (game != "poe2" || league.Width >= 140 * scale),
            "The league dropdown and game selectors must fit the second row.");
    }

    /// <summary>The sellers chip is named for its choice, e.g. "Продавцы: Мгновенный выкуп".</summary>
    private static void InvokeSellers(nint window)
    {
        var button = AutomationElement.FromHandle(window).FindAll(TreeScope.Descendants,
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button))
            .Cast<AutomationElement>()
            .FirstOrDefault(element => element.Current.Name.StartsWith("Продавцы", StringComparison.Ordinal))
            ?? throw new InvalidOperationException("Missing button: Sellers");
        ((InvokePattern)button.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
    }

    private static void InvokeButton(nint window, string name)
    {
        var button = FindButton(window, name) ?? throw new InvalidOperationException($"Missing button: {name}");
        ((InvokePattern)button.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    private static async Task Until(Func<bool> check, string description)
    {
        for (int i = 0; i < 120; i++)
        {
            if (check()) return;
            await Task.Delay(50);
        }
        throw new InvalidOperationException($"Timed out waiting for {description}.");
    }

    /// <summary>Diagnostics after a failure: every top-level window the app owns, and whether it responds.</summary>
    private static void DescribeWindows(int pid)
    {
        EnumWindows((window, _) =>
        {
            GetWindowThreadProcessId(window, out uint owner);
            if (owner != pid) return true;
            var title = new System.Text.StringBuilder(256);
            var type = new System.Text.StringBuilder(256);
            GetWindowTextW(window, title, title.Capacity);
            GetClassNameW(window, type, type.Capacity);
            bool responds = SendMessageTimeoutW(window, 0, 0, 0, 2, 2000, out _) != 0;
            GetWindowRect(window, out var bounds);
            Console.Error.WriteLine($"window {window}: class={type}; title=\"{title}\"; visible={IsWindowVisible(window)}; " +
                $"enabled={IsWindowEnabled(window)}; hung={IsHungAppWindow(window)}; responds={responds}; " +
                $"bounds={bounds.Left},{bounds.Top},{bounds.Right},{bounds.Bottom}");
            return true;
        }, 0);
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextW(nint window, System.Text.StringBuilder text, int length);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassNameW(nint window, System.Text.StringBuilder text, int length);
    [DllImport("user32.dll")] private static extern bool IsWindowEnabled(nint window);
    [DllImport("user32.dll")] private static extern bool IsHungAppWindow(nint window);
    [DllImport("user32.dll")] private static extern nint SendMessageTimeoutW(nint window, uint message, nint wParam, nint lParam, uint flags, uint timeout, out nint result);

    private static nint FindAppWindow(int pid, nint exclude = 0, bool launcher = false)
    {
        nint found = 0;
        EnumWindows((window, _) =>
        {
            GetWindowThreadProcessId(window, out uint owner);
            if (owner != pid || window == exclude || !IsWindowVisible(window)) return true;
            var title = new System.Text.StringBuilder(128);
            GetWindowTextW(window, title, title.Capacity);
            if ((title.ToString() == "CHApoe Overlay — сделки") != launcher) return true;
            found = window;
            return false;
        }, 0);
        return found;
    }

    private static void Foreground(nint window)
    {
        // Alt enables a foreground transition in the isolated test desktop.
        keybd_event((byte)Keys.Menu, 0, 0, 0);
        keybd_event((byte)Keys.Menu, 0, 2, 0);
        SetForegroundWindow(window);
    }

    private static void SendChord(Keys key)
    {
        foreach (Keys k in new[] { Keys.LMenu, key }) SendKey(k, 0);
        foreach (Keys k in new[] { key, Keys.LMenu }) SendKey(k, 2);
    }

    private static void VerifyRussianLevelUp()
    {
        string path = Path.GetTempFileName();
        try
        {
            const string prefix = "2026/12/21 12:34:56 123456 cffb0716 [INFO Client 1234] ";
            File.WriteAllLines(path, [
                prefix + ": Искра (Ведьма) достигает 10 уровня",
                prefix + ": Искра (Маг крови) достигает 50 уровня",
                prefix + "@От кого Алекс: Искра (Ведьма) достигает 90 уровня",
                prefix + ": Echo (Oracle) is now level 42.",
            ]);
            var characters = ExileWorth.Windows.BannerCharacter.Recent(path, "poe2");
            Assert(characters.Length == 2, "Read only genuine character level-ups.");
            Assert(characters.Any(c => c.Name == "Искра" && c.Level == 50 && c.Base == "Witch"), "Russian level-up was not recognized.");
            Assert(characters.Any(c => c.Name == "Echo" && c.Level == 42 && c.Base == "Druid"), "English level-up was not recognized.");
        }
        finally { File.Delete(path); }
    }

    private static void VerifyRussianWhispers()
    {
        const string prefix = "2026/12/21 12:34:56 123456 cffb0716 [INFO Client 1234] ";
        const string ru = "Здравствуйте, хочу купить у вас Кольцо за 1,5 divine в лиге Завоеватели Рэкласта (секция \"Продажа\"; позиция: 10 столбец, 3 ряд)";
        const string league = "Conquerors of Wraeclast";
        foreach (var marker in new[] { "@От кого", "@Кому", "@From", "@To" })
        {
            var line = prefix + marker + " Искра: " + ru;
            Assert(ExileWorth.Windows.TradeLogFilter.IsBuyRequest(line, league), "Russian trade whisper missed.");
            Assert(!ExileWorth.Windows.TradeLogFilter.IsBuyRequest(line, "HC " + league), "Leagues must not mix.");
        }
        Assert(ExileWorth.Windows.TradeLogFilter.IsBuyRequest(prefix + "@Кому Bob: Hi, I would like to buy your Ring listed for 1 chaos in Standard", "Standard"), "English whisper in the Russian client missed.");
        Assert(!ExileWorth.Windows.TradeLogFilter.IsBuyRequest(prefix + "@От кого Друг: пойдём на карты?", null), "Ordinary chat must not open the panel.");
        Assert(!ExileWorth.Windows.TradeLogFilter.IsBuyRequest(prefix + "#Друг: " + ru, null), "Global chat must not open the panel.");
        Assert(!ExileWorth.Windows.TradeLogFilter.IsBuyRequest(prefix + "#Друг: [INFO Client 1234] @От кого Искра: " + ru, null), "A quoted message in global chat must not open the panel.");
    }

    private static void VerifyShortcutDefaults()
    {
        var defaults = ExileWorth.Windows.DesktopPreferences.Default;
        Assert(defaults.GameId == "poe2" && defaults.ChecksForUpdates, "New profiles must check for localized updates.");
        Assert(!(defaults with { UpdateChecks = false }).ChecksForUpdates, "Disabling automatic updates should persist.");
        Assert(new ExileWorth.Windows.PriceOptions().AutoCompare, "Automatic GGG prices must be on by default.");
        var old = defaults with
        {
            PriceDefaultsVersion = 0,
            Options = new ExileWorth.Windows.PriceOptions(Rare: "atMost", Tier: 3, AutoCompare: false)
        };
        var upgraded = ExileWorth.Windows.DesktopPreferences.Upgrade(old);
        Assert(upgraded.Options is { AutoCompare: true, Rare: "atMost", Tier: 3 },
            "Migrating the 0.3.0 price default must preserve the user's filters.");
        var optOut = upgraded with { Options = upgraded.Options! with { AutoCompare = false }, UpdateChecks = false };
        var restored = System.Text.Json.JsonSerializer.Deserialize<ExileWorth.Windows.DesktopPreferences>(
            System.Text.Json.JsonSerializer.Serialize(optOut))!;
        var reload = ExileWorth.Windows.DesktopPreferences.Upgrade(restored);
        Assert(reload.Options?.AutoCompare == false && !reload.ChecksForUpdates,
            "GGG and update opt-outs should survive a profile reload.");
        var altE = new ExileWorth.Windows.Shortcut(1, Keys.E);
        Assert(altE.IsAllowed() && altE.ToString() == "Alt + E", "Alt + E must be selectable and displayed correctly.");
        var oldDefault = new ExileWorth.Windows.Shortcut(6, Keys.D);
        Assert(ExileWorth.Windows.Shortcut.Default == altE, "Default must be Alt + E.");
        Assert(!ExileWorth.Windows.Shortcut.IsAllowed(1, Keys.F4), "Alt + F4 must remain blocked.");
        var legacy = new ExileWorth.Windows.DesktopPreferences(oldDefault, true, AdvancedItemCopy: false);
        var migrated = ExileWorth.Windows.DesktopPreferences.Upgrade(legacy);
        Assert(migrated.Shortcut == altE && migrated.ShortcutDefaultsVersion == 1, "Previous default was not migrated.");
        var custom = legacy with { Shortcut = new(3, Keys.F2) };
        Assert(ExileWorth.Windows.DesktopPreferences.Upgrade(custom).Shortcut == custom.Shortcut, "Custom shortcut was overwritten.");
        var chosen = migrated with { Shortcut = oldDefault };
        Assert(ExileWorth.Windows.DesktopPreferences.Upgrade(chosen).Shortcut == oldDefault, "Explicit shortcut choice was migrated twice.");
    }

    private static void SendKey(Keys key, uint flags) =>
        keybd_event((byte)key, (byte)MapVirtualKeyW((uint)key, 0), flags, 0);

    [DllImport("user32.dll")] private static extern uint MapVirtualKeyW(uint code, uint mapType);

    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(nint window);

    private static bool IsTopmost(nint window) => (GetWindowLongW(window, -20) & 8) != 0;
    private delegate bool WindowCallback(nint window, nint data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowCallback callback, nint data);
    [DllImport("user32.dll")] private static extern bool PostMessageW(nint window, uint message, nint wParam, nint lParam);
    [DllImport("user32.dll")] private static extern bool IsIconic(nint window);
    [DllImport("user32.dll")] private static extern bool ShowWindow(nint window, int command);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(nint window);
    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(nint window);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint window, out uint pid);
    [DllImport("user32.dll")] private static extern int GetWindowLongW(nint window, int index);
    [DllImport("user32.dll")] private static extern void mouse_event(uint flags, uint x, uint y, uint data, nuint extra);

    private static Point GameBackground(nint game)
    {
        Rectangle area = Screen.FromHandle(game).WorkingArea;
        // Pick an exposed spot in the fixture's client area, away from its label,
        // title bar, and the overlay (which can move between price checks).
        for (int y = area.Bottom - 48; y > area.Top + 120; y -= 48)
        for (int x = area.Left + 32; x < area.Right - 32; x += 48)
        {
            if (WindowFromPoint(new WindowPoint { X = x, Y = y }) == game)
                return new Point(x, y);
        }
        throw new InvalidOperationException("No exposed game background to click.");
    }

    [DllImport("user32.dll")] private static extern nint WindowFromPoint(WindowPoint point);

    private static void Click(Point point)
    {
        Cursor.Position = point;
        mouse_event(0x0002, 0, 0, 0, 0);
        mouse_event(0x0004, 0, 0, 0, 0);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowPoint { public int X, Y; }
    [DllImport("user32.dll")] private static extern bool ClientToScreen(nint window, ref WindowPoint point);
    [DllImport("user32.dll")] private static extern void keybd_event(byte key, byte scan, uint flags, nuint extra);
}
