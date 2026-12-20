using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace ExileWorth.Windows;

internal record WatchItem(string Url, string Name, string Currency, double? Price = null, string? Icon = null,
    JsonElement? Query = null, long Checked = 0, double? Target = null, string? TargetCurrency = null, bool Alerted = false,
    string? SellerStatus = null, string? ResultUrl = null, long AutoChecked = 0, string? Seller = null)
{
    public bool Hit => Target is > 0 && Currency == TargetCurrency && Price <= Target;
}

internal record WatchReply(WatchItem? Item, long Delay);

internal sealed class DailyActivity
{
    public DateTime Day { get; set; } = DateTime.Today;
    public int Checks { get; set; }
    public Dictionary<string, bool> Handled { get; set; } = [];
    public Dictionary<string, double> Areas { get; set; } = [];
    public decimal Sales { get; set; }
    public decimal Basis { get; set; }
    public decimal Expenses { get; set; }
    public decimal Profit => Sales - Basis - Expenses;
}

// The desktop stores aggregates and opaque trade keys, never a second copy of chat.
internal sealed class HomeData
{
    public Dictionary<string, List<WatchItem>> Lists { get; set; } = [];
    public Dictionary<string, string> Artwork { get; set; } = [];
    public bool HideAlertReminder { get; set; }
    public Dictionary<string, BannerCharacter> Characters { get; set; } = [];
    public bool WatchSound { get; set; }
    public bool FastWatch { get; set; }
    public bool CompactBanner { get; set; }
    public Dictionary<string, DailyActivity> Days { get; set; } = [];
    public DailyActivity Today(string game)
    {
        if (!Days.TryGetValue(game, out var day) || day.Day != DateTime.Today)
            Days[game] = day = new();
        return day;
    }

    public void Handled(string game, string key, bool incoming, bool done)
    {
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key)));
        var trades = Today(game).Handled;
        if (done) trades[hash] = incoming;
        else trades.Remove(hash);
    }

    private static readonly string FileName = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Vaaluation", "home.json");
    public static HomeData Load()
    {
        try { return JsonSerializer.Deserialize<HomeData>(File.ReadAllText(FileName)) ?? new(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return new(); }
    }

    public bool Save()
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(FileName)!);
            File.WriteAllText(FileName + ".tmp", JsonSerializer.Serialize(this));
            File.Move(FileName + ".tmp", FileName, true);
            return true;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return false; }
    }
}

internal sealed partial class AreaClock
{
    private DateTime previous = DateTime.Now;
    private string? active;
    private string? source;
    public string? SourceFor(string game) => source != null && GameHotkey.GameOfLog(source) == game ? source : null;
    private string? area;
    private (string Pid, string Level, long At)? generation;
    private string? level;
    private double visit;
    public (string? Name, string? Level, double Seconds) Visit(string game) =>
        source != null && GameHotkey.GameOfLog(source) == game ? (area, level, visit) : default;

    [GeneratedRegex(@"\[DEBUG Client (\d+)\] Generating level ([1-9]\d{0,2}) area ""[^""]+""(?: with seed \d+)?\s*$")]
    private static partial Regex Generation();
    [GeneratedRegex(@"\[INFO Client (\d+)\] (?:\[SCENE\] Set Source \[([^\]]{1,128})\]|: You have entered (.{1,128})\.)\s*$")]
    private static partial Regex Transition();

    public void Receive(string? log, string text)
    {
        if (log != source || text.Length == 0)
        {
            area = level = null;
            generation = null;
            visit = 0;
        }
        source = log;
        foreach (var line in text.Split('\n'))
        {
            if (line.Contains("Generating level "))
            {
                var generated = Generation().Match(line);
                if (generated.Success)
                    generation = (generated.Groups[1].Value, generated.Groups[2].Value, Environment.TickCount64);
            }
            var match = Transition().Match(line);
            if (!match.Success) continue;
            string value = match.Groups[2].Success ? match.Groups[2].Value : match.Groups[3].Value;
            if (value == area && generation == null) continue;
            level = generation is { } next && next.Pid == match.Groups[1].Value &&
                Environment.TickCount64 - next.At < 30000 ? next.Level : null;
            generation = null;
            visit = 0;
            area = value is "(null)" or "(unknown)" ? null : value;
        }
    }

    public bool Tick(HomeData data)
    {
        var now = DateTime.Now;
        var elapsed = (now - (previous < now.Date ? now.Date : previous)).TotalSeconds;
        previous = now;
        bool count = active != null && elapsed is > 0 and < 20;
        if (count)
        {
            var times = data.Today(GameHotkey.GameOfLog(active!)).Areas;
            var name = active == source && area != null ? area : "Other areas";
            if (active == source && area != null) visit += elapsed;
            times[name] = times.GetValueOrDefault(name) + elapsed;
        }
        active = null;
        var front = GameHotkey.ForegroundGame();
        if (front != 0)
        {
            try { active = GameHotkey.ClientLog(front); }
            catch (Exception e) when (e is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception) { }
        }
        return count;
    }
}
