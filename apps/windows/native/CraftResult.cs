using System.Globalization;

namespace ExileWorth.Windows;

// The worker sends probabilities in [0,1] and prices in exalted orbs. A missing
// estimate is deliberately distinct from a measured/modelled zero.
internal sealed record CraftStep(string Orb, double Cost, double Chance, string? Id = null);
internal sealed record CraftQuote(string Label, double? Median, int Count, double? Min = null, double? Max = null);
internal sealed record CraftResult(
    string Verdict, string Reason, string? Target = null, int? Prefixes = null, int? Suffixes = null,
    double? Chance = null, double? Expensive = null, double? Expected = null, double? Maximum = null,
    double? Budget = null, double? Threshold = null, double? Estimate = null, CraftStep[]? Steps = null,
    CraftQuote[]? Market = null, string[]? Details = null, string? Limit = null,
    double? RetryAfterMs = null, string? RateSource = null)
{
    internal string Title => Verdict switch { "go" => "Можно начать", "stop" => "Стоп", _ => "Нет данных" };
    private static readonly CultureInfo Russian = CultureInfo.GetCultureInfo("ru-RU");

    internal static string Percent(double? value) => value switch
    {
        null => "—",
        > 0 and < 0.001 => "<0,1%",
        > 0.999 and < 1 => ">99,9%",
        _ => (value.Value * 100).ToString("0.#", Russian) + "%",
    };

    internal static string Money(double? value, bool signed = false)
    {
        if (value is not double amount || !double.IsFinite(amount)) return "—";
        double abs = Math.Abs(amount);
        if (abs is > 0 and < 0.01) return signed ? "≈0 ex" : "<0,01 ex";
        string sign = amount < 0 ? "−" : signed && amount > 0 ? "+" : "";
        return sign + abs.ToString(abs < 10 ? "0.##" : "#,0.#", Russian) + " ex";
    }

    internal IEnumerable<string> Notes()
    {
        foreach (var detail in Details ?? [])
            if (!string.IsNullOrWhiteSpace(detail)) yield return detail;
        foreach (var quote in Market ?? [])
            if (quote.Count >= 3 && quote.Min is not null && quote.Max is not null)
                yield return $"{quote.Label} · {Money(quote.Min)} – {Money(quote.Max)}";
    }

    // Also expose the drawing's text to Windows accessibility tools without
    // introducing focusable controls over the game.
    internal string Describe()
    {
        List<string?> lines = [Title, Reason, Target];
        if (Prefixes is not null && Suffixes is not null)
            lines.Add($"Префиксы {Prefixes}/3 · Суффиксы {Suffixes}/3");
        if (Chance is not null)
        {
            lines.Add($"Шанс цели {Percent(Chance)} · Цель с медианой от {Money(Threshold)} {Percent(Expensive)}");
            lines.Add($"Средний расход {Money(Expected)} · Средняя разница после затрат {Money(Estimate, true)}");
        }
        if (Maximum is not null) lines.Add($"Максимум {Money(Maximum)} из {Money(Budget)}");
        lines.Add(Limit);
        foreach (var step in Steps ?? [])
            lines.Add($"{step.Orb} · {Money(step.Cost)} · суммарный шанс {Percent(step.Chance)}");
        foreach (var quote in Market ?? [])
            lines.Add($"{quote.Label} · медиана {Money(quote.Median)} · продавцов {quote.Count}");
        lines.AddRange(Notes());
        return string.Join(Environment.NewLine, lines.Where(line => !string.IsNullOrWhiteSpace(line)));
    }
}
