using System.Globalization;
using System.Text.Json;

namespace ExileWorth.Windows;

// The worker sends probabilities in [0,1] and prices in exalted orbs. A missing
// estimate is deliberately distinct from a measured/modelled zero.
internal sealed record CraftStep(string Orb, double? Cost, double Chance, string? Id = null, double? Conditional = null)
{
    internal string Currency => Id ?? Orb;
    internal string Name => CurrencyText.Name(Orb);
}
internal sealed record CraftQuote(string Label, double? Median, int Count, double? Min = null, double? Max = null);
internal sealed record CraftChange(string Orb, string Added, double? Cost, double? Before, double? After, string Outcome)
{
    public string Summary => Outcome switch
    {
        "hit" => "Цель достигнута",
        "lost" => "Слабый тир",
        "better" => "Ценность выросла",
        "worse" => "Ценность снизилась",
        "same" => "Ценность без изменений",
        _ => "Новое свойство"
    };
    public string Score => Before.HasValue && After.HasValue ? $" · {Before:0}% → {After:0}%" : "";
}
internal sealed record CraftPriceBand(double Low, double Price, double High)
{
    internal string Range => Low == High ? CraftResult.Money(Low) :
        $"{CraftResult.Number(Low)}–{CraftResult.Money(High)}";
}
internal sealed record CraftPath(int Step, string Orb, string Rarity, double Probability,
    double? Spent, CraftPriceBand Success);
internal sealed record CraftProjection(string Basis, bool Uncertain, CraftPriceBand Before,
    CraftPriceBand Success, double MissChance, CraftPath[] Paths, double? BreakEven = null,
    double? NetLow = null, double? NetHigh = null)
{
    internal string Source => Basis switch
    {
        "trade" => "Объявления GGG",
        "history" => "История аналогов",
        "similar" => "Похожие вещи",
        _ => "Модель",
    };
    internal string Heading => Source + (Uncertain ? " · ориентир" : "");
    internal string Summary => $"{Heading} · промах {CraftResult.Percent(MissChance)}\n" +
        $"Сейчас {Before.Range} · при успехе {Success.Range}\n" +
        (BreakEven is not null ? $"Цена для окупаемости в среднем {CraftResult.Money(BreakEven)}" :
            "Не хватает курса сферы для расчёта окупаемости.");
}
internal enum CraftAdvice { Craft, Risk, Stop, Wait, NeedData }
internal sealed record CraftResult(
    string Verdict, string Reason, string? Target = null, int? Prefixes = null, int? Suffixes = null,
    double? Chance = null, double? Expensive = null, double? Expected = null, double? Maximum = null,
    double? Budget = null, double? Threshold = null, double? Estimate = null, CraftStep[]? Steps = null,
    CraftQuote[]? Market = null, string[]? Details = null, string? Limit = null,
    double? RetryAfterMs = null, string? RateSource = null, string? ReasonCode = null,
    bool Local = false, JsonElement? Session = null, CraftChange[]? Changes = null, double? Spent = null,
    int? MaxSteps = null, string? ConfirmOrb = null, double? ScoreBefore = null, double? ScoreTarget = null,
    CraftProjection? Projection = null)
{
    internal int Completed => Changes?.Length ?? 0;
    internal double? BreakEven => Expected is > 0 && Chance is > 0 ? Expected / Chance : null;
    internal string? Progress => Changes is { Length: > 0 } ?
        $"Шаг {Completed} из {MaxSteps} · {Changes[^1].Summary}{Changes[^1].Score}" : null;
    internal string Balance => Spent.HasValue
        ? $"Потрачено ≈ {Money(Spent)} · остаток {Money(Budget)}"
        : "Нет курса предыдущей сферы";
    internal bool OfferComparison => Local && Steps is { Length: > 0 } && Advice == CraftAdvice.NeedData &&
        ReasonCode is "missing_prices" or "uncertain";
    internal string? ActionOrb => Advice == CraftAdvice.Craft ? Steps![0].Currency : ConfirmOrb;
    // Local projections must clear the threshold at their lower bound.
    // Live comparisons use the median asking price of similar items.
    internal string? Outcome => Expensive is null || Threshold is null ? null :
        Local ? $"Свойство и оценка от {Money(Threshold)}" : $"Свойство и медиана от {Money(Threshold)}";

    // A worker response without the comparison data must never become a green
    // recommendation. E.g. an interrupted market lookup may still have chances.
    internal CraftAdvice Advice
    {
        get
        {
            if (Verdict == "stop") return CraftAdvice.Stop;
            if (ReasonCode == "rate_limited" || RetryAfterMs is > 0) return CraftAdvice.Wait;
            if (Verdict is not ("go" or "risk") || Projection is { Uncertain: true } or { Basis: "model" or "similar" })
                return CraftAdvice.NeedData;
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
        _ when OfferComparison => "Сначала проверьте цены",
        _ => AdviceTitle
    };

    private string AdviceTitle => Advice switch
    {
        CraftAdvice.Craft => "Крафтить",
        CraftAdvice.Risk => "Высокий риск",
        CraftAdvice.Stop => "Не крафтить",
        CraftAdvice.Wait => "Торговля на паузе",
        _ => "Нужны данные",
    };

    internal string NextAction => Advice switch
    {
        CraftAdvice.Craft => $"Шаг {Completed + 1} · {Steps![0].Name}",
        CraftAdvice.Risk => "Одну вещь лучше продать как есть.",
        CraftAdvice.Wait => "Пока сохраните сферы.",
        CraftAdvice.Stop when ReasonCode == "already_valuable" => "Сравните цены и продавайте без крафта.",
        CraftAdvice.Stop when ReasonCode == "goal_hit" => "Стоп. Сравните цены для продажи.",
        CraftAdvice.Stop when Completed > 0 => "Больше сфер не тратьте.",
        CraftAdvice.Stop => "Оставьте вещь как есть.",
        _ when ConfirmOrb is not null => $"Вы применили «{CurrencyText.Name(ConfirmOrb)}»?",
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
                    return "Примените одну сферу и заново оцените предмет. Дальнейшие шаги зависят от результата.";
                case CraftAdvice.Risk:
                    string misses = Expensive < 0.01 ? "Более 99" : "Около " + Math.Round(100 * (1 - Expensive!.Value));
                    return $"{misses} из 100 попыток без дорогого результата. Прибыль ожидается лишь в среднем по серии.";
                case CraftAdvice.Wait:
                    return Chance is null ? "Дождитесь снятия лимита и нажмите «По рынку»."
                        : "Шансы рассчитаны без цен. После паузы нажмите «По рынку».";
                case CraftAdvice.Stop:
                    if (ReasonCode == "already_valuable" && Market is { Length: > 0 } && Market[0].Median is double price)
                        return $"Похожие вещи уже стоят {Money(price)} при пороге {Money(Threshold)}";
                    if (ReasonCode == "over_budget" && Budget is not null)
                        return Completed > 0 ? $"Остатка {Money(Budget)} не хватит на следующий шаг." : $"План не укладывается в бюджет {Money(Budget)}";
                    if (Estimate < 0) return "В среднем прирост цены не покрывает затраты на сферы.";
                    if (Estimate == 0) return "Прибавка к цене только покрывает стоимость сфер.";
                    if (ReasonCode == "below_target" && Threshold is not null)
                        return $"Даже у аналогов с нужным свойством цена ниже {Money(Threshold)}";
                    if (Verdict is "go" or "risk") return "План не проходит проверку бюджета и выгоды.";
                    return CurrencyText.Localize(Reason);
                default:
                    if (OfferComparison && Projection is { Uncertain: true, NetHigh: <= 0 })
                        return "Даже верхняя оценка прироста не покрывает расходы в среднем. Сверьте цены с GGG.";
                    if (OfferComparison && Projection is { Uncertain: true, NetLow: < 0, NetHigh: > 0 })
                        return "Разброс цен допускает и прибыль, и убыток. Сравните с предложениями на GGG.";
                    if (OfferComparison && ReasonCode == "missing_prices")
                        return Steps!.Any(step => step.Cost is null)
                            ? "Нет курса одной из сфер. Уточните стоимость и бюджет по рынку."
                            : "В локальной истории мало аналогов. Сравните цены до и после улучшения.";
                    return Verdict is "go" or "risk" ? "Не хватает данных для надёжной оценки выгоды." : CurrencyText.Localize(Reason);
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
        string number = Number(value, signed);
        return number == "—" ? number : number + " " + CurrencyText.Short("exalted");
    }

    internal static string Number(double? value, bool signed = false)
    {
        if (value is not double amount || !double.IsFinite(amount)) return "—";
        double abs = Math.Abs(amount);
        if (abs is > 0 and < 0.01) return signed ? "≈0" : "<0,01";
        string sign = amount < 0 ? "−" : signed && amount > 0 ? "+" : "";
        return sign + abs.ToString(abs < 10 ? "0.##" : "#,0.#", Russian);
    }

    internal IEnumerable<string> Notes()
    {
        if (Changes is { Length: > 0 })
        {
            for (int i = 0; i < Changes.Length; i++)
                yield return $"{i+1}. {CurrencyText.Name(Changes[i].Orb)} · {Money(Changes[i].Cost)} · {Changes[i].Added}";
            yield return "Расход рассчитан по обычным сферам из плана. Описание вещи не сообщает, какую валюту вы применили.";
        }
        if (Projection is { } projected)
        {
            yield return "Показаны цены при выпадении цели. Цена при промахе условно прежняя. " +
                "Потеря свободного места может удешевить вещь.";
            if (projected.NetLow.HasValue && projected.NetHigh.HasValue)
                yield return $"Средний итог с учётом разброса цен · от {Money(projected.NetLow, true)} до {Money(projected.NetHigh, true)}";
            foreach (var path in projected.Paths)
            {
                string rarity = path.Rarity == "magic" ? "волшебная" : "редкая";
                yield return $"Шаг {Completed + path.Step} · {CurrencyText.Name(path.Orb)} · первый успех на этом шаге {Percent(path.Probability)}. " +
                    $"Вещь {rarity} · ориентир {Money(path.Success.Price)} · суммарный расход на оставшихся шагах {Money(path.Spent)}";
            }
        }
        if (BreakEven is not null)
            yield return $"Окупаемость · прирост {Money(BreakEven)} при успехе. Средний расход делим на шанс цели, при промахе считаем цену прежней.";
        if (Advice is CraftAdvice.Risk or CraftAdvice.Craft)
            yield return "Плюс в среднем не гарантирует прибыль на одной вещи. Если шанс дорогого результата ниже 50%, риск помечен отдельно.";
        if (CurrencyText.Localize(Reason) != Explanation && Verdict == "stop") yield return CurrencyText.Localize(Reason);
        foreach (var detail in Details ?? [])
        {
            if (string.IsNullOrWhiteSpace(detail)) continue;
            // Rate notes are emitted by the worker as "1 <trade id> ≈ <amount> ex.".
            int separator = detail.IndexOf(" ≈ ", StringComparison.Ordinal);
            if (separator > 2 && detail.StartsWith("1 ", StringComparison.Ordinal) && detail.EndsWith(" ex.", StringComparison.Ordinal))
                yield return $"1 × {CurrencyText.Name(detail[2..separator])}{detail[separator..^3]}{CurrencyText.Short("exalted")}";
            else yield return CurrencyText.Localize(detail);
        }
        foreach (var quote in Market ?? [])
            if (quote.Count >= 3 && quote.Min is not null && quote.Max is not null)
                yield return $"{quote.Label} · {Money(quote.Min)} – {Money(quote.Max)}";
    }

    // Also expose the drawing's text to Windows accessibility tools without
    // introducing focusable controls over the game.
    internal string Describe()
    {
        List<string?> lines = [Title, NextAction, Explanation, Target];
        if (Projection is { } projection) lines.Add(projection.Summary);
        if (Progress is not null) lines.AddRange([Progress, Changes![^1].Added, Balance]);
        if (ScoreBefore.HasValue && ScoreTarget.HasValue)
            lines.Add($"Ценность сейчас и с целью · {ScoreBefore:0}% → {ScoreTarget:0}%");
        if (Prefixes is not null && Suffixes is not null)
            lines.Add($"Префиксы {Prefixes}/3 · Суффиксы {Suffixes}/3");
        if (Chance is not null)
        {
            lines.Add($"Шанс цели {Percent(Chance)}");
            if (Outcome is not null) lines.Add($"{Outcome} · {Percent(Expensive)}");
            lines.Add($"Средний расход {Money(Expected)}");
            if (Estimate is not null) lines.Add($"Средняя прибыль {Money(Estimate, true)}");
            else if (BreakEven is not null) lines.Add($"Нужен прирост {Money(BreakEven, true)}");
        }
        if (Maximum is not null) lines.Add($"Максимум {Money(Maximum)} из {Money(Budget)}");
        if (Limit is not null) lines.Add(CurrencyText.Localize(Limit));
        foreach (var step in Steps ?? [])
            lines.Add($"{step.Name} · {Money(step.Cost)} · шаг {Percent(step.Conditional)} · суммарный шанс {Percent(step.Chance)}");
        foreach (var quote in Market ?? [])
            lines.Add(Local ? $"{quote.Label} · {Money(quote.Min)} – {Money(quote.Max)}"
                : $"{quote.Label} · медиана {Money(quote.Median)} · продавцов {quote.Count}");
        if (OfferComparison) lines.Add("Сравнить цены на GGG");
        lines.AddRange(Notes());
        return string.Join(Environment.NewLine, lines.Where(line => !string.IsNullOrWhiteSpace(line)));
    }
}
