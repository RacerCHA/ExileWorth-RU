using System.Text.RegularExpressions;

namespace ExileWorth.Windows;

// A pin opts into combining visible pages. The count hint is a lower bound:
// adding page counts would double-count offers visible on both sides of a scroll.
internal sealed class RewardPages
{
    private string[] saved = [];
    private (string League, int Revision, nint Game) scope;
    private long expires;
    public int Scans { get; private set; }
    public void Reset() { saved = []; Scans = 0; }
    public bool CanContinue(string league, int revision, nint game, long now) =>
        Scans > 0 && scope == (league, revision, game) && now < expires && HasList(saved);

    private static bool HasList(string[] page) =>
        page.Length >= 3 && page[0].StartsWith("#visible=") &&
        int.TryParse(page[0].AsSpan(9), out int count) && count >= 3;

    // Match Mac page identity without rewriting the original OCR or merging different stack sizes.
    private static string PageKey(string row) =>
        Regex.Replace(row.Replace('’', '\'').Replace('×', 'x'), @"^[IiLl][Xx]\s", "1x ");

    // A wheel movement may only change the tooltip, or hit the end of the list.
    // Never start a new comparison or replace earlier offers on that event.
    public string[]? AppendScroll(string[] page, string league, int revision, nint game, long now)
    {
        if (!CanContinue(league, revision, game, now) || !HasList(page) ||
            !page.Skip(1).Select(PageKey).Except(saved.Select(PageKey), StringComparer.OrdinalIgnoreCase).Any()) return null;
        return Add(page, true, league, revision, game, now);
    }

    public string[] Add(string[] page, bool pinned, string league, int revision, nint game, long now)
    {
        if (!pinned || scope != (league, revision, game) || now >= expires) Reset();
        if (page.Length == 0) return saved;
        scope = (league, revision, game);
        expires = now + 300_000;
        Scans++;
        var all = saved.Concat(page).DistinctBy(PageKey, StringComparer.OrdinalIgnoreCase).ToArray();
        int visible = all.Where(x => x.StartsWith("#visible="))
            .Select(x => int.TryParse(x[9..], out int n) ? n : 0).DefaultIfEmpty().Max();
        saved = [$"#visible={visible}", .. all.Where(x => !x.StartsWith("#visible="))];
        return saved;
    }
}

internal static class Runeshapes
{
    // A copied item goes straight to the parser, including catalogue items
    // with a class but no rarity. Only fall back to OCR for non-item text.
    internal static bool NeedsScan(string text) => !Regex.IsMatch(text,
        @"^[\uFEFF\t\p{Zs}]*(?:Rarity|Item Class|Редкость|Класс предмет(?:а|ов))[\t\p{Zs}]*:",
        RegexOptions.Multiline | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    // Match the entire reward. A missing Greater rune must never use the ordinary rune's price.
    private static string Key(string name) =>
        Regex.Replace(name.Trim().Replace('’', '\'').ToLowerInvariant(), @"\s+", " ");

    internal static string Compare(string input, IEnumerable<(string Name, double Rate)> market, bool scan = false)
    {
        var rates = market.ToLookup(x => Key(x.Name));
        var offers = new List<(double Total, string Label)>();
        var unknown = new List<string>();
        foreach (var raw in input.Split([';', '\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var match = Regex.Match(raw, @"^([1-9][0-9]{0,3}|[Il])\s*[xXхХ×]\s*(.+)$");
            // OCR may read a standalone 1 as an uppercase I or lowercase L.
            int count = int.TryParse(match.Groups[1].Value, out int value) ? value : 1;
            string name = match.Success ? match.Groups[2].Value : raw;
            var found = rates[Key(name)].ToArray();
            if (found.Length != 1 || !double.IsFinite(found[0].Rate) || found[0].Rate <= 0)
            {
                unknown.Add($"{raw}   ·   Нет точного курса");
                continue;
            }
            var item = found[0];
            double total = count * item.Rate;
            offers.Add((total, scan ? $"{count}× {item.Name}   ·   {total:G4} ex всего" : $"{count}× {item.Name}   ·   {item.Rate:G4} ex за шт.   ·   {total:G4} ex всего"));
        }
        if (scan && unknown.Count > 0)
            unknown = ["Часть строк не распознана. Проверьте раздел «Валюта»."];
        return string.Join(Environment.NewLine + Environment.NewLine,
            offers.OrderByDescending(x => x.Total).Select(x => x.Label).Concat(unknown));
    }

    internal record Ask(double Amount, string Currency);
    internal record Quote(Ask[] Asks, string Url);
    internal record Ranking(string Text, string? Url, int Priced, bool Partial, int Detected);

    internal static bool Gem(string row) => row.StartsWith("Support: ") || row.StartsWith("Skill ");

    // Allow one misread character inside a complete Saga or Rune name.
    // Never change a tier, guess a missing suffix, or break an ambiguous tie.
    private static bool OneEdit(string a, string b)
    {
        if (a.Length > b.Length) return OneEdit(b, a);
        if (b.Length - a.Length > 1) return false;
        int i = 0;
        while (i < a.Length && a[i] == b[i]) i++;
        if (i == a.Length) return true;
        return a.AsSpan(i + (a.Length == b.Length ? 1 : 0)).SequenceEqual(b.AsSpan(i + 1));
    }

    private static string? Correct(string name, string[] catalog)
    {
        var key = Key(name);
        // Require the full stem and tier when OCR drops the possessive or misreads Rune.
        var repaired = Regex.Replace(key, @"^([a-z]{4,})(?: s)? saga$", "$1's saga");
        repaired = Regex.Replace(repaired, @"^((?:greater|lesser|perfect) [a-z]{4,}) rene$", "$1 rune");
        if (repaired != key) return catalog.Contains(repaired) ? repaired : null;
        // Only recover one missing final letter or a single substitution
        // in a full Rune of ... name. Exact catalog entries always win.
        if (Regex.IsMatch(key, @"^(?:rune of [a-z ]{3,}|(?:(?:perfect|greater|lesser) )?[a-z]+ or)$"))
        {
            var prefix = catalog.Where(n => n.StartsWith(key, StringComparison.Ordinal)).Take(2).ToArray();
            if (prefix.Length == 1 && prefix[0].Length == key.Length + 1 &&
                (key.StartsWith("rune of ") || prefix[0].EndsWith(" orb"))) return prefix[0];
            if (!key.StartsWith("rune of ") || key.Length < 14) return null;
            var choices = catalog.Where(n => n.StartsWith("rune of ")
                && n.Length == key.Length && OneEdit(key, n)).Take(2).ToArray();
            return choices.Length == 1 ? choices[0] : null;
        }
        // Keep the full owner. Only a unique single substitution in the
        // descriptor is safe, e.g. Masiery instead of Mastery.
        var thane = Regex.Match(key, @"^(thane [a-z]+)'?s rune of ([a-z]{5,})$");
        if (thane.Success)
        {
            var owner = thane.Groups[1].Value + "'s rune of ";
            var word = thane.Groups[2].Value;
            var choices = catalog.Where(n => n.StartsWith(owner, StringComparison.Ordinal) &&
                n.Length == owner.Length + word.Length && OneEdit(n[owner.Length..], word)).Take(2).ToArray();
            return choices.Length == 1 ? choices[0] : null;
        }
        var parts = Regex.Match(key, @"^(greater |lesser |perfect |)([a-z]{4,})( rune|'s saga)$");
        if (!parts.Success) return null;
        var matches = catalog.Where(k => k.StartsWith(parts.Groups[1].Value, StringComparison.Ordinal)
            && k.EndsWith(parts.Groups[3].Value, StringComparison.Ordinal)
            && OneEdit(key, k)).Take(2).ToArray();
        return matches.Length == 1 ? matches[0] : null;
    }

    internal static Ranking Rank(string[] rows, IEnumerable<(string Name, double Rate)> market,
        Dictionary<string, Quote?> quotes, bool finished)
    {
        var rates = market.ToLookup(x => Key(x.Name));
        double Rate(string name)
        {
            if (Key(name) == "exalted orb") return 1;
            var matches = rates[Key(name)].ToArray();
            return matches.Length == 1 && double.IsFinite(matches[0].Rate) && matches[0].Rate > 0 ? matches[0].Rate : 0;
        }
        double Convert(Ask ask) => ask.Amount * Rate(ask.Currency switch {
            "exalted" => "Exalted Orb", "regal" => "Regal Orb", "chaos" => "Chaos Orb",
            "divine" => "Divine Orb", "alch" => "Orb of Alchemy", "mirror" => "Mirror of Kalandra",
            "vaal" => "Vaal Orb", "annul" => "Orb of Annulment", "chance" => "Orb of Chance",
            _ => ""
        });
        var values = new List<(double Total, string Label, string? Link)>();
        var pending = new List<string>();
        int detected = rows.Length > 0 && rows[0].StartsWith("#visible=") && int.TryParse(rows[0][9..], out int countHint)
            ? Math.Clamp(countHint, 0, 32) : 0;
        bool unread = false;
        var offline = new HashSet<string>();
        var catalog = rates.Select(group => group.Key).ToArray();
        var resolved = new Dictionary<string, (string Name, bool Inferred)>();
        var units = new HashSet<string>();
        var partials = new HashSet<string>();
        var ambiguous = new List<string[]>();
        foreach (var raw in rows)
        {
            var m = Regex.Match(raw, @"^([1-9]\d{0,3}|\?)x (.+)$");
            if (!m.Success) continue;
            var key = Key(m.Groups[2].Value);
            var exact = rates.Contains(key) || key == "exalted orb";
            var canonical = exact ? key : Correct(key, catalog);
            if (canonical == null)
            {
                if (key == "perfect chaos orb")
                {
                    offline.Add("Perfect Chaos Orb");
                    continue;
                }
                if (rates.Count == 0)
                {
                    // Preserve complete OCR labels for verification, never rank them.
                    if (Regex.IsMatch(key, @"^(?:[a-z]+(?:'s)? saga|(?:greater |lesser |perfect )?[a-z]+ rune|rune of [a-z ]+|[a-z]+(?:'s)? orb|orb of [a-z ]+)$"))
                        offline.Add(key);
                    continue;
                }
                unread = true;
                // If a long stem matches exactly two currency names, show both
                // unit rates for comparison without choosing or multiplying either.
                if (Regex.IsMatch(key, @"^[a-z]{8,}$"))
                {
                    var alternatives = catalog.Where(n => n.StartsWith(key, StringComparison.Ordinal)).Take(3).ToArray();
                    if (alternatives.Length == 2 && alternatives.All(n => n.Split(' ')[0] == alternatives[0].Split(' ')[0]))
                        ambiguous.Add(alternatives);
                }
                // Show a possible clipped rune separately, never as a winner.
                if (Regex.IsMatch(key, @"^(greater|lesser|perfect) [a-z]{3,}$"))
                {
                    var possible = catalog.Where(n => n.StartsWith(key, StringComparison.Ordinal)).Take(2).ToArray();
                    if (possible.Length == 0 && key.Split(' ')[1].Length >= 6)
                        possible = catalog.Where(n => n.StartsWith(key[..^1], StringComparison.Ordinal)).Take(2).ToArray();
                    if (possible.Length == 1 && possible[0].EndsWith(" rune")) partials.Add(possible[0]);
                }
                continue;
            }
            var quantity = m.Groups[1].Value;
            if (quantity == "?") { units.Add(canonical); continue; }
            var id = quantity + "x " + canonical;
            if (exact || !resolved.ContainsKey(id)) resolved[id] = (canonical, !exact);
        }
        // A clipped name alone cannot identify a Saga. Offer it only as
        // an unranked possibility if multiple other Saga names were visible.
        if (resolved.Values.Select(v => v.Name).Distinct().Count(n => n.EndsWith("'s saga")) >= 2)
        {
            foreach (var raw in rows)
            {
                var prefix = Regex.Match(Key(raw), @"^(?:\?|\d+)x ([a-z]{5,})(?:'s)?$");
                if (!prefix.Success) continue;
                var saga = prefix.Groups[1].Value + "'s saga";
                if (rates.Contains(saga)) partials.Add(saga);
            }
        }
        // A second OCR pass can truncate an already complete Orb to its stem.
        // Only offer alternatives if neither name has been read in full.
        var known = resolved.Values.Select(v => v.Name).Concat(units).ToHashSet();
        foreach (var pair in ambiguous)
            if (!pair.Any(known.Contains)) partials.UnionWith(pair);
        foreach (var match in resolved.Values) { units.Remove(match.Name); partials.Remove(match.Name); }
        partials.ExceptWith(units);
        var normalized = rows.Where(r => Gem(r) || r == "Verisium Pile")
            .Concat(resolved.Keys).Concat(units.Select(n => "?x " + n));
        var recognized = normalized.Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        foreach (string row in recognized)
        {
            if (Gem(row))
            {
                string name = row.Replace("Support: ", "").Replace("Skill (any): ", "").Replace("Skill Level ", "L");
                if (row.StartsWith("Skill (any)")) name += " (любой уровень)";
                if (!quotes.TryGetValue(row, out var quote))
                {
                    pending.Add($"{name}  ·  {(finished ? "Нет данных" : "Проверка…")}");
                    continue;
                }
                if (quote?.Asks.FirstOrDefault() is not Ask first)
                {
                    pending.Add($"{name}  ·  {(quote == null ? "Нет данных" : "Нет цен")}");
                    continue;
                }
                double total = Convert(first);
                if (total > 0) values.Add((total, $"{name}  ·  {total:G4} ex по объявлению", quote.Url));
                else pending.Add($"{name}  ·  {first.Amount:G4} {first.Currency} (вне сравнения)");
                continue;
            }
            if (row.StartsWith("?x "))
            {
                double unit = Rate(row[3..]);
                if (unit > 0) pending.Add($"{rates[Key(row[3..])].FirstOrDefault().Name ?? row[3..]}  ·  {unit:G4} ex за шт. (сверьте количество)");
                else unread = true;
                continue;
            }
            var match = Regex.Match(row, @"^([1-9]\d{0,3})x (.+)$");
            if (!match.Success) { if (row == "Verisium Pile") pending.Add("Verisium Pile  ·  нет цены"); continue; }
            var item = match.Groups[2].Value;
            var count = int.Parse(match.Groups[1].Value);
            var amount = Rate(item) * count;
            var check = resolved[row].Inferred ? " (проверьте)" : "";
            if (amount > 0) values.Add((amount, $"{count}× {rates[Key(item)].FirstOrDefault().Name ?? item}  ·  {amount:G4} ex всего{check}", null));
            else unread = true;
        }
        foreach (var name in partials)
            if (Rate(name) > 0) pending.Add($"Возможно, {rates[name].First().Name} · {Rate(name):G4} ex за шт. (проверьте)");
        if (rates.Count == 0 && rows.Any(r => Regex.IsMatch(r, @"^(?:[0-9]+|\?)x ") && !Key(r).EndsWith(" exalted orb")))
        {
            pending.Add("Курсы недоступны. Попробуйте позже.");
            pending.AddRange(offline.Select(n => $"{n} · нет цены (проверьте)"));
            detected = Math.Max(detected, recognized.Length + offline.Count);
        }
        if (rates.Count > 0 && offline.Contains("Perfect Chaos Orb"))
        {
            pending.Add("Perfect Chaos Orb · нет курса");
            detected = Math.Max(detected, recognized.Length + offline.Count);
        }
        int unseen = Math.Max(0, detected - recognized.Length - offline.Count);
        if (unseen > 0)
            pending.Add(rates.Count == 0 ? $"Не проверено строк: {unseen}" : $"Не распознано строк: {unseen}. Откройте весь список и повторите.");
        if (unread && (detected == 0 || unseen > 0)) pending.Add("Неполный скан. Откройте весь список наград и повторите.");
        // Unresolved rows can still be filled by the exchange or a pending gem request.
        // Only completed snapshots can report missing prices or recommend a winner.
        if (!finished)
        {
            var progress = values.OrderByDescending(v => v.Total).Select(v => v.Label);
            return new(string.Join("\n", progress.Append("Проверка цен наград…")), null,
                values.Count, false, Math.Max(detected, recognized.Length));
        }
        bool partial = pending.Count > 0 || resolved.Values.Any(m => m.Inferred);
        var sorted = values.OrderByDescending(v => v.Total).ToList();
        // A unit quote is not a comparable stack total. Never pick a
        // winner or link a trade while an identified count is missing.
        var missingCount = units.Count > 0;
        var lines = sorted.Select(v => (!missingCount && v.Total == sorted[0].Total ? (partial ? "★ ЛУЧШЕЕ ИЗ ВИДИМЫХ   " : "★ ЛУЧШЕЕ   ") : "") + v.Label);
        return new(string.Join("\n", lines.Concat(pending)), missingCount ? null : sorted.FirstOrDefault().Link, sorted.Count, partial, Math.Max(detected, recognized.Length));
    }
}
