// Stat Collector - installer (WinForms, one exe, the mod and the agreement are embedded resources). C# 5 (csc of .NET Framework 4: no extra downloads).
// Build: python tools/installer/build_installer.py
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace StatCollectorSetup
{
    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            // silent mode (tests, scripts):
            //   Setup.exe /silent /dir=<game folder> [/mode=both|browser] [/noupdatecheck] [/remove] [/backup=<zip>] [/import=<zip>] [/cleardata] [/log=<file>]
            if (Array.IndexOf(args, "/silent") >= 0)
            {
                string dir = "", mode = "both", logPath = "", backup = "", import = ""; bool remove = false, clear = false, noupd = false;
                foreach (string a in args)
                {
                    if (a.StartsWith("/dir=")) dir = a.Substring(5).Trim('"');
                    else if (a.StartsWith("/mode=")) mode = a.Substring(6);
                    else if (a.StartsWith("/log=")) logPath = a.Substring(5).Trim('"');
                    else if (a.StartsWith("/backup=")) backup = a.Substring(8).Trim('"');
                    else if (a.StartsWith("/import=")) import = a.Substring(8).Trim('"');
                    else if (a == "/noupdatecheck") noupd = true;
                    else if (a == "/remove") remove = true;
                    else if (a == "/cleardata") clear = true;
                }
                SetupForm f = new SetupForm();
                string res = f.RunSilent(dir, mode, remove, clear, backup, import, noupd);
                if (logPath.Length > 0) { try { File.WriteAllText(logPath, res); } catch { } }
                Environment.Exit(res.StartsWith("OK") ? 0 : 1);
                return;
            }
            Application.Run(new SetupForm());
        }
    }

    class SetupForm : Form
    {
        static readonly Color Bg = Color.FromArgb(27, 29, 31);
        static readonly Color Panel2 = Color.FromArgb(38, 40, 44);
        static readonly Color Bone = Color.FromArgb(233, 228, 214);
        static readonly Color Muted = Color.FromArgb(160, 156, 144);
        static readonly Color Red = Color.FromArgb(200, 56, 46);
        const string ExampleFolder = @"C:\Games\Tanki";

        string version = "?";
        Panel[] pages;
        int page = 0;
        Button back, next, cancel;
        Label stepLabel;

        CheckBox cbAgree;                                  // page 0: the agreement
        RadioButton rbInstall, rbRemove;                   // page 1: what to do and what to do with the data
        CheckBox cbBackup, cbImport, cbClear; TextBox tbBackup, tbImport; Button btBackup, btImport;
        ComboBox cbGame; Label lbClient, lbFound;          // page 2: the game folder
        bool ingameOn = true;                              // the dashboard is embedded in the game (page 3 only asks for the keys)
        CheckBox cbUpdate;                                 // page 3: the new-version check
        string key9 = "KEY_F9", key10 = "KEY_F10";          // page 3: the keys (picked by pressing them)
        Button btKey9, btKey10;
        Button picking = null;                             // the key button that waits for a key press
        int H = 500;                                       // client height (smaller on a low screen; the pages scroll then)
        TextBox log;                                       // page 4: the work

        string gameDir = "";
        string clientVer = "";
        bool done = false;
        string[] steps = { "Соглашение", "Что делать", "Папка игры", "Клавиши", "Установка" };

        public SetupForm()
        {
            try { version = ReadText("version.txt").Trim(); } catch { }
            Text = "Stat Collector " + version + " - установка";
            try { int wa = Screen.PrimaryScreen.WorkingArea.Height; if (wa - 70 < H) H = Math.Max(380, wa - 70); } catch { }
            ClientSize = new Size(820, H);
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            BackColor = Bg; ForeColor = Bone;
            Font = new Font("Segoe UI", 10f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            Panel side = new Panel(); side.SetBounds(0, 0, 230, H); side.BackColor = Panel2; Controls.Add(side);
            try
            {
                PictureBox pb = new PictureBox(); pb.SetBounds(65, 20, 100, 100); pb.SizeMode = PictureBoxSizeMode.Zoom;
                pb.Image = Image.FromStream(Res("avatar.png")); side.Controls.Add(pb);
            }
            catch { }
            Label t = new Label(); t.Text = "STAT COLLECTOR"; t.Font = new Font("Impact", 17f); t.ForeColor = Bone; t.SetBounds(0, 128, 230, 34); t.TextAlign = ContentAlignment.MiddleCenter; side.Controls.Add(t);
            Label v = new Label(); v.Text = "версия " + version; v.ForeColor = Muted; v.SetBounds(0, 162, 230, 24); v.TextAlign = ContentAlignment.MiddleCenter; side.Controls.Add(v);
            Panel bar = new Panel(); bar.SetBounds(75, 192, 80, 4); bar.BackColor = Red; side.Controls.Add(bar);
            stepLabel = new Label(); stepLabel.SetBounds(20, 214, 195, 210); stepLabel.ForeColor = Muted; side.Controls.Add(stepLabel);
            Label disc = new Label(); disc.Text = "Любительский мод\nдля «Мира танков»."; disc.ForeColor = Muted; disc.Font = new Font("Segoe UI", 8.5f);
            disc.SetBounds(20, H - 52, 200, 40); side.Controls.Add(disc);

            back = MkButton("< Назад", 450, H - 48); next = MkButton("Далее >", 580, H - 48); cancel = MkButton("Отмена", 710, H - 48);
            back.Click += delegate { Go(PrevPage()); };
            next.Click += OnNext;
            cancel.Click += delegate { Close(); };
            Controls.Add(back); Controls.Add(next); Controls.Add(cancel);

            pages = new Panel[5];
            for (int i = 0; i < pages.Length; i++)
            {
                pages[i] = new Panel(); pages[i].SetBounds(250, 12, 560, H - 66); pages[i].BackColor = Bg; pages[i].AutoScroll = true; Controls.Add(pages[i]);
            }
            BuildPage0(); BuildPage1(); BuildPage2(); BuildPage3(); BuildPage4();
            // the captions go to the back of the z-order: whatever is placed next to them is drawn over, never under
            foreach (Panel pg in pages)
                foreach (Control c in new List<Control>(pg.Controls.Cast<Control>()))
                    if (c.Tag != null && c.Tag.ToString() == "hdr") c.SendToBack();
            Go(0);
        }

        // ------------------------------------------------------------------ helpers
        static Stream Res(string name) { return Assembly.GetExecutingAssembly().GetManifestResourceStream(name); }
        static string ReadText(string name)
        {
            using (StreamReader r = new StreamReader(Res(name), System.Text.Encoding.UTF8)) { return r.ReadToEnd(); }
        }
        Button MkButton(string text, int x, int y)
        {
            Button b = new Button(); b.Text = text; b.SetBounds(x, y, 110, 34); b.FlatStyle = FlatStyle.Flat;
            b.BackColor = Panel2; b.ForeColor = Bone; b.FlatAppearance.BorderColor = Color.FromArgb(70, 72, 76);
            return b;
        }
        void Head(Panel p, string text, string sub)
        {
            Label h = new Label(); h.Text = text; h.Font = new Font("Impact", 20f); h.ForeColor = Bone; h.SetBounds(0, 0, 550, 44); p.Controls.Add(h);
            Panel r = new Panel(); r.SetBounds(2, 46, 60, 4); r.BackColor = Red; p.Controls.Add(r);
            // the height follows the number of lines (about 80 characters fit in one): a taller label would sit over the first
            // control under it and paint its background over the control's top edge
            int lines = Math.Max(1, (int)Math.Ceiling(sub.Length / 80.0));
            Label s = new Label(); s.Text = sub; s.ForeColor = Muted; s.SetBounds(0, 56, 540, 20 * lines + 2); s.Tag = "hdr"; p.Controls.Add(s);
        }
        RadioButton Radio(Panel p, string title, string desc, int y, bool check)
        {
            RadioButton r = new RadioButton(); r.Text = title; r.Font = new Font("Segoe UI Semibold", 10.5f); r.SetBounds(0, y, 540, 26);
            r.Checked = check; r.ForeColor = Bone; p.Controls.Add(r);
            Label d = new Label(); d.Text = desc; d.ForeColor = Muted; d.SetBounds(26, y + 27, 510, 22); p.Controls.Add(d);
            return r;
        }

        // ------------------------------------------------------------------ pages
        void BuildPage0()
        {
            Panel p = pages[0];
            Head(p, "Добро пожаловать", "Статистика ваших боёв хранится только на вашем компьютере и никуда не передаётся. Устанавливая мод, вы принимаете соглашение ниже.");
            TextBox eula = new TextBox(); eula.SetBounds(0, 100, 540, 262); eula.Multiline = true; eula.ReadOnly = true; eula.ScrollBars = ScrollBars.Vertical;
            eula.BackColor = Panel2; eula.ForeColor = Bone; eula.BorderStyle = BorderStyle.FixedSingle; eula.Font = new Font("Segoe UI", 9.5f);
            try { eula.Text = ReadText("eula.txt").Replace("\r\n", "\n").Replace("\n", "\r\n"); } catch { eula.Text = "Текст соглашения недоступен."; }
            p.Controls.Add(eula);
            cbAgree = new CheckBox(); cbAgree.Text = "Я прочитал(а) соглашение и принимаю его условия"; cbAgree.SetBounds(0, 370, 540, 30); cbAgree.ForeColor = Bone;
            cbAgree.CheckedChanged += delegate { if (page == 0) next.Enabled = cbAgree.Checked; };
            p.Controls.Add(cbAgree);
        }

        void BuildPage1()
        {
            Panel p = pages[1];
            Head(p, "Что делать?", "Игру на время установки лучше закрыть: тогда файл мода не будет занят.");
            rbInstall = Radio(p, "Установить или обновить", "Старые копии мода будут удалены автоматически, настройки сохранятся.", 84, true);
            rbRemove = Radio(p, "Удалить мод", "Уберёт файл мода из папки игры. Бои и настройки останутся.", 134, false);
            Label dl = new Label(); dl.Text = "Данные (бои и статистика)"; dl.Font = new Font("Segoe UI Semibold", 10.5f); dl.SetBounds(0, 188, 540, 24); p.Controls.Add(dl);
            cbBackup = new CheckBox(); cbBackup.Text = "Создать резервную копию данных (zip)"; cbBackup.SetBounds(0, 214, 540, 26); cbBackup.ForeColor = Bone; p.Controls.Add(cbBackup);
            tbBackup = PathBox(p, 242); btBackup = BrowseButton(p, 242);
            cbImport = new CheckBox(); cbImport.Text = "Импортировать данные из архива (заменит текущие)"; cbImport.SetBounds(0, 278, 540, 26); cbImport.ForeColor = Bone; p.Controls.Add(cbImport);
            tbImport = PathBox(p, 306); btImport = BrowseButton(p, 306);
            cbClear = new CheckBox(); cbClear.Text = "Очистить данные (удалить все сохранённые бои)"; cbClear.SetBounds(0, 346, 540, 26); cbClear.ForeColor = Color.FromArgb(226, 96, 79); p.Controls.Add(cbClear);
            Label l = new Label(); l.Text = "Очистка и импорт делаются с закрытой игрой. Перед ними лучше создать копию: очищенные данные не вернуть."; l.ForeColor = Muted; l.Font = new Font("Segoe UI", 9f);
            l.SetBounds(0, 374, 540, 36); p.Controls.Add(l);
            tbBackup.Enabled = btBackup.Enabled = false; tbImport.Enabled = btImport.Enabled = false;
            cbBackup.CheckedChanged += delegate
            {
                tbBackup.Enabled = btBackup.Enabled = cbBackup.Checked;
                if (cbBackup.Checked && tbBackup.Text.Length == 0)
                    tbBackup.Text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "StatCollector_data_" + DateTime.Now.ToString("yyyyMMdd") + ".zip");
            };
            cbImport.CheckedChanged += delegate
            {
                tbImport.Enabled = btImport.Enabled = cbImport.Checked;
                if (cbImport.Checked) cbClear.Checked = false;
            };
            cbClear.CheckedChanged += delegate { if (cbClear.Checked) cbImport.Checked = false; };
            rbRemove.CheckedChanged += delegate
            {
                cbImport.Enabled = !rbRemove.Checked;
                if (rbRemove.Checked) cbImport.Checked = false;
            };
            btBackup.Click += delegate
            {
                SaveFileDialog d = new SaveFileDialog(); d.Title = "Куда сохранить копию данных"; d.Filter = "Архив zip (*.zip)|*.zip";
                d.FileName = Path.GetFileName(tbBackup.Text); try { d.InitialDirectory = Path.GetDirectoryName(tbBackup.Text); } catch { }
                if (d.ShowDialog(this) == DialogResult.OK) tbBackup.Text = d.FileName;
            };
            btImport.Click += delegate
            {
                OpenFileDialog d = new OpenFileDialog(); d.Title = "Архив с данными для импорта"; d.Filter = "Архив zip (*.zip)|*.zip";
                if (d.ShowDialog(this) == DialogResult.OK) tbImport.Text = d.FileName;
            };
        }
        TextBox PathBox(Panel p, int y)
        {
            TextBox t = new TextBox(); t.SetBounds(26, y, 410, 26); t.BackColor = Panel2; t.ForeColor = Bone; t.BorderStyle = BorderStyle.FixedSingle; p.Controls.Add(t);
            return t;
        }
        Button BrowseButton(Panel p, int y)
        {
            Button b = MkButton("Обзор...", 446, y - 2); b.Width = 94; b.Height = 30; p.Controls.Add(b);
            return b;
        }

        void BuildPage2()
        {
            Panel p = pages[2];
            Head(p, "Папка игры", "Это папка, где лежит «Мир танков» (в ней есть version.xml и папка win64). Пример: " + ExampleFolder + ".");
            cbGame = new ComboBox(); cbGame.SetBounds(0, 104, 430, 28); cbGame.DropDownStyle = ComboBoxStyle.DropDown;
            cbGame.BackColor = Panel2; cbGame.ForeColor = Bone; p.Controls.Add(cbGame);
            Button br = MkButton("Обзор...", 440, 101); br.Width = 100; p.Controls.Add(br);
            br.Click += delegate
            {
                FolderBrowserDialog d = new FolderBrowserDialog();
                d.Description = "Выберите папку игры (например " + ExampleFolder + ")";
                if (d.ShowDialog() == DialogResult.OK) { cbGame.Text = d.SelectedPath; CheckGame(); }
            };
            cbGame.TextChanged += delegate { CheckGame(); };
            lbClient = new Label(); lbClient.SetBounds(0, 150, 540, 130); lbClient.ForeColor = Muted; p.Controls.Add(lbClient);
            lbFound = new Label(); lbFound.ForeColor = Muted; lbFound.SetBounds(0, 290, 540, 60); p.Controls.Add(lbFound);
        }

        void BuildPage3()
        {
            Panel p = pages[3];
            Head(p, "Клавиши", "Дашборд - страница со всей статистикой. Нажмите на кнопку и затем на нужную клавишу на клавиатуре.");
            Label l1 = new Label(); l1.Text = "Внутри игры:"; l1.SetBounds(0, 116, 170, 28); l1.TextAlign = ContentAlignment.MiddleLeft; p.Controls.Add(l1);
            btKey10 = KeyButton(p, 180, 112, 10);
            Label l2 = new Label(); l2.Text = "В браузере:"; l2.SetBounds(0, 172, 170, 28); l2.TextAlign = ContentAlignment.MiddleLeft; p.Controls.Add(l2);
            btKey9 = KeyButton(p, 180, 168, 9);
            cbUpdate = new CheckBox(); cbUpdate.Text = "Сообщать о новых версиях мода (запрос к GitHub раз в несколько часов)"; cbUpdate.Checked = true;
            cbUpdate.SetBounds(0, 232, 540, 28); cbUpdate.ForeColor = Bone; p.Controls.Add(cbUpdate);
            Label n = new Label(); n.ForeColor = Muted; n.SetBounds(0, 276, 540, 110);
            n.Text = "Подойдут F1-F12, буквы, цифры, цифровой блок, Insert, Delete, Home, End, PgUp, PgDn, Pause. Esc отменяет выбор.\n\n" +
                "При первом включении игра может один раз перезапуститься сама: так клиент подключает окно мода. Клавиши можно поменять позже в config.json.";
            p.Controls.Add(n);
            ShowKeys();
        }
        // a button that shows the key, a click waits for the next key press; "Сбросить" puts the default back
        Button KeyButton(Panel p, int x, int y, int which)
        {
            Button b = MkButton("", x, y); b.Width = 170; b.Height = 36; b.Font = new Font("Segoe UI Semibold", 11f);
            b.Click += delegate { picking = b; b.Text = "Нажмите клавишу..."; b.ForeColor = Color.FromArgb(226, 190, 90); b.Focus(); };
            p.Controls.Add(b);
            Button r = MkButton("Сбросить", x + 180, y); r.Width = 110; r.Height = 36;
            r.Click += delegate { picking = null; if (which == 10) key10 = "KEY_F10"; else key9 = "KEY_F9"; ShowKeys(); };
            p.Controls.Add(r);
            return b;
        }
        static string KeyLabel(string name) { return name.StartsWith("KEY_") ? name.Substring(4) : name; }
        void ShowKeys()
        {
            if (btKey10 == null || btKey9 == null) return;
            btKey10.Text = KeyLabel(key10); btKey10.ForeColor = Bone;
            btKey9.Text = KeyLabel(key9); btKey9.ForeColor = Bone;
        }
        // the names of the game's Keys module (checked against the client's scripts: PGUP / PGDN, NUMPAD0, ...)
        static string GameKey(Keys k)
        {
            k = k & Keys.KeyCode;
            if (k >= Keys.F1 && k <= Keys.F12) return "KEY_F" + (1 + (int)k - (int)Keys.F1);
            if (k >= Keys.A && k <= Keys.Z) return "KEY_" + k.ToString();
            if (k >= Keys.D0 && k <= Keys.D9) return "KEY_" + (int)(k - Keys.D0);
            if (k >= Keys.NumPad0 && k <= Keys.NumPad9) return "KEY_NUMPAD" + (int)(k - Keys.NumPad0);
            switch (k)
            {
                case Keys.Insert: return "KEY_INSERT";
                case Keys.Delete: return "KEY_DELETE";
                case Keys.Home: return "KEY_HOME";
                case Keys.End: return "KEY_END";
                case Keys.PageUp: return "KEY_PGUP";
                case Keys.PageDown: return "KEY_PGDN";
                case Keys.Pause: return "KEY_PAUSE";
                case Keys.Scroll: return "KEY_SCROLL";
            }
            return null;
        }
        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (picking != null)
            {
                Keys k = keyData & Keys.KeyCode;
                if (k == Keys.ControlKey || k == Keys.ShiftKey || k == Keys.Menu || k == Keys.LWin || k == Keys.RWin) return true;   // a modifier alone: wait
                if (k == Keys.Escape) { picking = null; ShowKeys(); return true; }
                string name = GameKey(k);
                if (name == null)
                {
                    picking.Text = "Эта клавиша не подходит"; picking.ForeColor = Color.FromArgb(226, 96, 79);
                    return true;
                }
                if (picking == btKey10) key10 = name; else key9 = name;
                picking = null;
                ShowKeys();
                return true;
            }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        void BuildPage4()
        {
            Panel p = pages[4];
            Head(p, "Готово к установке", "Нажмите кнопку внизу. Ход работы будет виден ниже.");
            log = new TextBox(); log.SetBounds(0, 100, 540, 300); log.Multiline = true; log.ReadOnly = true; log.ScrollBars = ScrollBars.Vertical;
            log.BackColor = Panel2; log.ForeColor = Bone; log.BorderStyle = BorderStyle.FixedSingle; p.Controls.Add(log);
        }

        // ------------------------------------------------------------------ flow
        int PrevPage()
        {
            if (page == 4 && rbRemove.Checked) return 2;
            return page - 1;
        }
        int NextPage()
        {
            if (page == 2 && rbRemove.Checked) return 4;
            return page + 1;
        }
        bool firstShow2 = true;
        void Go(int n)
        {
            if (n < 0) n = 0; if (n >= pages.Length) n = pages.Length - 1;
            page = n;
            for (int i = 0; i < pages.Length; i++) pages[i].Visible = (i == page);
            string s = "";
            for (int i = 0; i < steps.Length; i++) s += (i == page ? "> " : "   ") + (i + 1) + ". " + steps[i] + "\n\n";
            stepLabel.Text = s;
            back.Enabled = page > 0 && !(page == 4 && done);
            next.Enabled = page == 0 ? cbAgree.Checked : true;
            next.Text = page == 4 ? (done ? "Закрыть" : (rbRemove.Checked ? "Удалить мод" : "Установить")) : "Далее >";
            if (page == 2 && firstShow2) { firstShow2 = false; FillGames(); }
            if (page == 4 && !done)
            {
                string w = rbRemove.Checked ? "удалить мод из папки игры" : "установить мод; дашборд: " + ModeName();
                log.Text = "Папка игры: " + gameDir + "\r\nКлиент: " + clientVer + "\r\nДействие: " + w + "\r\n";
                if (cbBackup.Checked) log.AppendText("Резервная копия данных: " + tbBackup.Text.Trim() + "\r\n");
                if (cbImport.Checked) log.AppendText("Импорт данных из архива: " + tbImport.Text.Trim() + "\r\n");
                if (cbClear.Checked) log.AppendText("Очистить данные: да\r\n");
            }
        }
        void FillGames()
        {
            List<string> games = FindGames();
            foreach (string g in games) cbGame.Items.Add(g);
            if (games.Count > 0)
            {
                cbGame.Text = games[0];
                lbFound.Text = "Игра найдена автоматически" + (games.Count > 1 ? " (найдено мест: " + games.Count + ", остальные в списке)." : ".");
            }
            else
            {
                cbGame.Text = ExampleFolder;
                lbFound.Text = "Автоматически игру найти не удалось: укажите папку кнопкой «Обзор».";
            }
        }

        string ModeName()
        {
            return ingameOn ? "в браузере и внутри игры" : "только в браузере";
        }

        void OnNext(object s, EventArgs e)
        {
            if (page == 4)
            {
                if (done) { Close(); return; }
                if (!ConfirmData()) return;
                next.Enabled = false; back.Enabled = false; cancel.Enabled = false;
                try
                {
                    DoDataSteps();
                    if (rbRemove.Checked) DoRemove(); else DoInstall();
                    done = true;
                }
                catch (UnauthorizedAccessException) { Log("ОШИБКА: нет прав на запись в папку игры. Запустите установщик от имени администратора."); }
                catch (Exception ex) { Log("ОШИБКА: " + ex.Message); }
                cancel.Enabled = true; next.Enabled = true;
                next.Text = done ? "Закрыть" : "Повторить"; back.Enabled = !done;
                return;
            }
            if (page == 1 && !ValidateDataPaths()) return;
            if (page == 3 && key9 == key10)
            {
                MessageBox.Show(this, "Обе клавиши одинаковые. Выберите разные: одна открывает дашборд в игре, другая в браузере.", "Stat Collector", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            if (page == 2 && !CheckGame())
            {
                MessageBox.Show(this, "Здесь не видно игры: в папке нет version.xml. Выберите папку, где лежит «Мир танков», например " + ExampleFolder + ".", "Stat Collector", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            Go(NextPage());
        }

        void Log(string s) { log.AppendText(s + "\r\n"); }

        // ------------------------------------------------------------------ game folder
        bool CheckGame()
        {
            string d = (cbGame.Text ?? "").Trim().TrimEnd('\\');
            gameDir = ""; clientVer = "";
            if (d.Length == 0 || !Directory.Exists(d) || !File.Exists(Path.Combine(d, "version.xml")))
            {
                lbClient.Text = "Игра в этой папке не найдена.";
                lbClient.ForeColor = Color.FromArgb(226, 96, 79);
                return false;
            }
            gameDir = d;
            LoadSettings();
            string vx = File.ReadAllText(Path.Combine(d, "version.xml"));
            Match m = Regex.Match(vx, @"v\.(\d+\.\d+\.\d+\.\d+)");
            clientVer = m.Success ? m.Groups[1].Value : "";
            lbClient.ForeColor = Muted;
            lbClient.Text = "Найдена игра. Версия клиента: " + (clientVer.Length > 0 ? clientVer : "не определена") + ".\n\nМод будет лежать в:\n" + TargetDir();
            return true;
        }
        string TargetDir()
        {
            string modsRoot = Path.Combine(gameDir, "mods");
            string v = clientVer;
            if (v.Length == 0 && Directory.Exists(modsRoot))
            {
                string best = "";
                foreach (string sub in Directory.GetDirectories(modsRoot))
                {
                    string n = Path.GetFileName(sub);
                    if (Regex.IsMatch(n, @"^\d+\.\d+\.\d+\.\d+$") && string.CompareOrdinal(n, best) > 0) best = n;
                }
                v = best;
            }
            if (v.Length == 0) v = "1.45.0.0";
            return Path.Combine(modsRoot, v);
        }
        static bool LooksLikeGame(string d)
        {
            try { return d != null && d.Length > 3 && File.Exists(Path.Combine(d, "version.xml")) && (Directory.Exists(Path.Combine(d, "win64")) || File.Exists(Path.Combine(d, "Tanki.exe"))); }
            catch { return false; }
        }
        // where the game may be: the Uninstall registry entries, the launcher's own preferences (working_dir / current_game),
        // the usual folders on every fixed drive and a shallow look (<drive>\<any folder>\Tanki)
        static List<string> FindGames()
        {
            List<string> found = new List<string>();
            Action<string> add = delegate(string d)
            {
                if (string.IsNullOrEmpty(d)) return;
                d = d.Trim().TrimEnd('\\');
                if (LooksLikeGame(d) && !found.Contains(d)) found.Add(d);
            };
            string[] roots = { @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall" };
            RegistryKey[] hives = { Registry.LocalMachine, Registry.CurrentUser };
            List<string> launcherDirs = new List<string>();
            foreach (RegistryKey hive in hives)
                foreach (string root in roots)
                {
                    try
                    {
                        using (RegistryKey k = hive.OpenSubKey(root))
                        {
                            if (k == null) continue;
                            foreach (string sn in k.GetSubKeyNames())
                            {
                                try
                                {
                                    using (RegistryKey sk = k.OpenSubKey(sn))
                                    {
                                        object loc = sk.GetValue("InstallLocation");
                                        object name = sk.GetValue("DisplayName");
                                        object un = sk.GetValue("UninstallString");
                                        if (loc != null) add(loc.ToString());
                                        if (name != null && un != null && name.ToString().IndexOf("Game Center", StringComparison.OrdinalIgnoreCase) >= 0)
                                        {
                                            string u = un.ToString().Trim('"');
                                            int q = u.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
                                            if (q > 0) launcherDirs.Add(Path.GetDirectoryName(u.Substring(0, q + 4).Trim('"')));
                                        }
                                    }
                                }
                                catch { }
                            }
                        }
                    }
                    catch { }
                }
            foreach (string ld in launcherDirs)
            {
                try
                {
                    string pref = Path.Combine(ld, "preferences.xml");
                    if (!File.Exists(pref)) continue;
                    string x = File.ReadAllText(pref);
                    foreach (Match m in Regex.Matches(x, @"<(?:working_dir|current_game)>([^<]+)</"))
                        add(m.Groups[1].Value);
                }
                catch { }
            }
            foreach (DriveInfo di in DriveInfo.GetDrives())
            {
                try
                {
                    if (di.DriveType != DriveType.Fixed || !di.IsReady) continue;
                    string r = di.RootDirectory.FullName;
                    add(Path.Combine(r, @"Games\Tanki"));
                    add(Path.Combine(r, @"Tanki"));
                    add(Path.Combine(r, @"Games\Lesta\Tanki"));
                    add(Path.Combine(r, @"Games\World_of_Tanks_RU"));
                    foreach (string sub in Directory.GetDirectories(r))
                    {
                        string n = Path.GetFileName(sub);
                        if (n.StartsWith("$") || n.Equals("Windows", StringComparison.OrdinalIgnoreCase)) continue;
                        add(Path.Combine(sub, "Tanki"));
                        add(Path.Combine(sub, @"Lesta\Tanki"));
                    }
                }
                catch { }
            }
            return found;
        }

        // ------------------------------------------------------------------ config / install / remove
        string ConfigPath() { return Path.Combine(gameDir, @"mods\configs\statcollector\config.json"); }
        string DataPath() { return Path.Combine(gameDir, @"mods\configs\statcollector\data"); }

        Dictionary<string, object> ReadConfig()
        {
            try
            {
                string p = ConfigPath();
                if (File.Exists(p))
                {
                    JavaScriptSerializer js = new JavaScriptSerializer();
                    object o = js.DeserializeObject(File.ReadAllText(p, System.Text.Encoding.UTF8));
                    Dictionary<string, object> d = o as Dictionary<string, object>;
                    if (d != null) return d;
                }
            }
            catch { }
            return new Dictionary<string, object>();
        }

        // the settings an earlier installation left in config.json are shown as the starting values
        void LoadSettings()
        {
            try
            {
                Dictionary<string, object> c = ReadConfig();
                if (c.Count == 0) return;
                object v;
                if (c.TryGetValue("hotkey", out v) && v != null && v.ToString().StartsWith("KEY_")) key9 = v.ToString();
                if (c.TryGetValue("ingame_dashboard_hotkey", out v) && v != null && v.ToString().StartsWith("KEY_")) key10 = v.ToString();
                if (c.TryGetValue("update_check", out v) && v is bool) cbUpdate.Checked = (bool)v;
                ShowKeys();
                bool ingame = true; string mode = "";
                if (c.TryGetValue("ingame_dashboard", out v) && v is bool) ingame = (bool)v;
                if (c.TryGetValue("ingame_dashboard_mode", out v) && v != null) mode = v.ToString();
                // an older installer wrote the window-over-the-game mode: the embedded view is the recommended replacement
            }
            catch { }
        }

        static bool IsOurFile(string f)
        {
            string n = Path.GetFileName(f).ToLowerInvariant();
            return (n.StartsWith("stat_collector") || n.StartsWith("statcollector")) && (n.EndsWith(".mtmod") || n.EndsWith(".wotmod"));
        }
        List<string> FindOurFiles()
        {
            List<string> r = new List<string>();
            string modsRoot = Path.Combine(gameDir, "mods");
            if (!Directory.Exists(modsRoot)) return r;
            foreach (string sub in Directory.GetDirectories(modsRoot))
                foreach (string f in Directory.GetFiles(sub))
                    if (IsOurFile(f)) r.Add(f);
            return r;
        }

        void DoInstall()
        {
            string target = TargetDir();
            Directory.CreateDirectory(target);
            string dst = Path.Combine(target, "stat_collector.mtmod");
            // every older copy goes first, without asking: two copies of the mod in the game fight each other
            int removed = 0;
            foreach (string f in FindOurFiles())
            {
                if (string.Equals(f, dst, StringComparison.OrdinalIgnoreCase)) continue;
                try { File.Delete(f); removed++; Log("Удалена старая копия: " + f); }
                catch (Exception ex) { Log("Не удалось удалить " + f + ": " + ex.Message); }
            }
            Log("Копирую мод в " + dst);
            using (Stream src = Res("stat_collector.mtmod"))
            using (FileStream fs = new FileStream(dst, FileMode.Create, FileAccess.Write))
            {
                byte[] buf = new byte[81920]; int n;
                while ((n = src.Read(buf, 0, buf.Length)) > 0) fs.Write(buf, 0, n);
            }
            string cfgPath = ConfigPath();
            Directory.CreateDirectory(Path.GetDirectoryName(cfgPath));
            Dictionary<string, object> cfg = ReadConfig();
            if (File.Exists(cfgPath))
            {
                try { File.Copy(cfgPath, cfgPath + ".bak_installer", true); } catch { }
            }
            string k9 = key9, k10 = key10;
            bool ingame = ingameOn;
            cfg["hotkey"] = k9;
            cfg["ingame_dashboard"] = ingame;
            cfg["ingame_dashboard_hotkey"] = k10;
            cfg["gameface_widget_hotkey"] = k10;
            cfg["enable_gameface_widget"] = ingame;
            cfg["ingame_dashboard_mode"] = ingame ? "gameface" : "app_window";
            cfg["gameface_layer"] = "subview";
            // route and HP of every battle are always recorded
            cfg["enable_battle_tracking"] = true;
            cfg["update_check"] = cbUpdate.Checked;
            JavaScriptSerializer js = new JavaScriptSerializer();
            File.WriteAllText(cfgPath, js.Serialize(cfg), new System.Text.UTF8Encoding(false));
            Log("Настройки записаны: " + cfgPath);
            Log("");
            Log("Готово. Полностью перезапустите игру и зайдите в ангар.");
            if (ingame) Log("Дашборд: " + k10 + " внутри игры, " + k9 + " в браузере.");
            else Log("Дашборд: " + k9 + " (в браузере).");
            if (removed > 0) Log("Удалено старых копий: " + removed);
        }

        void DoRemove()
        {
            int n = 0;
            foreach (string f in FindOurFiles())
            {
                File.Delete(f); n++; Log("Удалён: " + f);
            }
            Log(n == 0 ? "Файлов мода не найдено." : "Мод удалён. Ваши данные остались в mods\\configs\\statcollector.");
        }

        // ---- data: backup / import / clear ------------------------------------------------------------
        static bool GameRunning()
        {
            try { return Process.GetProcessesByName("Tanki").Length > 0; } catch { return false; }
        }
        static bool Inside(string path, string dir)
        {
            try
            {
                string a = Path.GetFullPath(path), b = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
                return a.StartsWith(b, StringComparison.OrdinalIgnoreCase);
            }
            catch { return false; }
        }
        static bool IsBackupPrefix(string name, string prefix)
        {
            return name.StartsWith(prefix + "index.json", StringComparison.OrdinalIgnoreCase) || name.StartsWith(prefix + "battles/", StringComparison.OrdinalIgnoreCase);
        }
        // "" when the archive keeps the data at its root (the mod's own backups and the ones made here), "data/" when it
        // keeps them under one folder; null when it is no archive of this mod's data at all
        static string BackupPrefix(ZipArchive za)
        {
            foreach (ZipArchiveEntry e in za.Entries) if (IsBackupPrefix(e.FullName.Replace('\\', '/'), "")) return "";
            foreach (ZipArchiveEntry e in za.Entries) if (IsBackupPrefix(e.FullName.Replace('\\', '/'), "data/")) return "data/";
            return null;
        }

        // the checks that need no game folder: run when "Далее" is pressed on the "what to do" page
        bool ValidateDataPaths()
        {
            if (cbBackup.Checked)
            {
                string p = tbBackup.Text.Trim();
                string dir = null;
                try { dir = Path.GetDirectoryName(Path.GetFullPath(p)); } catch { }
                if (p.Length == 0 || dir == null || !p.EndsWith(".zip", StringComparison.OrdinalIgnoreCase) || !Directory.Exists(dir))
                {
                    MessageBox.Show(this, "Укажите файл резервной копии: путь к существующей папке и имя с расширением .zip.", "Stat Collector", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return false;
                }
            }
            if (cbImport.Checked)
            {
                string p = tbImport.Text.Trim();
                if (p.Length == 0 || !File.Exists(p))
                {
                    MessageBox.Show(this, "Укажите существующий файл архива для импорта.", "Stat Collector", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return false;
                }
                try
                {
                    using (ZipArchive za = ZipFile.OpenRead(p))
                        if (BackupPrefix(za) == null)
                        {
                            MessageBox.Show(this, "В этом архиве нет данных мода (ожидается index.json или папка battles). Выберите копию, сделанную модом или установщиком.", "Stat Collector", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                            return false;
                        }
                }
                catch (Exception ex)
                {
                    MessageBox.Show(this, "Не удалось открыть архив: " + ex.Message, "Stat Collector", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return false;
                }
            }
            return true;
        }

        // the questions before anything is touched ("No" is the default answer of every one of them)
        bool ConfirmData()
        {
            if (!cbClear.Checked && !cbImport.Checked && !cbBackup.Checked) return true;
            string dp = DataPath();
            if (cbBackup.Checked && Inside(tbBackup.Text.Trim(), dp))
            {
                MessageBox.Show(this, "Копию нельзя класть внутрь папки данных мода: она пропала бы вместе с ними. Выберите другое место.", "Stat Collector", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return false;
            }
            if ((cbClear.Checked || cbImport.Checked) && Directory.Exists(dp) && GameRunning())
            {
                MessageBox.Show(this, "Игра запущена. Закройте её, чтобы очистить или заменить данные, и нажмите кнопку ещё раз.", "Stat Collector", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return false;
            }
            string copy = cbBackup.Checked ? "Копия будет сохранена в:\n" + tbBackup.Text.Trim() : "Копия НЕ создаётся.";
            if (cbClear.Checked)
            {
                if (!Directory.Exists(dp))
                {
                    MessageBox.Show(this, "Папка данных не найдена, очищать нечего:\n" + dp, "Stat Collector", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    cbClear.Checked = false;
                    return true;
                }
                DialogResult r1 = MessageBox.Show(this,
                    "Будут удалены ВСЕ сохранённые бои и накопленная статистика мода:\n" + dp + "\n\n" + copy + "\n\nПродолжить?",
                    "Очистка данных", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2);
                if (r1 != DialogResult.Yes) return false;
                DialogResult r2 = MessageBox.Show(this,
                    "Точно очистить данные? Все бои пропадут из дашборда." + (cbBackup.Checked ? "" : " Копии нет, вернуть их будет нельзя."),
                    "Очистка данных: подтверждение", MessageBoxButtons.YesNo, MessageBoxIcon.Exclamation, MessageBoxDefaultButton.Button2);
                return r2 == DialogResult.Yes;
            }
            if (cbImport.Checked)
            {
                DialogResult r = MessageBox.Show(this,
                    "Данные мода будут заменены данными из архива:\n" + tbImport.Text.Trim() + "\n\nТекущая папка данных не удаляется, а переносится рядом в data_old_<дата>.\n" + copy + "\n\nПродолжить?",
                    "Импорт данных", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2);
                return r == DialogResult.Yes;
            }
            return true;
        }

        // backup first, then clear / replace: a failed copy stops everything before the data is touched
        void DoDataSteps()
        {
            if (cbBackup.Checked) DoBackup(tbBackup.Text.Trim());
            if (cbClear.Checked) ClearData();
            if (cbImport.Checked) ImportData(tbImport.Text.Trim());
        }

        void DoBackup(string zipPath)
        {
            string dp = DataPath();
            if (!Directory.Exists(dp)) { Log("Папка данных не найдена, копировать нечего."); return; }
            string full = Path.GetFullPath(zipPath);
            if (Inside(full, dp)) throw new IOException("копию нельзя класть внутрь папки данных");
            string tmp = full + ".tmp";
            if (File.Exists(tmp)) File.Delete(tmp);
            int n = 0;
            using (ZipArchive za = ZipFile.Open(tmp, ZipArchiveMode.Create))
            {
                foreach (string f in Directory.GetFiles(dp, "*", SearchOption.AllDirectories))
                {
                    string rel = f.Substring(dp.Length).TrimStart('\\').Replace('\\', '/');
                    string top = rel.Split('/')[0];
                    if (top == "report" || top == "cache") continue;   // generated again by the mod
                    za.CreateEntryFromFile(f, rel, CompressionLevel.Optimal);
                    n++;
                }
            }
            if (File.Exists(full)) File.Delete(full);
            File.Move(tmp, full);
            Log("Копия данных: " + full + " (файлов: " + n + ", " + (new FileInfo(full).Length / 1024 / 1024) + " МБ)");
        }

        void ClearData()
        {
            string dp = DataPath();
            if (!Directory.Exists(dp)) return;
            Directory.Delete(dp, true);
            Log("Данные очищены. Мод создаст их заново при следующем бое.");
        }

        void ImportData(string zipPath)
        {
            string dp = DataPath();
            string aside = null;
            using (ZipArchive za = ZipFile.OpenRead(zipPath))
            {
                string prefix = BackupPrefix(za);
                if (prefix == null) throw new IOException("в архиве нет данных мода");
                try
                {
                    if (Directory.Exists(dp))
                    {
                        aside = dp + "_old_" + DateTime.Now.ToString("yyyyMMdd_HHmmss");
                        Directory.Move(dp, aside);
                    }
                    Directory.CreateDirectory(dp);
                    string root = Path.GetFullPath(dp).TrimEnd('\\') + "\\";
                    int n = 0;
                    foreach (ZipArchiveEntry e in za.Entries)
                    {
                        string name = e.FullName.Replace('\\', '/');
                        if (prefix.Length > 0) { if (!name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue; name = name.Substring(prefix.Length); }
                        if (name.Length == 0 || name.EndsWith("/")) continue;
                        string target = Path.GetFullPath(Path.Combine(dp, name.Replace('/', '\\')));
                        if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new IOException("в архиве недопустимый путь: " + e.FullName);
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        e.ExtractToFile(target, true);
                        n++;
                    }
                    Log("Импортировано файлов: " + n);
                    if (aside != null) Log("Прежние данные сохранены в: " + aside);
                }
                catch
                {
                    // put things back the way they were
                    try
                    {
                        if (Directory.Exists(dp)) Directory.Delete(dp, true);
                        if (aside != null && Directory.Exists(aside)) Directory.Move(aside, dp);
                    }
                    catch { }
                    throw;
                }
            }
        }

        // headless run for tests and scripts; returns "OK ..." or "ERROR ..." plus the log
        public string RunSilent(string dir, string mode, bool remove, bool clear, string backup, string import, bool noupd)
        {
            try
            {
                cbGame.Text = dir;
                if (!CheckGame()) return "ERROR: game not found in " + dir;
                ingameOn = mode != "browser";
                if (noupd) cbUpdate.Checked = false;
                cbBackup.Checked = backup.Length > 0; if (backup.Length > 0) tbBackup.Text = backup;
                cbImport.Checked = import.Length > 0; if (import.Length > 0) tbImport.Text = import;
                cbClear.Checked = clear && import.Length == 0;
                if (!ValidateDataPaths()) return "ERROR: bad backup / import path";
                DoDataSteps();
                if (remove) { DoRemove(); return "OK removed\r\n" + log.Text; }
                DoInstall();
                return "OK installed\r\n" + log.Text;
            }
            catch (Exception ex) { return "ERROR: " + ex.Message + "\r\n" + log.Text; }
        }
    }
}
