namespace ExileWorth.Windows;

internal sealed record GearFactor(string Label, int Points, string Kind);
internal sealed record BulkFact(string Label, string Value);

internal sealed record QuickEstimate(string Basis, string Source, string Reason, string Confidence, double? Low = null,
    double? High = null, double? Unit = null, double? Score = null, long? At = null, long? Sample = null,
    long? Quantity = null, string? Build = null, string? League = null, double? Share = null,
    double? DivineRate = null, double? ChaosRate = null, BulkFact[]? Bulk = null,
    GearFactor[]? Factors = null, int? BuildFit = null, int? BuildBonusPct = null, string? BuildDate = null)
{
    private static string Price(double value) => value switch
    {
        >= 10000 => value.ToString("N0"),
        >= 100 => value.ToString("0.#"),
        >= 1 => value.ToString("0.##"),
        >= 0.0001 => value.ToString("0.####"),
        _ => "<0,0001"
    };
    public string Amount => Low is not > 0 ? "Нет цены"
        : (High > Low && Price(High.Value) != Price(Low.Value)
            ? $"{Price(Low.Value)}–{Price(High.Value)}" : Price(Low.Value)) + " ex";
    public string Label => Basis switch
    {
        "exchange" => Quantity > 1 ? $"За {Quantity} шт." : "Биржевой курс",
        "unique" => "Ориентир по базе",
        "listings" => Confidence == "low" ? "Грубая оценка" : "Цены аналогов",
        "model" => "Ориентир · модель",
        "materials" => "Расход на сферы",
        _ => "Нужна проверка",
    };
    public string Feature => Basis switch
    {
        "exchange" when Unit > 0 => $"1 шт. ≈ {Price(Unit.Value)} ex" + (Sample > 0 ? $"   ·   объём {Sample:N0} шт." : ""),
        _ when Score != null => $"Ценность   {Score:0}%" + (Build is null ? "" : "    ·    " + Build),
        "unique" => $"Объявлений в индексе   {Sample:N0}",
        _ => "Проверьте предложения в выбранной лиге"
    };
    public bool HasFactors => Score is not null && Factors is { Length: > 0 };
    public string Match => Build != null && BuildFit is int fit && Share is > 0
        ? $"Совпадение {fit}%   ·   в лиге ≈{Share:0.##}%" +
            (BuildBonusPct is > 0 ? $"   ·   к модели +{BuildBonusPct}%" : "")
        : Reason;
    public string Footnote
    {
        get
        {
            if (At is not > 0 or > 253402300799999) return Source;
            var age = DateTimeOffset.UtcNow - DateTimeOffset.FromUnixTimeMilliseconds(At.Value);
            string time = age.TotalHours >= 1 ? $"{(int)age.TotalHours} ч" : $"{Math.Max(0, (int)age.TotalMinutes)} мин";
            return $"{Source}   ·   {time} назад" + (Confidence == "low" ? "   ·   низкая точность" : "");
        }
    }
    public (string Caption, string Value)[] Facts()
    {
        if (Basis is ("exchange" or "unique" or "listings" or "model") && Low is > 0)
        {
            string Convert(double rate, string currency)
            {
                string low = Price(Low.Value / rate), high = Price((High ?? Low.Value) / rate);
                return (low == high ? low : $"{low}–{high}") + " " + currency;
            }
            var rows = new List<(string, string)>();
            if (Bulk is { Length: > 0 }) rows.AddRange(Bulk.Select(row => (row.Label, row.Value)));
            if (DivineRate is > 0) rows.Add(("Божественные сферы", Convert(DivineRate.Value, "div")));
            if (ChaosRate is > 0) rows.Add(("Сферы хаоса", Convert(ChaosRate.Value, "chaos")));
            return rows.ToArray();
        }
        if (Build is not null && Share is > 0)
            return [("Подходит для билда", Build), ("Доля в выборке лиги", $"≈ {Share:0.0}%")];
        return [];
    }
    public string Hint => Basis switch
    {
        "model" => "Диапазон по свойствам, без подтверждения объявлениями.\nПоиск по торговле уточнит цену.",
        "exchange" when Bulk is { Length: > 0 } => "Цены предложений указаны за партии. Детали в «Опт TFT».",
        "exchange" => "За сколько можно обменять сейчас?\nНажмите «Поиск» для проверки предложений биржи.",
        "unique" => "Цена зависит от значений свойств и гнёзд.\nПроверьте похожие варианты через «Поиск».",
        "materials" => "Цены продажи пока нет. Вверху показан расход на сферы.\nНажмите «Поиск», чтобы сравнить с объявлениями.",
        "listings" when Confidence == "low" => "Мало точных совпадений. Сверьте свойства и цены.\n«Поиск» покажет актуальные предложения.",
        "listings" => "Ориентир из недавних объявлений этой лиги.\n«Поиск» обновит список продавцов.",
        _ => "Для этой вещи нужен поиск по торговле.\nБез подходящих данных цена может быть ошибочной."
    };
    public string Describe()
    {
        string details = HasFactors ? "\n" + string.Join("\n", Factors!.Select(f => $"{f.Label}   {f.Points:+0;-0;0}")) : "";
        string date = BuildDate is null ? "" : $"\nВыборка билдов от {BuildDate}";
        return $"{Label} · {Amount}\n{Feature}\n{Match}\n{Footnote}" + date + details;
    }
}

internal sealed partial class PriceHeader
{
    private QuickEstimate? quick;
    private ListingView? boundList;
    internal bool DetailsOpen { get; private set; }
    internal void BindDetails(ListingView view) => boundList = view;
    internal QuickEstimate? Details => DetailsOpen ? quick : null;
    protected override void OnClick(EventArgs e)
    {
        base.OnClick(e);
        ToggleDetails();
    }
    internal void ToggleDetails()
    {
        if (boundList is null || typical is null || quick?.HasFactors != true) return;
        DetailsOpen = !DetailsOpen;
        boundList.Preview = Details;
        Invalidate();
    }
    private Font ValueFont => WindowTheme.Mono(compact ? 12f : 15f, FontStyle.Bold);
    private Font FeatureFont => WindowTheme.Sans(compact ? 9f : 10f, FontStyle.Bold);
    private int TopHeight => Math.Max(Line(TitleFont), Line(ValueFont)) + this.Px(4);
    private int QuickHeight => TopHeight + Line(FeatureFont) + Line(MetaFont) * 3 + this.Px(39);
    private void DrawQuick(Graphics g, QuickEstimate q)
    {
        int pad = this.Px(compact ? 12 : 4), w = Width - 2 * pad, y = this.Px(7);
        if (w <= 0) return;
        const TextFormatFlags flags = TextFormatFlags.NoPadding | TextFormatFlags.SingleLine |
            TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix;
        void Draw(string value, Font font, Color ink, int h, int left = 0, int? width = null, bool right = false) =>
            TextRenderer.DrawText(g, value, font, new Rectangle(pad + left, y, Math.Max(0,width ?? w), h), ink,
                flags | (right ? TextFormatFlags.Right : TextFormatFlags.Left));
        int gap = this.Px(10), h = Line(MetaFont) + this.Px(3);
        string amount = typical is null ? q.Amount : $"{WindowTheme.Amount(typical.Amount)} {WindowTheme.ShortCurrency(typical.Currency)}";
        int right = Math.Min(w * 2 / 3, Math.Max(this.Px(135), TextRenderer.MeasureText(g, amount, ValueFont, Size.Empty, TextFormatFlags.NoPadding).Width + this.Px(3)));
        Draw(typical is null ? "ПРЕДВАРИТЕЛЬНО" : $"GGG   ·   {total:N0} объявл.", MetaFont, WindowTheme.AccentSoftText, h, 0, w - right);
        Draw(typical is null ? q.Label : DetailsOpen ? "К ценам GGG   ▴" : "Разбор цены   ▾", MetaFont, typical is null ? WindowTheme.Secondary : WindowTheme.AccentSoftText, h, w - right, right, true);
        y += h;
        Draw(title, TitleFont, WindowTheme.Foreground, TopHeight, 0, w - right - gap);
        Draw(amount, ValueFont, typical != null ? WindowTheme.UpText : q.Low is null ? WindowTheme.Muted : q.Basis == "materials" ? WindowTheme.Gold : WindowTheme.AccentSoftText,
            TopHeight, w - right, right, true);
        y += TopHeight + this.Px(5);
        var track = new Rectangle(pad, y, w, this.Px(3));
        WindowTheme.FillRounded(g, track, 1, WindowTheme.BorderStrong);
        if (q.Score is > 0)
        {
            track.Width = Math.Max(2, (int)(w * Math.Clamp(q.Score.Value, 0, 100) / 100));
            WindowTheme.FillRounded(g, track, 1, WindowTheme.Accent);
        }
        y += this.Px(9);
        Draw(q.Feature, FeatureFont, WindowTheme.Body, Line(FeatureFont) + this.Px(2));
        y += Line(FeatureFont) + this.Px(4);
        Draw(q.Match, MetaFont, WindowTheme.Secondary, h);
        y += h;
        string detail = typical is not null && q.Low is > 0 ? $"{q.Label}   {q.Amount}   ·   {q.Footnote}" : q.Footnote;
        Draw(detail, MetaFont, WindowTheme.Muted, h);
    }
}
