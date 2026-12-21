using System.Text.Json;

namespace ExileWorth.Windows;

internal sealed class ReleaseNews : Panel
{
    private record WatchGuide(string Title, string Intro, string[] Steps, string Live);
    private record PreviousUpdate(string Version, string Title, string Summary, string[] Changes, string? Windows);
    private record Notes(string Id, string Title, string Summary, string[] Steps, string Pricing, string Partial, string Display, string[] Changes, string Caption, string Windows, WatchGuide Watchlist, PreviousUpdate[] Previous);
    private static Stream Resource(string name) =>
        typeof(ReleaseNews).Assembly.GetManifestResourceStream("Release." + name)
        ?? throw new InvalidDataException(name);
    private readonly Notes notes;
    private readonly Bitmap screenshot;
    private string Flag(string kind) => Path.Combine(Environment.GetFolderPath(
        Environment.SpecialFolder.LocalApplicationData), "Vaaluation", notes.Id + "." + kind);
    public bool Unread => !File.Exists(Flag("seen"));
    public void Mark(string kind)
    {
        try
        {
            var path = Flag(kind);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, "");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    private PictureBox Picture(int width, int height) => new()
    {
        Image = screenshot, Cursor = Cursors.Hand, SizeMode = PictureBoxSizeMode.Zoom,
        Size = new Size(this.Px(width), this.Px(height)), AccessibleName = "Пример комбинаций рун"
    };

    public Card Preview(Action open)
    {
        var card = new Card { AutoSize = true, Dock = DockStyle.Top, Edge = Color.FromArgb(128,52,61),
            BackColor = Color.FromArgb(40,23,28), Visible = !File.Exists(Flag("dismissed")) };
        var row = new TableLayoutPanel { AutoSize = true, Dock = DockStyle.Top, ColumnCount = 3, Margin = Padding.Empty };
        foreach (var type in new[] { SizeType.Percent, SizeType.AutoSize, SizeType.AutoSize })
            row.ColumnStyles.Add(new ColumnStyle(type, type == SizeType.Percent ? 100 : 0));
        var copy = Ui.Stack();
        copy.Anchor = AnchorStyles.Left | AnchorStyles.Right;
        copy.Margin = new Padding(this.Px(10),0,this.Px(8),0);
        copy.Add(Ui.Eyebrow("Что нового")).ForeColor = WindowTheme.AccentSoftText;
        copy.Add(Ui.Label(notes.Title, WindowTheme.Sans(11,FontStyle.Bold),WindowTheme.Foreground,true));
        copy.Add(Ui.Label(notes.Summary, WindowTheme.Sans(9),WindowTheme.Body,true));
        copy.SizeChanged += (_,_) => {
            if (copy.Width > this.Px(100))
                foreach (Label label in copy.Controls) label.MaximumSize = new Size(copy.Width,0);
        };
        row.Controls.Add(copy,0,0);
        var button = new FlatButton(ButtonKind.Primary,"Подробнее →") { Anchor = AnchorStyles.Right };
        button.Click += (_,_) => open();
        row.Controls.Add(button,1,0);
        var dismiss = new FlatButton(ButtonKind.Icon,"×") { Anchor = AnchorStyles.Top, AccessibleName = "Скрыть новость" };
        dismiss.Click += (_,_) => { card.Hide(); Mark("dismissed"); };
        row.Controls.Add(dismiss,2,0);
        card.Controls.Add(row);
        return card;
    }

    private readonly Label binding = Ui.Label("", WindowTheme.Sans(10, FontStyle.Bold), WindowTheme.Foreground, true);
    public void SetShortcut(InputBinding shortcut) =>
        binding.Text = $"Оценка — {shortcut}    ·    По умолчанию — {Shortcut.Default}";

    public ReleaseNews()
    {
        using var data = Resource("changes.json");
        notes = JsonSerializer.Deserialize<Notes>(data, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        notes = notes with
        {
            Id = "exileworth-ru-0.2.2",
            Title = "ExileWorth RU 0.2.2 для Windows",
            Summary = "Отбор лучших тиров, копирование без Alt в PoE 2 и совет по крафту для одной вещи.",
            Changes = [
                "Для лучших тиров выберите «От T1 до порога». Можно оставить только префиксы или суффиксы. При пороге T3 подходят T1, T2 и T3.",
                "Если тир не указан, пробуем определить его по базе и диапазону значений. Оценка отмечена знаком ≈. Неизвестные тиры не отмечаются.",
                "В PoE 2 при копировании больше не нажимаем Alt. Если сама горячая клавиша закрепляет подсказки, назначьте на оценку свободную кнопку без Alt.",
                "Чтобы запрашивать цены реже, выберите «Цены экипировки → По кнопке „Поиск“».",
                "Крафт показывает, что делать с одной вещью и как часто модель промахивается. Шаги со сферами раскрываются по нажатию."
            ],
            Windows = "После каждого изменения предмета заново проверьте его и оставшийся бюджет."
        };
        using var source = Resource("runeshapes.png");
        using var original = Image.FromStream(source);
        screenshot = new Bitmap(original);
        AutoScroll = true;
        BackColor = WindowTheme.Background;
        var content = Ui.Stack(this.Px(20));
        content.Dock = DockStyle.Top;
        content.Add(Ui.Label("Что нового",WindowTheme.Display(18),WindowTheme.Foreground));
        content.Add(Ui.Eyebrow("PoE 1 и PoE 2   /   Windows")).ForeColor = WindowTheme.AccentSoftText;
        var image = Picture(500,280);
        image.Dock = DockStyle.Top;
        var enlarge = new FlatButton(ButtonKind.Ghost,"Увеличить снимок ↗");
        void Zoom(object? sender, EventArgs e)
        {
            using var viewer = new Form { Text = "Пример комбинаций рун", StartPosition = FormStartPosition.CenterParent,
                BackColor = WindowTheme.Background, ClientSize = new Size(Math.Min(screenshot.Width,Screen.FromControl(this).WorkingArea.Width-80),
                Math.Min(screenshot.Height,Screen.FromControl(this).WorkingArea.Height-100)), ShowInTaskbar = false };
            var picture = Picture(0,0);
            picture.Dock = DockStyle.Fill;
            picture.Click += (_,_) => viewer.Close();
            viewer.Controls.Add(picture);
            viewer.ShowDialog(this);
        }
        image.Click += Zoom;
        enlarge.Click += Zoom;
        Label Line(string text) => Ui.Label(text, WindowTheme.Sans(10), WindowTheme.Body, true);
        content.Add(Ui.Section(notes.Title, notes.Summary,
            notes.Changes.Append(notes.Windows).Select(change => Line("•  " + change)).ToArray()));
        foreach (var update in notes.Previous)
        {
            var changes = update.Windows is string tip ? update.Changes.Append(tip) : update.Changes;
            content.Add(Ui.Section(update.Title, "Прошлая версия · " + update.Version,
                [Line(update.Summary), .. changes.Select(change => Line("•  " + change))]));
        }
        content.Add(Ui.Section("Комбинации рун", "PoE 2", image,
            Ui.Label(notes.Caption, WindowTheme.Sans(9), WindowTheme.Secondary, true), enlarge));
        content.Add(Ui.Section("Как сравнить длинный список", null,
            notes.Steps.Select((step,i) => Line($"{i+1}.  {step}")).ToArray()));
        content.Add(Ui.Section("Как читать результаты", null, Line(notes.Pricing), Line(notes.Partial)));
        var watch = notes.Watchlist;
        content.Add(Ui.Section(watch.Title, watch.Intro,
            [Ui.Eyebrow("Список наблюдения · PoE 1 и PoE 2"),
             .. watch.Steps.Select((step, i) => Line($"{i+1}.  {step}")), Line(watch.Live)]));
        content.Add(Ui.Section("Настройки Windows", null, binding,
            Line("По умолчанию Ctrl + Alt + E открывает закреплённый оверлей. Ctrl + Shift + Пробел или View / Back на геймпаде переключают видимость."),
            Line($"Измените кнопки в разделе «Настройки → Управление». Кнопка «Сбросить» вернёт {Shortcut.Default}."),
            Line(notes.Display)));
        Controls.Add(content);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) screenshot.Dispose();
        base.Dispose(disposing);
    }
}
