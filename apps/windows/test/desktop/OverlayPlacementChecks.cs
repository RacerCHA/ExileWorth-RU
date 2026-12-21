using System.Drawing;
using System.IO;
using ExileWorth.Windows;

internal static class OverlayPlacementChecks
{
    public static void Run()
    {
        var monitor = new Rectangle(-1920, 40, 1920, 1040);
        var cursor = new Point(-225, 900);
        var initial = OverlayPlacement.FirstOpen(monitor, 96, cursor, true);
        if (!monitor.Contains(initial) || initial.Height != 860 || initial.Right >= cursor.X)
            throw new Exception("Initial price panel must fit to the left of the cursor and use double height.");
        var docked = OverlayPlacement.FirstOpen(monitor, 96, cursor, false);
        if (docked.Top != monitor.Top + 12 || docked.Right != monitor.Right - 12)
            throw new Exception("Moving the cursor must not affect corner placement.");
        var left = OverlayPlacement.Resize(docked, monitor, 96, new Point(-80, -130), true);
        var right = OverlayPlacement.Resize(left, monitor, 96, new Point(-30, 50), false);
        if (left.Width != docked.Width + 80 || left.Right != docked.Right || left.Height != 730 ||
            right.Left != left.Left || right.Width != left.Width - 30 || right.Height != 780)
            throw new Exception("Dragging either resize grip must keep the opposite corner fixed.");
        var tiny = new Rectangle(640, 20, 320, 240);
        if (OverlayPlacement.Fit(right, tiny, 120) != tiny)
            throw new Exception("Tiny displays must constrain even the minimum dimensions.");
        var saved = OverlayPlacement.Capture("Display2", monitor, 96, right);
        var larger = new Rectangle(0, -1800, 3840, 1800);
        var restored = saved.Restore(larger, 144);
        if (!larger.Contains(restored) || restored.Width != right.Width * 3 / 2 || restored.Top != larger.Top + 18)
            throw new Exception("Display-relative offsets and dimensions must follow DPI changes.");
        var directory = Directory.CreateTempSubdirectory("overlay-tests-");
        try
        {
            string path = Path.Combine(directory.FullName, "overlay.json");
            saved.Save(path);
            if (OverlayPlacement.Load(path)?.Restore(monitor, 96) != right)
                throw new Exception("Reloading should preserve an exact placement at the original DPI.");
            foreach (string invalid in new[] { "{}", "bad", """{"Display":"A","Width":520,"Height":860,"Dpi":0}""" })
            {
                File.WriteAllText(path, invalid);
                if (OverlayPlacement.Load(path) is not null) throw new Exception("Corrupt placement should be ignored.");
            }
        }
        finally { directory.Delete(recursive: true); }
    }
}
