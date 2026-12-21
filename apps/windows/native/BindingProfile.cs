using System.Text.Json.Serialization;

namespace ExileWorth.Windows;

internal enum BindingAction { Price, Pinned, Toggle }

// XInput button masks, with the two analog triggers above the WORD mask.
internal enum PadButton : uint
{
    None, Up = 1, Down = 2, Left = 4, Right = 8, Start = 16, Back = 32, LS = 64, RS = 128,
    LB = 256, RB = 512, A = 4096, B = 8192, X = 16384, Y = 32768, LT = 65536, RT = 131072
}

internal sealed record InputBinding(BindingAction Action, Keys Key = Keys.None,
    uint Modifiers = 0, PadButton Pad = PadButton.None)
{
    [JsonIgnore] public bool IsMouse => Key is Keys.MButton or Keys.XButton1 or Keys.XButton2;
    [JsonIgnore] public bool IsKeyboard => !IsMouse && Pad == PadButton.None;
    [JsonIgnore] public bool Valid => Enum.IsDefined(Action) && (Pad != PadButton.None
        ? Enum.IsDefined(Pad) && Key == Keys.None && Modifiers == 0
        : Shortcut.IsAllowed(Modifiers, Key));

    public bool HidesPrice(bool itemTabVisible) =>
        itemTabVisible && Action is BindingAction.Price or BindingAction.Toggle;

    public static string Title(BindingAction action) => action switch
    {
        BindingAction.Price => "Оценить / скрыть",
        BindingAction.Pinned => "Оценить и закрепить",
        _ => "Показать / скрыть оверлей",
    };

    public static string ButtonName(PadButton button) => button switch
    {
        PadButton.Back => "View / Back",
        PadButton.Start => "Menu / Start",
        PadButton.Up => "Крестовина ↑",
        PadButton.Down => "Крестовина ↓",
        PadButton.Left => "Крестовина ←",
        PadButton.Right => "Крестовина →",
        _ => button.ToString()
    };

    public override string ToString() =>
        Pad != PadButton.None ? $"Геймпад · {ButtonName(Pad)}" : new Shortcut(Modifiers, Key).ToString();
}

internal sealed record BindingProfile(InputBinding[] Items)
{
    public const int Limit = 6;
    public static BindingProfile Defaults(Shortcut shortcut) => new([
        new(BindingAction.Price, shortcut.Key, shortcut.Modifiers),
        new(BindingAction.Pinned, Keys.E, shortcut == new Shortcut(3, Keys.E) ? 5u : 3u),
        new(BindingAction.Toggle, Keys.Space, shortcut == new Shortcut(6, Keys.Space) ? 2u : 6u),
        new(BindingAction.Toggle, Pad: PadButton.Back),
    ]);

    [JsonIgnore] public InputBinding Primary => Items.First(item => item.Action == BindingAction.Price);

    public string? Error()
    {
        if (Items is null || Items.Length > 3 * Limit) return "Повреждены настройки клавиш.";
        HashSet<(Keys, uint, PadButton)> seen = [];
        foreach (var item in Items)
        {
            if (item is not { Valid: true }) return "Выберите другую клавишу или сочетание.";
            if (!seen.Add((item.Key, item.Modifiers, item.Pad))) return $"Кнопка «{item}» уже занята.";
        }
        foreach (var action in Enum.GetValues<BindingAction>())
        {
            int count = Items.Count(item => item.Action == action);
            if (count < 1) return "Оставьте хотя бы одну кнопку для каждой команды.";
            if (count > Limit) return $"Можно назначить до {Limit} кнопок на команду.";
        }
        return null;
    }

    public bool Equals(BindingProfile? other) => other is not null &&
        (Items == other.Items || Items != null && other.Items != null && Items.SequenceEqual(other.Items));
    public override int GetHashCode()
    {
        var hash = new HashCode();
        if (Items != null) foreach (var item in Items) hash.Add(item);
        return hash.ToHashCode();
    }
}

/// <summary>Suppress buttons held during focus changes, hot plugging and key repeat.</summary>
internal sealed class ButtonEdges
{
    private uint? previous;
    public void Reset() => previous = null;
    public uint Sample(uint held)
    {
        uint pressed = held & ~(previous ?? held);
        previous = held;
        return pressed;
    }

    public uint SamplePad(ushort buttons, byte left, byte right)
    {
        // Require a partial release before accepting another trigger squeeze.
        bool Down(PadButton trigger, byte level) =>
            level >= (((previous ?? 0) & (uint)trigger) != 0 ? 80 : 160);
        uint held = buttons;
        if (Down(PadButton.LT, left)) held |= (uint)PadButton.LT;
        if (Down(PadButton.RT, right)) held |= (uint)PadButton.RT;
        return Sample(held);
    }
}
