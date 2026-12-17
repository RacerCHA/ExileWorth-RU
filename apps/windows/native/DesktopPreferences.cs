using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ExileWorth.Windows;

internal sealed record Shortcut(uint Modifiers, Keys Key)
{
    public static readonly Shortcut Default = new(1, Keys.E);
    // 1 = Alt, 2 = Ctrl; 3 = Ctrl + Alt; 6 = Ctrl + Shift; 5 = Alt + Shift; 7 = all three.
    // Shift alone is never offered: it would fire while typing capitals in chat.
    public static readonly uint[] ModifierOptions = [2, 1, 3, 6, 5, 7];
    public static readonly Keys[] KeyOptions = [
        ..Enumerable.Range((int)Keys.A, 26).Select(key => (Keys)key).Where(key => key != Keys.C),
        ..Enumerable.Range((int)Keys.F1, 12).Select(key => (Keys)key),
    ];

    public static string FormatModifiers(uint value) => value switch
    {
        1 => "Alt",
        2 => "Ctrl",
        3 => "Ctrl + Alt",
        6 => "Ctrl + Shift",
        5 => "Alt + Shift",
        _ => "Ctrl + Alt + Shift",
    };

    /// <summary>Alt + F4 closes the game, so it can never be the price-check shortcut.</summary>
    public static bool IsAllowed(uint modifiers, Keys key) =>
        ModifierOptions.Contains(modifiers) && KeyOptions.Contains(key) && !(modifiers == 1 && key == Keys.F4);

    public bool IsAllowed() => IsAllowed(Modifiers, Key);

    public override string ToString() => $"{FormatModifiers(Modifiers)} + {Key}";
}

internal sealed record DesktopPreferences(Shortcut Shortcut, bool NearCursor, string? ThanksMessage = null,
    string[]? QuickReplies = null, string? Theme = null, bool? AdvancedItemCopy = null,
    bool? StartupPromptAnswered = null, int ShortcutDefaultsVersion = 0, string? Game = null,
    string? ListingStatus = null, bool? UpdateChecks = null, bool? TradePopup = null,
    bool? UsageCount = null, string? Poe2ListingStatus = null)
{
    /// <summary>The anonymous "ExileWorth is open" count is sent unless turned off in Settings.</summary>
    [JsonIgnore]
    public bool SharesUsageCount => UsageCount != false;

    /// <summary>A buy request opens the Trades panel in game unless turned off in Settings.</summary>
    [JsonIgnore]
    public bool OpensTradesOnWhisper => TradePopup != false;

    /// <summary>Automatic update checks are on unless turned off in Settings.</summary>
    [JsonIgnore]
    public bool ChecksForUpdates => UpdateChecks != false;

    /// <summary>
    /// Which sellers price checks count, as the trade site's status option: "securable" (Instant Buyout),
    /// "online" (In Person) or "available" (both). In Person listings can be bait priced far below the
    /// market by sellers who never answer; Instant Buyout listings can actually be bought.
    /// </summary>
    public static readonly (string Label, string Id, string Short)[] ListingStatuses =
    [
        ("Instant Buyout", "securable", "Instant"),
        ("In Person", "online", "In person"),
        ("Instant Buyout and In Person", "available", "Both"),
    ];

    /// <summary>
    /// The seller filter chosen for one game, else that game's default: Instant Buyout on PoE 2, both on
    /// PoE 1. Each game keeps its own choice; <see cref="ListingStatus"/> is PoE 1's, as it always was.
    /// </summary>
    public string StatusFor(string game)
    {
        string? chosen = game == "poe2" ? Poe2ListingStatus : ListingStatus;
        return ListingStatuses.Any(entry => entry.Id == chosen) ? chosen! : game == "poe2" ? "securable" : "available";
    }

    /// <summary>Records a seller filter for one game only.</summary>
    public DesktopPreferences WithStatus(string game, string status) =>
        game == "poe2" ? this with { Poe2ListingStatus = status } : this with { ListingStatus = status };

    /// <summary>"poe1" or "poe2". Settings saved before PoE 2 support have none: PoE 1.</summary>
    [JsonIgnore]
    public string GameId => Game == "poe2" ? "poe2" : "poe1";

    public static string GameName(string game) => game == "poe2" ? "Path of Exile 2" : "Path of Exile 1";

    public const string DefaultThanks = "Thanks, have a nice day!";

    /// <summary>The macOS defaults (packages/shared-types settings).</summary>
    public static readonly string[] DefaultReplies =
    [
        "Hi, I am ready to trade. Sending an invite now.",
        "Hi, one moment please.",
        "Sorry, that one is already sold.",
    ];

    [JsonIgnore]
    public string[] Replies => QuickReplies ?? DefaultReplies;

    // Records compare arrays by reference; compare the replies by content.
    public bool Equals(DesktopPreferences? other) =>
        other is not null && Shortcut == other.Shortcut && NearCursor == other.NearCursor &&
        ThanksMessage == other.ThanksMessage && Theme == other.Theme && AdvancedItemCopy == other.AdvancedItemCopy &&
        StartupPromptAnswered == other.StartupPromptAnswered && ShortcutDefaultsVersion == other.ShortcutDefaultsVersion &&
        GameId == other.GameId && ListingStatus == other.ListingStatus && UpdateChecks == other.UpdateChecks &&
        TradePopup == other.TradePopup && UsageCount == other.UsageCount && Poe2ListingStatus == other.Poe2ListingStatus &&
        Replies.SequenceEqual(other.Replies);

    public override int GetHashCode() => HashCode.Combine(HashCode.Combine(Shortcut, NearCursor, ThanksMessage, Theme, AdvancedItemCopy, StartupPromptAnswered, ShortcutDefaultsVersion, GameId), ListingStatus, UpdateChecks, TradePopup, UsageCount, Poe2ListingStatus);
    [JsonIgnore]
    public string Thanks => string.IsNullOrWhiteSpace(ThanksMessage) ? DefaultThanks : ThanksMessage.Trim();

    private static readonly string FilePath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Vaaluation", "desktop-settings.json");
    public static readonly DesktopPreferences Default = new(Shortcut.Default, true, AdvancedItemCopy: false, ShortcutDefaultsVersion: 1);

    internal static DesktopPreferences Upgrade(DesktopPreferences saved)
    {
        if (saved.AdvancedItemCopy is null)
            saved = saved with
            {
                AdvancedItemCopy = false,
                Shortcut = saved.Shortcut == new Shortcut(3, Keys.D) ? Shortcut.Default : saved.Shortcut,
            };
        // Move the previous default once. A later explicit choice of Ctrl +
        // Shift + D is retained, as are all other custom bindings.
        if (saved.ShortcutDefaultsVersion < 1)
            saved = saved with
            {
                Shortcut = saved.Shortcut == new Shortcut(6, Keys.D) ? Shortcut.Default : saved.Shortcut,
                ShortcutDefaultsVersion = 1,
            };
        return saved;
    }

    public static DesktopPreferences Load()
    {
        try
        {
            var saved = JsonSerializer.Deserialize<DesktopPreferences>(File.ReadAllText(FilePath));
            if (saved?.Shortcut is { } shortcut && shortcut.IsAllowed())
            {
                return Upgrade(saved);
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException) { }
        return Default;
    }

    public void Save()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(FilePath)!);
        string temporary = FilePath + ".tmp";
        File.WriteAllText(temporary, JsonSerializer.Serialize(this));
        File.Move(temporary, FilePath, overwrite: true);
    }
}
