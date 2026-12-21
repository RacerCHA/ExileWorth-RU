using ExileWorth.Windows;
using Shortcut = ExileWorth.Windows.Shortcut;
using System.Text.Json;

internal static class BindingChecks
{
    private static void Check(bool success, string reason)
    {
        if (!success) throw new InvalidOperationException(reason);
    }

    public static void Run()
    {
        VerifyCopyInput();
        foreach (var binding in new InputBinding[] {
            new(BindingAction.Price, Keys.F8), new(BindingAction.Price, Keys.XButton1),
            new(BindingAction.Price, Pad: PadButton.Y), new(BindingAction.Toggle, Pad: PadButton.Back)
        })
            Check(binding.HidesPrice(true) && !binding.HidesPrice(false), "Price is a toggle only while the item panel is visible.");
        Check(!new InputBinding(BindingAction.Pinned, Keys.E, 3).HidesPrice(true), "Pinned reassessment remains available.");
        var old = DesktopPreferences.Default with { Shortcut = new(3, Keys.E) };
        var migrated = old.Hotkeys;
        Check(migrated.Error() == null && migrated.Primary == new InputBinding(BindingAction.Price, Keys.E, 3),
            "Legacy price shortcut must be preserved.");
        Check(migrated.Items.Contains(new(BindingAction.Pinned, Keys.E, 5)), "Pinned command must avoid Ctrl+Alt+E collisions.");
        Check(migrated.Items.Contains(new(BindingAction.Toggle, Pad: PadButton.Back)), "Default gamepad toggle is missing.");
        Check(Shortcut.IsAllowed(0, Keys.F8) && Shortcut.IsAllowed(0, Keys.Q) &&
            Shortcut.IsAllowed(0, Keys.XButton1) && Shortcut.IsAllowed(4, Keys.MButton), "Single buttons must work.");
        Check(!Shortcut.IsAllowed(1, Keys.F4) && !Shortcut.IsAllowed(2, Keys.C) && !Shortcut.IsAllowed(3, Keys.C) &&
            !Shortcut.IsAllowed(0, Keys.ControlKey) && !Shortcut.IsAllowed(0, Keys.LButton),
            "System, copy and primary mouse actions must not be captured.");

        var profile = new BindingProfile([
            new(BindingAction.Price, Keys.F8), new(BindingAction.Price, Keys.XButton1), new(BindingAction.Price, Pad: PadButton.A),
            new(BindingAction.Pinned, Keys.MButton, 2), new(BindingAction.Pinned, Pad: PadButton.RT),
            new(BindingAction.Toggle, Pad: PadButton.Back), new(BindingAction.Toggle, Keys.Space, 6)
        ]);
        Check(profile.Error() == null && profile.Primary.ToString() == "F8", "Multi-device bindings were rejected.");
        var saved = old with { Bindings = profile };
        var roundTrip = JsonSerializer.Deserialize<DesktopPreferences>(JsonSerializer.Serialize(saved));
        Check(saved != old && saved == roundTrip && roundTrip!.Hotkeys == profile &&
            saved.GetHashCode() == roundTrip.GetHashCode(), "Binding persistence/value comparison failed.");
        foreach (var invalid in new InputBinding[] {
            new(BindingAction.Toggle, Keys.XButton1), new(BindingAction.Pinned, Pad: PadButton.A),
            new(BindingAction.Price, Keys.Q, Pad: PadButton.X), new(BindingAction.Price, Pad: (PadButton)3),
            new((BindingAction)255, Keys.D1), null!
        })
        {
            var broken = new BindingProfile([.. profile.Items, invalid]);
            Check(broken.Error() != null && (old with { Bindings = broken }).Hotkeys == migrated,
                "Invalid or duplicate assignments must use the legacy defaults.");
        }

        var repaired = DesktopPreferences.Upgrade(saved with { Shortcut = new(1, Keys.F4), NearCursor = false });
        Check(!repaired.NearCursor && repaired.Shortcut == Shortcut.Default && repaired.Hotkeys == profile,
            "Replacing a reserved legacy shortcut must not reset valid settings.");

        var edges = new ButtonEdges();
        ushort back = (ushort)PadButton.Back;
        Check(edges.SamplePad(back, 0, 0) == 0, "Held button triggered on focus.");
        edges.SamplePad(0, 0, 0);
        Check(edges.SamplePad(back, 0, 0) == back && edges.SamplePad(back, 0, 0) == 0,
            "Holding a button must only toggle once.");
        Check(edges.SamplePad(0, 180, 0) == (uint)PadButton.LT && edges.SamplePad(0, 120, 0) == 0 &&
            edges.SamplePad(0, 181, 0) == 0, "Trigger jitter produced a repeated action.");
        edges.SamplePad(0, 40, 0);
        Check(edges.SamplePad(0, 255, 0) == (uint)PadButton.LT, "Trigger was not re-armed.");
        edges.Reset();
        Check(edges.Sample(2) == 0 && edges.Sample(0) == 0 && edges.Sample(2) == 2 && edges.Sample(2) == 0,
            "Re-activation, release and mouse edge detection failed.");
    }

    private static void VerifyCopyInput()
    {
        // Even a saved "advanced copy" preference must not pin PoE 2's tooltip.
        foreach (var game in new[] { "poe1", "poe2" })
        foreach (bool advanced in new[] { true, false })
        {
            (Keys Key, bool Up)[] expected = game == "poe1" && advanced
                ? [(Keys.ControlKey, false), (Keys.Menu, false), (Keys.C, false),
                   (Keys.C, true), (Keys.Menu, true), (Keys.ControlKey, true)]
                : [(Keys.ControlKey, false), (Keys.C, false), (Keys.C, true), (Keys.ControlKey, true)];
            for (int accepted = 0; accepted <= expected.Length; accepted++)
            {
                int calls = 0;
                HashSet<Keys> pressed = [];
                bool complete = GameHotkey.SendCopyKeys(game, advanced, events =>
                {
                    if (++calls == 1) Check(events.SequenceEqual(expected), "Wrong game copy chord.");
                    else Check(calls == 2 && events.All(e => e.Up), "Never retry a partial copy.");
                    int count = calls == 1 ? accepted : events.Length;
                    foreach (var (key, up) in events.Take(count))
                        Check(up ? pressed.Remove(key) : pressed.Add(key), "Unmatched keyboard event.");
                    return count;
                });
                Check(complete == (accepted == expected.Length) && pressed.Count == 0,
                    "A failed copy left keys down.");
            }
        }

        foreach (var held in new[] { Keys.ControlKey, Keys.LControlKey, Keys.RControlKey, Keys.Menu,
                     Keys.LMenu, Keys.RMenu, Keys.ShiftKey, Keys.LWin, Keys.RWin, Keys.C, Keys.E })
        {
            bool released = false;
            Check(!GameHotkey.ReadyToCopy(Keys.E, _ => false, ref released) &&
                !GameHotkey.ReadyToCopy(Keys.E, key => key == held, ref released) &&
                !GameHotkey.ReadyToCopy(Keys.E, _ => false, ref released) &&
                GameHotkey.ReadyToCopy(Keys.E, _ => false, ref released),
                "A held key or stale release sample allowed copying early.");
        }
    }
}
