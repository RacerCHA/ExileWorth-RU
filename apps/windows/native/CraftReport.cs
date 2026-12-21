using System.Drawing.Drawing2D;
using static ExileWorth.Windows.CraftResult;

namespace ExileWorth.Windows;

/// <summary>One non-activating surface with the same wheel and thumb as the listings.</summary>
internal sealed class CraftReport : ScrollList
{
    private enum Part { Notice, Settings, Target, Slots, Metrics, Budget, Limit, Steps, Step, Market, Quote, More, Note }
    private sealed record Row(Part Part, int Height, string Text = "", int Index = 0);
    private readonly List<Row> rows = [];
    private readonly System.Windows.Forms.Timer pulse = new() { Interval = 60 };
    private readonly ToolTip hintTip = new() { InitialDelay = 300, ShowAlways = true };
    private CraftResult? report;
    private PriceOptions options = new();
    private string? unavailable;
    private bool loading, expanded;
    private int measuredWidth;
    private double largestQuote;

    private const TextFormatFlags Wrap = TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding;
    private static readonly Color Gold = Color.FromArgb(230, 194, 127);
    private static readonly Color Copper = Color.FromArgb(242, 158, 109);
    private static readonly Color Ice = Color.FromArgb(153, 204, 221);
    private static Font Caption => WindowTheme.Sans(8.5f);
    private static Font Strong => WindowTheme.Sans(10f, FontStyle.Bold);
    private int S(int size) => this.Px(size);
    protected override int Count => rows.Count;
    protected override int RowHeight => S(24);
    protected override int HeightOf(int index) => rows[index].Height;
    protected override bool IsClickable(int index, Point local) => rows[index].Part == Part.More;

    public CraftReport()
    {
        AccessibleName = "План крафта";
        AccessibleRole = AccessibleRole.Document;
        Dock = DockStyle.Fill;
        BackColor = WindowTheme.Overlay;
        Font = WindowTheme.Sans(9.5f);
        CurrencyIcons.Changed += Invalidate;
        pulse.Tick += (_, _) => Invalidate(new Rectangle(0, 0, S(55), S(55)));
        VisibleChanged += (_, _) => pulse.Enabled = loading && Visible;
        RowClicked += (index, _) =>
        {
            if (rows[index].Part != Part.More) return;
            expanded = !expanded;
            MeasureRows();
            // Reveal the new notes rather than leaving them below the bottom edge.
            if (expanded) Scroll(Math.Clamp(TopOf(Count) - Height, 0, Math.Max(0, TopOf(index))));
            Invalidate();
        };
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            CurrencyIcons.Changed -= Invalidate;
            pulse.Dispose();
            hintTip.Dispose();
        }
        base.Dispose(disposing);
    }

    public void ShowPlan(CraftResult? value, bool pending, string? hint, PriceOptions settings)
    {
        if (pending) value = null;
        if (value is not null) hint = null;
        if (value == report && loading == pending && hint == unavailable && settings == options && rows.Count != 0) return;
        report = value;
        loading = pending;
        unavailable = hint;
        options = settings;
        expanded = false;
        hintTip.SetToolTip(this, null);
        pulse.Enabled = loading && Visible;
        AccessibleDescription = value?.Describe();
        MeasureRows();
        Reset();
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        string? hint = null;
        if (HoverIndex >= 0 && HoverIndex < rows.Count)
        {
            var part = rows[HoverIndex].Part;
            if (part == Part.Metrics)
            {
                int width = Width - S(8);
                int columns = width >= S(400) ? 4 : 2;
                int index = (e.Y - TopOf(HoverIndex)) / S(67) * columns + e.X / ((width + S(6)) / columns);
                hint = index switch
                {
                    0 => "Шанс получить целевое свойство за все шаги плана.",
                    1 => "Шанс получить цель с медианой цен аналогов от заданного порога. Продажа не гарантирована.",
                    2 => "Расход на сферы с учётом досрочной остановки.",
                    3 => "Среднее изменение цены за вычетом сфер. При промахе цена считается прежней.",
                    _ => null,
                };
            }
            else if (part == Part.Step) hint = "Справа показан суммарный шанс после этого и всех предыдущих шагов.";
            else if (part == Part.Quote) hint = "Для расчёта медианы нужны предложения хотя бы трёх разных продавцов.";
        }
        if (hintTip.GetToolTip(this) != (hint ?? "")) hintTip.SetToolTip(this, hint);
    }

    protected override void OnSizeChanged(EventArgs e)
    {
        base.OnSizeChanged(e);
        if (measuredWidth != Width) MeasureRows();
    }

    private void MeasureRows()
    {
        rows.Clear();
        measuredWidth = Width;
        int width = Width - S(8);
        if (width < S(120)) return;
        int Measure(string text, Font font, int inset) => TextRenderer.MeasureText(text, font,
            new Size(width - S(inset), int.MaxValue), Wrap).Height;
        string reason = report?.Reason ?? (loading ? "Проверяю свойства, затраты и цены похожих вещей."
            : unavailable ?? "Нажмите «Рассчитать», чтобы сравнить затраты и цену вещи после улучшения.");
        rows.Add(new(Part.Notice, S(54) + Measure(reason, Font, 66), reason));
        if (report is null)
        {
            if (unavailable is null || loading) rows.Add(new(Part.Settings, S(113)));
            return;
        }

        if (!string.IsNullOrWhiteSpace(report.Target))
            rows.Add(new(Part.Target, S(14) + Measure(report.Target, Strong, 20), report.Target));
        if (report.Prefixes is not null && report.Suffixes is not null)
            rows.Add(new(Part.Slots, S(30)));
        if (report.Chance is not null)
            rows.Add(new(Part.Metrics, width >= S(400) ? S(72) : S(138)));
        if (report.Budget is > 0 && report.Maximum is not null)
            rows.Add(new(Part.Budget, S(44)));
        if (report.Steps is { Length: > 0 } steps)
        {
            rows.Add(new(Part.Steps, S(29)));
            for (int i = 0; i < steps.Length; i++) rows.Add(new(Part.Step, S(35), Index: i));
        }
        if (!string.IsNullOrWhiteSpace(report.Limit) && report.Limit != report.Reason)
            rows.Add(new(Part.Limit, S(12) + Measure(report.Limit, Font, 20), report.Limit));
        if (report.Market is { Length: > 0 } market)
        {
            largestQuote = market.Max(q => q.Median ?? 0);
            rows.Add(new(Part.Market, S(32)));
            for (int i = 0; i < market.Length; i++) rows.Add(new(Part.Quote, S(30), Index: i));
        }
        if (report.Notes().Any())
        {
            rows.Add(new(Part.More, S(40)));
            if (expanded)
                foreach (string note in report.Notes())
                    rows.Add(new(Part.Note, S(10) + Measure(note, Font, 20), note));
        }
    }

    private static void Label(Graphics g, string text, Font font, Rectangle rect, Color color,
        TextFormatFlags alignment = TextFormatFlags.Left)
    {
        if (rect.Width <= 0 || rect.Height <= 0) return;
        TextRenderer.DrawText(g, text, font, rect, color, alignment | TextFormatFlags.NoPadding |
            TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis);
    }

    private static void Amount(Graphics g, string text, Rectangle rect, Color color, bool large = false)
    {
        // Leave valuations legible even for five-figure prices and negative estimates.
        var font = WindowTheme.Mono(large ? 16f : 10f, FontStyle.Bold);
        while (font.Size > 8f && TextRenderer.MeasureText(g, text, font, Size.Empty, TextFormatFlags.NoPadding).Width > rect.Width)
            font = WindowTheme.Mono(font.Size - 1f, FontStyle.Bold);
        Label(g, text, font, rect, text == "—" ? WindowTheme.Muted : color,
            large ? TextFormatFlags.HorizontalCenter : TextFormatFlags.Right);
    }

    private void Meter(Graphics g, Rectangle track, double ratio, Color color)
    {
        WindowTheme.FillRounded(g, track, track.Height / 2, WindowTheme.BorderStrong);
        if (ratio <= 0) return;
        track.Width = Math.Max(1, (int)Math.Round(track.Width * Math.Min(ratio, 1)));
        WindowTheme.FillRounded(g, track, track.Height / 2, color);
    }

    protected override void DrawRow(Graphics g, int index, Rectangle bounds, bool hovered)
    {
        var row = rows[index];
        int y = bounds.Y, w = bounds.Width, h = bounds.Height;
        var body = new Rectangle(S(10), y + S(5), w - S(20), h - S(5));
        switch (row.Part)
        {
            case Part.Notice:
                DrawNotice(g, bounds, row.Text);
                break;
            case Part.Settings:
                DrawSettings(g, bounds);
                break;
            case Part.Target:
            case Part.Note:
            case Part.Limit:
                TextRenderer.DrawText(g, row.Text, row.Part == Part.Target ? Strong : Font, body,
                    row.Part == Part.Target ? WindowTheme.Foreground : row.Part == Part.Limit ? Gold : WindowTheme.Secondary, Wrap);
                break;
            case Part.Slots:
                Slots(g, "Префиксы", report!.Prefixes!.Value, S(10), y, w / 2 - S(20));
                Slots(g, "Суффиксы", report.Suffixes!.Value, w / 2 + S(10), y, w / 2 - S(20));
                break;
            case Part.Metrics:
                DrawMetrics(g, bounds);
                break;
            case Part.Budget:
                double max = report!.Maximum!.Value, budget = report.Budget!.Value;
                Label(g, "Максимальный расход", Caption, new Rectangle(S(9), y, w / 2, S(25)), WindowTheme.Secondary);
                Amount(g, Money(max) + " из " + Money(budget), new Rectangle(w / 2, y, w / 2 - S(9), S(25)), WindowTheme.Body);
                Meter(g, new Rectangle(S(10), y + S(28), w - S(20), S(5)), max / budget, max >= budget ? Copper : Gold);
                break;
            case Part.Steps:
            case Part.Market:
            case Part.Step:
            case Part.Quote:
                DrawTableRow(g, bounds, row);
                break;
            case Part.More:
                var box = new Rectangle(0, y + S(5), w - 1, h - S(10));
                WindowTheme.FillRounded(g, box, S(6), hovered ? WindowTheme.Hover : WindowTheme.Card, WindowTheme.BorderStrong);
                Label(g, expanded ? "Скрыть подробности" : "Как считали и когда остановиться", Caption, body with { Y = y, Height = h }, WindowTheme.Body);
                int x = w - S(19), center = y + h / 2, direction = expanded ? -1 : 1;
                using (var pen = new Pen(WindowTheme.Secondary, 1.5f * DeviceDpi / 96))
                    g.DrawLines(pen, [new Point(x - S(4), center - direction * S(2)), new Point(x, center + direction * S(2)),
                        new Point(x + S(4), center - direction * S(2))]);
                break;
        }
    }

    private void DrawNotice(Graphics g, Rectangle bounds, string reason)
    {
        var color = report?.Verdict switch
        {
            "go" => WindowTheme.UpText, "stop" => Copper, "unknown" => Ice,
            _ => unavailable is null ? WindowTheme.AccentSoftText : WindowTheme.Secondary,
        };
        string title = report?.Title ?? (loading ? "Считаю план…" : unavailable is not null ? "Ожидаю предмет" : "План улучшений");
        int y = bounds.Top;
        WindowTheme.FillRounded(g, new Rectangle(0, y, bounds.Width - 1, bounds.Height - S(6)), S(9),
            WindowTheme.Mix(BackColor, color, 0.095), WindowTheme.Mix(BackColor, color, 0.34));
        var icon = new Rectangle(S(14), y + S(13), S(25), S(25));
        using var pen = new Pen(color, 2 * DeviceDpi / 96f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
        if (loading)
            g.DrawArc(pen, icon, Environment.TickCount64 % 1250 * 360f / 1250, 246);
        else if (report is null)
            LineIcons.Draw(g, unavailable is null ? "sparkle" : "search", icon, color, DeviceDpi);
        else
        {
            g.DrawEllipse(pen, icon);
            if (report.Verdict == "go")
                g.DrawLines(pen, [new Point(S(20), y + S(26)), new Point(S(25), y + S(30)), new Point(S(33), y + S(21))]);
            else if (report.Verdict == "stop")
                g.DrawLine(pen, S(21), y + S(26), S(32), y + S(26));
            else Label(g, "?", Strong, icon, color, TextFormatFlags.HorizontalCenter);
        }
        Label(g, title, WindowTheme.Display(15f), new Rectangle(S(51), y + S(6), bounds.Width - S(65), S(31)), color);
        TextRenderer.DrawText(g, reason, Font, new Rectangle(S(52), y + S(37), bounds.Width - S(66), bounds.Height - S(43)),
            WindowTheme.Body, Wrap);
    }

    private void DrawSettings(Graphics g, Rectangle bounds)
    {
        string goal = options.Goal switch
        {
            "life" => "Здоровье", "speed" => "Скорость передвижения", "resist" => "Сопротивление",
            "damage" => "Урон", "shield" => "Энергетический щит", "mana" => "Мана",
            "rarity" => "Редкость предметов", "attack" => "Скорость атаки", _ => "Авто по базе",
        };
        Label(g, "Цель · " + goal, Strong, new Rectangle(S(10), bounds.Y, bounds.Width - S(20), S(33)), WindowTheme.Body);
        Metric(g, bounds, 0, 3, "Бюджет", Money(options.Budget), Gold, S(34));
        Metric(g, bounds, 1, 3, "Порог цены", Money(options.Threshold), WindowTheme.Foreground, S(34));
        Metric(g, bounds, 2, 3, "Макс. шагов", options.MaxSteps.ToString(), Ice, S(34));
    }

    private void Slots(Graphics g, string name, int count, int x, int y, int width)
    {
        int pad = S(8), pip = S(13);
        Label(g, name + "  " + count + "/3", Caption, new Rectangle(x, y, width, S(20)), WindowTheme.Secondary);
        if (width < S(146)) return;
        for (int i = 0; i < 3; i++)
            WindowTheme.FillRounded(g, new Rectangle(x + width - (3 - i) * (pip + pad / 2), y + S(7), pip, S(6)), S(2),
                i >= count ? WindowTheme.BorderStrong : count == 3 ? Copper : WindowTheme.Secondary);
    }

    private void DrawMetrics(Graphics g, Rectangle bounds)
    {
        var r = report!;
        int columns = bounds.Width >= S(400) ? 4 : 2;
        Metric(g, bounds, 0, columns, "Шанс цели", Percent(r.Chance), Ice);
        Metric(g, bounds, 1, columns, r.Threshold is null ? "Дорогая вещь" : "Цель ≥ " + Money(r.Threshold), Percent(r.Expensive), Gold);
        Metric(g, bounds, 2, columns, "Ср. затраты", Money(r.Expected), WindowTheme.Foreground);
        Metric(g, bounds, 3, columns, "Ср. разница", Money(r.Estimate, true), r.Estimate switch
        {
            > 0 => WindowTheme.UpText, < 0 => Copper, _ => WindowTheme.Body,
        });
    }

    private void Metric(Graphics g, Rectangle bounds, int index, int columns, string title, string value, Color color, int offset = 0)
    {
        int unit = (bounds.Width + S(6)) / columns, w = unit - S(6);
        int x = index % columns * unit, y = bounds.Top + offset + index / columns * S(67);
        WindowTheme.FillRounded(g, new Rectangle(x, y, w, S(61)), S(7), WindowTheme.Raised, WindowTheme.BorderStrong);
        Label(g, title, Caption, new Rectangle(x, y + S(4), w, S(19)), WindowTheme.Secondary, TextFormatFlags.HorizontalCenter);
        Amount(g, value, new Rectangle(x + S(4), y + S(22), w - S(8), S(33)), color, large: true);
    }

    private void DrawTableRow(Graphics g, Rectangle bounds, Row row)
    {
        int y = bounds.Top, w = bounds.Width, h = bounds.Height;
        int end = w - S(10), col3 = end - S(98), col2 = col3 - S(85);
        var nameBox = new Rectangle(S(10), y, col2 - S(14), h);
        var countBox = new Rectangle(col2, y, col3 - col2, h);
        var valueBox = new Rectangle(col3 + S(6), y, end - col3 - S(6), h);
        if (row.Part is Part.Steps or Part.Market)
        {
            bool steps = row.Part == Part.Steps;
            string heading = !steps ? "Похожие вещи" : report!.Verdict == "go" ? "Порядок сфер" : "Расчёт по шагам";
            Label(g, heading, Strong, nameBox, WindowTheme.Foreground);
            Label(g, steps ? "За шаг" : "Продавцов", Caption, countBox, WindowTheme.Secondary, TextFormatFlags.Right);
            Label(g, steps ? "Шанс всего" : "Медиана", Caption, valueBox, WindowTheme.Secondary, TextFormatFlags.Right);
            return;
        }
        if (row.Index % 2 == 0) WindowTheme.FillRounded(g, bounds, S(5), WindowTheme.Card);
        if (row.Part == Part.Step)
        {
            var step = report!.Steps![row.Index];
            int x = S(9);
            var circle = new Rectangle(x, y + (h - S(21)) / 2, S(21), S(21));
            bool first = row.Index == 0 && report.Verdict == "go";
            WindowTheme.FillRounded(g, circle, S(11), first ? WindowTheme.AccentFill : WindowTheme.Border,
                first ? WindowTheme.AccentBorder : null);
            Label(g, (row.Index + 1).ToString(), Caption, circle, first ? WindowTheme.AccentSoftText : WindowTheme.Body, TextFormatFlags.HorizontalCenter);
            x += S(30);
            if (step.Id is not null && CurrencyIcons.Get(step.Id) is { } icon)
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.DrawImage(icon, new Rectangle(x, y + (h - S(23)) / 2, S(23), S(23)));
                x += S(30);
            }
            Label(g, step.Orb, Font, Rectangle.FromLTRB(x, y, col2 - S(5), y + h), WindowTheme.Body);
            Amount(g, Money(step.Cost), countBox, WindowTheme.Secondary);
            Amount(g, Percent(step.Chance), valueBox, Ice);
        }
        else
        {
            var quote = report!.Market![row.Index];
            Label(g, quote.Label, Font, nameBox, WindowTheme.Body);
            if (largestQuote > 0 && quote.Median is double price && nameBox.Width > S(195))
            {
                int start = nameBox.Left + S(157);
                Meter(g, new Rectangle(start, y + h / 2 - S(2), nameBox.Right - start, S(5)), price / largestQuote,
                    row.Index == 0 ? WindowTheme.Muted : Gold);
            }
            Label(g, quote.Count.ToString(), WindowTheme.Mono(9.5f), countBox, WindowTheme.Secondary, TextFormatFlags.Right);
            Amount(g, Money(quote.Median), valueBox, WindowTheme.Foreground);
        }
    }
}
