using System.Diagnostics;
using System.Runtime.InteropServices;

namespace ExileWorth.Windows;

internal sealed class GameHotkey : IDisposable
{
    public const int Message = 0x0312;
    private readonly nint window;
    private readonly WinEvent callback;
    private readonly nint hook;
    private readonly Action<nint> focusChanged;
    private readonly Action<InputBinding> pressed;
    private readonly System.Windows.Forms.Timer focusCheck = new() { Interval = 500 };
    private const int PollMs = 12;
    private readonly System.Windows.Forms.Timer buttonCheck = new() { Interval = PollMs };
    private readonly ButtonReader buttons = new();
    private readonly Dictionary<int, InputBinding> registered = [];
    private BindingProfile profile;
    private bool readMouse, readPads;
    private nint activeGame;

    // Keep the last failure visible when the player switches back to Settings.
    public int RegistrationError { get; private set; }
    public string? Unavailable { get; private set; }

    public GameHotkey(nint window, BindingProfile profile, Action<InputBinding> pressed, Action<nint> focusChanged)
    {
        this.window = window;
        this.profile = profile;
        this.pressed = pressed;
        this.focusChanged = focusChanged;
        callback = (_, _, _, _, _, _, _) => Sync();
        hook = SetWinEventHook(3, 3, 0, callback, 0, 0, 0);
        focusCheck.Tick += (_, _) => Sync();
        buttonCheck.Tick += (_, _) => CheckButtons();
        focusCheck.Start();
        Sync();
    }

    private void ReleaseKeys()
    {
        foreach (int id in registered.Keys) UnregisterHotKey(window, id);
        registered.Clear();
        buttonCheck.Stop();
        buttonCheck.Interval = PollMs;
        buttons.Reset();
    }

    private void Sync()
    {
        nint front = ForegroundGame();
        if (activeGame != front)
        {
            ReleaseKeys();
            activeGame = front;
            focusChanged(front);
        }
        if (front == 0) return;
        RegistrationError = 0;
        Unavailable = null;
        readMouse = readPads = false;
        for (int i = 0; i < profile.Items.Length; i++)
        {
            var item = profile.Items[i];
            if (item.IsMouse) { readMouse = true; continue; }
            if (!item.IsKeyboard) { readPads = true; continue; }
            int id = i + 1;
            if (registered.ContainsKey(id)) continue;
            if (RegisterHotKey(window, id, 0x4000 | item.Modifiers, (uint)item.Key))
                registered.Add(id, item);
            else if (Unavailable is null)
            {
                RegistrationError = Marshal.GetLastPInvokeError();
                Unavailable = $"Занято: {item}";
            }
        }
        buttonCheck.Enabled = readMouse || readPads;
    }

    public void SetBindings(BindingProfile value)
    {
        if (profile == value) return;
        ReleaseKeys();
        RegistrationError = 0;
        Unavailable = null;
        profile = value;
        Sync();
    }

    public bool HandleKey(nint id, nint data)
    {
        // Ignore queued WM_HOTKEY messages from a previous assignment.
        if (!registered.TryGetValue((int)id, out var item) || item.Key != (Keys)((data >> 16) & 0xffff)
            || item.Modifiers != ((uint)data & 0xf)) return false;
        if (activeGame != 0 && GetForegroundWindow() == activeGame) pressed(item);
        return true;
    }

    private void CheckButtons()
    {
        if (activeGame == 0 || GetForegroundWindow() != activeGame) { buttons.Reset(); return; }
        var mouse = readMouse ? buttons.Mouse() : default;
        uint pads = readPads ? buttons.Gamepads() : 0;
        // Avoid waking the UI thread every frame when no controller is attached.
        buttonCheck.Interval = readMouse || buttons.HasController ? PollMs : 250;
        if (mouse.Key == Keys.None && pads == 0) return;
        foreach (var item in profile.Items)
        {
            if ((pads & (uint)item.Pad) == 0 &&
                !(item.IsMouse && item.Key == mouse.Key && item.Modifiers == mouse.Modifiers)) continue;
            pressed(item);
            break;
        }
    }

    // Include the start time so a recycled PID also counts as a fresh game.
    public static HashSet<(int Id, DateTime Started)> RunningClients()
    {
        var clients = new HashSet<(int, DateTime)>();
        foreach (string name in GameClients.Names)
        foreach (var process in Process.GetProcessesByName(name))
        {
            using (process)
            {
                try
                {
                    if (process.MainWindowHandle != 0)
                        clients.Add((process.Id, process.StartTime));
                }
                catch (Exception error) when (error is InvalidOperationException or System.ComponentModel.Win32Exception)
                { /* The game exited during enumeration or belongs to another session. */ }
            }
        }
        return clients;
    }

    public static nint ForegroundGame()
    {
        nint active = GetForegroundWindow();
        GetWindowThreadProcessId(active, out uint pid);
        if (pid == 0) return 0;
        try
        {
            using var process = Process.GetProcessById((int)pid);
            // Path of Exile 2 ships the same executable names; the "2" forms are
            // accepted in case a build or launcher renames them.
            return process.ProcessName.ToLowerInvariant() is "pathofexile" or "pathofexile_x64"
                or "pathofexilesteam" or "pathofexile_x64steam"
                or "pathofexile2" or "pathofexile2steam" ? active : 0;
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException
            or System.ComponentModel.Win32Exception)
        {
            return 0;
        }
    }

    public static string? ClientLog(nint game)
    {
        GetWindowThreadProcessId(game, out uint pid);
        if (pid == 0) return null;
        using var process = Process.GetProcessById((int)pid);
        return LogBeside(process);
    }

    // Both Steam clients can be PathOfExileSteam.exe. Only follow a known
    // install directory; a custom, ambiguous path keeps the manual choice.
    private static string? InstallGame(string path)
    {
        foreach (var part in path.Split('\\', '/').Reverse())
        {
            switch (part.Replace(" ", "").ToLowerInvariant())
            {
                case "pathofexile2": case "poe2": return "poe2";
                case "pathofexile": case "poe1": return "poe1";
            }
        }
        return null;
    }

    public static string GameOfLog(string path) => InstallGame(path) ?? "poe1";

    public static string? DetectGame(nint window)
    {
        try { return ClientLog(window) is { } path ? InstallGame(path) : null; }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException
            or System.ComponentModel.Win32Exception) { return null; }
    }

    /// <summary>Finds Client.txt of a running game process, for the desktop window; with a game, only that game's.</summary>
    public static string? FindClientLog(string? game = null)
    {
        foreach (string name in GameClients.Names)
        {
            foreach (var process in Process.GetProcessesByName(name))
            {
                using (process)
                {
                    try
                    {
                        if (LogBeside(process) is { } path && File.Exists(path) && (game is null || GameOfLog(path) == game))
                            return path;
                    }
                    catch (Exception error) when (error is InvalidOperationException
                        or System.ComponentModel.Win32Exception) { }
                }
            }
        }
        return null;
    }

    /// <summary>The main window of a running game, or 0, for sending trade commands to it.</summary>
    public static nint FindGameWindow(string? logPath = null)
    {
        nint front = ForegroundGame();
        if (front != 0 && logPath is null) return front;
        foreach (string name in GameClients.Names)
        {
            foreach (var process in Process.GetProcessesByName(name))
            {
                using (process)
                {
                    try
                    {
                        if (process.MainWindowHandle != 0 && (logPath is null || LogBeside(process) == logPath))
                            return process.MainWindowHandle;
                    }
                    catch (Exception error) when (error is InvalidOperationException or System.ComponentModel.Win32Exception) { }
                }
            }
        }
        return 0;
    }

    private static string? LogBeside(Process process)
    {
        string? folder = Path.GetDirectoryName(process.MainModule?.FileName);
        return folder is null ? null : Path.Combine(folder, "logs", "Client.txt");
    }

    public static async Task<string?> CopyItemAsync(nint game, Keys trigger, bool plainCopy)
    {
        // Never forward a copy command if the game lost focus after WM_HOTKEY.
        if (game == 0 || ForegroundGame() != game) return null;
        // Wait for the shortcut modifiers to be released before sending the
        // game's own Ctrl+Alt+C copy command. This avoids releasing held keys.
        for (int i = 0; i < 25 && (Down(Keys.ControlKey) || Down(Keys.Menu) ||
            Down(Keys.ShiftKey) || Down(Keys.LWin) || Down(Keys.RWin) || Down(trigger)); i++)
            await Task.Delay(20);
        if (ForegroundGame() != game || Down(Keys.ControlKey) || Down(Keys.Menu) ||
            Down(Keys.ShiftKey) || Down(Keys.LWin) || Down(Keys.RWin) || Down(trigger)) return null;
        uint start = GetClipboardSequenceNumber();
        Input[] input = plainCopy
            ? [Key(Keys.ControlKey, false), Key(Keys.C, false), Key(Keys.C, true), Key(Keys.ControlKey, true)]
            : [
            Key(Keys.ControlKey, false), Key(Keys.Menu, false), Key(Keys.C, false),
            Key(Keys.C, true), Key(Keys.Menu, true), Key(Keys.ControlKey, true)
        ];
        if (SendInput((uint)input.Length, input, Marshal.SizeOf<Input>()) != (uint)input.Length)
            throw new InvalidOperationException("Windows заблокировала копирование. Запустите игру и ExileWorth с одинаковыми правами.");
        for (int i = 0; i < 20; i++)
        {
            await Task.Delay(25);
            if (ForegroundGame() != game) return null;
            if (GetClipboardSequenceNumber() != start)
            {
                try { return Clipboard.ContainsText() ? Clipboard.GetText() : null; }
                catch (ExternalException) { /* The game may still have the clipboard open. */ }
            }
        }
        throw new TimeoutException("Предмет не скопирован. Наведите на него курсор или скопируйте вручную (Ctrl + C).");
    }

    public static async Task SendReplyAsync(nint game, string reply)
    {
        // Only whispers (@name …) and chat commands (/invite, /tradewith, /kick,
        // /hideout) are typed; one press sends exactly one line.
        if (reply.Length < 3 || reply.Length > 240 || reply[0] is not ('@' or '/') || reply.Any(char.IsControl))
            throw new InvalidOperationException("Неверная команда чата.");

        void SendToGame(Input[] keys)
        {
            if (game == 0 || ForegroundGame() != game)
                throw new InvalidOperationException("Перед отправкой команды переключитесь в Path of Exile.");
            if (SendInput((uint)keys.Length, keys, Marshal.SizeOf<Input>()) != (uint)keys.Length)
                throw new InvalidOperationException("Windows заблокировала ввод. Запустите обе программы с одинаковыми правами.");
        }

        if (Down(Keys.ControlKey) || Down(Keys.Menu) || Down(Keys.ShiftKey) ||
            Down(Keys.LWin) || Down(Keys.RWin))
            throw new InvalidOperationException("Перед ответом отпустите Ctrl, Alt, Shift и Win.");

        var enter = new[] { Key(Keys.Enter, false), Key(Keys.Enter, true) };
        SendToGame(enter);
        // Let the game open chat before typing. Submit only if the original
        // window is still in focus, and never retry a partial send.
        await Task.Delay(90);
        SendToGame(reply.SelectMany(character => new[] { Unicode(character, false), Unicode(character, true) }).ToArray());
        await Task.Delay(50);
        SendToGame(enter);
    }

    private static Input Unicode(char character, bool up) => new()
    {
        Type = 1,
        Data = new InputData { Keyboard = new KeyboardInput { Scan = character, Flags = up ? 6u : 4u } }
    };

    private static bool Down(Keys key) => ButtonReader.Down(key);

    private static Input Key(Keys key, bool up) => new()
    {
        Type = 1,
        Data = new InputData { Keyboard = new KeyboardInput { Key = (ushort)key, Flags = up ? 2u : 0u } }
    };

    public void Dispose()
    {
        focusCheck.Dispose();
        if (hook != 0) UnhookWinEvent(hook);
        ReleaseKeys();
        buttonCheck.Dispose();
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Input { public uint Type; public InputData Data; }
    [StructLayout(LayoutKind.Explicit)]
    private struct InputData
    {
        [FieldOffset(0)] public KeyboardInput Keyboard;
        [FieldOffset(0)] public MouseInput Mouse;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct KeyboardInput { public ushort Key, Scan; public uint Flags, Time; public nuint Extra; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput { public int X, Y; public uint MouseData, Flags, Time; public nuint Extra; }

    private delegate void WinEvent(nint hook, uint type, nint window, int obj, int child, uint thread, uint time);
    [DllImport("user32.dll")] private static extern nint SetWinEventHook(uint min, uint max, nint module, WinEvent callback, uint pid, uint tid, uint flags);
    [DllImport("user32.dll")] private static extern bool UnhookWinEvent(nint hook);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool RegisterHotKey(nint hwnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] private static extern bool UnregisterHotKey(nint hwnd, int id);
    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint hwnd, out uint pid);
    [DllImport("user32.dll")] private static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] private static extern uint SendInput(uint count, [In] Input[] input, int size);
}
