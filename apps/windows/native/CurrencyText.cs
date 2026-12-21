using System.Text.Json;
using System.Text.RegularExpressions;

namespace ExileWorth.Windows;

// The overlay and Decky read the same presentation-only names. Trade requests,
// chat commands, clipboard text and cached keys retain the original identifiers.
internal static class CurrencyText
{
    private sealed record Entry(string Name, string Short, string Icon);
    private static readonly Dictionary<string, Entry> Names = new(StringComparer.OrdinalIgnoreCase);
    private static readonly Dictionary<string, Image> Images = new();
    private static readonly Dictionary<string, string> Png;
    private static readonly string[] Labels;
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
        Labels = rows.Select(row => row[0]).Distinct().OrderByDescending(s => s.Length).ToArray();
        foreach (var row in rows)
        {
            var entry = new Entry(row[0], row[1], row[2]);
            Names[Key(row[0])] = entry;
            foreach (var key in row.Skip(3))
                if (key.Length > 0) Names[Key(key)] = entry;
        }
        Png = Read<Dictionary<string, string>>("png");
    }
    private static string Key(string value) => value.Trim().Replace('ё','е').Replace('Ё','Е');
    public static string Name(string id) => Names.TryGetValue(Key(id), out var e) ? e.Name : id;
    public static string Short(string id) => Names.TryGetValue(Key(id), out var e) ? e.Short : id;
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
    public static Image? Icon(string id)
    {
        if (!Names.TryGetValue(Key(id), out var entry)) return null;
        if (Images.TryGetValue(entry.Icon, out var cached)) return cached;
        if (!Png.TryGetValue(entry.Icon, out var encoded)) return null;
        using var stream = new MemoryStream(Convert.FromBase64String(encoded));
        using var source = Image.FromStream(stream);
        return Images[entry.Icon] = new Bitmap(source);
    }
}
