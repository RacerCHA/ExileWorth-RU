using ExileWorth.Windows;
using System.Drawing.Imaging;

// Run only on a disposable Windows CI runner. Render our own controls to
// bitmaps with synthetic data. No game, clipboard, or desktop capture.
internal static class FormsCheck
{
    static IEnumerable<Control> Children(Control parent)
    {
        foreach (Control c in parent.Controls)
        {
            yield return c;
            foreach (var child in Children(c)) yield return child;
        }
    }

    private static void Render(Control control, string name)
    {
        Console.WriteLine("Rendering " + name);
        control.PerformLayout();
        using var buffer = new Bitmap(control.Width, control.Height);
        control.DrawToBitmap(buffer, control.ClientRectangle);
        buffer.Save(Path.Combine("dist", name + ".png"), ImageFormat.Png);
    }

    [STAThread]
    public static void Main()
    {
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        using var timeout = new System.Threading.Timer(_ => {
            Console.Error.WriteLine("Windows form tests timed out.");
            Environment.Exit(1);
        }, null, TimeSpan.FromSeconds(100), Timeout.InfiniteTimeSpan);
        Application.SetHighDpiMode(HighDpiMode.SystemAware);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        InventoryVisionChecks.Run();
        ThemeChecks.Verify();
        UpdateChecks.Verify();
        Directory.CreateDirectory("dist");
        var state = DesktopPreferences.Default with { Options = new PriceOptions(Tier:3, TierSide:"suffix") };
        using var pages = new DesktopPages(state, prefs => state = prefs, () => "Standard",
            _ => Task.CompletedTask, () => state, _ => Task.CompletedTask, _ => Task.CompletedTask);
        using var form = new Form { ClientSize = new Size(920, 820), ShowInTaskbar = false };
        form.Controls.Add(pages.Settings);
        pages.Settings.Dock = DockStyle.Fill;
        form.Show();
        IconChecks.Verify();
        var controls = Children(pages.Settings).ToArray();
        foreach (string key in new[] { "Редкие", "Порог тира", "Какие свойства", "Проверять цену сразу на GGG", "Желаемое свойство", "Бюджет на расчёт" })
            if (!controls.Any(c => c.AccessibleName == key && c.Visible && c.Width > 20))
                throw new Exception("Unavailable setting: " + key);
        var auto = controls.OfType<Toggle>().Single(c=>c.AccessibleName=="Проверять цену сразу на GGG");
        if (!auto.Checked) throw new Exception("GGG search should be on by default");
        auto.Checked = false;
        if (state.Options?.AutoCompare != false) throw new Exception("Cannot turn off GGG search");
        auto.Checked = true;
        if (state.Options?.AutoCompare != true) throw new Exception("Cannot restore GGG search");
        var useAll = controls.OfType<Button>().Single(c=>c.AccessibleName=="Все свойства для всех редкостей");
        useAll.PerformClick();
        if (state.Options is not { Rare:"all", Magic:"all", Unique:"all", Normal:"all" })
            throw new Exception("Price preset button did not update all rarities.");
        Render(pages.Settings, "settings");
        var scroller = controls.OfType<Panel>().First(c=>c.AutoScroll && c.Contains(useAll));
        scroller.AutoScrollPosition = new Point(0, Math.Max(0, useAll.PointToScreen(Point.Empty).Y - scroller.PointToScreen(Point.Empty).Y - 122));
        scroller.AutoScrollPosition = new Point(0, Math.Max(0, -scroller.AutoScrollPosition.Y + auto.PointToScreen(Point.Empty).Y - scroller.PointToScreen(Point.Empty).Y - 92));
        Render(pages.Settings, "price-settings");
        var best = controls.OfType<Button>().Single(c=>c.AccessibleName=="От T1 до порога для всех редкостей");
        best.PerformClick();
        if (state.Options is not { Rare:"atMost", Magic:"atMost", TierSide:"suffix", Tier:3 } tierOptions ||
            !controls.Single(c=>c.AccessibleName=="Порог тира").Enabled)
            throw new Exception("Tier setting not applied.");
        Render(pages.Settings, "tier-settings");
        var update = controls.OfType<Button>().Single(c=>c.Text=="Обновить с GitHub");
        if (!update.Enabled || !controls.OfType<Toggle>().Any(c=>c.AccessibleName=="Автообновление с GitHub" && c.Checked))
            throw new Exception("Unavailable GitHub update controls.");
        scroller.AutoScrollPosition = new Point(0, Math.Max(0, -scroller.AutoScrollPosition.Y + update.PointToScreen(Point.Empty).Y - scroller.PointToScreen(Point.Empty).Y - 134));
        Render(pages.Settings, "github-settings");
        useAll.PerformClick();
        form.Hide();

        using var overlay = new GamePriceOverlay((_,_,_)=>{}, (_,_)=>{}, ()=>state, (_,_,_)=>{}, _=>{}, _=>{});
        overlay.ClientSize = new Size(520, 860);
        overlay.ShowGame("poe2");
        var sampleRates = new RateSnapshot("Conquerors of Wraeclast", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), 310, 10, 31);
        overlay.UpdateRates(sampleRates);
        using (var side = new RateStrip(true) {Width=174})
        {
            side.ShowRates(sampleRates);
            Render(side,"currency-rates");
        }
        overlay.SetLeagues([new League("Conquerors of Wraeclast","Conquerors of Wraeclast")],"Conquerors of Wraeclast");
        overlay.Show();
        var listings = Enumerable.Range(1,10).Select(i=>new Listing(i,"exalted","Fixture "+i,82,"online")).ToArray();
        // Verify the actual Windows JSON contract and the bundled worker with no
        // live trade traffic, then render the same filters a user sees on a 429.
        const string copy = "Класс предмета: Кольца\nРедкость: Редкий\nГнев ветра\nКольцо с аметистом\n--------\nУровень предмета: 82\n--------\n+82 к максимуму здоровья\n+31% к сопротивлению огню\n+23% к сопротивлению молнии\n+20% к сопротивлению холоду\n+20 к максимуму маны";
        using var archive = System.IO.Compression.ZipFile.OpenRead("dist/CHApoe-Overlay-Windows-x64.zip");
        foreach (var name in new[] { "node.exe", "worker.cjs" })
        {
            using var input = archive.Entries.Single(e=>e.Name == name).Open();
            using var output = File.Create(Path.Combine(AppContext.BaseDirectory, name));
            input.CopyTo(output);
        }
        using (var bulkWorker = new Worker()) BulkChecks.Verify(bulkWorker, Render, overlay);
        using var worker = new Worker();
        var preview = Task.Run(() => worker.SendAsync<ItemPreview>(
            new { action = "preview", game = "poe2", text = copy, options = state.Options })).GetAwaiter().GetResult();
        var rows = preview.Filters.Where(f=>f.Key.Contains(":explicit.")).ToArray();
        if (!preview.Equipment || rows.Length != 5 || rows.Any(f=>!f.Enabled))
            throw new Exception("Missing equipment or automatic checkmarks.");
        var price = new PriceView(preview.ItemName, "Пример для проверки интерфейса", listings, preview.Filters,
            new TypicalPrice(5,"exalted",5,"exalted"),10,null,false,true,null,Game:"poe2", IconName:preview.IconName);
        overlay.Present(price, "");
        Render(overlay, "price");
        if (preview.Estimate?.Score is null || preview.Estimate.Low is not > 0 || preview.WaitForSearch(null) || !preview.WaitForSearch(new(AutoCompare:false))) throw new Exception("No quick gear preview");
        var quick = price with { Listings = [], Total = 0, Typical = null, Estimate = preview.Estimate, AwaitingSearch = true };
        overlay.Present(quick, "«Поиск» уточнит цену по текущим предложениям.");
        Render(overlay, "quick-gear");
        var observed = new QuickEstimate("listings", "Объявления за 24 ч · близких вещей 8", "сопротивления, здоровье, мана",
            "medium", 20, 32, Score: preview.Estimate.Score, Sample: 8, DivineRate: 310, ChaosRate: 11);
        if (observed.Facts().Length != 2 || !observed.Amount.Contains("20–32")) throw new Exception("Missing range");
        overlay.Present(quick with { Estimate = observed }, "«Поиск» уточнит цену по текущим предложениям.");
        Render(overlay, "quick-listings");
        var bow = Task.Run(() => worker.SendAsync<ItemPreview>(new { action = "preview", game = "poe2",
            text = "Item Class: Bows\nRarity: Rare\nDoom Arc\nCrude Bow\n--------\nItem Level: 82\n--------\n+4 to Level of all Projectile Skills\n15% increased Attack Speed\n120% increased Physical Damage" })).GetAwaiter().GetResult();
        overlay.Present(quick with { Title = bow.ItemName, IconName = bow.IconName, Filters = bow.Filters, Estimate = bow.Estimate }, "«Поиск» уточнит цену по текущим предложениям.");
        Render(overlay, "quick-build");
        if (bow.Estimate is not { Score: > 0, Factors: { Length: > 0 } factors } ||
            factors.Sum(f => f.Points) != bow.Estimate.Score)
            throw new Exception("Inconsistent build score breakdown.");
        overlay.Present(price with { Title = bow.ItemName, IconName = bow.IconName, Filters = bow.Filters, Estimate = bow.Estimate }, "");
        var liveRows = Children(overlay).OfType<ListingView>().Single(c => c.Visible);
        AssessmentChecks.Verify(overlay, liveRows, bow.Estimate, listings, Render);
        var amulet = Task.Run(() => worker.SendAsync<ItemPreview>(new { action = "preview", game = "poe2",
            text = "Item Class: Amulets\nRarity: Magic\nGold Amulet of Combat\n--------\nItem Level: 82\n--------\n+3 to Level of all Melee Skills" })).GetAwaiter().GetResult();
        if (amulet.Cells is not [1,1] || amulet.CanSalvage || amulet.Estimate is null) throw new Exception("Magic crafting base lacks protection.");
        var belt = Task.Run(() => worker.SendAsync<ItemPreview>(new { action = "preview", game = "poe2",
            text = "Item Class: Belts\nRarity: Rare\nHeavy Duty\nHeavy Belt\n--------\nItem Level: 82\n--------\n+32 to Strength\n+22% to Chaos Resistance\n+240 to Armour" })).GetAwaiter().GetResult();
        if (belt.CanSalvage || belt.Estimate is null) throw new Exception("Uncertain belt estimate was marked for salvage.");
        InventoryChecks.Verify(overlay, preview, bow, Render);
        if (!overlay.ItemTabVisible) throw new Exception("Open price tab is not eligible for a repeat press.");
        overlay.TogglePrice(0, false);
        if (overlay.Visible || overlay.ItemTabVisible) throw new Exception("Repeat price action did not hide the overlay.");
        overlay.Show();
        const string rewards = "★ ЛУЧШЕЕ   1× Perfect Chaos Orb  ·  80 ex всего\n3× Greater Resolve Rune  ·  21 ex всего";
        overlay.Present(price with { Title = "Комбинации рун", IconName = null, Rewards = rewards, Typical = null, Filters = [], Listings = [] }, "");
        string ranking = Children(overlay).OfType<RichTextBox>().Single(c=>c.Visible).Text;
        if (overlay.ItemTabVisible || !ranking.Contains("Совершенная сфера хаоса") ||
            !ranking.Contains("Большая руна решительности") || !ranking.Contains("80 возв. всего"))
            throw new Exception("Reward comparison lost its language, item tier or hotkey scope.");
        Render(overlay, "rewards");
        var stack = Task.Run(() => worker.SendAsync<ItemPreview>(new { action = "preview", game = "poe2",
            text = "Класс предмета: Валюта\nРедкость: Валюта\nБожественная сфера\n--------\nРазмер стопки: 2/10" })).GetAwaiter().GetResult();
        if (stack.Equipment || !stack.ExchangeOnly || !stack.WaitForSearch(null) || !stack.WaitForSearch(new(AutoCompare:false)) || stack.WaitForSearch(null, "poe1")) throw new Exception("Wrong default exchange search mode");
        // CI can run after the built-in hourly snapshot expires.
        var quote = stack.Estimate?.Basis == "exchange" ? stack.Estimate :
            new QuickEstimate("exchange", "Биржа GGG · тест", "Цена по объёму сделок", "high", 620, 620, 310, Quantity: 2, Sample: 1200, DivineRate: 310, ChaosRate: 11);
        if (quote.Quantity != 2 || Math.Abs((quote.Low ?? 0) - 2 * (quote.Unit ?? -1)) > 0.01) throw new Exception("Bad stack price");
        overlay.Present(quick with { Title = stack.ItemName, IconName = stack.IconName, Filters = [], Estimate = quote, Equipment = false, Snapshot = true, AwaitingSearch = true }, "Снимок биржи · «Поиск» проверит предложения вручную.");
        Render(overlay, "quick-exchange");
        var paused = quote with { Bulk = [new("Купят TFT · 5", "1500 ex"), new("Продажа TFT · 10", "3300 ex")] };
        overlay.Present(quick with { Title = stack.ItemName, IconName = stack.IconName, Filters = [], Estimate = paused, Equipment = false, Snapshot = true, AwaitingSearch = true, CooldownSeconds = 120 }, "Снимок биржи · «Поиск» проверит предложения вручную.");
        if (Children(overlay).OfType<ListingView>().Single(l=>l.Visible).Preview != paused)
            throw new Exception("Cooldown hid the local estimate.");
        Render(overlay, "quick-bulk");
        const string uniqueText = "Класс предмета: Кольца\nРедкость: Уникальный\nВоровская мука\nКольцо с изумрудом\n--------\nУровень предмета: 82\n--------\n+18% к сопротивлению всем стихиям";
        var unique = Task.Run(() => worker.SendAsync<ItemPreview>(new { action = "preview", game = "poe2",
            text = uniqueText })).GetAwaiter().GetResult();
        if (unique.IconName != "Thief's Torment" || CurrencyText.IconUrl(unique.IconName)?.EndsWith("/ThiefsTorment.png") != true ||
            CurrencyText.IconUrl(unique.IconName) == CurrencyText.IconUrl("Emerald Ring"))
            throw new Exception("Unique art replaced by a base image.");
        Listing[] examples = [
            new(3, "exalted", "Продавец 1", 82, "online"),
            new(1, "chaos", "Продавец 2", 82, "online"),
            new(5, "regal", "Продавец 3", 82, "online"),
            new(2, "vaal", "Продавец 4", 82, "online"),
            new(1, "divine", "Продавец 5", 82, "online")
        ];
        overlay.Present(price with { Title = unique.ItemName, IconName = unique.IconName, Filters = unique.Filters,
            Estimate = unique.Estimate, Listings = examples, Total = examples.Length, Typical = new TypicalPrice(3,"exalted",3,"exalted") }, "");
        Render(overlay, "original-icons");
        const string detailed = "Класс предмета: Кольца\nРедкость: Редкий\nГнев ветра\nКольцо с аметистом\n--------\nУровень предмета: 82\n--------\n" +
            "{ Префикс «Здоровый» (Уровень: 2) — Здоровье }\n+82 к максимуму здоровья\n" +
            "{ Суффикс «Огня» (Уровень: 3) — Огонь }\n+31% к сопротивлению огню\n" +
            "{ Суффикс «Искры» (Уровень: 5) — Молния }\n+23% к сопротивлению молнии\n" +
            "{ Суффикс «Льда» (Уровень: 1) — Холод }\n+42% к сопротивлению холоду";
        ItemPreview Preview(PriceOptions options) => Task.Run(() => worker.SendAsync<ItemPreview>(
            new { action = "preview", game = "poe2", text = detailed, options })).GetAwaiter().GetResult();
        var tiered = Preview(tierOptions);
        var chosen = tiered.Filters.Where(f=>f.Enabled && f.Key.Contains(":explicit.")).ToArray();
        if (chosen.Length != 2 || !chosen.Any(f=>f.Label.StartsWith("T1 ")) || !chosen.Any(f=>f.Label.StartsWith("T3 ")) ||
            !tiered.WaitForSearch(tierOptions with { AutoCompare = false }) || tiered.WaitForSearch(tierOptions))
            throw new Exception("Expected exactly the T1 and T3 suffixes.");
        var none = Preview(tierOptions with {Tier = 1, TierSide = "prefix"});
        if (!none.TierEmpty || !none.WaitForSearch(tierOptions)) throw new Exception("Empty filters should pause search.");
        overlay.Present(price with { Filters = tiered.Filters, Meta = "Суффиксы · от T1 до T3" }, "Проверка выбора по тиру");
        var visible = Children(overlay).OfType<ModifierView>().Single().Selected;
        if (chosen.Any(f=>!visible.Contains(f.Key)) || tiered.Filters.Any(f=>!f.Enabled && visible.Contains(f.Key)))
            throw new Exception("Tier filter checkboxes differ from the actual query.");
        Render(overlay,"tiers");
        Button Find(string caption) => Children(overlay).OfType<Button>().Single(b=>b.Text == caption && b.Visible);
        overlay.Present(price with { Listings = [], Total = 0, Typical = null, CooldownSeconds = 580,
            Meta = "Торговля на паузе · 9:40", LimitExplanation = "Сайт торговли временно ограничил запросы." }, "");
        var modifiers = Children(overlay).OfType<ModifierView>().Single();
        if (Find("9:40").Enabled || !modifiers.Enabled || rows.Any(r=>!modifiers.Selected.Contains(r.Key)))
            throw new Exception("Local filters unavailable during cooldown");
        Render(overlay,"cooldown");
        overlay.Present(price,"");
        Find("Крафт").PerformClick();
        Render(overlay, "craft-start");
        var result = new CraftResult("risk", "Положительное среднее при редком успехе.", "Максимум здоровья ≥ 100 · префикс",
            0, 1, 0.0439, 0.0219, 1.65, 2.1, 5, 50, 2.84,
            [new("Сфера усиления",0.1,0.0219,"aug"),new("Сфера царей",1,0.0333,"regal"),new("Сфера возвышения",1,0.0439,"exalted")],
            [new("Сейчас",1,10,1,5),new("Редкий с целью",10,8,2,20),new("Волшебный с целью",199,7,160,240)],
            ["Тестовые данные для проверки интерфейса.", "Шанс не равен вероятности продажи."], ReasonCode:"risk");
        overlay.CraftRequested += () => overlay.PresentCraft(result);
        Find("Рассчитать").PerformClick();
        var report = Children(overlay).OfType<CraftReport>().Single();
        if (!report.Visible || report.AccessibleDescription != result.Describe() || report.Height < 400 || !Find("Пересчитать").Enabled)
            throw new Exception("Craft tab did not render");
        Render(overlay, "craft");
        CraftChecks.Verify(overlay, report, result, Render);
        CraftProjectionChecks.Verify(overlay, report, result, Render);
        if (result.Advice != CraftAdvice.Risk || (result with {Market=null}).Advice != CraftAdvice.NeedData)
            throw new Exception("Uncertain payoff treated as a sure win");
        var go = result with { Verdict="go", ReasonCode="profitable", Chance=.52, Expensive=.52,
            Estimate=4.2, Threshold=10, Expected=1, Maximum=1, Prefixes=2, Suffixes=3,
            Steps=[new("Сфера возвышения",1,.52,"exalted")],
            Market=[new("Сейчас",2,6,1,3),new("Редкий с целью",12,8,10,16)] };
        overlay.PresentCraft(go);
        if (go.Advice != CraftAdvice.Craft || !go.NextAction.Contains("Сфера возвышения")) throw new Exception("Missing first action");
        Render(overlay, "craft-go");
        var stop = result with { Verdict = "stop", ReasonCode="not_profitable", Reason = "Средняя прибавка не покрывает затраты.", Estimate = -1.45, Expensive=0,
            Market=[new("Сейчас",1,10,1,5),new("Редкий с целью",5,8,2,20),new("Волшебный с целью",6,7,5,7)] };
        overlay.PresentCraft(stop);
        if (report.AccessibleDescription != stop.Describe()) throw new Exception("Stale craft result");
        Render(overlay, "craft-stop");
        var offline = Task.Run(() => worker.SendAsync<CraftResult>(new { action="craft",game="poe2",text=copy,preferred="Standard",offline=true })).GetAwaiter().GetResult();
        if (offline is not { Verdict:"unknown", Advice: CraftAdvice.Wait, Chance: > 0, Expensive:null, Steps.Length: > 0 }) throw new Exception("Offline craft");
        overlay.PresentCraft(offline);
        Render(overlay, "craft-offline");
        CraftResult Step(string text, CraftResult? last) => Task.Run(() => worker.SendAsync<CraftResult>(new
            { action="craftStep", game="poe2", preferred="Conquerors of Wraeclast", mode="quick", text, previous=last?.Session })).GetAwaiter().GetResult();
        var first = Step(copy[..copy.LastIndexOf('\n')], null);
        var second = Step(copy, first);
        if (!second.Local || second.Completed != 1 || second.Spent != 1 || Step(copy, second).Spent != 1)
            throw new Exception("Wrong craft progression");
        overlay.PresentCraft(second);
        if (!Find("Сброс").Enabled || !Find("По рынку").Enabled) throw new Exception("Market or reset disabled");
        Render(overlay, "craft-step");
        WindowTheme.ApplyTheme("dayBlue");
        overlay.PresentCraft(second);
        Render(overlay, "craft-light");
        WindowTheme.ApplyTheme("midnight");
        overlay.Present(price with { CooldownSeconds = 580 }, "Пауза");
        if (Find("По рынку").Enabled || !Find("Пересчитать").Enabled) throw new Exception("Cooldown should affect only trade");
        overlay.Present(price, "");
        overlay.ClientSize = new Size(460, 430);
        overlay.PresentCraft(null,true);
        if (Find("Расчёт…").Enabled || report.AccessibleDescription != null) throw new Exception("Loading state");
        Console.WriteLine("PASS: Settings, price overlay, resizing and craft interaction");
    }
}
