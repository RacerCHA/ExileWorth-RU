namespace ExileWorth.Windows;

internal sealed record GearFactor(string Label, int Points, string Kind);
internal sealed record BulkFact(string Label, string Value);

internal sealed record QuickEstimate(string Basis, string Source, string Reason, string Confidence, double? Low = null,
    double? High = null, double? Unit = null, double? Score = null, long? At = null, long? Sample = null,
    long? Quantity = null, string? Build = null, string? League = null, double? Share = null,
    double? DivineRate = null, double? ChaosRate = null, BulkFact[]? Bulk = null,
    GearFactor[]? Factors = null, int? BuildFit = null, int? BuildBonusPct = null, string? BuildDate = null, double? Suggested = null)
{
    private static string Price(double value) => value switch
    {
        >= 10000 => value.ToString("N0", WindowTheme.Russian),
        >= 100 => value.ToString("0.#", WindowTheme.Russian),
        >= 1 => value.ToString("0.##", WindowTheme.Russian),
        >= 0.0001 => value.ToString("0.####", WindowTheme.Russian),
        _ => "<0,0001"
    };
    public string AmountNumber => Low is not > 0 ? "Нет цены"
        : High > Low && Price(High.Value) != Price(Low.Value)
            ? $"{Price(Low.Value)}–{Price(High.Value)}" : Price(Low.Value);
    internal string? Suggestion => Suggested is > 0 && Basis is "model" or "listings" ? Price(Suggested.Value) : null;
    public string Amount => Low is > 0 ? $"{AmountNumber} {CurrencyText.Short("exalted")}" : AmountNumber;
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
        "exchange" when Unit > 0 => $"1 шт. ≈ {Price(Unit.Value)} {CurrencyText.Short("exalted")}" + (Sample > 0 ? $"   ·   объём {Sample:N0} шт." : ""),
        _ when Score != null => $"Ценность   {Score:0}%" + (Build is null ? "" : "    ·    " + Build),
        "unique" => $"Объявлений в индексе   {Sample:N0}",
        _ => "Проверьте предложения в выбранной лиге"
    };
    public bool HasFactors => Score is not null && Factors is { Length: > 0 };
    public string Match => Build != null && BuildFit is int fit && Share is > 0
        ? $"Совпадение {fit}%   ·   в лиге ≈{Share:0.##}%" +
            (BuildBonusPct is > 0 ? $"   ·   к модели +{BuildBonusPct}%" : "")
        : CurrencyText.Localize(Reason);
    public string Footnote
    {
        get
        {
            if (At is not > 0 or > 253402300799999) return CurrencyText.Localize(Source);
            var age = DateTimeOffset.UtcNow - DateTimeOffset.FromUnixTimeMilliseconds(At.Value);
            string time = age.TotalHours >= 1 ? $"{(int)age.TotalHours} ч" : $"{Math.Max(0, (int)age.TotalMinutes)} мин";
            return $"{CurrencyText.Localize(Source)}   ·   {time} назад" + (Confidence == "low" ? "   ·   низкая точность" : "");
        }
    }
    public (string Caption, string Value, string? Currency)[] Facts()
    {
        if (Basis is ("exchange" or "unique" or "listings" or "model") && Low is > 0)
        {
            string Convert(double rate)
            {
                string low = Price(Low.Value / rate), high = Price((High ?? Low.Value) / rate);
                return low == high ? low : $"{low}–{high}";
            }
            var rows = new List<(string, string, string?)>();
            if (Bulk is { Length: > 0 }) rows.AddRange(Bulk.Select(row =>
                (CurrencyText.Localize(row.Label), CurrencyText.Localize(row.Value), CurrencyText.Find(row.Value))));
            if (DivineRate is > 0) rows.Add((CurrencyText.Name("divine"), Convert(DivineRate.Value), "divine"));
            if (ChaosRate is > 0) rows.Add((CurrencyText.Name("chaos"), Convert(ChaosRate.Value), "chaos"));
            return rows.ToArray();
        }
        if (Build is not null && Share is > 0)
            return [("Подходит для билда", Build, null), ("Доля в выборке лиги", $"≈ {Share:0.0}%", null)];
        return [];
    }
    public string Hint => Basis switch
    {
        "model" => "Диапазон по свойствам, без подтверждения объявлениями.\nПоиск по торговле уточнит цену.",
        "exchange" when Bulk is { Length: > 0 } => "Цены предложений указаны за партии. Детали в «Опт TFT».",
        "exchange" => "Стоимость по последнему снимку биржи.\n«Поиск» запросит текущие предложения.",
        "unknown" when Quantity > 0 => "В снимке этой лиги нет цены.\n«Поиск» запросит предложения вручную.",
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
        string amount = typical is null ? q.Suggestion ?? q.AmountNumber : WindowTheme.Amount(typical.Amount);
        string? currency = typical?.Currency ?? (q.Low > 0 ? "exalted" : null);
        int icon = currency is null ? 0 : this.Px(25);
        int amountWidth = TextRenderer.MeasureText(g, amount, ValueFont, Size.Empty, TextFormatFlags.NoPadding).Width;
        string unit = currency is null ? "" : PriceArt.Unit(g, currency, MetaFont, w / 2 - icon - amountWidth - gap, amount);
        int unitWidth = unit.Length > 0
            ? TextRenderer.MeasureText(g, unit, MetaFont, Size.Empty, TextFormatFlags.NoPadding).Width + this.Px(5) : 0;
        int priceWidth = Math.Min(w * 3 / 4, amountWidth + icon + unitWidth + this.Px(2));
        int right = Math.Max(priceWidth, this.Px(135));
        Draw(typical is null ? "ПРЕДВАРИТЕЛЬНО" : $"GGG   ·   {total:N0} объявл.", MetaFont, WindowTheme.AccentSoftText, h, 0, w - right);
        Draw(typical is null ? q.Label : "Типичная цена", MetaFont, WindowTheme.Secondary, h, w - right, right, true);
        y += h;
        var titleBox = new Rectangle(pad, y, Math.Max(0, w - priceWidth - gap), TopHeight);
        WindowTheme.Text(g, title, TitleFont, PriceArt.WithIcon(this, g, iconName, titleBox, 21, matchedIconUrl), WindowTheme.Foreground, flags);
        var price = PriceArt.WithIcon(this, g, currency, new Rectangle(pad + w - priceWidth, y, priceWidth, TopHeight), 20);
        var ink = typical != null ? WindowTheme.UpText : q.Low is not > 0 ? WindowTheme.Muted
            : q.Basis == "materials" ? WindowTheme.Gold : WindowTheme.AccentSoftText;
        Draw(amount, ValueFont, ink, TopHeight, price.X - pad, price.Width - unitWidth, true);
        if (unitWidth > 0) Draw(unit, MetaFont, ink, TopHeight, w - unitWidth, unitWidth, true);
        y += TopHeight + this.Px(5);
        var track = new Rectangle(pad, y, w, this.Px(3));
        WindowTheme.FillRounded(g, track, 1, WindowTheme.BorderStrong);
        if (q.Score is > 0)
        {
            track.Width = Math.Max(2, (int)(w * Math.Clamp(q.Score.Value, 0, 100) / 100));
            WindowTheme.FillRounded(g, track, 1, WindowTheme.Accent);
        }
        y += this.Px(9);
        var feature = new Rectangle(pad, y, w, Line(FeatureFont) + this.Px(2));
        if (q.Basis == "exchange" && q.Unit is > 0) feature = PriceArt.WithIcon(this, g, "exalted", feature, 16);
        WindowTheme.Text(g, q.Feature, FeatureFont, feature, WindowTheme.Body, flags);
        y += Line(FeatureFont) + this.Px(4);
        Draw(q.Match, MetaFont, WindowTheme.Secondary, h);
        y += h;
        string detail = typical is not null && q.Low is > 0 ? $"{q.Label}   {q.Amount}   ·   {q.Footnote}"
            : q.Suggestion != null ? $"Диапазон {q.Amount}   ·   {q.Footnote}" : q.Footnote;
        var foot = new Rectangle(pad, y, w, h);
        if ((typical is not null || q.Suggestion != null) && q.Low is > 0) foot = PriceArt.WithIcon(this, g, "exalted", foot, 15);
        WindowTheme.Text(g, detail, MetaFont, foot, WindowTheme.Muted, flags);
    }
}
