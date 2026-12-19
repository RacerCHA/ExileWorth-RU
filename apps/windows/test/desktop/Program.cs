using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Automation;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if (args is ["--focus-fixture"])
        {
            Application.Run(new Form { Text = "Game focus fixture" });
            return;
        }
        VerifyShortcutDefaults();
        WatchTimingChecks.Run();
        var offers = ExileWorth.Windows.Runeshapes.Compare(
            "Ix Greater Resolve Rune;6x Arcanist’s Etcher\r\nResolve Rune;1x Resolv",
            [("Greater Resolve Rune", 2.51), ("Arcanist's Etcher", 0.78), ("Resolve Rune", 2.63)]);
        if (!offers.StartsWith("6× Arcanist's Etcher") ||
            !offers.Contains("1× Greater Resolve Rune") || !offers.EndsWith("No exact exchange price"))
            throw new InvalidOperationException("Runeshape comparison failed.");
        var ranked = ExileWorth.Windows.Runeshapes.Rank(
            ["Skill Level 17: Skyfall", "Support: Healing Runes", "2x Storm Rune", "1x Unknown"],
            [("Regal Orb", 0.7), ("Storm Rune", 0.5)],
            new() {
                ["Skill Level 17: Skyfall"] = new([new(1, "exalted")], "skyfall"),
                ["Support: Healing Runes"] = new([new(1, "regal")], "healing")
            }, true);
        if (ranked.Priced != 3 || ranked.Text.Split("★ BEST SEEN").Length != 3 ||
            ranked.Url != "skyfall" || !ranked.Partial || !ranked.Text.Contains("Partial scan"))
            throw new InvalidOperationException("Runeshape bundle, conversion or tie failed.");
        var orbs = ExileWorth.Windows.Runeshapes.Rank(
            ["?x Perfect Chaos Orb", "1x Perfect Chaos Or", "1x Perfect Chaos Orb", "3x Chaos Orb"],
            [("Perfect Chaos Orb", 80), ("Chaos Orb", 7)], new(), true);
        if (orbs.Priced != 2 || !orbs.Text.Contains("1× Perfect Chaos Orb  ·  80 ex") ||
            !orbs.Text.Contains("3× Chaos Orb  ·  21 ex") || orbs.Partial)
            throw new Exception("Perfect and ordinary Chaos Orb stacks must rank separately.");
        var missingOrb = ExileWorth.Windows.Runeshapes.Rank(
            ["1x Perfect Chaos Orb"], [("Chaos Orb", 7)], new(), true);
        if (missingOrb.Priced != 0 || !missingOrb.Text.Contains("Perfect Chaos Orb · no exchange price"))
            throw new Exception("Never substitute an ordinary orb price.");
        var clippedOrb = ExileWorth.Windows.Runeshapes.Rank(
            ["1x Perfect Chaos Or"], [("Perfect Chaos Orb", 80)], new(), true);
        if (clippedOrb.Priced != 1 || !clippedOrb.Partial) throw new Exception("Mark clipped Orb for review.");
        var runePanel = ExileWorth.Windows.Runeshapes.Rank(
            ["?x Rune of Reach", "1x Lesser Ward Rune", "1x lesser ward rune", "1x Rune of Renown", "1x Rune of"],
            [("Rune of Reach", 35), ("Lesser Ward Rune", 24.84), ("Rune of Renown", 23.68)],
            new(), true);
        if (runePanel.Priced != 2 || runePanel.Text.Contains("★ BEST") || !runePanel.Text.StartsWith("1× Lesser Ward Rune") ||
            !runePanel.Text.Contains("check quantity"))
            throw new InvalidOperationException("Uncertain rune quantity must not win a stack comparison.");
        (string Name, double Rate)[] thanes = [
            ("Thane Girt's Rune of Wildness", 1.094), ("Thane Grannell's Rune of Mastery", 5.72),
            ("Thane Leld's Rune of Spring", 2.645), ("Thane Myrk's Rune of Summer", 2)];
        var named = ExileWorth.Windows.Runeshapes.Rank(
            ["#visible=4", "1x Thane Girt's Rune of Wildness", "1x Thane Grannell's Rune of Masiery",
             "1x Thane Leld's Rune of Spring", "1x Thane Myrk's Rune of Summer"], thanes, new(), true);
        if (named.Priced != 4 || !named.Text.StartsWith("★ BEST SEEN   1× Thane Grannell's Rune of Mastery") ||
            !named.Text.Contains("verify")) throw new Exception("Verify named runes against their complete owner.");
        var missing = ExileWorth.Windows.Runeshapes.Rank(
            ["?x Thane Grannell's Rune of Mastery", "1x Thane Leld's Rune of Spring"], thanes, new(), true);
        if (missing.Text.Contains("BEST") || missing.Priced != 1 || !missing.Partial || missing.Url != null)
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
        if (initialRank.Priced != 8 || initialRank.Detected != 9 || initialRank.Text.Contains("BEST"))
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
            !allPrices.Text.StartsWith("★ BEST   1× Reward 17"))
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
        if (loading.Partial || loading.Text != "Checking reward prices…")
            throw new InvalidOperationException("Pending rates must not display an empty result.");
        var inProgress = ExileWorth.Windows.Runeshapes.Rank(
            ["#visible=3", "1x Adept Rune", "Support: Healing Runes"], [("Adept Rune", 3)], new(), false);
        if (!inProgress.Text.Contains("3 ex total") || !inProgress.Text.Contains("Checking") ||
            inProgress.Text.Contains("BEST") || inProgress.Text.Contains("unread"))
            throw new InvalidOperationException("Show confirmed prices while gem checks are pending.");
        var coverage = ExileWorth.Windows.Runeshapes.Rank(
            ["#visible=4", "1x Resolve Rune", "Support: Healing Runes", "1x Greater Resolv"],
            [("Resolve Rune", 2), ("Greater Resolve Rune", 100)], new(), true);
        if (coverage.Detected != 4 || coverage.Priced != 1 || !coverage.Partial ||
            !coverage.Text.Contains("2 unread") || !coverage.Text.Contains("Unavailable"))
            throw new InvalidOperationException("Incomplete scans should separate unread rows from missing prices.");
        string[] photographed = ["#visible=9", "1x Olroth's Saga", "1x Vorana's Saga", "1x Uhtred's Saga",
            "1x Medved Saga", "3x Artificer", "3x Artificer's Orb", "1x Greater Robust Rene", "?x Greater Robust Rune",
            "?x Greater Resolve Rune", "1x Greater Adept Rune"];
        var offline = ExileWorth.Windows.Runeshapes.Rank(photographed, [], new(), true);
        if (!offline.Partial || offline.Priced != 0 || !offline.Text.Contains("Exchange prices unavailable")
            || !offline.Text.Contains("olroth's saga") || offline.Text.Contains("BEST"))
            throw new Exception("Missing exchange prices must retain readable labels without guessing values.");
        var recovered = ExileWorth.Windows.Runeshapes.Rank(photographed,
            [("Olroth's Saga", 31), ("Vorana's Saga", 23), ("Uhtred's Saga", 52), ("Medved's Saga", 16),
             ("Artificer's Shard", 5), ("Artificer's Orb", 1.3), ("Greater Robust Rune", 4), ("Greater Resolve Rune", 60), ("Greater Adept Rune", 3)],
            new(), true);
        if (recovered.Text.Contains("Shard") || recovered.Priced != 7 || recovered.Detected != 9 || recovered.Text.Contains("★ BEST") || !recovered.Text.StartsWith("1× Uhtred's Saga")
            || !recovered.Text.Contains("check quantity") || !recovered.Text.Contains("1 unread"))
            throw new Exception("Saga and Greater Rune recovery must preserve quantities and gaps.");
        var repaired = ExileWorth.Windows.Runeshapes.Rank(
            ["1x Rune of the Hun", "3x Regal Or", "1x Rune of Accumulaiion"],
            [("Rune of the Hunt", 1), ("Regal Orb", 2), ("Rune of Accumulation", 3)], new(), true);
        if (!repaired.Partial || repaired.Priced != 3 || !repaired.Text.Contains("6 ex total (verify)"))
            throw new Exception("Clipped offer recovery failed.");
        var ambiguous = ExileWorth.Windows.Runeshapes.Rank(
            ["#visible=2", "3x Regal Or", "1x Rune of Accumulaiion"],
            [("Regal Orb", 2), ("Regal Orb Shard", 1), ("Rune of Accumulation", 3), ("Rune of Accumulasion", 4)], new(), true);
        if (ambiguous.Priced != 0) throw new Exception("Ambiguous rewards cannot be ranked.");
        var sagaPanel = ExileWorth.Windows.Runeshapes.Rank(
            ["1x Clroth's Saga", "1x Uhtrd's Saga", "1x Vorana's Saga", "1x Medved's", "?x Olroth's Saga", "3x Artifice"],
            [("Olroth's Saga", 25), ("Uhtred's Saga", 39), ("Vorana's Saga", 18), ("Medved's Saga", 15), ("Artificer's Orb", 99)],
            new(), true);
        if (!sagaPanel.Partial || sagaPanel.Priced != 3 || !sagaPanel.Text.StartsWith("★ BEST SEEN   1× Uhtred's Saga")
            || !sagaPanel.Text.Contains("Possible Medved's Saga") || sagaPanel.Text.Contains("Artificer's Orb"))
            throw new InvalidOperationException("Saga scan correction or ambiguity handling failed.");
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
                // The Trades run also offers a newer version, so the in-game update bar is checked.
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
                    Assert(!Directory.EnumerateFiles(folder, "*.resources.dll", SearchOption.AllDirectories).Any(),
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
                    await Until(() => FindButton(desktop, "Update now") is not null, "update offered on launch");
                    Foreground(game.Handle);
                    await Until(() => GetForegroundWindow() == game.Handle, "game focus");
                    // The whisper already in the log is old: it must not open anything.
                    await Task.Delay(2500);
                    Assert(FindAppWindow(app.Id, desktop) == 0, "An old whisper in the log opened the overlay.");
                    nint launcher = FindAppWindow(app.Id, desktop, launcher: true);
                    Assert(launcher != 0 && IsTopmost(launcher), "Missing Trades launcher before the first whisper.");
                    Assert(FindButton(launcher, "Open Trades") is not null, "Missing Open Trades button.");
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
                        FindButton(overlay, "Go to hideout") is not null, "launcher opens Trades");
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
                    var closeBounds = FindButton(overlay, "Hide overlay")?.Current.BoundingRectangle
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
                    await Until(() => FindButton(overlay, "Trades") is not null, "Trades tab");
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
                    // Players see a waiting update in the game, not only in the main window.
                    Assert(FindButton(overlay, "Update now") is not null, "The in-game panel does not offer the waiting update.");
                    Assert(AutomationElement.FromHandle(overlay).FindFirst(TreeScope.Descendants,
                        new PropertyCondition(AutomationElement.NameProperty, "ExileWorth 9.9.9 is ready, with fixes")) is not null,
                        "The in-game update bar does not name the new version.");
                    Console.WriteLine("PASS: The in-game panel shows the waiting update with Update now.");
                    // One whisper: a short strip of buttons (plus the update bar), not a 430-pixel panel over the game.
                    int Px(int points) => (int)Math.Round(points * GetDpiForWindow(overlay) / 96.0);
                    Assert(GetWindowRect(overlay, out var popup) && popup.Bottom - popup.Top < Px(258),
                        $"The Trades popup is {popup.Bottom - popup.Top}px tall for one whisper; it should fit its rows.");
                    // Done on the last open request puts the popup away.
                    var row = new WindowPoint { X = Px(8), Y = Px(66) + Px(30) + Px(30) + Px(4) };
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
                    var tradeBounds = FindButton(overlay, "Trades")!.Current.BoundingRectangle;
                    Click(new Point((int)(tradeBounds.Left + tradeBounds.Width / 2), (int)(tradeBounds.Top + tradeBounds.Height / 2)));
                    await Until(() => FindButton(overlay, "Go to hideout") is not null, "Trades after a price check");
                    AssertAnchored();
                    Console.WriteLine("PASS: Price shortcut uses the inventory and Trades returns to the logo.");
                    InvokeButton(overlay, "Hide overlay");
                    await Until(() => !IsWindowVisible(overlay), "close button hides the Trades panel");
                    // Once closed it is an ordinary overlay again: it stays hidden.
                    await Task.Delay(1500);
                    Assert(!IsWindowVisible(overlay), "The closed Trades panel came back by itself.");
                    Console.WriteLine("PASS: A buy whisper opened the Trades panel, which stayed through game clicks and Escape until closed.");
                    return;
                }

                if (!exchangeCapture && !sellersCapture) {
                await Until(() => FindButton(desktop, "+ Add item")?.Current.IsEnabled == true, "Home watchlist");
                await Until(() => FindButton(desktop, "Choose artwork ▾") != null, "Home artwork picker");
                InvokeButton(desktop, "Compact ▴");
                await Until(() => FindButton(desktop, "Expand ▾") != null, "compact Home banner");
                InvokeButton(desktop, "Expand ▾");
                InvokeButton(desktop, "PoE 2");
                await Until(() => FindButton(desktop, "Conquerors of Wraeclast ▾") != null &&
                    FindButton(desktop, "Choose artwork ▾") != null, "PoE 2 Home league and artwork");
                InvokeButton(desktop, "Price Check");
                await Until(() => FindButton(desktop, "Sellers: Instant Buyout") != null, "Home to PoE 2 Price Check");
                InvokeButton(desktop, "Path of Exile 1");
                await Until(() => FindButton(desktop, "Trade league")?.Current.IsEnabled == true &&
                    FindButton(desktop, "Sellers: Instant Buyout and In Person") != null, "Price Check switch");
                InvokeButton(desktop, "Settings");
                await Until(() => FindButton(desktop, "Covens") != null, "Price Check to PoE 1 Settings");
                InvokeButton(desktop, "Path of Exile 2");
                await Until(() => FindButton(desktop, "Conquerors of Wraeclast") != null, "PoE 2 Settings league");
                InvokeButton(desktop, "Trades");
                await Until(() => HasLabel(desktop, "Trades · Path of Exile 2 · Conquerors of Wraeclast"), "Settings to Trades");
                InvokeButton(desktop, "Home");
                await Until(() => FindButton(desktop, "Conquerors of Wraeclast ▾") != null, "Settings to Home");
                await VerifyForegroundSwitches(desktop, args[0]);
                InvokeButton(desktop, "Currency");
                await Until(() => HasLabel(desktop, "Currency · Path of Exile 1"), "automatic switch to Currency");
                InvokeButton(desktop, "Home");
                await Until(() => FindButton(desktop, "Covens ▾") != null, "PoE 1 Home league");
                Console.WriteLine("PASS: Home opens with a watchlist and follows both games.");
                InvokeButton(desktop, "Settings");
                InvokeButton(desktop, "+ Add reply");
                await Until(() => FindButton(desktop, "Remove reply 4") is not null, "added reply in Settings");
                InvokeButton(desktop, "Remove reply 1");
                await Until(() => FindButton(desktop, "Remove reply 4") is null, "removed reply in Settings");
                InvokeButton(desktop, "Price Check");
                }

                if (exchangeCapture || sellersCapture) InvokeButton(desktop, "Price Check");

                await HideDesktopToTray(desktop, "hide to tray");
                Foreground(game.Handle);
                await Until(() => GetForegroundWindow() == game.Handle, "game focus");
                await Task.Delay(750);
                SendChord(Keys.E);
                await Until(() => (overlay = FindAppWindow(app.Id, desktop)) != 0 && IsTopmost(overlay),
                    "visible compact overlay");
                await Until(() => copies >= 1, "game copy chord");
                Assert(!IsWindowVisible(desktop), "Game shortcut showed the desktop window.");
                Assert(GetWindowRect(overlay, out var bounds) && bounds.Bottom - bounds.Top <= 440,
                    "Game overlay was not compact.");
                Assert(copies == 1, "Expected exactly one copy.");
                Assert(GetForegroundWindow() == game.Handle, "Overlay stole game focus.");
                Assert(Clipboard.GetText() == item, "Clipboard did not contain the captured item.");
                if (exchangeCapture)
                    await Until(() => FindButton(overlay, "Exchange site") is not null, "exchange quote in overlay");

                if (sellersCapture)
                {
                    await Until(() => FindButton(overlay, "Trade site")?.Current.IsEnabled == true, $"{sellersGame} result");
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

                // Only clicking a numeric input may activate the panel. Actual typing
                // must reach that input, and Enter must return focus to the game.
                var minimum = AutomationElement.FromHandle(overlay).FindFirst(TreeScope.Descendants,
                    new PropertyCondition(AutomationElement.NameProperty, "Minimum +80 to maximum Life"))
                    ?? throw new InvalidOperationException("Missing modifier minimum input.");
                var inputBounds = minimum.Current.BoundingRectangle;
                Click(new Point((int)(inputBounds.Left + inputBounds.Width / 2), (int)(inputBounds.Top + inputBounds.Height / 2)));
                await Until(() => GetForegroundWindow() == overlay, "input editing focus");
                SendKey(Keys.LControlKey, 0); SendKey(Keys.A, 0); SendKey(Keys.A, 2); SendKey(Keys.LControlKey, 2);
                SendKey(Keys.D7, 0); SendKey(Keys.D7, 2); SendKey(Keys.D2, 0); SendKey(Keys.D2, 2);
                await Until(() => ((ValuePattern)minimum.GetCurrentPattern(ValuePattern.Pattern)).Current.Value == "72", "typed minimum value");
                SendKey(Keys.Enter, 0); SendKey(Keys.Enter, 2);
                await Until(() => GetForegroundWindow() == game.Handle, "game focus after editing");
                InvokeButton(overlay, "Search");
                await Until(() => File.Exists(verifiedFilters), "edited minimum sent to trade worker");
                await Task.Delay(250);
                Assert(GetForegroundWindow() == game.Handle, "Search took focus from the game.");
                Console.WriteLine("PASS: Numeric editing and minimum search request.");

                int clicksBeforeDismissal = gameClicks;
                Click(GameBackground(game.Handle));
                await Until(() => !IsWindowVisible(overlay), "overlay dismissed by game click");
                await Until(() => gameClicks > clicksBeforeDismissal, "outside click delivered to game");
                Assert(GetForegroundWindow() == game.Handle, "Outside click changed game focus.");

                // The fixture worker answers this second lookup late. Dismiss the panel
                // while it is pending; the answer must not bring the panel back.
                await Task.Delay(400);
                SendChord(Keys.E);
                await Until(() => copies >= 2, "second game copy chord");
                await Until(() => IsWindowVisible(overlay), "overlay for the pending lookup");
                Click(GameBackground(game.Handle));
                await Until(() => !IsWindowVisible(overlay), "overlay dismissed during a pending lookup");
                await Task.Delay(3500); // Longer than the fixture's delayed answer.
                Assert(!IsWindowVisible(overlay), "A pending lookup reopened the dismissed overlay.");
                Assert(GetForegroundWindow() == game.Handle, "The pending lookup took game focus.");

                SendChord(Keys.E);
                await Until(() => copies >= 3 && IsWindowVisible(overlay), "price overlay before opening Trades");
                var tab = FindButton(overlay, "Trades") ?? throw new InvalidOperationException("Missing Trades tab.");
                var tabBounds = tab.Current.BoundingRectangle;
                Click(new Point((int)(tabBounds.Left + tabBounds.Width / 2), (int)(tabBounds.Top + tabBounds.Height / 2)));
                await Until(() => File.Exists(verifiedReplies), "edited replies reaching the overlay trade worker");
                await Task.Delay(350);
                Assert(GetForegroundWindow() == game.Handle, "Trades took focus from the game.");
                int Scale(int points) => (int)Math.Round(points * GetDpiForWindow(overlay) / 96.0);
                var list = new WindowPoint { X = Scale(8), Y = Scale(66) + Scale(30) + Scale(4) };
                Assert(ClientToScreen(overlay, ref list), "Could not find the Trades list on screen.");
                int chip = Math.Min(Scale(72), (Scale(430) - Scale(12) - Scale(8) - 2 * Scale(10) - 5 * Scale(4)) / 6);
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
                    FindButton(overlay, "Trade API cooldown")?.Current.IsEnabled == false, "trade cooldown");
                Click(GameBackground(game.Handle));
                await Until(() => !IsWindowVisible(overlay), "dismiss cooldown");
                SendChord(Keys.E);
                await Until(() => IsWindowVisible(overlay) &&
                    FindButton(overlay, "Trade API cooldown")?.Current.IsEnabled == false, "reopen countdown");
                Assert(GetForegroundWindow() == game.Handle, "Cooldown panel stole focus.");
                await Until(() => FindButton(overlay, "Search")?.Current.IsEnabled == true &&
                    FindButton(overlay, "Trade site")?.Current.IsEnabled == true, "automatic retry after cooldown");
                Assert(copies == 4, "Reopening the countdown copied a new item.");
                SendChord(Keys.E);
                await Until(() => copies == 5 && IsWindowVisible(overlay) && FindButton(overlay, "Trade site")?.Current.IsEnabled == true,
                    "normal lookup after cooldown");
                Console.WriteLine("PASS: shortcut showed cooldown and recovered without an extra copy.");
                Console.WriteLine("PASS: compact overlay kept game focus and hid after switching away.");
                var switchBounds = FindButton(overlay, "Path of Exile 2")!.Current.BoundingRectangle;
                Click(new Point((int)(switchBounds.Left + switchBounds.Width / 2),
                    (int)(switchBounds.Top + switchBounds.Height / 2)));
                await Until(() => IsWindowVisible(overlay) && FindButton(overlay, "Sellers: Instant Buyout") != null,
                    "visible PoE 2 overlay after clicking its selector");
                await Until(() => FindButton(overlay, "Path of Exile 2")?.Current.IsEnabled == true,
                    "PoE 2 league loaded");
                Assert(FindButton(overlay, "Trade site")?.Current.IsEnabled == false &&
                    FindButton(overlay, "Search")?.Current.IsEnabled == false, "Previous game's item still active.");
                Assert(GetForegroundWindow() == game.Handle, "Game switch stole focus.");
                InvokeButton(overlay, "Hide overlay");
                Foreground(desktop);
                await Until(() => FindButton(desktop, "Sellers: Instant Buyout") != null, "overlay to desktop Price Check");
                InvokeButton(desktop, "Home");
                await Until(() => FindButton(desktop, "Conquerors of Wraeclast ▾") != null, "overlay to Home");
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

    /// <summary>Starts a packaged build, hovers the second sidebar row, and captures the window.</summary>
    /// <summary>
    /// With a newer release offered, the banner appears across the open page
    /// after the first check, names the version, and Later dismisses it.
    /// </summary>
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
            // The first check runs a few seconds after launch.
            for (int i = 0; i < 60 && FindButton(desktop, "Update now") is null; i++) await Task.Delay(500);
            Assert(FindButton(desktop, "Update now") is not null, "The update banner did not appear.");
            Assert(FindButton(desktop, "What's new ↗") is not null, "The banner has no What's new link.");
            var title = AutomationElement.FromHandle(desktop).FindFirst(TreeScope.Descendants,
                new PropertyCondition(AutomationElement.NameProperty, "ExileWorth 9.9.9 is available"));
            Assert(title is not null, "The banner does not name the new version.");
            await Task.Delay(500);
            CaptureOverlay(desktop, path);
            Console.WriteLine($"PASS: update banner shown on launch; captured to {path}.");
            foreach (var page in new[] { "Home", "Price Check" })
            {
                InvokeButton(desktop, page);
                await Until(() => FindButton(desktop, "Update now") is not null &&
                    HasLabel(desktop, "ExileWorth 9.9.9 is available"), $"banner on {page}");
            }
            InvokeButton(desktop, "Later");
            await Until(() => FindButton(desktop, "Update now") is null, "banner hidden after Later");
            Console.WriteLine("PASS: Later hid the update banner.");
            InvokeButton(desktop, "Settings");
            await Until(() => FindButton(desktop, "Update to 9.9.9") is not null, "Settings update action");
            InvokeButton(desktop, "Check now");
            await Until(() => FindButton(desktop, "Update now") is not null, "manual check restores dismissed offer");
            Console.WriteLine("PASS: Update offered on Home, Price Check and after Check now in Settings.");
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
                    await Until(() => FindButton(desktop, "Conquerors of Wraeclast ▾") != null, "PoE 2 Home");
                    // InvokePattern blocks until a modal dialog closes. Click as a user would.
                    var add = FindButton(desktop, "+ Add item")!.Current.BoundingRectangle;
                    Click(new Point((int)(add.Left + add.Width / 2), (int)(add.Top + add.Height / 2)));
                    nint dialog = 0;
                    await Until(() => (dialog = FindAppWindow(app.Id, desktop)) != 0 &&
                        FindButton(dialog, "Check price") != null, "Watchlist editor");
                    var input = AutomationElement.FromHandle(dialog).FindFirst(TreeScope.Descendants,
                        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit));
                    ((ValuePattern)input.GetCurrentPattern(ValuePattern.Pattern)).SetValue(
                        "https://pathofexile2.com/trade/search/poe2/Conquerors%20of%20Wraeclast/H4sIFixture");
                    InvokeButton(dialog, "Check price");
                    await Until(() => FindButton(dialog, "Save") != null, "watch price preview");
                    InvokeButton(dialog, "Save");
                    await Until(() => FindButton(desktop, "Edit") != null, "watchlist row");
                    InvokeButton(desktop, "Sellers: Both");
                    await Task.Delay(300);
                    SendKey(Keys.Down, 0); SendKey(Keys.Down, 2);
                    SendKey(Keys.Enter, 0); SendKey(Keys.Enter, 2);
                    await Until(() => FindButton(desktop, "Sellers: Instant") != null, "watchlist seller dropdown");
                    await Until(() => AutomationElement.FromHandle(desktop).FindFirst(TreeScope.Descendants,
                        new PropertyCondition(AutomationElement.NameProperty, "155 divine")) != null, "Instant watchlist price");
                    await Task.Delay(400);
                    CaptureOverlay(desktop, Path.Combine(Path.GetDirectoryName(path)!, "watchlist.png"));
                    InvokeButton(desktop, "PoE 1");
                    await Until(() => FindButton(desktop, "Covens ▾") != null &&
                        FindButton(desktop, "Edit") == null, "separate PoE 1 watchlist");
                }
                InvokeButton(desktop, "Currency");
                await Task.Delay(3000);
                CaptureOverlay(desktop, pages[0]);
                Console.WriteLine($"Captured the Currency page to {pages[0]}.");
            }
            if (pages.Length > 1)
            {
                // Locate the table after layout: the startup banner can move
                // it down, so fixed window coordinates can hit a sort header.
                var table = AutomationElement.FromHandle(desktop).FindFirst(TreeScope.Descendants,
                    new PropertyCondition(AutomationElement.NameProperty, "Currency market"))
                    ?? throw new InvalidOperationException("Missing Currency market table.");
                var bounds = table.Current.BoundingRectangle;
                Click(new Point((int)bounds.Left + 120, (int)bounds.Top + 60));
                await Until(() => FindButton(desktop, "←  All items") is not null, "Currency item detail page");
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
        // Startup and second-instance restore can still be finishing when the
        // window first becomes visible. Retry only while setting up the fixture.
        for (int attempt = 0; attempt < 4 && IsWindowVisible(desktop); attempt++)
        {
            PostMessageW(desktop, 0x0112, 0xF060, 0);
            for (int wait = 0; wait < 20 && IsWindowVisible(desktop); wait++) await Task.Delay(100);
        }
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
            string league = version == 1 ? "Covens" : "Conquerors of Wraeclast";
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
                    PostMessageW(desktop, 0x0112, 0xF060, 0);
                    await Until(() => !IsWindowVisible(desktop), "hide to tray during PoE 2");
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
        var trades = BoundsOf("Trades");
        var first = BoundsOf("Path of Exile 1");
        var second = BoundsOf("Path of Exile 2");
        var close = BoundsOf("Hide overlay");
        var league = BoundsOf("Trade league");
        double scale = GetDpiForWindow(overlay) / 96.0;
        Assert(first.Width >= 40 * scale && second.Width >= 40 * scale &&
            trades.Right <= first.Left && first.Right <= second.Left && second.Right <= close.Left,
            "The overlay game selectors are clipped or overlap another control.");
        Assert(league.Top >= Math.Max(first.Bottom, second.Bottom) &&
            (game != "poe2" || league.Width >= 140 * scale),
            "The league dropdown must have its own row and fit Conquerors of Wraeclast.");
    }

    /// <summary>The sellers chip is named for its choice, e.g. "Sellers: Instant Buyout".</summary>
    private static void InvokeSellers(nint window)
    {
        var button = AutomationElement.FromHandle(window).FindAll(TreeScope.Descendants,
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button))
            .Cast<AutomationElement>()
            .FirstOrDefault(element => element.Current.Name.StartsWith("Sellers", StringComparison.Ordinal))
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
            if ((title.ToString() == "ExileWorth Trades Launcher") != launcher) return true;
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

    private static void VerifyShortcutDefaults()
    {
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
