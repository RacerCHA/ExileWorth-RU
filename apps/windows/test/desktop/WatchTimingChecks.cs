using ExileWorth.Windows;

internal static class WatchTimingChecks
{
    public static void Run()
    {
        long stamp = DateTimeOffset.Now.ToUnixTimeMilliseconds();
        if (WatchTiming.AutoLabel(stamp, stamp) != $"Автопроверка в {DateTimeOffset.FromUnixTimeMilliseconds(stamp).ToLocalTime():HH:mm:ss}" ||
            WatchTiming.AutoLabel(stamp + 1, stamp) != null || WatchTiming.AutoLabel(0, 0) != null)
            throw new InvalidOperationException("Incorrect automatic check label.");
        const string one = "https://www.pathofexile.com/trade/search/Standard/abc";
        const string two = "https://www.pathofexile.com/trade2/search/poe2/Test%20League/id_9";
        const string ru = "https://ru.pathofexile.com/trade2/search/poe2/Standard/id_9";
        if (WatchTiming.Due(59_999, 0, true) || !WatchTiming.Due(60_000, 0, true) ||
            WatchTiming.Due(299_999, 0, false) || !WatchTiming.Due(300_000, 0, false) ||
            WatchTiming.SearchLink(two + "/live", "poe2", "Test League") != two ||
            WatchTiming.SearchLink(ru, "poe2", "Standard") != ru ||
            WatchTiming.LiveLink(ru, "poe2", "Standard") != ru + "/live" ||
            WatchTiming.SearchLink(ru.Replace("ru.", "ru.fake."), "poe2", "Standard") != null ||
            WatchTiming.SearchLink(ru, "poe1", "Standard") != null ||
            WatchTiming.SearchLink(two, "poe2", "Standard") != null ||
            WatchTiming.SearchLink(one.Replace("www.", "evil."), "poe1", "Standard") != null ||
            WatchTiming.LiveLink(one, "poe1", "Standard") != one + "/live" ||
            WatchTiming.LiveLink(two + "/live", "poe2", "Test League") != two + "/live" ||
            WatchTiming.LiveLink(one, "poe2", "Standard") != null ||
            WatchTiming.LiveLink(two, "poe2", "Standard") != null ||
            WatchTiming.LiveLink(one.Replace("www.", "evil."), "poe1", "Standard") != null)
            throw new InvalidOperationException("Watchlist timing or live URL mismatch.");
    }
}
