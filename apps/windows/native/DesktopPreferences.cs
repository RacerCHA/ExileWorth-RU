using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ExileWorth.Windows;

internal sealed record Shortcut(uint Modifiers, Keys Key)
{
    public static readonly Shortcut Default = new(1, Keys.E);
    // RegisterHotKey modifier bits. Keep Windows shortcuts, copy commands and the primary
    // mouse buttons free. Shift on its own with a key is an explicit opt-in.
    public static bool IsAllowed(uint modifiers, Keys key)
    {
        if (modifiers > 7 || key == Keys.C && (modifiers & 2) != 0 ||
            key is Keys.F4 or Keys.Space && (modifiers & 1) != 0) return false;
        return key is >= Keys.A and <= Keys.Z or >= Keys.D0 and <= Keys.D9
            or >= Keys.F1 and <= Keys.F24 or >= Keys.NumPad0 and <= Keys.Divide
            or Keys.Space or Keys.Insert or Keys.Home or Keys.End or Keys.PageUp or Keys.PageDown
            or Keys.Left or Keys.Right or Keys.Up or Keys.Down or Keys.Pause or Keys.Scroll
            or Keys.Oemtilde or Keys.OemMinus or Keys.Oemplus or Keys.OemOpenBrackets
            or Keys.OemCloseBrackets or Keys.OemPipe or Keys.OemSemicolon or Keys.OemQuotes
            or Keys.Oemcomma or Keys.OemPeriod or Keys.OemQuestion
            or Keys.MButton or Keys.XButton1 or Keys.XButton2;
    }

    public static string FormatModifiers(uint value) => value switch
    {
        1 => "Alt",
        2 => "Ctrl",
        3 => "Ctrl + Alt",
        6 => "Ctrl + Shift",
        4 => "Shift",
        5 => "Alt + Shift",
        _ => "Ctrl + Alt + Shift",
    };

    public bool IsAllowed() => IsAllowed(Modifiers, Key);

    public override string ToString()
    {
        string key = Key switch
        {
            Keys.MButton => "Средняя кнопка",
            Keys.XButton1 => "Мышь 4",
            Keys.XButton2 => "Мышь 5",
            Keys.Space => "Пробел",
            >= Keys.D0 and <= Keys.D9 => ((int)Key - (int)Keys.D0).ToString(),
            _ => Key.ToString()
        };
        return Modifiers == 0 ? key : $"{FormatModifiers(Modifiers)} + {key}";
    }
}

internal sealed record PriceOptions(
    string Normal = "smart", string Magic = "smart", string Rare = "smart", string Unique = "smart",
    int Tier = 5, int Tolerance = 0, string Goal = "auto", int Budget = 10,
    int Threshold = 50, int TopTiers = 2, int MaxSteps = 3, int MinChance = 0,
    string TierSide = "both", bool AutoCompare = true)
{
    [JsonIgnore]
    public bool RequiresTiers => new[] { Normal, Magic, Rare, Unique }.Any(mode => mode is "atLeast" or "atMost");
}

internal sealed record DesktopPreferences(Shortcut Shortcut, bool NearCursor, string? ThanksMessage = null,
    string[]? QuickReplies = null, string? Theme = null, bool? AdvancedItemCopy = null,
    bool? StartupPromptAnswered = null, int ShortcutDefaultsVersion = 0, string? Game = null,
    string? ListingStatus = null, bool? UpdateChecks = null, bool? TradePopup = null,
    bool? UsageCount = null, string? Poe2ListingStatus = null, BindingProfile? Bindings = null, PriceOptions? Options = null,
    int PriceDefaultsVersion = 0)
{
    [JsonIgnore]
    public BindingProfile Hotkeys => Bindings is not null && Bindings.Error() is null
        ? Bindings : BindingProfile.Defaults(Shortcut);

    /// <summary>A buy request opens the Trades panel in game unless turned off in Settings.</summary>
    [JsonIgnore]
    public bool OpensTradesOnWhisper => TradePopup != false;

    /// <summary>Fetch stable CHApoe Overlay releases unless explicitly disabled.</summary>
    [JsonIgnore]
    public bool ChecksForUpdates => UpdateChecks != false;

    /// <summary>
    /// Which sellers price checks count, as the trade site's status option: "securable" (Instant Buyout),
    /// "online" (In Person) or "available" (both). In Person listings can be bait priced far below the
    /// market by sellers who never answer; Instant Buyout listings can actually be bought.
    /// </summary>
    public static readonly (string Label, string Id, string Short)[] ListingStatuses =
    [
        ("Мгновенный выкуп", "securable", "Выкуп"),
        ("Лично", "online", "Лично"),
        ("Все предложения", "available", "Все"),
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
        other is not null && Options == other.Options && PriceDefaultsVersion == other.PriceDefaultsVersion &&
        Bindings == other.Bindings && Shortcut == other.Shortcut && NearCursor == other.NearCursor &&
        ThanksMessage == other.ThanksMessage && Theme == other.Theme && AdvancedItemCopy == other.AdvancedItemCopy &&
        StartupPromptAnswered == other.StartupPromptAnswered && ShortcutDefaultsVersion == other.ShortcutDefaultsVersion &&
        GameId == other.GameId && ListingStatus == other.ListingStatus && UpdateChecks == other.UpdateChecks &&
        TradePopup == other.TradePopup && UsageCount == other.UsageCount && Poe2ListingStatus == other.Poe2ListingStatus &&
        Replies.SequenceEqual(other.Replies);

    public override int GetHashCode() => HashCode.Combine(HashCode.Combine(Shortcut, NearCursor, ThanksMessage, Theme, AdvancedItemCopy, StartupPromptAnswered, ShortcutDefaultsVersion, GameId), ListingStatus, UpdateChecks, TradePopup, UsageCount, Poe2ListingStatus, HashCode.Combine(Bindings, Options, PriceDefaultsVersion));
    [JsonIgnore]
    public string Thanks => string.IsNullOrWhiteSpace(ThanksMessage) ? DefaultThanks : ThanksMessage.Trim();

    private static readonly string FilePath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Vaaluation", "desktop-settings.json");
    public static readonly DesktopPreferences Default = new(Shortcut.Default, true, AdvancedItemCopy: false, ShortcutDefaultsVersion: 1, Game: "poe2", PriceDefaultsVersion: 1);

    internal static DesktopPreferences Upgrade(DesktopPreferences saved)
    {
        // A newly reserved shortcut must not discard the rest of the user's profile.
        if (saved.Shortcut?.IsAllowed() != true)
            saved = saved with { Shortcut = Shortcut.Default };
        if (saved.Bindings?.Error() != null)
            saved = saved with { Bindings = null };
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
        // 0.3.0 serialized false even when the user had never touched this
        // setting. Only reset it once. Later explicit opt-outs are retained.
        if (saved.PriceDefaultsVersion < 1)
            saved = saved with
            {
                Options = saved.Options is { } options ? options with { AutoCompare = true } : null,
                PriceDefaultsVersion = 1,
            };
        return saved;
    }

    public static DesktopPreferences Load()
    {
        try
        {
            var saved = JsonSerializer.Deserialize<DesktopPreferences>(File.ReadAllText(FilePath));
            if (saved is not null) return Upgrade(saved);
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
