using System.Text.Json;
using System.Text.RegularExpressions;

namespace ExileWorth.Windows;

// The overlay and Decky read the same presentation-only names. Trade requests,
// chat commands, clipboard text and cached keys retain the original identifiers.
internal static class CurrencyText
{
    private sealed record Entry(string Name, string Short, string Icon);
    // A trade id may match a different item's English name ignoring case.
    private static readonly Dictionary<string, Entry> Trades = new(StringComparer.Ordinal);
    private static readonly Dictionary<string, Entry> Names = new(StringComparer.OrdinalIgnoreCase);
    private static readonly Dictionary<string, string> Icons;
    private static readonly string[] Labels;
    private static readonly Dictionary<string, string[]> Forms = Read<Dictionary<string, string[]>>("forms");
    private static readonly Regex Ending = new(@"([0-9]{1,2})([.,][0-9]+)?$", RegexOptions.Compiled);
    private static readonly Regex Token = new(
        @"(?<![\p{L}_-])(?:exalted(?: orb)?|divine(?: orb)?|chaos(?: orb)?|regal(?: orb)?|vaal(?: orb)?|orb of (?:alchemy|augmentation|transmutation|chance)|alch|aug|transmute|div|ex|gcp|annul|chance)(?![\p{L}_-])",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled);
    private static T Read<T>(string file)
    {
        using var stream = typeof(CurrencyText).Assembly.GetManifestResourceStream("Money." + file) ?? throw new InvalidDataException(file);
        return JsonSerializer.Deserialize<T>(stream)!;
    }
    static CurrencyText()
    {
        var rows = Read<string[][]>("names");
        Labels = rows.Where(row => row.Length >= 5).Select(row => row[0]).Distinct().OrderByDescending(s => s.Length).ToArray();
        foreach (var row in rows)
        {
            var entry = new Entry(row[0], row[1], row[2]);
            if (row.Length >= 6 && row[5].Length > 0) Trades[row[5]] = entry;
            Names[Key(row[0])] = entry;
            foreach (var key in row.Skip(3))
                if (key.Length > 0) Names[Key(key)] = entry;
        }
        Icons = Read<Dictionary<string, string>>("icons");
    }
    private static string Key(string value) => value.Trim().Replace('ё','е').Replace('Ё','Е');
    private static Entry? Resolve(string id) => Trades.GetValueOrDefault(id.Trim()) ?? Names.GetValueOrDefault(Key(id));
    public static string Name(string id) => Resolve(id)?.Name ?? id;
    public static string Short(string id) => Resolve(id)?.Short ?? id;
    // Amounts are already formatted for display. A range agrees with its last value.
    public static string Counted(string id, string amount)
    {
        string name = Name(id);
        var match = Ending.Match(amount.Replace("\u00a0", "").Replace(" ", "").Replace("\u202f", ""));
        if (!match.Success) return name;
        int n = int.Parse(match.Groups[1].Value);
        int form = match.Groups[2].Success ? 3 : n is >= 11 and <= 14 ? 2 :
            (n % 10) switch { 1 => 0, 2 or 3 or 4 => 1, _ => 2 };
        foreach (var (prefix, words) in Forms)
            if (name == prefix || name.StartsWith(prefix + " ", StringComparison.Ordinal))
                return words[form] + name[prefix.Length..];
        return name;
    }
    public static string Localize(string text) => Token.Replace(text, m => Short(m.Value));
    public static string? Find(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        if (Names.ContainsKey(Key(text))) return text;
        var match = Token.Match(text);
        if (match.Success) return match.Value;
        if (text.Any(c => c >= 'А' && c <= 'я'))
        {
            var full = Labels.FirstOrDefault(name => text.Contains(name, StringComparison.OrdinalIgnoreCase));
            if (full != null) return full;
            var suffix = Regex.Match(text, @"(?<!\p{L})(возв\.|бож\.|хаос|алх\.|усил\.|превр\.|ваал|царей|удачи|отмены)(?!\p{L})", RegexOptions.IgnoreCase);
            if (suffix.Success) return suffix.Value;
        }
        return null;
    }
    public static string? IconKey(string id)
    {
        if (Icons.ContainsKey(id)) return id;
        return Resolve(id) is { Icon.Length: > 0 } entry ? entry.Icon : null;
    }
    public static string? IconUrl(string id) =>
        IconKey(id) is { } key ? Icons.GetValueOrDefault(key) : null;
}
