using System.Diagnostics;
using Microsoft.Win32;

namespace ExileWorth.Windows;

/// <summary>
/// Start quietly at sign-in so the desktop can open on the next game launch.
/// </summary>
internal static class Startup
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string Name = "CHApoe Overlay";
    private const string PreviousName = "ExileWorth";

    private static string Command => $"\"{Application.ExecutablePath}\" --tray";

    public static bool IsEnabled() => RegisteredPath() is not null;

    public static void SetEnabled(bool enabled)
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunKey);
        if (enabled) key.SetValue(Name, Command);
        else key.DeleteValue(Name, throwOnMissingValue: false);
    }

    /// <summary>
    /// Each release is a new ZIP, often extracted to a new folder, which left
    /// the entry starting the old copy. Repoint an existing entry at this copy
    /// when the registered one is gone or older; never downgrade it.
    /// </summary>
    public static void Repair()
    {
        try
        {
            string? registered = RegisteredPath();
            string current = Application.ExecutablePath;
            if (registered is null)
            {
                // Setup handles installed copies. A ZIP can also replace a portable
                // RU release in another directory. Leave upstream ExileWorth alone.
                string? previous = RegisteredPath(PreviousName);
                if (previous is null || !File.Exists(previous)
                    || FileVersionInfo.GetVersionInfo(previous).ProductName != "ExileWorth RU"
                    || VersionOf(previous) >= VersionOf(current)) return;
                using var key = Registry.CurrentUser.OpenSubKey(RunKey, writable: true);
                if (key?.GetValue(PreviousName) is not string command
                    || !command.Equals($"\"{previous}\" --tray", StringComparison.OrdinalIgnoreCase)) return;
                key.SetValue(Name, Command);
                key.DeleteValue(PreviousName, throwOnMissingValue: false);
                return;
            }
            if (string.Equals(Path.GetFullPath(registered), Path.GetFullPath(current), StringComparison.OrdinalIgnoreCase))
                return;
            if (File.Exists(registered) && VersionOf(registered) > VersionOf(current)) return;
            SetEnabled(true);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException
            or System.Security.SecurityException or ArgumentException or NotSupportedException) { }
    }

    private static string? RegisteredPath(string name = Name)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey);
            if (key?.GetValue(name) is not string command) return null;
            // "C:\path\CHApoeOverlay.exe" --tray
            command = command.Trim();
            if (command.StartsWith('"'))
            {
                int end = command.IndexOf('"', 1);
                return end > 1 ? command[1..end] : null;
            }
            int space = command.IndexOf(' ');
            return space > 0 ? command[..space] : command;
        }
        catch (Exception error) when (error is System.Security.SecurityException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private static Version VersionOf(string path)
    {
        string? text = FileVersionInfo.GetVersionInfo(path).ProductVersion?.Split('+')[0];
        return Version.TryParse(text, out var version) ? version : new Version(0, 0);
    }
}
