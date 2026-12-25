using System.Drawing.Drawing2D;
using static ExileWorth.Windows.CraftResult;

namespace ExileWorth.Windows;

/// <summary>One non-activating surface with the same wheel and thumb as the listings.</summary>
internal sealed class CraftReport : ScrollList
{
    private enum Part { Notice, Compare, Projection, Progress, Settings, Chances, Target, Expensive, Costs, Slots, Budget, Limit, Steps, Step, Market, Quote, More, Note }
    private sealed record Row(Part Part, int Height, string Text = "", int Index = 0, int ActionHeight = 0, string? Icon = null);
    private readonly List<Row> rows = [];
    private readonly System.Windows.Forms.Timer pulse = new() { Interval = 60 };
    private readonly ToolTip hintTip = new() { InitialDelay = 300, ShowAlways = true };
    private CraftResult? report;
    private PriceOptions options = new();
    private string? unavailable;
    private bool loading, expanded, canCompare;
    public event Action? CompareRequested;
    private int measuredWidth;
    private double largestQuote;

    private const TextFormatFlags Wrap = TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding;
    private static Color Gold => WindowTheme.IsLight ? Color.FromArgb(141, 89, 11) : Color.FromArgb(230, 194, 127);
    private static Color Copper => WindowTheme.IsLight ? Color.FromArgb(165, 65, 20) : Color.FromArgb(242, 158, 109);
    private static Color Ice => WindowTheme.IsLight ? Color.FromArgb(15, 101, 151) : Color.FromArgb(153, 204, 221);
    private static Font Caption => WindowTheme.Sans(8.5f);
    private static Font Strong => WindowTheme.Sans(10f, FontStyle.Bold);
    private static Font ActionFont => WindowTheme.Sans(11f, FontStyle.Bold);
    private int S(int size) => this.Px(size);
    protected override int Count => rows.Count;
    protected override int RowHeight => S(24);
    protected override int HeightOf(int index) => rows[index].Height;
    protected override bool IsClickable(int index, Point local) =>
        rows[index].Part == Part.More || rows[index].Part == Part.Compare && canCompare;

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
            if (rows[index].Part == Part.Compare && canCompare) CompareRequested?.Invoke();
            else if (rows[index].Part == Part.More) ToggleDetails(index);
        };
    }

    private void ToggleDetails(int index)
    {
        expanded = !expanded;
        MeasureRows();
        // Keep the new notes in view on short screens.
        if (expanded) Scroll(Math.Clamp(TopOf(Count) - Height, 0, Math.Max(0, TopOf(index))));
        Invalidate();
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

    public void ShowPlan(CraftResult? value, bool pending, string? hint, PriceOptions settings, bool compareEnabled = true)
    {
        if (canCompare != compareEnabled)
        {
            canCompare = compareEnabled;
            Invalidate();
        }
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
            var row = rows[HoverIndex];
            var part = row.Part;
            if (part == Part.Target) hint = "Шанс получить свойство за все шаги плана.";
            else if (part == Part.Expensive) hint = report!.Local
                ? "Шанс получить свойство при нижней границе оценки от указанной цены. Продажа не гарантирована."
                : "Шанс получить свойство при медиане цен аналогов от указанной суммы. Продажа не гарантирована.";
            else if (part == Part.Projection)
                hint = report!.Projection!.Summary + "\nПромах означает, что весь оставшийся план не дал нужного свойства.";
            else if (part == Part.Costs)
                hint = "Всё в сферах возвышения. Средний расход учитывает раннюю остановку. " +
                    (report!.Estimate is not null ? "Средняя прибыль равна приросту цены за вычетом расходов на сферы."
                        : "Для окупаемости цена при успехе должна вырасти на указанный минимум, при промахе остаться прежней.");
            else if (part == Part.Compare && canCompare)
                hint = "Запросить цены похожих вещей до и после улучшения на сайте торговли.";
            else if (part == Part.Step)
            {
                var step = report!.Steps![row.Index];
                hint = $"{step.Name} · {Money(step.Cost)}\nЗа шаг — шанс на этой сфере, если вы до неё дошли. Всего — шанс с начала плана по этот шаг.";
            }
            else if (part == Part.Progress) hint = "Сравнение спроса по модели. Расход учитывает обычные сферы, указанные в плане.";
            else if (part == Part.Quote)
            {
                var quote = report!.Market![row.Index];
                hint = report.Local ? $"{quote.Label} · {Money(quote.Min)} – {Money(quote.Max)} по модели и истории цен."
                    : $"{quote.Label} · медиана {Money(quote.Median)}\nНужны объявления хотя бы трёх разных продавцов.";
            }
        }
        if (hintTip.GetToolTip(this) != (hint ?? "")) hintTip.SetToolTip(this, hint);
    }

    protected override void OnSizeChanged(EventArgs e)
    {
        base.OnSizeChanged(e);
        if (measuredWidth != Width) MeasureRows();
    }

    private static string? CurrencyIn(string text) => CurrencyText.Find(text) ??
        (text.Contains(CurrencyText.Short("exalted")) ? "exalted" : null);

    private void MeasureRows()
    {
        rows.Clear();
        measuredWidth = Width;
        int width = Width - S(8);
        if (width < S(120)) return;
        int Measure(string text, Font font, int inset) => TextRenderer.MeasureText(text, font,
            new Size(Math.Max(1, width - S(inset)), int.MaxValue), Wrap).Height;
        string reason = report?.Explanation ?? (loading ? "Проверяю свойства, бюджет и шансы."
            : unavailable ?? "Нажмите «Рассчитать», чтобы узнать, окупаются ли улучшения в среднем.");
        if (report?.Progress is { } progress && report.Changes is { Length: > 0 } changes)
            rows.Add(new(Part.Progress, S(62) + Measure(changes[^1].Added, Font, 54), progress));
        string? reasonIcon = CurrencyIn(reason);
        int action = report is null ? 0 : Measure(report.NextAction, ActionFont, report.ActionOrb is null ? 66 : 98) + S(9);
        rows.Add(new(Part.Notice, S(67) + action + Measure(reason, Font, reasonIcon is null ? 66 : 92),
            reason, ActionHeight: action, Icon: reasonIcon));
        if (report is null)
        {
            if (unavailable is null || loading) rows.Add(new(Part.Settings, S(125)));
            return;
        }

        if (report.OfferComparison) rows.Add(new(Part.Compare, S(45)));
        if (report.Projection is not null) rows.Add(new(Part.Projection, S(116)));
        if (report.Expected is not null && report.Maximum is not null)
            rows.Add(new(Part.Costs, S(68)));
        if (!string.IsNullOrWhiteSpace(report.Target))
        {
            if (report.Chance is not null) rows.Add(new(Part.Chances, S(30)));
            rows.Add(new(Part.Target, Math.Max(S(45), S(23) + Measure(report.Target, Strong, 126)), report.Target));
            if (report.Outcome is { } expensive)
                rows.Add(new(Part.Expensive, Math.Max(S(45), S(23) + Measure(expensive, Strong, 154)), expensive, Icon: "exalted"));
        }
        if (report.Steps is { Length: > 0 } steps)
        {
            rows.Add(new(Part.Steps, S(32)));
            for (int i = 0; i < steps.Length; i++) rows.Add(new(Part.Step, S(35), Index: i));
        }
        if (report.Market is { Length: > 0 } market)
        {
            largestQuote = market.Max(q => q.Median ?? 0);
            rows.Add(new(Part.Market, S(34)));
            for (int i = 0; i < market.Length; i++) rows.Add(new(Part.Quote, S(31), Index: i));
        }
        if (report.Steps is not { Length: > 0 } && !report.Notes().Any() && report.Prefixes is null) return;
        rows.Add(new(Part.More, S(48)));
        if (!expanded) return;
        if (report.Prefixes is not null && report.Suffixes is not null)
            rows.Add(new(Part.Slots, S(30)));
        if (report.Budget is > 0 && report.Maximum is not null)
            rows.Add(new(Part.Budget, S(44)));
        if (!string.IsNullOrWhiteSpace(report.Limit) && report.Limit != report.Reason)
            AddNote(Part.Limit, CurrencyText.Localize(report.Limit));
        foreach (string note in report.Notes()) AddNote(Part.Note, note);

        void AddNote(Part part, string text)
        {
            string? icon = CurrencyIn(text);
            rows.Add(new(part, S(10) + Measure(text, Font, icon is null ? 20 : 48), text, Icon: icon));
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

    private void Price(Graphics g, double? value, Rectangle box, Color color, bool large = false, bool signed = false)
    {
        string number = Number(value, signed);
        if (number == "—")
        {
            Amount(g, number, box, color, large);
            return;
        }
        int size = large ? 24 : 18, inset = S(size) + S(5);
        var font = WindowTheme.Mono(large ? 14f : 10f, FontStyle.Bold);
        int Measure(string text) => TextRenderer.MeasureText(g, text, font, Size.Empty, TextFormatFlags.NoPadding).Width;
        string unit = PriceArt.Unit(g, "exalted", font, box.Width - inset - Measure(number + " "), number);
        string text = number + " " + unit;
        // Narrow cells use the icon alone for units. The tooltip retains the name.
        if (Measure(text) + inset > box.Width) text = number;
        while (font.Size > 8f && Measure(text) + inset > box.Width) font = WindowTheme.Mono(font.Size - 1f, FontStyle.Bold);
        int excess = Math.Max(0, box.Width - Measure(text) - inset);
        box.X += large ? excess / 2 : excess;
        box.Width -= excess;
        box = PriceArt.WithIcon(this, g, "exalted", box, size);
        Label(g, text, font, box, color, large ? TextFormatFlags.HorizontalCenter : TextFormatFlags.Right);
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
                DrawNotice(g, bounds, row);
                break;
            case Part.Compare:
                var button = new Rectangle(0, y + S(1), w - 1, h - S(7));
                WindowTheme.FillRounded(g, button, S(6),
                    canCompare ? (hovered ? WindowTheme.Hover : WindowTheme.AccentFill) : WindowTheme.Card,
                    canCompare ? WindowTheme.AccentBorder : WindowTheme.BorderStrong);
                Label(g, canCompare ? "Сравнить цены на GGG" : "Сравнение на GGG временно недоступно",
                    Strong, button, canCompare ? WindowTheme.AccentSoftText : WindowTheme.Muted, TextFormatFlags.HorizontalCenter);
                break;
            case Part.Progress:
                var change = report!.Changes![^1];
                var tone = change.Outcome switch
                {
                    "hit" or "better" => WindowTheme.UpText,
                    "lost" or "worse" => Copper,
                    _ => Ice
                };
                WindowTheme.FillRounded(g, bounds with { Height = h - S(6) }, S(6), WindowTheme.Raised);
                Label(g, row.Text, Strong, new Rectangle(S(10), y + S(4), w - S(20), S(23)), tone);
                var added = PriceArt.WithIcon(this, g, change.Orb, new Rectangle(S(10), y + S(28), w - S(24), h - S(56)), 23);
                TextRenderer.DrawText(g, change.Added, Font, added, WindowTheme.Body, Wrap);
                var balance = PriceArt.WithIcon(this, g, "exalted", new Rectangle(S(10), y + h - S(29), w - S(20), S(20)), 16);
                Label(g, report.Balance, Caption, balance, WindowTheme.Secondary);
                break;
            case Part.Settings:
                DrawSettings(g, bounds);
                break;
            case Part.Chances:
                Label(g, "Шанс за план по модели", Caption, body, WindowTheme.Secondary);
                if (report!.ScoreBefore.HasValue && report.ScoreTarget.HasValue)
                    Label(g, $"Ценность · {report.ScoreBefore:0}% → {report.ScoreTarget:0}%",
                        Caption, body, Ice, TextFormatFlags.Right);
                break;
            case Part.Target:
            case Part.Expensive:
                double? probability = row.Part == Part.Target ? report!.Chance : report!.Expensive;
                Color tint = row.Part == Part.Target ? Ice : Gold;
                var target = PriceArt.WithIcon(this, g, row.Icon, new Rectangle(S(10), y + S(4), w - S(126), h - S(16)), 22);
                TextRenderer.DrawText(g, row.Text, Strong, target, WindowTheme.Foreground, Wrap);
                if (probability.HasValue)
                {
                    Label(g, Percent(probability), WindowTheme.Mono(12f, FontStyle.Bold),
                        new Rectangle(w - S(110), y, S(100), S(24)), tint, TextFormatFlags.Right);
                    Meter(g, new Rectangle(S(10), y + h - S(13), w - S(20), S(5)), probability.Value, tint);
                }
                break;
            case Part.Projection:
                DrawProjection(g, bounds, report!.Projection!);
                break;
            case Part.Costs:
                Metric(g, bounds, 0, "Средний расход", report!.Expected, WindowTheme.Foreground);
                Metric(g, bounds, 1, "Макс. расход", report.Maximum, report.Maximum > report.Budget ? Copper : Gold);
                if (report.Estimate is double estimate)
                {
                    Color net = estimate <= 0 ? Copper : report.Advice == CraftAdvice.Craft ? WindowTheme.UpText : Gold;
                    Metric(g, bounds, 2, "Средняя прибыль", estimate, net, signed: true);
                }
                else Metric(g, bounds, 2, "Нужен прирост", report.BreakEven, Ice, signed: true);
                break;
            case Part.Note:
            case Part.Limit:
                body = PriceArt.WithIcon(this, g, row.Icon, body, 21);
                TextRenderer.DrawText(g, row.Text, Font, body,
                    row.Part == Part.Limit ? Gold : WindowTheme.Secondary, Wrap);
                break;
            case Part.Slots:
                Slots(g, "Префиксы", report!.Prefixes!.Value, S(10), y, w / 2 - S(20));
                Slots(g, "Суффиксы", report.Suffixes!.Value, w / 2 + S(10), y, w / 2 - S(20));
                break;
            case Part.Budget:
                double max = report!.Maximum!.Value, budget = report.Budget!.Value;
                Label(g, "Макс. расход", Caption, new Rectangle(S(9), y, w / 3, S(25)), WindowTheme.Secondary);
                Price(g, max, new Rectangle(w / 3, y, w / 3 - S(17), S(25)), WindowTheme.Body);
                Label(g, "из", Caption, new Rectangle(2 * w / 3 - S(7), y, S(23), S(25)), WindowTheme.Secondary);
                Price(g, budget, new Rectangle(2 * w / 3 + S(16), y, w / 3 - S(26), S(25)), WindowTheme.Body);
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
                string more = report!.Completed > 0 ? "История шагов и расчёт" : "Как считали и когда остановиться";
                Label(g, expanded ? "Скрыть подробности" : more, Font, body with { Y = y, Height = h }, WindowTheme.Body);
                int x = w - S(19), center = y + h / 2, direction = expanded ? -1 : 1;
                using (var pen = new Pen(WindowTheme.Secondary, 1.5f * DeviceDpi / 96))
                    g.DrawLines(pen, [new Point(x - S(4), center - direction * S(2)), new Point(x, center + direction * S(2)),
                        new Point(x + S(4), center - direction * S(2))]);
                break;
        }
    }

    private void DrawNotice(Graphics g, Rectangle bounds, Row row)
    {
        var advice = report?.Advice;
        var color = advice switch
        {
            CraftAdvice.Craft => WindowTheme.UpText,
            CraftAdvice.Risk => Gold,
            CraftAdvice.Stop => Copper,
            CraftAdvice.Wait or CraftAdvice.NeedData => Ice,
            _ => unavailable is null ? WindowTheme.AccentSoftText : WindowTheme.Secondary,
        };
        string title = report?.Title ?? (loading ? "Считаю выгоду…" : unavailable is not null ? "Ожидаю предмет" : "Стоит ли крафтить?");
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
            if (advice == CraftAdvice.Craft)
                g.DrawLines(pen, [new Point(S(20), y + S(26)), new Point(S(25), y + S(30)), new Point(S(33), y + S(21))]);
            else if (advice == CraftAdvice.Stop)
                g.DrawLine(pen, S(21), y + S(26), S(32), y + S(26));
            else if (advice == CraftAdvice.Wait)
                g.DrawLines(pen, [new Point(S(26), y + S(18)), new Point(S(26), y + S(26)), new Point(S(32), y + S(29))]);
            else Label(g, advice == CraftAdvice.Risk ? "!" : "?", ActionFont, icon, color, TextFormatFlags.HorizontalCenter);
        }
        int width = bounds.Width - S(66);
        Label(g, title, WindowTheme.Display(17f), new Rectangle(S(51), y + S(7), width, S(36)), color);
        if (report is not null)
        {
            var action = PriceArt.WithIcon(this, g, report.ActionOrb, new Rectangle(S(52), y + S(43), width, row.ActionHeight), 26);
            action.Y += S(4);
            TextRenderer.DrawText(g, report.NextAction, ActionFont, action, WindowTheme.Foreground, Wrap);
        }
        var reason = new Rectangle(S(52), y + S(47) + row.ActionHeight, width, bounds.Height - row.ActionHeight - S(58));
        TextRenderer.DrawText(g, row.Text, Font, PriceArt.WithIcon(this, g, row.Icon, reason, 20), WindowTheme.Body, Wrap);
    }

    private void DrawProjection(Graphics g, Rectangle bounds, CraftProjection forecast)
    {
        int y = bounds.Y, w = bounds.Width;
        var left = new Rectangle(S(9), y, w - S(154), S(26));
        var right = new Rectangle(w - S(145), y, S(136), S(26));
        Label(g, forecast.Heading, Strong, left, forecast.Uncertain ? Gold : Ice);
        Label(g, "Промах " + Percent(forecast.MissChance), Caption, right,
            forecast.MissChance > .5 ? Copper : WindowTheme.Body, TextFormatFlags.Right);
        Metric(g, bounds, 0, "Сейчас", forecast.Before.Price, WindowTheme.Foreground, S(27));
        Metric(g, bounds, 1, "При успехе", forecast.Success.Price, Ice, S(27));
        Metric(g, bounds, 2, "Для окупаемости", forecast.BreakEven, Gold, S(27));
        Label(g, "Цена при успехе", Caption, new Rectangle(S(9), y + S(88), S(123), S(24)), WindowTheme.Secondary);
        var range = PriceArt.WithIcon(this, g, "exalted", new Rectangle(S(137), y + S(88), w - S(146), S(24)), 17);
        Label(g, forecast.Success.Range, Caption, range, WindowTheme.Body);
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
        Metric(g, bounds, 0, "Бюджет", options.Budget, Gold, S(34));
        Metric(g, bounds, 1, "Дорогая вещь от", options.Threshold, WindowTheme.Foreground, S(34));
        Metric(g, bounds, 2, "Макс. шагов", options.MaxSteps, Ice, S(34), currency: false);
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

    private void Metric(Graphics g, Rectangle bounds, int index, string title, double? value, Color color,
        int offset = 0, bool signed = false, bool currency = true)
    {
        int unit = (bounds.Width + S(6)) / 3, w = unit - S(6);
        int x = index * unit, y = bounds.Top + offset;
        WindowTheme.FillRounded(g, new Rectangle(x, y, w, S(61)), S(7), WindowTheme.Raised, WindowTheme.BorderStrong);
        Label(g, title, Caption, new Rectangle(x, y + S(4), w, S(19)), WindowTheme.Secondary, TextFormatFlags.HorizontalCenter);
        var box = new Rectangle(x + S(4), y + S(22), w - S(8), S(33));
        if (currency) Price(g, value, box, color, large: true, signed: signed);
        else Amount(g, Number(value), box, color, large: true);
    }

    private void DrawTableRow(Graphics g, Rectangle bounds, Row row)
    {
        int y = bounds.Top, w = bounds.Width, h = bounds.Height;
        bool isStep = row.Part is Part.Steps or Part.Step;
        bool conditional = isStep && report!.Steps!.All(s => s.Conditional.HasValue);
        int end = w - S(10), col3 = end - S(conditional ? 68 : 98), col2 = col3 - S(conditional ? 140 : 85);
        var nameBox = new Rectangle(S(10), y, col2 - S(14), h);
        var countBox = new Rectangle(col2, y, conditional ? S(74) : col3 - col2, h);
        var chanceBox = new Rectangle(countBox.Right + S(3), y, S(63), h);
        var valueBox = new Rectangle(col3 + S(6), y, end - col3 - S(6), h);
        if (row.Part is Part.Steps or Part.Market)
        {
            bool steps = row.Part == Part.Steps;
            string heading = !steps ? (report!.Local ? "Оценка по модели" : "Похожие вещи · GGG") : report!.Advice == CraftAdvice.Craft ? "Порядок сфер" : "Возможные шаги";
            Label(g, heading, Strong, nameBox, WindowTheme.Foreground);
            Label(g, steps ? "Цена" : report!.Local ? "От" : "Продавцов", Caption, countBox, WindowTheme.Secondary, TextFormatFlags.Right);
            if (conditional) Label(g, "За шаг", Caption, chanceBox, WindowTheme.Secondary, TextFormatFlags.Right);
            Label(g, steps ? (conditional ? "Всего" : "Шанс всего") : report!.Local ? "До" : "Медиана", Caption, valueBox, WindowTheme.Secondary, TextFormatFlags.Right);
            return;
        }
        if (row.Index % 2 == 0) WindowTheme.FillRounded(g, bounds, S(5), WindowTheme.Card);
        if (row.Part == Part.Step)
        {
            var step = report!.Steps![row.Index];
            int x = S(9);
            var circle = new Rectangle(x, y + (h - S(21)) / 2, S(21), S(21));
            bool first = row.Index == 0 && report.Advice == CraftAdvice.Craft;
            WindowTheme.FillRounded(g, circle, S(11), first ? WindowTheme.AccentFill : WindowTheme.Border,
                first ? WindowTheme.AccentBorder : null);
            Label(g, (report.Completed + row.Index + 1).ToString(), Caption, circle, first ? WindowTheme.AccentSoftText : WindowTheme.Body, TextFormatFlags.HorizontalCenter);
            var orb = PriceArt.WithIcon(this, g, step.Currency, Rectangle.FromLTRB(x + S(30), y, col2 - S(5), y + h), 23);
            Label(g, PriceArt.Unit(g, step.Orb, Font, orb.Width), Font, orb, WindowTheme.Body);
            Price(g, step.Cost, countBox, WindowTheme.Secondary);
            if (conditional) Amount(g, Percent(step.Conditional), chanceBox, WindowTheme.Foreground);
            Amount(g, Percent(step.Chance), valueBox, Ice);
        }
        else
        {
            var quote = report!.Market![row.Index];
            Label(g, quote.Label, Font, nameBox, WindowTheme.Body);
            if (report.Local)
            {
                Price(g, quote.Min, countBox, WindowTheme.Secondary);
                Price(g, quote.Max, valueBox, WindowTheme.Foreground);
                return;
            }
            if (largestQuote > 0 && quote.Median is double price && nameBox.Width > S(195))
            {
                int start = nameBox.Left + S(157);
                Meter(g, new Rectangle(start, y + h / 2 - S(2), nameBox.Right - start, S(5)), price / largestQuote,
                    row.Index == 0 ? WindowTheme.Muted : Gold);
            }
            Label(g, quote.Count.ToString(), WindowTheme.Mono(9.5f), countBox, WindowTheme.Secondary, TextFormatFlags.Right);
            Price(g, quote.Median, valueBox, WindowTheme.Foreground);
        }
    }
}
