using System.Globalization;
using System.Text.Json;

namespace ExileWorth.Windows;

// The worker sends probabilities in [0,1] and prices in exalted orbs. A missing
// estimate is deliberately distinct from a measured/modelled zero.
internal sealed record CraftStep(string Orb, double? Cost, double Chance, string? Id = null, double? Conditional = null);
internal sealed record CraftQuote(string Label, double? Median, int Count, double? Min = null, double? Max = null);
internal sealed record CraftChange(string Orb, string Added, double? Cost, double? Before, double? After, string Outcome)
{
    public string Summary => Outcome switch
    {
        "hit" => "Цель достигнута",
        "lost" => "Слабый тир",
        "better" => "Спрос вырос",
        "worse" => "Спрос снизился",
        "same" => "Спрос без изменений",
        _ => "Новое свойство"
    };
    public string Score => Before.HasValue && After.HasValue ? $" · {Before:0} → {After:0} из 100" : "";
}
internal enum CraftAdvice { Craft, Risk, Stop, Wait, NeedData }
internal sealed record CraftResult(
    string Verdict, string Reason, string? Target = null, int? Prefixes = null, int? Suffixes = null,
    double? Chance = null, double? Expensive = null, double? Expected = null, double? Maximum = null,
    double? Budget = null, double? Threshold = null, double? Estimate = null, CraftStep[]? Steps = null,
    CraftQuote[]? Market = null, string[]? Details = null, string? Limit = null,
    double? RetryAfterMs = null, string? RateSource = null, string? ReasonCode = null,
    bool Local = false, JsonElement? Session = null, CraftChange[]? Changes = null, double? Spent = null,
    int? MaxSteps = null, string? ConfirmOrb = null, double? ScoreBefore = null, double? ScoreTarget = null)
{
    internal int Completed => Changes?.Length ?? 0;
    internal double? BreakEven => Expected is > 0 && Chance is > 0 ? Expected / Chance : null;
    internal string? Progress => Changes is { Length: > 0 } ?
        $"Шаг {Completed} из {MaxSteps} · {Changes[^1].Summary}{Changes[^1].Score}" : null;
    internal string Balance => $"По плану потрачено {Money(Spent)}" + (Spent.HasValue ? $" · осталось {Money(Budget)}" : "");

    // A worker response without the comparison data must never become a green
    // recommendation. E.g. an interrupted market lookup may still have chances.
    internal CraftAdvice Advice
    {
        get
        {
            if (Verdict == "stop") return CraftAdvice.Stop;
            if (ReasonCode == "rate_limited" || RetryAfterMs is > 0) return CraftAdvice.Wait;
            if (Verdict is not ("go" or "risk")) return CraftAdvice.NeedData;
            if (Market is not { Length: >= 2 } || !Market.All(q => q.Median is > 0 &&
                (Local ? q.Min is > 0 && q.Min <= q.Median && q.Median <= q.Max : q.Count >= 3)) ||
                Steps is not { Length: > 0 } || !Steps.All(s => s is { Cost: > 0 } && !string.IsNullOrWhiteSpace(s.Orb)) ||
                string.IsNullOrWhiteSpace(Target) || Chance is not (> 0 and <= 1) ||
                Expensive is not (>= 0 and <= 1) || Expensive > Chance + 1e-8 ||
                Estimate is null || Threshold is not > 0 || Expected is not > 0 ||
                Maximum is not > 0 || Budget is not > 0)
                return CraftAdvice.NeedData;
            if (Estimate <= 0 || Expensive <= 0 || Maximum > Budget || Market[0].Median >= Threshold)
                return CraftAdvice.Stop;
            if (!Market.Skip(1).Any(q => q.Median >= Threshold)) return CraftAdvice.NeedData;
            return Verdict == "risk" || Expensive < 0.5 ? CraftAdvice.Risk : CraftAdvice.Craft;
        }
    }

    internal string Title => ReasonCode switch
    {
        "confirm_step" => "Та же вещь?",
        "goal_hit" => "Цель достигнута",
        "goal_lost" or "step_limit" => "Остановиться",
        "missing_prices" or "uncertain" when Local && Chance is > 0 => "Пока не крафтить",
        _ => AdviceTitle
    };

    private string AdviceTitle => Advice switch
    {
        CraftAdvice.Craft => "Крафтить",
        CraftAdvice.Risk => "Выгодно, но рискованно",
        CraftAdvice.Stop => "Не крафтить",
        CraftAdvice.Wait => "Подождать цен",
        _ => "Нужны данные",
    };

    internal string NextAction => Advice switch
    {
        CraftAdvice.Craft => $"Шаг {Completed + 1} · {Steps![0].Orb} за {Money(Steps[0].Cost)}",
        CraftAdvice.Risk => "Для одной вещи лучше пропустить.",
        CraftAdvice.Wait => "Сохраните сферы. Повторите расчёт после паузы.",
        CraftAdvice.Stop when ReasonCode == "already_valuable" => "Сравните цены и продавайте без крафта.",
        CraftAdvice.Stop when ReasonCode == "goal_hit" => "Стоп. Сравните цены для продажи.",
        CraftAdvice.Stop when Completed > 0 => "Больше сфер не тратьте.",
        CraftAdvice.Stop => "Оставьте вещь как есть.",
        _ when ConfirmOrb is not null => $"Вы применили «{ConfirmOrb}»?",
        _ when Local && BreakEven is not null =>
            $"Для окупаемости при успехе нужно прибавить {Money(BreakEven)} к цене.",
        _ when ReasonCode == "missing_prices" || Verdict is "go" or "risk" =>
            "Не тратьте сферы до проверки цен.",
        _ => "Пока не тратьте сферы.",
    };

    internal string Explanation
    {
        get
        {
            switch (Advice)
            {
                case CraftAdvice.Craft:
                case CraftAdvice.Risk:
                    string net = Estimate < 0.01 ? "меньше 0,01 ex прибыли" : Money(Estimate, true);
                    string average = $"В среднем по серии {net} за вещь с учётом затрат.";
                    if (Advice == CraftAdvice.Craft) return average + " После первого шага оцените вещь заново.";
                    string misses = Expensive < 0.01 ? "Более 99" : "Около " + Math.Round(100 * (1 - Expensive!.Value));
                    return average + Environment.NewLine + $"{misses} из 100 попыток без дорогого результата.";
                case CraftAdvice.Wait:
                    return "Торговля временно ограничена. Выгоду пока не оценить.";
                case CraftAdvice.Stop:
                    if (ReasonCode == "already_valuable" && Market is { Length: > 0 } && Market[0].Median is double price)
                        return $"Похожие вещи уже стоят {Money(price)} при пороге {Money(Threshold)}.";
                    if (ReasonCode == "over_budget" && Budget is not null)
                        return Completed > 0 ? $"Остатка {Money(Budget)} не хватит на следующий шаг." : $"План не укладывается в бюджет {Money(Budget)}.";
                    if (Estimate < 0) return $"После затрат на сферы в среднем {Money(Estimate, true)} за вещь.";
                    if (Estimate == 0) return "Прибавка к цене только покрывает стоимость сфер.";
                    if (ReasonCode == "below_target" && Threshold is not null)
                        return $"Даже у аналогов с нужным свойством медиана ниже {Money(Threshold)}.";
                    if (Verdict is "go" or "risk") return "План не проходит проверку бюджета и выгоды.";
                    return Reason;
                default:
                    return Verdict is "go" or "risk" ? "Не хватает данных для надёжной оценки выгоды." : Reason;
            }
        }
    }

    private static readonly CultureInfo Russian = CultureInfo.GetCultureInfo("ru-RU");

    internal static string Percent(double? value) => value switch
    {
        null => "—",
        > 0 and < 0.001 => "<0,1%",
        >= 0.4995 and < 0.5 => "<50%",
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
        if (Changes is { Length: > 0 })
        {
            for (int i = 0; i < Changes.Length; i++)
                yield return $"{i+1}. {Changes[i].Orb} · {Money(Changes[i].Cost)} · {Changes[i].Added}";
            yield return "Расход рассчитан по обычным сферам из плана. Описание вещи не сообщает, какую валюту вы применили.";
        }
        if (BreakEven is not null)
            yield return $"Окупаемость · прирост {Money(BreakEven)} при успехе. Средний расход делим на шанс цели, при промахе считаем цену прежней.";
        if (Advice is CraftAdvice.Risk or CraftAdvice.Craft)
            yield return "Плюс в среднем не гарантирует прибыль на одной вещи. Если шанс дорогого результата ниже 50%, риск помечен отдельно.";
        if (Reason != Explanation && Verdict == "stop") yield return Reason;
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
        List<string?> lines = [Title, NextAction, Explanation, Target];
        if (Progress is not null) lines.AddRange([Progress, Changes![^1].Added, Balance]);
        if (ScoreBefore.HasValue && ScoreTarget.HasValue)
            lines.Add($"Спрос сейчас и с целью · {ScoreBefore:0} → {ScoreTarget:0} из 100");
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
            lines.Add($"{step.Orb} · {Money(step.Cost)} · шаг {Percent(step.Conditional)} · суммарный шанс {Percent(step.Chance)}");
        foreach (var quote in Market ?? [])
            lines.Add(Local ? $"{quote.Label} · {Money(quote.Min)} – {Money(quote.Max)}"
                : $"{quote.Label} · медиана {Money(quote.Median)} · продавцов {quote.Count}");
        lines.AddRange(Notes());
        return string.Join(Environment.NewLine, lines.Where(line => !string.IsNullOrWhiteSpace(line)));
    }
}
