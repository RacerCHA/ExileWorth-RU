using System.Diagnostics;
using ExileWorth.Windows;

internal static class BulkChecks
{
    public static void Verify(Worker worker, Action<Control, string> render, GamePriceOverlay owner)
    {
        string league = "Тестовая лига " + Guid.NewGuid().ToString("N")[..6];
        string theme = WindowTheme.ThemeName;
        using var form = new BulkWindow(worker, league);
        IEnumerable<Control> Children(Control parent) =>
            parent.Controls.Cast<Control>().SelectMany(c => Children(c).Prepend(c));
        var controls = Children(form).ToArray();
        var input = controls.OfType<TextBox>().Single();
        var table = controls.OfType<BulkTable>().Single();
        Button Find(string name) => controls.OfType<Button>().Single(b => b.Text == name);
        var preview = Find("Разобрать");
        var save = Find("Сохранить");
        var list = Find("Мои цены");
        var clear = Find("Очистить");
        // Use the ordinary modal WinForms loop. Re-entrant DoEvents calls can
        // block completions and starve the worker when multiple forms repaint.
        async Task WaitForReply(string phase)
        {
            Console.WriteLine("Bulk: " + phase);
            var elapsed = Stopwatch.StartNew();
            while (!list.Enabled)
            {
                if (elapsed.Elapsed > TimeSpan.FromSeconds(20)) throw new TimeoutException("Bulk worker: " + phase);
                await Task.Delay(10);
            }
        }
        void Expect(params string[] labels)
        {
            foreach (string text in labels)
                if (table.AccessibleDescription?.Contains(text) != true)
                    throw new Exception($"Missing {text} in bulk quotes: {table.AccessibleDescription}");
        }
        async Task Exercise()
        {
            await WaitForReply("initial list");
            owner.FocusLost();
            await Task.Delay(180);
            if (!owner.Visible || !form.Visible || !owner.HasKeyboardFocus)
                throw new Exception("The modal dialog hid its price overlay.");
            if (input.TextLength != 0 || !input.Multiline || save.Enabled || clear.Enabled || !Find("Открыть TFT").Visible)
                throw new Exception("Unexpected initial bulk state.");
            const string sample = "WTS 100 Chaos Orb = 4 div\r\nWTB 25 Сфера хаоса по 12 ex\r\n100 chaos";
            input.Text = sample;
            preview.PerformClick();
            await WaitForReply("import");
            if (!save.Enabled || form.Changed || clear.Enabled || table.Height < 210)
                throw new Exception("Incomplete or prematurely saved bulk preview.");
            Expect("Продажа · TFT", "Покупка · TFT", "100 ×", "25 ×", "4 бож.", "300 возв.", "0,04 бож. / шт.", "12 возв. / шт.");
            render(form, "bulk");
            WindowTheme.ApplyTheme("dayBlue");
            if (input.Text != sample || input.BackColor != WindowTheme.Sunken || table.BackColor != WindowTheme.Card)
                throw new Exception("Bulk theme switch lost the input or left stale colours.");
            render(form, "bulk-light");

            // The test league has no exchange history. Also render conversions
            // at fixed fixture rates of 300 ex/div and 10 ex/chaos.
            table.ShowRows([
                new("Сфера хаоса", "TFT", "WTS", 100, "4 div", 12, 1200, 4, 120, 20, 7),
                new("Сфера хаоса", "TFT", "WTB", 25, "300 ex", 12, 300, 1, 30, 20, 1),
                new("Сфера хаоса", "GGG", "FX", 100, "Биржа", 10, 1000, 1000d / 300, 100, null, 0)
            ], "");
            Expect("12 возв. / шт.", "120 хаос", "+20 %", "Дороже", "7 мин", "3,33 бож.", "Расчёт по бирже");
            render(form, "bulk-conversion");
            input.Text = "100 chaos";
            if (save.Enabled) throw new Exception("Edited text can bypass bulk preview.");
            preview.PerformClick();
            await WaitForReply("calculator");
            if (save.Enabled) throw new Exception("Calculator result treated as an offer.");
            input.Text = sample;
            preview.PerformClick();
            await WaitForReply("re-import");
            save.PerformClick();
            await WaitForReply("save");
            if (!form.Changed || save.Enabled || !clear.Enabled) throw new Exception("Bulk save did not complete.");
            list.PerformClick();
            await WaitForReply("saved prices");
            Expect("4 бож.", "300 возв.");
            if (table.AccessibleDescription!.Split('\n').Length != 2) throw new Exception("Wrong saved offer count.");

            Console.WriteLine("PASS: bulk preview, calculator, saving, price comparison and both themes");
        }
        Exception? failure = null;
        form.Shown += async (_, _) =>
        {
            try
            {
                await Exercise();
                var cleared = await worker.SendAsync<BulkResult>(new { action = "bulk", game = "poe2",
                    preferred = league, command = "clear", text = "" });
                if (cleared.Stored != 0) throw new Exception("Test league was not cleared.");
            }
            catch (Exception error) { failure = error; }
            finally { form.DialogResult = DialogResult.OK; }
        };
        owner.ShowBulkDialog(form);
        if (!owner.Visible) throw new Exception("Lost the overlay after closing bulk prices.");
        WindowTheme.ApplyTheme(theme);
        if (failure != null) throw new Exception("Bulk dialog check failed", failure);
    }
}
