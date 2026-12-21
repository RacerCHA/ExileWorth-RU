namespace ExileWorth.Windows;

internal static class BindingEditor
{
    public static Control Build(Func<DesktopPreferences> settings, Action<DesktopPreferences, Action?> apply)
    {
        var reset = new FlatButton(ButtonKind.Ghost, "Сбросить");
        var defaults = BindingProfile.Defaults(Shortcut.Default);
        var rows = new List<Control>();
        var refresh = new List<Action>();
        void Refresh()
        {
            foreach (var update in refresh) update();
            reset.Enabled = settings().Hotkeys != defaults;
        }
        void Save(BindingProfile next)
        {
            // Retain a keyboard fallback for versions that only read the original Shortcut field.
            var key = next.Items.FirstOrDefault(b => b.Action == BindingAction.Price && b.IsKeyboard);
            var shortcut = key == null ? Shortcut.Default : new Shortcut(key.Modifiers, key.Key);
            apply(settings() with { Bindings = next, Shortcut = shortcut }, Refresh);
        }

        foreach (var action in Enum.GetValues<BindingAction>())
        {
            var row = Ui.Row();
            row.WrapContents = true;
            row.Dock = DockStyle.Top;
            var add = new FlatButton(ButtonKind.Chip, "+ Добавить")
            { AccessibleName = $"Добавить кнопку для команды «{InputBinding.Title(action)}»" };
            void Edit(InputBinding? item)
            {
                using var dialog = new BindingDialog(settings().Hotkeys, action, item);
                if (dialog.ShowDialog(row.FindForm()) == DialogResult.OK && dialog.Result != null)
                    Save(dialog.Result);
            }
            add.Click += (_, _) => Edit(null);
            var chips = new List<FlatButton>();
            for (int i = 0; i < BindingProfile.Limit; i++)
            {
                var chip = new FlatButton(ButtonKind.Secondary) { Margin = new Padding(0, 0, 6, 6) };
                chip.Click += (_, _) => Edit((InputBinding?)chip.Tag);
                row.Controls.Add(chip);
                chips.Add(chip);
            }
            row.Controls.Add(add);
            rows.Add(Ui.Eyebrow(InputBinding.Title(action)));
            rows.Add(row);
            refresh.Add(() =>
            {
                var assigned = settings().Hotkeys.Items.Where(item => item.Action == action).ToArray();
                row.SuspendLayout();
                for (int i = 0; i < chips.Count; i++)
                {
                    var item = assigned.ElementAtOrDefault(i);
                    var chip = chips[i];
                    chip.Tag = item;
                    chip.Visible = item != null;
                    chip.Text = item?.ToString() ?? "";
                    chip.AccessibleName = $"Изменить кнопку «{item}» для команды «{InputBinding.Title(action)}»";
                }
                add.Visible = assigned.Length < chips.Count;
                row.ResumeLayout();
            });
        }
        reset.Click += (_, _) => Save(defaults);
        Refresh();
        rows.Add(Ui.Label(
            "По умолчанию View / Back на геймпаде XInput открывает и скрывает результат. " +
            "Если результата ещё нет, выделите предмет в игре и нажмите эту кнопку для первой оценки. " +
            "«Оценить / скрыть» повторным нажатием закрывает результат. Для переоценки без закрытия используйте «Оценить и закрепить». " +
            "Копирование доступно, когда игра принимает Ctrl + C или Ctrl + Alt + C.",
            WindowTheme.Sans(9), WindowTheme.Body, true));
        rows.Add(Ui.Label(
            "Кнопки мыши и геймпада остаются активны в игре. Одиночные клавиши клавиатуры заняты и при вводе в чат. " +
            "Чтобы избежать совпадений, выбирайте свободные кнопки.",
            WindowTheme.Sans(9), WindowTheme.Muted, true));
        rows.Add(reset);
        return Ui.Section("Управление",
            "Команды работают в активном окне Path of Exile. Нажмите на назначение, чтобы заменить или удалить его.",
            rows.ToArray());
    }
}

internal sealed class BindingDialog : Form
{
    private readonly BindingProfile profile;
    private readonly BindingAction action;
    private readonly InputBinding? original;
    private readonly ButtonReader buttons = new();
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 12 };
    private readonly ContextMenuStrip padMenu = WindowTheme.Menu();
    private readonly Label choice = Ui.Label("", WindowTheme.Sans(12, FontStyle.Bold), WindowTheme.Foreground);
    private readonly Label warning = Ui.Label("", WindowTheme.Sans(9), WindowTheme.Down, true);
    private readonly FlatButton save = new(ButtonKind.Primary, "Сохранить") { Enabled = false, DialogResult = DialogResult.OK };
    internal BindingProfile? Result { get; private set; }

    public BindingDialog(BindingProfile profile, BindingAction action, InputBinding? original)
    {
        this.profile = profile;
        this.action = action;
        this.original = original;
        Text = InputBinding.Title(action);
        StartPosition = FormStartPosition.CenterParent;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = MinimizeBox = ShowInTaskbar = false;
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoSize = true;
        AutoSizeMode = AutoSizeMode.GrowAndShrink;
        KeyPreview = true;
        BackColor = WindowTheme.Background;
        var body = Ui.Stack(this.Px(16));
        body.Dock = DockStyle.None;
        body.Add(Ui.Label(
            "Нажмите клавишу или сочетание, кнопку геймпада, среднюю или боковую кнопку мыши. " +
            "Кнопку геймпада можно выбрать из списка даже без подключения.",
            WindowTheme.Sans(10), WindowTheme.Body, true)).MaximumSize = new Size(this.Px(420), 0);
        choice.Text = original?.ToString() ?? "Ожидание нажатия…";
        choice.Margin = new Padding(0, this.Px(10), 0, this.Px(8));
        body.Add(choice);

        var pickPad = new FlatButton(ButtonKind.Secondary, "Кнопки геймпада  ▾");
        foreach (var pad in Enum.GetValues<PadButton>().Where(p => p != PadButton.None))
            padMenu.Items.Add(InputBinding.ButtonName(pad), null, (_, _) => Pick(new(action, Pad: pad)));
        pickPad.Click += (_, _) => padMenu.Show(pickPad, new Point(0, pickPad.Height));
        body.Add(pickPad);
        warning.MinimumSize = new Size(0, this.Px(28));
        warning.Margin = new Padding(0, this.Px(8), 0, 0);
        body.Add(warning);
        var remove = new FlatButton(ButtonKind.Ghost, "Удалить")
        {
            Visible = original != null,
            Enabled = profile.Items.Count(item => item.Action == action) > 1,
        };
        remove.Click += (_, _) =>
        {
            Result = new(profile.Items.Where(item => item != original).ToArray());
            DialogResult = DialogResult.OK;
        };
        var cancel = new FlatButton(ButtonKind.Secondary, "Отмена") { DialogResult = DialogResult.Cancel };
        body.Add(Ui.Row(save, cancel, remove));
        Controls.Add(body);
        AcceptButton = save;
        CancelButton = cancel;
        timer.Tick += (_, _) => ReadButtons();
        Shown += (_, _) =>
        {
            WindowTheme.ApplyTitleBar(Handle, WindowTheme.Background);
            timer.Start();
        };
    }

    private void Pick(InputBinding candidate)
    {
        choice.Text = candidate.ToString();
        InputBinding[] items = original == null ? [.. profile.Items, candidate]
            : profile.Items.Select(item => item == original ? candidate : item).ToArray();
        Result = new(items);
        warning.Text = Result.Error() ?? "";
        save.Enabled = warning.Text.Length == 0;
    }

    private void ReadButtons()
    {
        if (!ContainsFocus || padMenu.Visible) { buttons.Reset(); return; }
        uint pressed = buttons.Gamepads();
        var mouse = buttons.Mouse();
        if (mouse.Key != Keys.None) Pick(new(action, mouse.Key, mouse.Modifiers));
        else if (pressed != 0)
            foreach (var pad in Enum.GetValues<PadButton>())
                if ((pressed & (uint)pad) != 0) { Pick(new(action, Pad: pad)); break; }
    }

    private bool ReadKey(Keys data)
    {
        var key = data & Keys.KeyCode;
        if (padMenu.Visible || key is Keys.Tab or Keys.Enter or Keys.Escape) return false;
        if (key is Keys.ShiftKey or Keys.ControlKey or Keys.Menu or Keys.LWin or Keys.RWin) return true;
        uint mods = ((data & Keys.Alt) != 0 ? 1u : 0) | ((data & Keys.Control) != 0 ? 2u : 0) |
            ((data & Keys.Shift) != 0 ? 4u : 0);
        Pick(new(action, key, mods));
        return true;
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData) =>
        ReadKey(keyData) || base.ProcessCmdKey(ref msg, keyData);

    protected override void OnKeyDown(KeyEventArgs e)
    {
        if (ReadKey(e.KeyData)) e.SuppressKeyPress = true;
        else base.OnKeyDown(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { timer.Dispose(); padMenu.Dispose(); }
        base.Dispose(disposing);
    }
}
