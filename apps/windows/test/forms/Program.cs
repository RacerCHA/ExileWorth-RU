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
        Render(pages.Settings, "settings");
        form.Hide();

        using var overlay = new GamePriceOverlay((_,_,_)=>{}, (_,_)=>{}, ()=>state, (_,_,_)=>{}, _=>{}, _=>{});
        overlay.ClientSize = new Size(520, 860);
        overlay.ShowGame("poe2");
        overlay.SetLeagues([new League("Standard","Standard")],"Standard");
        overlay.Show();
        var listings = Enumerable.Range(1,10).Select(i=>new Listing(i,"exalted","Fixture "+i,82,"online")).ToArray();
        string[] labels = ["+82 к максимуму здоровья", "+31% к сопротивлению огню", "+23% к сопротивлению молнии",
            "+20% к сопротивлению холоду", "+20 к силе", "+14 к ловкости"];
        var filters = labels.Select((l,i)=>new Modifier(i+":explicit.test"+i,l,true)).ToArray();
        overlay.Present(new PriceView("Кольцо с аметистом","Пример для проверки интерфейса",listings,filters,
            new TypicalPrice(5,"exalted",5,"exalted"),10,null,false,true,null,Game:"poe2"),"");
        Render(overlay, "price");
        Button Find(string caption) => Children(overlay).OfType<Button>().Single(b=>b.Text == caption && b.Visible);
        Find("Крафт").PerformClick();
        const string result = "## Сопротивление хаосу\nТестовые данные\n## Порядок действий\n1. Сфера возвышения";
        overlay.CraftRequested += () => overlay.PresentCraft(result);
        Find("Рассчитать").PerformClick();
        var report = Children(overlay).OfType<CraftReport>().Single();
        if (!report.Visible || report.AccessibleDescription != result || report.Height < 400 || !Find("Пересчитать").Enabled)
            throw new Exception("Craft tab did not render");
        Render(overlay, "craft");
        overlay.ClientSize = new Size(460, 430);
        overlay.PresentCraft(null,true);
        if (Find("Расчёт…").Enabled || report.AccessibleDescription == result) throw new Exception("Loading state");
        Console.WriteLine("PASS: Settings, price overlay, resizing and craft interaction");
    }
}
