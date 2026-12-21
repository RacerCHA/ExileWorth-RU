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
        control.PerformLayout();
        using var buffer = new Bitmap(control.Width, control.Height);
        control.DrawToBitmap(buffer, control.ClientRectangle);
        buffer.Save(Path.Combine("dist", name + ".png"), ImageFormat.Png);
    }

    [STAThread]
    public static void Main()
    {
        Application.SetHighDpiMode(HighDpiMode.SystemAware);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Directory.CreateDirectory("dist");
        var state = DesktopPreferences.Default;
        using var pages = new DesktopPages(state, prefs => state = prefs, () => "Standard",
            _ => Task.CompletedTask, () => state, _ => Task.CompletedTask, _ => Task.CompletedTask);
        using var form = new Form { ClientSize = new Size(920, 820), ShowInTaskbar = false };
        form.Controls.Add(pages.Settings);
        pages.Settings.Dock = DockStyle.Fill;
        form.Show();
        var controls = Children(pages.Settings).ToArray();
        foreach (string key in new[] { "Редкие", "Порог тира", "Желаемое свойство", "Бюджет на расчёт" })
            if (!controls.Any(c => c.AccessibleName == key && c.Visible && c.Width > 20))
                throw new Exception("Unavailable setting: " + key);
        var useAll = controls.OfType<Button>().Single(c=>c.AccessibleName=="Все свойства для всех редкостей");
        useAll.PerformClick();
        if (state.Options is not { Rare:"all", Magic:"all", Unique:"all", Normal:"all" })
            throw new Exception("Price preset button did not update all rarities.");
        Render(pages.Settings, "settings");
        var scroller = controls.OfType<Panel>().First(c=>c.AutoScroll && c.Contains(useAll));
        scroller.AutoScrollPosition = new Point(0, Math.Max(0, useAll.PointToScreen(Point.Empty).Y - scroller.PointToScreen(Point.Empty).Y - 122));
        Render(pages.Settings, "price-settings");
        form.Hide();

        using var overlay = new GamePriceOverlay((_,_,_)=>{}, (_,_)=>{}, ()=>state, (_,_,_)=>{}, _=>{}, _=>{});
        overlay.ClientSize = new Size(520, 860);
        overlay.ShowGame("poe2");
        overlay.SetLeagues([new League("Standard","Standard")],"Standard");
        overlay.Show();
        var listings = Enumerable.Range(1,10).Select(i=>new Listing(i,"exalted","Fixture "+i,82,"online")).ToArray();
        // Verify the actual Windows JSON contract and the bundled worker with no
        // live trade traffic, then render the same filters a user sees on a 429.
        const string copy = "Класс предмета: Кольца\nРедкость: Редкий\nГнев ветра\nКольцо с аметистом\n--------\nУровень предмета: 82\n--------\n+82 к максимуму здоровья\n+31% к сопротивлению огню\n+23% к сопротивлению молнии\n+20% к сопротивлению холоду\n+20 к максимуму маны";
        using var archive = System.IO.Compression.ZipFile.OpenRead("dist/ExileWorth-Windows-x64.zip");
        foreach (var name in new[] { "node.exe", "worker.cjs" })
        {
            using var input = archive.Entries.Single(e=>e.Name == name).Open();
            using var output = File.Create(Path.Combine(AppContext.BaseDirectory, name));
            input.CopyTo(output);
        }
        using var worker = new Worker();
        var preview = Task.Run(() => worker.SendAsync<ItemPreview>(
            new { action = "preview", game = "poe2", text = copy, options = state.Options })).GetAwaiter().GetResult();
        var rows = preview.Filters.Where(f=>f.Key.Contains(":explicit.")).ToArray();
        if (!preview.Equipment || rows.Length != 5 || rows.Any(f=>!f.Enabled))
            throw new Exception("Missing equipment or automatic checkmarks.");
        var price = new PriceView(preview.ItemName, "Пример для проверки интерфейса", listings, preview.Filters,
            new TypicalPrice(5,"exalted",5,"exalted"),10,null,false,true,null,Game:"poe2");
        overlay.Present(price, "");
        Render(overlay, "price");
        Button Find(string caption) => Children(overlay).OfType<Button>().Single(b=>b.Text == caption && b.Visible);
        overlay.Present(price with { Listings = [], Total = 0, Typical = null, CooldownSeconds = 580,
            Meta = "Лимит торговли · автопоиск через 9:40", LimitExplanation = "Сайт торговли временно ограничил запросы." }, "");
        var modifiers = Children(overlay).OfType<ModifierView>().Single();
        if (Find("9:40").Enabled || !modifiers.Enabled || rows.Any(r=>!modifiers.Selected.Contains(r.Key)))
            throw new Exception("Local filters unavailable during cooldown");
        Render(overlay,"cooldown");
        overlay.Present(price,"");
        Find("Крафт").PerformClick();
        Render(overlay, "craft-start");
        var result = new CraftResult("go", "После первого шага оцените вещь заново.", "Максимум здоровья ≥ 100 · префикс",
            0, 1, 0.0439, 0.0219, 1.65, 2.1, 5, 50, 2.84,
            [new("Сфера усиления",0.1,0.0219,"aug"),new("Сфера царей",1,0.0333,"regal"),new("Сфера возвышения",1,0.0439,"exalted")],
            [new("Сейчас",1,10,1,5),new("Редкий с целью",10,8,2,20),new("Волшебный с целью",199,7,160,240)],
            ["Тестовые данные для проверки интерфейса.", "Шанс не равен вероятности продажи."]);
        overlay.CraftRequested += () => overlay.PresentCraft(result);
        Find("Рассчитать").PerformClick();
        var report = Children(overlay).OfType<CraftReport>().Single();
        if (!report.Visible || report.AccessibleDescription != result.Describe() || report.Height < 400 || !Find("Пересчитать").Enabled)
            throw new Exception("Craft tab did not render");
        Render(overlay, "craft");
        var stop = result with { Verdict = "stop", Reason = "Средняя прибавка не покрывает затраты.", Estimate = -1.45, Expensive=0 };
        overlay.PresentCraft(stop);
        if (report.AccessibleDescription != stop.Describe()) throw new Exception("Stale craft result");
        Render(overlay, "craft-stop");
        var offline = Task.Run(() => worker.SendAsync<CraftResult>(new { action="craft",game="poe2",text=copy,preferred="Standard",offline=true })).GetAwaiter().GetResult();
        if (offline is not { Verdict:"unknown", Chance: > 0, Expensive:null, Steps.Length: > 0 }) throw new Exception("Offline craft");
        overlay.PresentCraft(offline);
        Render(overlay, "craft-offline");
        overlay.ClientSize = new Size(460, 430);
        overlay.PresentCraft(null,true);
        if (Find("Расчёт…").Enabled || report.AccessibleDescription != null) throw new Exception("Loading state");
        Console.WriteLine("PASS: Settings, price overlay, resizing and craft interaction");
    }
}
