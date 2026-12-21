using System.Diagnostics;

namespace ExileWorth.Windows;

internal static class Program
{
    public static string Version { get; } = typeof(Program).Assembly.GetName().Version!.ToString(3);

    /// <summary>Passed by the Steam launch option (Settings → Startup).</summary>
    public const string WithGameArgument = "--with-game";

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool AllowSetForegroundWindow(int processId);

    private static string RevealEvent(int pid) => $@"Local\ExileWorth.Reveal.{Version}.{pid}";

    [STAThread]
    private static void Main(string[] args)
    {
        if (args.Length == 2 && args[0] == "--render-sidebar")
        {
            ApplicationConfiguration.Initialize();
            Environment.ExitCode = SidebarRender.Run(args[1]);
            return;
        }
        // The installer step of an update runs from the unpacked new version
        // while the old one quits, so it must not take the single-instance lock.
        if (args.Length >= 1 && args[0] == UpdateService.ApplyArgument)
        {
            ApplicationConfiguration.Initialize();
            Environment.ExitCode = UpdateApplier.Run(args);
            return;
        }

        // Create before taking the lock so a second click during startup is queued.
        using var reveal = new EventWaitHandle(false, EventResetMode.AutoReset, RevealEvent(Environment.ProcessId));
        using var singleInstance = new Mutex(true, "Local\\Vaaluation.Windows", out bool first);
        // Sign-in stays quiet. Steam should reveal the running desktop without
        // prompting the player to replace another version during game launch.
        bool steam = args.Contains(WithGameArgument, StringComparer.OrdinalIgnoreCase);
        bool startHidden = !steam && args.Contains("--tray", StringComparer.OrdinalIgnoreCase);
        if (!first && startHidden) return;
        if (!first && !ReplaceOlderInstance(singleInstance, steam)) return;
        ApplicationConfiguration.Initialize();
        // The palette must be active before WinForms creates the fields of PriceWindow.
        var preferences = DesktopPreferences.Load();
        WindowTheme.ApplyTheme(preferences.Theme, notify: false);
        Application.Run(new PriceWindow(reveal, startHidden, preferences));
    }

    /// <summary>
    /// An older copy left running in the tray used to win silently: the new
    /// download exited and the tray reopened the old window, so fixes looked
    /// missing. Name both versions and offer to replace the running copy.
    /// </summary>
    private static bool ReplaceOlderInstance(Mutex singleInstance, bool steam)
    {
        using var current = Process.GetCurrentProcess();
        var running = Process.GetProcessesByName(current.ProcessName).Where(process => process.Id != current.Id && process.SessionId == current.SessionId).ToArray();
        try
        {
            // Only the same build can answer this request. Keep the replacement
            // prompt below when the user has downloaded a different version.
            foreach (var process in running)
            {
                if (!EventWaitHandle.TryOpenExisting(RevealEvent(process.Id), out var request)) continue;
                using (request)
                {
                    AllowSetForegroundWindow(process.Id);
                    request.Set();
                }
                return false;
            }
            if (steam) return false;
            string? other = running.Select(VersionOf).FirstOrDefault(version => version is not null);
            if (other is null)
            {
                MessageBox.Show("Закройте предыдущую копию CHApoe Overlay или ExileWorth через значок в трее и повторите запуск.", "CHApoe Overlay");
                return false;
            }
            if (other == Version)
            {
                MessageBox.Show("Нажмите ^ рядом с часами Windows, затем правой кнопкой мыши по значку CHApoe Overlay и выберите «Открыть CHApoe Overlay».", "CHApoe Overlay");
                return false;
            }
            var answer = MessageBox.Show(
                $"В трее запущена другая версия CHApoe Overlay ({other}). Она мешает запуску {Version}.\n\n" +
                $"Закрыть {other} и запустить {Version}?", "CHApoe Overlay", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (answer != DialogResult.Yes) return false;
            foreach (var process in running)
            {
                try { process.Kill(entireProcessTree: true); process.WaitForExit(5000); }
                catch (Exception error) when (error is InvalidOperationException or System.ComponentModel.Win32Exception) { }
            }
            try { return singleInstance.WaitOne(5000); }
            catch (AbandonedMutexException) { return true; } // The old copy held it when it was closed.
        }
        finally
        {
            foreach (var process in running) process.Dispose();
        }
    }

    private static string? VersionOf(Process process)
    {
        try { return process.MainModule?.FileVersionInfo.ProductVersion?.Split('+')[0]; }
        catch (Exception error) when (error is InvalidOperationException or System.ComponentModel.Win32Exception) { return null; }
    }
}

/// <summary>
/// Diagnostic: draws every sidebar row in its normal, hovered and selected
/// states at 100 %, 125 % and 150 % scale with the same painter the app uses,
/// and reports whether each label fits. Emulated on a 96-DPI bitmap; it does
/// not change Windows display scaling.
/// </summary>
internal static class SidebarRender
{
    private static readonly (string Label, string Glyph)[] Rows =
        [("Главная", "home"), ("Оценка", "search"), ("Сделки", "trades"), ("Валюта", "currency"), ("Что нового", "sparkle"), ("Настройки", "settings")];

    public static int Run(string folder)
    {
        Directory.CreateDirectory(folder);
        var report = new List<string> { "scale,label,state,labelWidth,labelSpace,hintWidth,fits" };
        bool allFit = true;
        foreach (float scale in new[] { 1f, 1.25f, 1.5f })
        {
            int S(float value) => (int)Math.Round(value * scale);
            int rowWidth = S(214 - 20), rowHeight = S(38), gap = S(3), pad = S(10);
            string[] states = ["normal", "hovered", "selected"];
            using var bitmap = new Bitmap(pad + states.Length * (rowWidth + pad), pad + Rows.Length * (rowHeight + gap) + pad);
            using var g = Graphics.FromImage(bitmap);
            g.Clear(WindowTheme.Rail);
            for (int column = 0; column < states.Length; column++)
            {
                for (int row = 0; row < Rows.Length; row++)
                {
                    var bounds = new Rectangle(pad + column * (rowWidth + pad), pad + row * (rowHeight + gap), rowWidth - 1, rowHeight - 1);
                    var layout = NavRow.Paint(g, bounds, Rows[row].Label, Rows[row].Glyph, Rows[row].Glyph == "sparkle" ? "НОВОЕ" : $"Ctrl+{Math.Min(row, 4)}",
                        selected: column == 2, hovered: column == 1, focused: false, WindowTheme.Rail, scale, scale);
                    allFit &= layout.Fits;
                    report.Add($"{scale * 100:0}%,{Rows[row].Label},{states[column]},{layout.LabelWidth},{layout.LabelSpace},{layout.HintWidth},{layout.Fits}");
                }
            }
            bitmap.Save(Path.Combine(folder, $"sidebar-{scale * 100:0}.png"), System.Drawing.Imaging.ImageFormat.Png);
        }
        File.WriteAllLines(Path.Combine(folder, "sidebar-fit.csv"), report);
        return allFit ? 0 : 3;
    }
}
