namespace ExileWorth.Windows;

internal sealed partial class DesktopPages
{
    private void AddPriceSettings(TableLayoutPanel stack)
    {
        PriceOptions Read() => current.Options ?? new PriceOptions();
        void Change(PriceOptions options) => Apply(current with { Options = options });
        Control Choice<T>(string caption, Func<PriceOptions, T> get, Func<PriceOptions, T, PriceOptions> set,
            params (T Value, string Text)[] entries)
        {
            var button = new FlatButton(ButtonKind.Secondary) { AccessibleName = caption };
            var menu = WindowTheme.Menu();
            button.Disposed += (_, _) => menu.Dispose();
            bool Selected(T value) => EqualityComparer<T>.Default.Equals(value, get(Read()));
            void RefreshLabel() => button.Text = (entries.FirstOrDefault(e => Selected(e.Value)).Text ?? entries[0].Text) + "  ▾";
            foreach (var (value, text) in entries)
            {
                var item = new ToolStripMenuItem(text);
                menu.Opening += (_, _) => item.Checked = Selected(value);
                item.Click += (_, _) => { Change(set(Read(), value)); RefreshLabel(); };
                menu.Items.Add(item);
            }
            button.Click += (_, _) => menu.Show(button, new Point(0, button.Height));
            RefreshLabel();
            var label = Ui.Label(caption, WindowTheme.Sans(9.5f), WindowTheme.Body);
            label.AutoSize = false;
            label.Width = 214;
            label.Height = 25;
            label.TextAlign = ContentAlignment.MiddleLeft;
            label.Anchor = AnchorStyles.Left;
            return Ui.Row(label, button);
        }
        Control Number(string title, Func<PriceOptions, int> read, Func<PriceOptions, int, PriceOptions> write,
            string unit, params int[] values) =>
            Choice(title, read, write, values.Select(value => (value, value + unit)).ToArray());
        (string, string)[] rules = [("smart", "Автовыбор"), ("all", "Все свойства"),
            ("atLeast", "Тир ≥ порога"), ("atMost", "Тир ≤ порога")];
        stack.Add(Ui.Section("Оценка в PoE 2",
            "Правило применяется к новому предмету. Только автовыбор может ослабить фильтры, если предложений нет. " +
            "При выборе по тиру включается Ctrl + Alt + C. Свойства без номера тира пропускаются.",
            Choice("Обычные", o => o.Normal, (o, v) => o with { Normal = v }, rules),
            Choice("Волшебные", o => o.Magic, (o, v) => o with { Magic = v }, rules),
            Choice("Редкие", o => o.Rare, (o, v) => o with { Rare = v }, rules),
            Choice("Уникальные", o => o.Unique, (o, v) => o with { Unique = v }, rules),
            Number("Порог тира", o => o.Tier, (o, v) => o with { Tier = v }, "", Enumerable.Range(1, 15).ToArray()),
            Number("Снизить минимумы на", o => o.Tolerance, (o, v) => o with { Tolerance = v }, "%", 0, 5, 10, 20)));
        stack.Add(Ui.Section("Крафт в PoE 2",
            "План добавления свойств обычными сферами. Цены в сферах возвышения (ex). " +
            "Порог цены относится к объявлениям о похожих вещах. После каждого шага оцените вещь заново и уменьшите оставшийся бюджет.",
            Choice("Желаемое свойство", o => o.Goal, (o, v) => o with { Goal = v },
                ("auto", "Авто по базе"), ("life", "Здоровье"), ("speed", "Скорость передвижения"),
                ("resist", "Сопротивление"), ("damage", "Урон"), ("shield", "Энергетический щит"),
                ("mana", "Мана"), ("rarity", "Редкость предметов"), ("attack", "Скорость атаки")),
            Number("Лучших доступных тиров", o => o.TopTiers, (o, v) => o with { TopTiers = v }, "", 1, 2, 3, 4, 5),
            Number("Бюджет на расчёт", o => o.Budget, (o, v) => o with { Budget = v }, " ex", 1, 2, 3, 5, 10, 20, 50, 100, 250, 500, 1000),
            Number("Дорогая вещь от", o => o.Threshold, (o, v) => o with { Threshold = v }, " ex", 1, 5, 10, 20, 30, 50, 100, 200, 300, 500, 1000, 2000, 5000, 10000),
            Number("Максимум шагов", o => o.MaxSteps, (o, v) => o with { MaxSteps = v }, "", 1, 2, 3, 4, 5, 6),
            Number("Минимальный шанс цели", o => o.MinChance, (o, v) => o with { MinChance = v }, "%", 0, 1, 2, 5, 10, 15, 20, 30, 50)));
    }
}
