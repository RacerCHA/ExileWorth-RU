using System.Drawing.Drawing2D;

namespace ExileWorth.Windows;

internal sealed class HomeBanner : Panel
{
    // Shared with the Mac banner. Each sheet is a vertical stack of 3:1 portraits.
    private static readonly Dictionary<string, (string Sheet, int Row)> Art = new()
    {
        ["Ranger"] = ("agility", 0), ["Duelist"] = ("agility", 1),
        ["Shadow"] = ("agility", 2), ["Scion"] = ("agility", 3),
        ["Marauder"] = ("strength", 0), ["Templar"] = ("strength", 1),
        ["Warrior"] = ("strength", 2), ["Mercenary"] = ("strength", 3),
        ["Monk"] = ("spirit", 0), ["Sorceress"] = ("spirit", 1),
        ["Huntress"] = ("spirit", 2), ["Druid"] = ("spirit", 3), ["Witch"] = ("witch", 0),
    };
    private static readonly string[] First = ["Ranger", "Duelist", "Marauder", "Scion", "Shadow", "Templar", "Witch"];
    private static readonly string[] Second = ["Witch", "Druid", "Duelist", "Huntress", "Mercenary", "Monk", "Ranger", "Shadow", "Sorceress", "Warrior"];
    private readonly HomeData data;
    private readonly Action save;
    private readonly FlatButton choose = new(ButtonKind.Secondary, "Портрет ▾");
    private readonly FlatButton find = new(ButtonKind.Secondary, "Найти персонажа ▾");
    private string? logPath;
    private readonly FlatButton compact = new(ButtonKind.Chip);
    private readonly ContextMenuStrip menu = WindowTheme.Menu();
    private readonly Font heading = new("Georgia", 20, FontStyle.Bold);
    private string game = "poe1", portrait = "", title = "", subtitle = "";
    private string[] Classes => game == "poe1" ? First : Second;
    private Bitmap? picture;
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool SystemParametersInfoW(uint action, uint parameter, out int enabled, uint flags);
    private static bool AnimationEnabled() => !SystemParametersInfoW(0x1042, 0, out int enabled, 0) || enabled != 0;
    private int index;
    private long lastRotation = Environment.TickCount64;

    public HomeBanner(HomeData data, Action save)
    {
        this.data = data;
        this.save = save;
        Dock = DockStyle.Top;
        DoubleBuffered = ResizeRedraw = true;
        Margin = new Padding(0, 0, 0, this.Px(14));
        Controls.AddRange([choose, find, compact]);
        find.Click += async (_, _) =>
        {
            string selected = game;
            find.Enabled = false;
            BannerCharacter[] found = [];
            string? path = logPath ?? GameHotkey.FindClientLog(selected);
            string hint = path == null ? "Сначала запустите выбранную игру" : "В журнале нет недавних повышений уровня";
            try
            {
                if (path != null) found = await Task.Run(() => BannerCharacter.Recent(path, selected));
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { hint = "Не удалось прочитать Client.txt"; }
            finally { if (!IsDisposed) find.Enabled = true; }
            if (IsDisposed || selected != game || !Visible) return;
            while (menu.Items.Count > 0) menu.Items[0].Dispose();
            void SelectProfile(BannerCharacter? character)
            {
                if (game != selected) return;
                if (character == null) data.Characters.Remove(game);
                else { data.Characters[game] = character; data.Artwork.Remove(game); }
                SetPortrait();
                save();
            }
            menu.Items.Add("Снять выбор персонажа", null, (_, _) => SelectProfile(null));
            if (found.Length == 0) menu.Items.Add(hint).Enabled = false;
            foreach (var c in found)
                menu.Items.Add($"{c.Name} · {ClassLabel(c.Role)} · ур. {c.Level}", null, (_, _) => SelectProfile(c));
            menu.Show(find, new Point(0, find.Height + this.Px(4)));
        };
        choose.Click += (_, _) =>
        {
            while (menu.Items.Count > 0) menu.Items[0].Dispose();
            menu.MinimumSize = new Size(Math.Max(choose.Width, this.Px(164)), 0);
            string selected = data.Artwork.GetValueOrDefault(game) ?? "Automatic";
            foreach (string name in Classes.Prepend("Automatic"))
            {
                var item = new ToolStripMenuItem(ClassLabel(name))
                {
                    Checked = name == selected,
                    Padding = new Padding(0, this.Px(5), this.Px(10), this.Px(5)),
                };
                item.Click += (_, _) =>
                {
                    if (name == "Automatic") data.Artwork.Remove(game);
                    else data.Artwork[game] = name;
                    lastRotation = Environment.TickCount64;
                    SetPortrait();
                    save();
                };
                menu.Items.Add(item);
                if (name == "Automatic") menu.Items.Add(new ToolStripSeparator());
            }
            menu.Show(choose, new Point(0, choose.Height + this.Px(4)));
        };
        compact.Click += (_, _) => { data.CompactBanner = !data.CompactBanner; Fit(); save(); };
        Fit();
    }

    private string ClassLabel(string name) => game == "poe2" && BannerCharacter.Poe2Labels.TryGetValue(name, out var label) ? label : name switch
    {
        "Automatic" => "Автоматически",
        "Ranger" => "Охотница",
        "Duelist" => "Дуэлянт",
        "Marauder" => "Дикарь",
        "Scion" => "Дворянка",
        "Shadow" => "Бандит",
        "Templar" => "Жрец",
        "Witch" => "Ведьма",
        _ => name,
    };

    private void Fit()
    {
        choose.Visible = find.Visible = !data.CompactBanner;
        compact.Text = data.CompactBanner ? "Развернуть ▾" : "Свернуть ▴";
        compact.AccessibleName = compact.Text;
        Height = this.Px(data.CompactBanner ? 84 : 144);
        PerformLayout();
        Invalidate();
    }

    protected override void OnLayout(LayoutEventArgs e)
    {
        base.OnLayout(e);
        if (compact == null) return;
        choose.Location = new Point(this.Px(18), Height - choose.Height - this.Px(14));
        find.Location = new Point(choose.Right + this.Px(6), choose.Top);
        compact.Location = new Point(Width - compact.Width - this.Px(14), Height - compact.Height - this.Px(14));
    }

    public void RefreshActivity(string selected, AreaClock clock)
    {
        logPath = clock.SourceFor(selected);
        if (game != selected)
        {
            game = selected;
            index = 0;
            lastRotation = Environment.TickCount64;
            Invalidate();
        }
        if (Visible && !menu.Visible && AnimationEnabled() &&
            Environment.TickCount64 - lastRotation >= 30000)
        {
            index = (index + 1) % Classes.Length;
            lastRotation = Environment.TickCount64;
        }
        SetPortrait();
        var (area, level, seconds) = clock.Visit(game);
        var profile = data.Characters.GetValueOrDefault(game);
        string nextTitle = profile == null ? area ?? "Привет, изгнанник!" : $"{profile.Name} · ур. {profile.Level}";
        string nextSubtitle = area == null ? "Войдите в локацию, чтобы увидеть время в ней." :
            (level == null ? "" : $"Уровень локации {level}   ·   ") + $"Время в зоне {(int)seconds / 60}:{(int)seconds % 60:00}";
        if (profile != null) nextSubtitle = area == null ? ClassLabel(profile.Role) : $"{area} · {nextSubtitle}";
        if (nextTitle == title && nextSubtitle == subtitle) return;
        title = nextTitle;
        subtitle = nextSubtitle;
        AccessibleName = $"{title}. {subtitle}";
        Invalidate();
    }

    private void SetPortrait()
    {
        string name = data.Artwork.GetValueOrDefault(game) ?? data.Characters.GetValueOrDefault(game)?.Base ?? "";
        if (!Classes.Contains(name)) name = Classes[index];
        if (portrait == name) return;
        var (sheet, row) = Art[name];
        using var stream = typeof(HomeBanner).Assembly.GetManifestResourceStream($"HomeArt.{sheet}.png")!;
        using var source = new Bitmap(stream);
        int height = source.Width / 3;
        var image = source.Clone(new Rectangle(0, row * height, source.Width, height), source.PixelFormat);
        picture?.Dispose();
        picture = image;
        portrait = name;
        choose.AccessibleDescription = ClassLabel(name);
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        if (picture == null || Width < 40 || Height < 40) return;
        var g = e.Graphics;
        using var border = WindowTheme.Rounded(new Rectangle(0, 0, Width - 1, Height - 1), this.Px(12));
        g.SetClip(border, CombineMode.Intersect);
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        // Keep more of the high-set faces visible. Never move past the top of a strip.
        // Extend only the scenery behind the labels, preserving portrait proportions.
        var (scale, eyeLine, target) = portrait switch
        {
            "Duelist" => (0.80, 0.18, 0.40),
            "Warrior" => (0.82, 0.17, 0.37),
            _ => (1.0, 0.0, 0.0)
        };
        int h = Math.Max(Height, scale < 1 ? (int)Math.Ceiling(Width * scale / 3) : Width / 3 + 1);
        int cropTop = scale < 1
            ? Math.Clamp((int)Math.Round(h * eyeLine - Height * target), 0, h - Height)
            : (h - Height) * 34 / 100;
        int left = Width - h * 3;
        if (left > 0)
        {
            int edge = picture.Width / 5;
            int join = left + h * 3 / 5;
            g.DrawImage(picture, new Rectangle(0, -cropTop, join, h),
                new Rectangle(0, 0, edge, picture.Height), GraphicsUnit.Pixel);
            g.DrawImage(picture, new Rectangle(join, -cropTop, Width - join, h),
                new Rectangle(edge, 0, picture.Width - edge, picture.Height), GraphicsUnit.Pixel);
        }
        else
        {
            g.DrawImage(picture, left * 7 / 10, -cropTop, h * 3, h);
        }
        using var shade = new LinearGradientBrush(ClientRectangle, Color.FromArgb(226, 14, 10, 15), Color.Transparent, 0f);
        g.FillRectangle(shade, ClientRectangle);
        void Line(string text, int top, Font font, Color color) =>
            TextRenderer.DrawText(g, text, font, new Rectangle(this.Px(17), this.Px(top), Width * 3 / 5, font.Height + this.Px(5)), color,
                TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
        bool small = data.CompactBanner;
        string label = title == "Привет, изгнанник!" ? "EXILEWORTH" : "ТЕКУЩАЯ ЛОКАЦИЯ";
        Line(label + (game == "poe1" ? "   /   POE 1" : "   /   POE 2"), small ? 8 : 16,
            WindowTheme.Sans(8.5f, FontStyle.Bold), Color.FromArgb(255, 213, 151));
        Line(title, small ? 26 : 34, small ? WindowTheme.Display(14) : heading, Color.FloralWhite);
        Line(subtitle, small ? 53 : 72, WindowTheme.Sans(9.5f), Color.WhiteSmoke);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { menu.Dispose(); picture?.Dispose(); heading.Dispose(); }
        base.Dispose(disposing);
    }
}
