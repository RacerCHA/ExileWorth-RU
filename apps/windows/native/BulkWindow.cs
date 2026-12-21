using System.Diagnostics;
using System.Globalization;

namespace ExileWorth.Windows;

internal sealed record BulkRow(string Name, string Source, string Side, int Lot, string Price,
    double? Unit, double? Exalted, double? Divine, double? Chaos, double? Delta, int Minutes);
internal sealed record BulkResult(BulkRow[] Rows, int Rejected, int Stored);

/// <summary>Local imports for one league. Only an explicit paste supplies the text.</summary>
internal sealed class BulkWindow : Form
{
    private readonly Worker worker;
    private readonly string league;
    private readonly TextBox input = new()
    {
        AccessibleName = "Объявления и партии", Multiline = true, AcceptsReturn = true, MaxLength = 0,
        ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill, BorderStyle = BorderStyle.None,
        BackColor = WindowTheme.Sunken, ForeColor = WindowTheme.Foreground, Font = WindowTheme.Sans(10),
        PlaceholderText = "Вставьте объявления из Discord или введите количество и предмет."
    };
    private readonly FlatButton preview = new(ButtonKind.Primary, "Разобрать");
    private readonly FlatButton save = new(ButtonKind.Secondary, "Сохранить");
    private readonly FlatButton list = new(ButtonKind.Secondary, "Мои цены");
    private readonly FlatButton clear = new(ButtonKind.Ghost, "Очистить");
    private readonly Label status = Ui.Label("", WindowTheme.Sans(9.5f, FontStyle.Bold), WindowTheme.Body);
    private readonly BulkTable table = new() { Dock = DockStyle.Fill };
    private string? reviewed;
    private int stored;
    private bool busy, writing, tooLong;
    public bool Changed { get; private set; }

    public BulkWindow(Worker worker, string league)
    {
        this.worker = worker;
        this.league = league;
        Text = "CHApoe Overlay  ·  Оптовые цены";
        StartPosition = FormStartPosition.CenterParent;
        ShowInTaskbar = MinimizeBox = false;
        AutoScaleMode = AutoScaleMode.None;
        BackColor = WindowTheme.Background;
        ForeColor = WindowTheme.Foreground;
        int S(int px) => this.Px(px);
        MinimumSize = new Size(S(680), S(442));
        ClientSize = new Size(S(822), S(550));
        var layout = Ui.Stack(S(18));
        layout.AutoSize = false;
        var open = new FlatButton(ButtonKind.Secondary, "Открыть TFT");
        var title = Ui.Label("Оптовые цены", WindowTheme.Display(16), WindowTheme.Foreground);
        var subtitle = Ui.Label("PoE 2   ·   " + league, WindowTheme.Sans(10), WindowTheme.AccentText);
        subtitle.Margin = new Padding(S(10), S(9), 0, 0);
        layout.Add(Split(Ui.Row(title, subtitle), open));
        layout.Add(Ui.Label("По одной строке на объявление. Без цены считаем по бирже GGG. Разобрать — Ctrl + Enter.",
            WindowTheme.Sans(9.5f), WindowTheme.Secondary)).Margin = new Padding(0, S(6), 0, S(8));

        var editor = new Card { Dock = DockStyle.Fill, BackColor = WindowTheme.Sunken,
            Margin = new Padding(0, 0, S(12), 0), Padding = new Padding(S(10)) };
        editor.Controls.Add(input);
        var samples = Ui.Stack();
        samples.Add(Ui.Eyebrow("Примеры"));
        samples.Add(Ui.Label("WTS 100 хаос = 4 див\r\nWTB 25 Сфера хаоса по 12 экз\r\n100 хаос",
            WindowTheme.Mono(9), WindowTheme.Body));
        layout.Add(Split(editor, samples), SizeType.Absolute, S(94));
        layout.Add(Split(Ui.Row(preview, save), Ui.Row(list, clear))).Margin = new Padding(0, S(10), 0, S(10));
        status.AutoEllipsis = true;
        status.AutoSize = false;
        status.Dock = DockStyle.Fill;
        layout.Add(status, SizeType.Absolute, S(26));
        var card = new Card { Dock = DockStyle.Fill, Padding = new Padding(S(8)), Margin = Padding.Empty };
        card.Controls.Add(table);
        layout.Add(card, SizeType.Percent, 100);
        layout.Add(Ui.Label("TFT — 4 ч с момента добавления. GGG — 30 мин. Расчёты без цены не сохраняются.",
            WindowTheme.Sans(9), WindowTheme.Muted)).Margin = new Padding(0, S(8), 0, 0);
        Controls.Add(layout);

        input.TextChanged += (_, _) =>
        {
            reviewed = null;
            table.ShowRows([], "Нажмите «Разобрать», чтобы сравнить цены.");
            tooLong = input.TextLength > 64000 || input.Lines.Length > 500;
            if (tooLong)
                Message("Разделите текст на части до 500 строк и 64 000 знаков.", true);
            else Message("Предпросмотр");
            UpdateActions();
        };
        input.KeyDown += (_, e) =>
        {
            if (e.KeyData != (Keys.Control | Keys.Enter)) return;
            e.SuppressKeyPress = true;
            preview.PerformClick();
        };
        preview.Click += async (_, _) => await RunAsync("preview");
        save.Click += async (_, _) => await RunAsync("save");
        list.Click += async (_, _) => await RunAsync("list");
        clear.Click += async (_, _) =>
        {
            if (MessageBox.Show(this, $"Удалить все сохранённые оптовые цены лиги «{league}»?",
                "Очистить мои цены", MessageBoxButtons.YesNo, MessageBoxIcon.Question,
                MessageBoxDefaultButton.Button2) == DialogResult.Yes) await RunAsync("clear");
        };
        open.Click += (_, _) =>
        {
            try { Process.Start(new ProcessStartInfo("https://discord.gg/tftrove") { UseShellExecute = true }); }
            catch (Exception) { Message("Не удалось открыть Discord. Адрес приглашения — discord.gg/tftrove", true); }
        };
        UpdateActions();
        Load += async (_, _) => await RunAsync("list");
        WindowTheme.ThemeChanged += ApplyTheme;
    }

    private static TableLayoutPanel Split(Control left, Control right)
    {
        var panel = new TableLayoutPanel { ColumnCount = 2, Dock = DockStyle.Fill, AutoSize = true, Margin = Padding.Empty };
        panel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        panel.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        panel.Controls.Add(left, 0, 0);
        panel.Controls.Add(right, 1, 0);
        return panel;
    }

    private void UpdateActions()
    {
        input.ReadOnly = busy;
        preview.Enabled = !busy && !tooLong && !string.IsNullOrWhiteSpace(input.Text);
        save.Enabled = !busy && reviewed == input.Text;
        list.Enabled = !busy;
        clear.Enabled = !busy && stored > 0;
    }

    private void Message(string text, bool warning = false)
    {
        status.ForeColor = warning ? WindowTheme.Down : WindowTheme.Body;
        status.Text = text;
    }

    private async Task RunAsync(string command)
    {
        if (busy || (command == "save" && reviewed != input.Text)) return;
        busy = true;
        writing = command is "save" or "clear";
        reviewed = null;
        UpdateActions();
        Message(writing ? "Сохраняем изменения…" : "Проверяем цены…");
        try
        {
            string text = command is "save" or "preview" ? input.Text : "";
            var result = await worker.SendAsync<BulkResult>(new { action = "bulk", game = "poe2", preferred = league, command, text }, TimeSpan.FromSeconds(10));
            if (IsDisposed) return;
            stored = result.Stored;
            Changed |= writing;
            int offers = result.Rows.Count(row => row.Side != "FX");
            if (command == "preview" && offers > 0) reviewed = text;
            bool showingList = command is "list" or "clear";
            table.ShowRows(result.Rows, showingList
                ? "Сохранённых цен пока нет. Вставьте объявление и нажмите «Разобрать»."
                : "Проверьте название, количество и цену. Для расчёта по бирже нужен свежий курс.");
            string summary = command switch
            {
                "preview" => $"Предпросмотр   ·   объявлений {offers}   ·   расчётов {result.Rows.Length - offers}",
                "save" => $"Цены сохранены   ·   всего в лиге {stored}",
                "clear" => "Сохранённые цены удалены",
                _ => $"Мои цены   ·   {stored}"
            };
            if (result.Rejected > 0) summary += $"   ·   пропущено строк {result.Rejected}";
            Message(summary, result.Rejected > 0);
        }
        catch (Exception error)
        {
            if (!IsDisposed) Message("Не удалось обработать цены. " + error.Message, true);
        }
        finally
        {
            busy = writing = false;
            if (!IsDisposed) UpdateActions();
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (writing && e.CloseReason == CloseReason.UserClosing) e.Cancel = true;
        base.OnFormClosing(e);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        WindowTheme.ApplyTitleBar(Handle, BackColor);
    }

    private void ApplyTheme()
    {
        WindowTheme.Repaint(this);
        if (IsHandleCreated) WindowTheme.ApplyTitleBar(Handle, BackColor);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) WindowTheme.ThemeChanged -= ApplyTheme;
        base.Dispose(disposing);
    }
}

internal sealed class BulkTable : ScrollList
{
    private static readonly CultureInfo Ru = CultureInfo.GetCultureInfo("ru-RU");
    private static readonly string[] Titles = ["ПРЕДМЕТ", "ЦЕНА ПАРТИИ", "ЭКВИВАЛЕНТЫ ПАРТИИ", "К БИРЖЕ GGG"];
    private record Cell(string Main, string Detail, string? MainId = null, string? DetailId = null);
    private Cell[][] rows = [];
    protected override int Count => rows.Length;
    protected override int HeaderHeight => this.Px(28);
    protected override int RowHeight => this.Px(59);

    public BulkTable()
    {
        AccessibleRole = AccessibleRole.Table;
        AccessibleName = "Оптовые цены и биржа";
        CurrencyIcons.Changed += Invalidate;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) CurrencyIcons.Changed -= Invalidate;
        base.Dispose(disposing);
    }

    public void ShowRows(BulkRow[] values, string placeholder)
    {
        Placeholder = placeholder;
        rows = values.Select(Format).ToArray();
        AccessibleDescription = string.Join("\n", rows.Select(row => string.Join(" · ", row.Select(c => $"{c.Main} {c.Detail}"))));
        Reset();
    }

    private static Cell[] Format(BulkRow item)
    {
        static string Amount(double value) => value < 0.0001 ? "<0,0001"
            : value.ToString(value < 1 ? "0.####" : "#,0.##", Ru);
        string side = item.Side == "WTS" ? "Продажа" : "Покупка";
        string age = item.Minutes < 1 ? "сейчас" : $"{item.Minutes} мин";
        string source = item.Side == "FX" ? "Расчёт по бирже" : $"{side} · {item.Source} · {age}";
        string unit = "";
        if (item.Unit is > 0) unit = $"{Amount(item.Unit.Value)} ex / шт.";
        // Even when the exchange snapshot expires, an entered price such as
        // "4 div" for 100 items is still a usable quote of 0.04 div per item.
        else if (item.Price.Split(' ', 2) is [var amount, var currency] && item.Lot > 0 &&
            double.TryParse(amount, NumberStyles.Float, CultureInfo.InvariantCulture, out var value) && value > 0)
            unit = $"{Amount(value / item.Lot)} {currency} / шт.";
        var equivalents = new List<string>();
        void Equivalent(double? total, string symbol)
        {
            if (total is > 0 && !item.Price.EndsWith(" " + symbol, StringComparison.Ordinal))
                equivalents.Add($"{Amount(total.Value)} {symbol}");
        }
        Equivalent(item.Exalted, "ex");
        Equivalent(item.Divine, "div");
        Equivalent(item.Chaos, "chaos");
        Cell comparison = item.Side == "FX" && item.Unit is > 0 ? new("По курсу", "GGG")
            : item.Delta is double delta ? new(delta.ToString("+0.#;-0.#;0", Ru) + " %",
                Math.Abs(delta) < .05 ? "По курсу" : delta > 0 ? "Дороже" : "Дешевле")
            : new("—", "Нет курса");
        static Cell Quote(string main, string detail) =>
            new(CurrencyText.Localize(main), CurrencyText.Localize(detail), CurrencyText.Find(main), CurrencyText.Find(detail));
        return [
            new($"{item.Lot} × {CurrencyText.Name(item.Name)}", source, item.Name),
            Quote(item.Price, unit),
            Quote(equivalents.FirstOrDefault() ?? "—", string.Join("  ·  ", equivalents.Skip(1))),
            comparison
        ];
    }

    private Rectangle[] Columns(Rectangle bounds)
    {
        int pad = this.Px(7), right = Width - this.Px(8) - pad;
        int compare = right - this.Px(101), equiv = compare - this.Px(200), price = equiv - this.Px(126);
        Rectangle Box(int x, int end) => new(x, bounds.Top, Math.Max(0, end - x - pad), bounds.Height);
        return [Box(pad, price), Box(price, equiv), Box(equiv, compare), Box(compare, right + pad)];
    }

    private static TextFormatFlags Align(int column) => TextFormatFlags.VerticalCenter |
        (column == 0 ? TextFormatFlags.Left : TextFormatFlags.Right);

    protected override void DrawHeader(Graphics g, Rectangle bounds)
    {
        var columns = Columns(bounds);
        for (int i = 0; i < columns.Length; ++i)
            WindowTheme.Text(g, Titles[i], WindowTheme.Mono(8), columns[i], WindowTheme.Muted, Align(i));
    }

    protected override void DrawRow(Graphics g, int index, Rectangle bounds, bool hovered)
    {
        WindowTheme.FillRounded(g, Rectangle.Inflate(bounds, 0, -this.Px(2)), this.Px(8),
            hovered ? WindowTheme.Hover : WindowTheme.Chip, WindowTheme.Hairline);
        var columns = Columns(bounds);
        for (int i = 0; i < columns.Length; ++i)
        {
            var cell = rows[index][i];
            var box = columns[i];
            box.Y += this.Px(8);
            box.Height = this.Px(23);
            var color = i == 1 ? WindowTheme.AccentText : i == 3 && cell.Main != "—" ? WindowTheme.Gold : WindowTheme.Foreground;
            void Line(string value, string? id, Font font, Color ink, int pixels)
            {
                Rectangle area = box;
                if (id != null && CurrencyIcons.Get(id) is { } icon)
                {
                    int size = this.Px(pixels), gap = size + this.Px(4);
                    int width = TextRenderer.MeasureText(g, value, font, Size.Empty, TextFormatFlags.NoPadding).Width;
                    int x = i == 0 ? area.Left : Math.Max(area.Left, area.Right - width - gap);
                    PriceArt.DrawFitted(g, icon, new Rectangle(x, area.Top + (area.Height - size) / 2, size, size));
                    area.X += gap;
                    area.Width = Math.Max(0, area.Width - gap);
                }
                WindowTheme.Text(g, value, font, area, ink, Align(i) | TextFormatFlags.NoPadding);
            }
            Line(cell.Main, cell.MainId, WindowTheme.Sans(10f, FontStyle.Bold), color, 19);
            box.Y += this.Px(20);
            Line(cell.Detail, cell.DetailId, WindowTheme.Sans(8.5f), WindowTheme.Secondary, 15);
        }
    }
}
