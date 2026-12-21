namespace ExileWorth.Windows;

internal static class WatchTiming
{
    public static bool Due(long now, long last, bool fast) => now - last >= (fast ? 60_000 : 300_000);

    public static string? AutoLabel(long checkedAt, long autoChecked) =>
        checkedAt > 0 && checkedAt == autoChecked && checkedAt <= DateTimeOffset.MaxValue.ToUnixTimeMilliseconds()
            ? $"Автопроверка в {DateTimeOffset.FromUnixTimeMilliseconds(checkedAt).ToLocalTime():HH:mm:ss}"
            : null;

    public static string? LiveLink(string? raw, string game, string? league) =>
        SearchLink(raw, game, league) is string link ? link + "/live" : null;

    // Use only official listed-item searches for the active game and league.
    public static string? SearchLink(string? raw, string game, string? league)
    {
        if (string.IsNullOrEmpty(league) || !Uri.TryCreate(raw, UriKind.Absolute, out var uri) ||
            uri.Scheme != "https" || !uri.IsDefaultPort || uri.UserInfo.Length != 0) return null;
        string? prefix = (uri.Host, game) switch
        {
            ("www.pathofexile.com" or "ru.pathofexile.com", "poe1") => "/trade/search/",
            ("www.pathofexile.com" or "ru.pathofexile.com", "poe2") => "/trade2/search/poe2/",
            ("pathofexile2.com", "poe2") => "/trade/search/poe2/",
            _ => null
        };
        if (prefix == null || !uri.AbsolutePath.StartsWith(prefix, StringComparison.Ordinal)) return null;
        var parts = uri.AbsolutePath[prefix.Length..].TrimEnd('/').Split('/');
        if (parts.Length is not (2 or 3) || (parts.Length == 3 && parts[2] != "live") ||
            Uri.UnescapeDataString(parts[0]) != league || parts[1].Length is 0 or > 16384 ||
            !parts[1].All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_')) return null;
        return $"https://{uri.Host}{prefix}{Uri.EscapeDataString(league)}/{parts[1]}";
    }
}
