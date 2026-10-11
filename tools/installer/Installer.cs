// Stat Collector - installer (WinForms, one exe, the mod is an embedded resource). C# 5 (csc of .NET Framework 4: no extra downloads).
// Build: python tools/installer/build_installer.py
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace StatCollectorSetup
{
    static class Program
    {
        public static void Trace(string m)
        {
            try { if (Environment.GetEnvironmentVariable("SC_TRACE") != null) File.AppendAllText(Environment.GetEnvironmentVariable("SC_TRACE"), DateTime.Now.ToString("HH:mm:ss.fff ") + m + "\r\n"); } catch { }
        }
        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            // silent mode (tests, scripts): StatCollector-Setup.exe /silent /dir=<game folder> [/mode=both|f9|f10|game] [/appid=...] [/clean] [/remove] [/log=<file>]
            if (Array.IndexOf(args, "/silent") >= 0)
            {
                string dir = "", mode = "both", appid = "", logPath = ""; bool clean = false, remove = false;
                foreach (string a in args)
                {
                    if (a.StartsWith("/dir=")) dir = a.Substring(5).Trim('"');
                    else if (a.StartsWith("/mode=")) mode = a.Substring(6);
                    else if (a.StartsWith("/appid=")) appid = a.Substring(7);
                    else if (a.StartsWith("/log=")) logPath = a.Substring(5).Trim('"');
                    else if (a == "/clean") clean = true;
                    else if (a == "/remove") remove = true;
                }
                Trace("start");
                SetupForm f = new SetupForm();
                Trace("constructed");
                string res = f.RunSilent(dir, mode, appid, clean, remove);
                Trace("ran");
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

        // page 0
        RadioButton rbInstall, rbRemove;
        // page 1
        ComboBox cbGame; Label lbClient;
        // page 2
        RadioButton rbBoth, rbF9, rbF10, rbGame;
        // page 3
        ComboBox cbKey9, cbKey10; TextBox tbAppId; CheckBox cbTrack, cbBackup;
        // page 4
        CheckedListBox clbOld; Label lbOld;
        // page 5
        TextBox log;

        string gameDir = "";
        string clientVer = "";

        public SetupForm()
        {
            try { version = ReadText("version.txt").Trim(); } catch { }
            Text = "Stat Collector " + version + " - установка";
            ClientSize = new Size(820, 560);
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            BackColor = Bg; ForeColor = Bone;
            Font = new Font("Segoe UI", 10f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            // left banner
            Panel side = new Panel(); side.SetBounds(0, 0, 230, 560); side.BackColor = Panel2; Controls.Add(side);
            try
            {
                PictureBox pb = new PictureBox(); pb.SetBounds(55, 28, 120, 120); pb.SizeMode = PictureBoxSizeMode.Zoom;
                pb.Image = Image.FromStream(Res("avatar.png")); side.Controls.Add(pb);
            }
            catch { }
            Label t = new Label(); t.Text = "STAT COLLECTOR"; t.Font = new Font("Impact", 17f); t.ForeColor = Bone; t.SetBounds(0, 160, 230, 34); t.TextAlign = ContentAlignment.MiddleCenter; side.Controls.Add(t);
            Label v = new Label(); v.Text = "версия " + version; v.ForeColor = Muted; v.SetBounds(0, 194, 230, 24); v.TextAlign = ContentAlignment.MiddleCenter; side.Controls.Add(v);
            Panel bar = new Panel(); bar.SetBounds(75, 226, 80, 4); bar.BackColor = Red; side.Controls.Add(bar);
            stepLabel = new Label(); stepLabel.SetBounds(20, 260, 195, 230); stepLabel.ForeColor = Muted; side.Controls.Add(stepLabel);
            Label disc = new Label(); disc.Text = "Неофициальный мод.\nС Lesta Games не связан."; disc.ForeColor = Muted; disc.Font = new Font("Segoe UI", 8.5f);
            disc.SetBounds(20, 500, 200, 40); side.Controls.Add(disc);

            // buttons
            back = MkButton("< Назад", 450, 510); next = MkButton("Далее >", 580, 510); cancel = MkButton("Отмена", 710, 510);
            back.Click += delegate { Go(page - 1); };
            next.Click += OnNext;
            cancel.Click += delegate { Close(); };
            Controls.Add(back); Controls.Add(next); Controls.Add(cancel);

            pages = new Panel[6];
            for (int i = 0; i < pages.Length; i++)
            {
                pages[i] = new Panel(); pages[i].SetBounds(250, 20, 550, 480); pages[i].BackColor = Bg; Controls.Add(pages[i]);
            }
            BuildPage0(); BuildPage1(); BuildPage2(); BuildPage3(); BuildPage4(); BuildPage5();
            Prefill();
            Go(0);
        }

        // ------------------------------------------------------------------ helpers
        static Stream Res(string name)
        {
            return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
        }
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
        Label Head(Panel p, string text, string sub)
        {
            Label h = new Label(); h.Text = text; h.Font = new Font("Impact", 20f); h.ForeColor = Bone; h.SetBounds(0, 0, 550, 44); p.Controls.Add(h);
            Panel r = new Panel(); r.SetBounds(2, 46, 60, 4); r.BackColor = Red; p.Controls.Add(r);
            Label s = new Label(); s.Text = sub; s.ForeColor = Muted; s.SetBounds(0, 58, 550, 52); p.Controls.Add(s);
            return s;
        }
        RadioButton Radio(Panel p, string title, string desc, int y, bool check)
        {
            RadioButton r = new RadioButton(); r.Text = title; r.Font = new Font("Segoe UI Semibold", 10.5f); r.SetBounds(0, y, 540, 26);
            r.Checked = check; r.ForeColor = Bone; p.Controls.Add(r);
            Label d = new Label(); d.Text = desc; d.ForeColor = Muted; d.SetBounds(26, y + 26, 510, 40); p.Controls.Add(d);
            return r;
        }
        static string Keys(string name) { return name; }

        // ------------------------------------------------------------------ pages
        void BuildPage0()
        {
            Panel p = pages[0];
            Head(p, "Что делать?", "Установщик поставит мод в папку игры и (по желанию) настроит его. Игру на время установки лучше закрыть.");
            rbInstall = Radio(p, "Установить или обновить", "Положит мод в папку игры, сохранит ваши данные и настройки, спросит про режим и клавиши.", 130, true);
            rbRemove = Radio(p, "Удалить мод", "Уберёт файл мода из папки игры. Ваши бои и настройки в mods\\configs\\statcollector останутся.", 220, false);
        }

        void BuildPage1()
        {
            Panel p = pages[1];
            Head(p, "Папка игры", "Это папка, где лежит «Мир танков» (в ней есть файл version.xml и папка win64). Обычно по умолчанию: " + ExampleFolder + ".");
            cbGame = new ComboBox(); cbGame.SetBounds(0, 130, 430, 28); cbGame.DropDownStyle = ComboBoxStyle.DropDown;
            cbGame.BackColor = Panel2; cbGame.ForeColor = Bone; p.Controls.Add(cbGame);
            Button br = MkButton("Обзор...", 440, 127); br.Width = 100; p.Controls.Add(br);
            br.Click += delegate
            {
                FolderBrowserDialog d = new FolderBrowserDialog();
                d.Description = "Выберите папку игры (например " + ExampleFolder + ")";
                if (d.ShowDialog() == DialogResult.OK) { cbGame.Text = d.SelectedPath; CheckGame(); }
            };
            cbGame.TextChanged += delegate { CheckGame(); };
            lbClient = new Label(); lbClient.SetBounds(0, 175, 540, 120); lbClient.ForeColor = Muted; p.Controls.Add(lbClient);
            List<string> games = FindGames();
            foreach (string g in games) cbGame.Items.Add(g);
            if (games.Count > 0) cbGame.Text = games[0];
            else cbGame.Text = ExampleFolder;
        }

        void BuildPage2()
        {
            Panel p = pages[2];
            Head(p, "Как открывать дашборд", "Дашборд - это страница со всей статистикой. Выберите, как вам удобнее. Потом это можно поменять в config.json.");
            rbBoth = Radio(p, "F9 в браузере и F10 окном поверх игры (рекомендуется)", "Две клавиши. F10 открывает дашборд окном поверх игры: нужен оконный режим или «окно без рамки».", 120, true);
            rbF9 = Radio(p, "Только F9 - в браузере", "Дашборд открывается в обычном браузере. Подходит, если играете в полноэкранном режиме.", 195, false);
            rbF10 = Radio(p, "Только F10 - окном поверх игры", "Клавиша F9 отключается. Окно поверх игры (оконный режим или «окно без рамки»).", 270, false);
            rbGame = Radio(p, "Внутри клиента игры (экспериментально)", "Дашборд встроен прямо в интерфейс ангара. Может вызывать вылеты клиента; включайте на свой риск.", 345, false);
        }

        void BuildPage3()
        {
            Panel p = pages[3];
            Head(p, "Настройки", "Всё можно оставить как есть. Эти значения записываются в config.json и меняются в любой момент.");
            Label l1 = new Label(); l1.Text = "Клавиша для браузера:"; l1.SetBounds(0, 130, 220, 24); p.Controls.Add(l1);
            cbKey9 = KeyCombo(230, 126, "KEY_F9"); p.Controls.Add(cbKey9);
            Label l2 = new Label(); l2.Text = "Клавиша для окна поверх игры:"; l2.SetBounds(0, 170, 220, 24); p.Controls.Add(l2);
            cbKey10 = KeyCombo(230, 166, "KEY_F10"); p.Controls.Add(cbKey10);
            Label l3 = new Label(); l3.Text = "Ключ приложения Lesta (необязательно):"; l3.SetBounds(0, 215, 400, 24); p.Controls.Add(l3);
            tbAppId = new TextBox(); tbAppId.SetBounds(0, 242, 400, 26); tbAppId.BackColor = Panel2; tbAppId.ForeColor = Bone; p.Controls.Add(tbAppId);
            Label l4 = new Label(); l4.Text = "Без ключа мод работает: статистику игроков берёт у KTTC. Свой ключ можно получить бесплатно на developers.lesta.ru (раздел «Мои приложения»)."; l4.ForeColor = Muted; l4.SetBounds(0, 272, 540, 48); p.Controls.Add(l4);
            cbTrack = new CheckBox(); cbTrack.Text = "Записывать маршрут и HP боя (тепловые карты, запись хода боя)"; cbTrack.Checked = true; cbTrack.SetBounds(0, 335, 540, 26); p.Controls.Add(cbTrack);
            cbBackup = new CheckBox(); cbBackup.Text = "Делать резервные копии данных"; cbBackup.Checked = true; cbBackup.SetBounds(0, 365, 540, 26); p.Controls.Add(cbBackup);
        }
        ComboBox KeyCombo(int x, int y, string sel)
        {
            ComboBox c = new ComboBox(); c.SetBounds(x, y, 140, 26); c.DropDownStyle = ComboBoxStyle.DropDownList; c.BackColor = Panel2; c.ForeColor = Bone;
            for (int i = 1; i <= 12; i++) c.Items.Add("KEY_F" + i);
            string[] more = { "KEY_INSERT", "KEY_HOME", "KEY_END", "KEY_PAGEUP", "KEY_PAGEDOWN", "KEY_PAUSE" };
            foreach (string m in more) c.Items.Add(m);
            c.SelectedItem = sel;
            return c;
        }

        void BuildPage4()
        {
            Panel p = pages[4];
            Head(p, "Старые версии", "Если рядом лежат старые копии мода, они могут конфликтовать с новой. Отметьте те, что удалить. Данные и настройки не затрагиваются.");
            lbOld = new Label(); lbOld.SetBounds(0, 118, 540, 24); lbOld.ForeColor = Muted; p.Controls.Add(lbOld);
            clbOld = new CheckedListBox(); clbOld.SetBounds(0, 145, 540, 300); clbOld.BackColor = Panel2; clbOld.ForeColor = Bone; clbOld.BorderStyle = BorderStyle.FixedSingle; clbOld.CheckOnClick = true;
            p.Controls.Add(clbOld);
        }

        void BuildPage5()
        {
            Panel p = pages[5];
            Head(p, "Готово к установке", "Нажмите «Установить». Ход работы будет виден ниже.");
            log = new TextBox(); log.SetBounds(0, 120, 540, 340); log.Multiline = true; log.ReadOnly = true; log.ScrollBars = ScrollBars.Vertical;
            log.BackColor = Panel2; log.ForeColor = Bone; log.BorderStyle = BorderStyle.FixedSingle; p.Controls.Add(log);
        }

        // ------------------------------------------------------------------ flow
        string[] steps = { "Что делать", "Папка игры", "Режим дашборда", "Настройки", "Старые версии", "Установка" };
        void Go(int n)
        {
            if (n < 0) n = 0; if (n >= pages.Length) n = pages.Length - 1;
            if (rbRemove.Checked && n >= 2 && n < 5) n = (n > page) ? 5 : 1;       // removing: only folder, then the final page
            page = n;
            for (int i = 0; i < pages.Length; i++) pages[i].Visible = (i == page);
            string s = "";
            for (int i = 0; i < steps.Length; i++) s += (i == page ? "> " : "   ") + (i + 1) + ". " + steps[i] + "\n\n";
            stepLabel.Text = s;
            back.Enabled = page > 0 && page < 5 || (page == 5 && !done);
            next.Text = page == 5 ? (done ? "Закрыть" : (rbRemove.Checked ? "Удалить" : "Установить")) : "Далее >";
            if (page == 4) LoadOld();
            if (page == 5 && !done)
            {
                log.Text = rbRemove.Checked ? "Будет удалён файл мода из папки игры:\r\n" + gameDir : "Папка игры: " + gameDir + "\r\nКлиент: " + clientVer + "\r\nРежим: " + ModeName() + "\r\n";
            }
        }
        bool done = false;

        string ModeName()
        {
            if (rbF9.Checked) return "только F9 (браузер)";
            if (rbF10.Checked) return "только F10 (окно поверх игры)";
            if (rbGame.Checked) return "внутри клиента (экспериментально)";
            return "F9 в браузере и F10 окном поверх игры";
        }

        void OnNext(object s, EventArgs e)
        {
            if (page == 5)
            {
                if (done) { Close(); return; }
                next.Enabled = false; back.Enabled = false; cancel.Enabled = false;
                try { if (rbRemove.Checked) DoRemove(); else DoInstall(); done = true; }
                catch (UnauthorizedAccessException) { Log("ОШИБКА: нет прав на запись в папку игры. Запустите установщик от имени администратора."); }
                catch (Exception ex) { Log("ОШИБКА: " + ex.Message); }
                cancel.Enabled = true; next.Enabled = true;
                next.Text = done ? "Закрыть" : "Повторить"; back.Enabled = !done;
                return;
            }
            if (page == 1 && !CheckGame())
            {
                MessageBox.Show(this, "Здесь не видно игры: в папке нет version.xml. Выберите папку, где лежит «Мир танков», например " + ExampleFolder + ".", "Stat Collector", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            Go(page + 1);
        }

        void Log(string s) { log.AppendText(s + "\r\n"); }

        // headless run for tests and scripts; returns "OK ..." or "ERROR ..." plus the log
        public string RunSilent(string dir, string mode, string appid, bool clean, bool remove)
        {
            try
            {
                Program.Trace("silent: set dir");
                cbGame.Text = dir;
                Program.Trace("silent: dir set");
                if (!CheckGame()) return "ERROR: game not found in " + dir;
                rbBoth.Checked = mode == "both"; rbF9.Checked = mode == "f9"; rbF10.Checked = mode == "f10"; rbGame.Checked = mode == "game";
                if (appid.Length > 0) tbAppId.Text = appid;
                if (remove) { DoRemove(); return "OK removed\r\n" + log.Text; }
                Program.Trace("silent: modes set");
                LoadOld();
                Program.Trace("silent: old loaded");
                if (!clean) for (int i = 0; i < clbOld.Items.Count; i++) clbOld.SetItemChecked(i, false);
                DoInstall();
                return "OK installed\r\n" + log.Text;
            }
            catch (Exception ex) { return "ERROR: " + ex.Message + "\r\n" + log.Text; }
        }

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
            string modsRoot = Path.Combine(d, "mods");
            string target = TargetDir();
            lbClient.ForeColor = Muted;
            lbClient.Text = "Найдена игра. Версия клиента: " + (clientVer.Length > 0 ? clientVer : "не определена") + ".\n\nМод будет лежать в:\n" + target;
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
                                        if (loc != null) add(loc.ToString());
                                    }
                                }
                                catch { }
                            }
                        }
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
                    add(Path.Combine(r, @"games\Tanki"));
                    add(Path.Combine(r, @"Games\Lesta\Tanki"));
                    add(Path.Combine(r, @"Games\World_of_Tanks_RU"));
                }
                catch { }
            }
            return found;
        }

        // ------------------------------------------------------------------ install / remove
        string ConfigPath() { return Path.Combine(gameDir, @"mods\configs\statcollector\config.json"); }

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

        void Prefill()
        {
        }

        // the settings an earlier installation left in config.json are shown as the starting values
        void LoadSettings()
        {
            try
            {
                Dictionary<string, object> c = ReadConfig();
                if (c.Count == 0) return;
                object v;
                if (c.TryGetValue("hotkey", out v) && v != null && cbKey9.Items.Contains(v.ToString())) cbKey9.SelectedItem = v.ToString();
                if (c.TryGetValue("ingame_dashboard_hotkey", out v) && v != null && cbKey10.Items.Contains(v.ToString())) cbKey10.SelectedItem = v.ToString();
                if (c.TryGetValue("application_id", out v) && v != null && !v.ToString().StartsWith("PASTE_")) tbAppId.Text = v.ToString();
                if (c.TryGetValue("enable_battle_tracking", out v) && v is bool) cbTrack.Checked = (bool)v;
                if (c.TryGetValue("auto_backup", out v) && v is bool) cbBackup.Checked = (bool)v;
                bool ingame = true; string mode = "app_window", hk = "KEY_F9";
                if (c.TryGetValue("ingame_dashboard", out v) && v is bool) ingame = (bool)v;
                if (c.TryGetValue("ingame_dashboard_mode", out v) && v != null) mode = v.ToString();
                if (c.TryGetValue("hotkey", out v) && v != null) hk = v.ToString();
                if (mode == "gameface") rbGame.Checked = true;
                else if (!ingame) rbF9.Checked = true;
                else if (hk == "NONE") rbF10.Checked = true;
                else rbBoth.Checked = true;
            }
            catch { }
        }

        void LoadOld()
        {
            clbOld.Items.Clear();
            string modsRoot = Path.Combine(gameDir, "mods");
            string target = Path.Combine(TargetDir(), "stat_collector.mtmod");
            if (Directory.Exists(modsRoot))
            {
                foreach (string sub in Directory.GetDirectories(modsRoot))
                {
                    foreach (string f in Directory.GetFiles(sub))
                    {
                        string n = Path.GetFileName(f).ToLowerInvariant();
                        if ((n.StartsWith("stat_collector") || n.StartsWith("statcollector")) && (n.EndsWith(".mtmod") || n.EndsWith(".wotmod")))
                        {
                            if (string.Equals(f, target, StringComparison.OrdinalIgnoreCase)) continue;
                            clbOld.Items.Add(f, true);
                        }
                    }
                }
            }
            lbOld.Text = clbOld.Items.Count == 0 ? "Старых копий не найдено - ничего удалять не нужно." : "Найдено старых копий: " + clbOld.Items.Count;
        }

        void DoInstall()
        {
            string target = TargetDir();
            Directory.CreateDirectory(target);
            string dst = Path.Combine(target, "stat_collector.mtmod");
            Log("Копирую мод в " + dst);
            using (Stream src = Res("stat_collector.mtmod"))
            using (FileStream fs = new FileStream(dst, FileMode.Create, FileAccess.Write))
            {
                byte[] buf = new byte[81920]; int n;
                while ((n = src.Read(buf, 0, buf.Length)) > 0) fs.Write(buf, 0, n);
            }
            // old copies
            int removed = 0;
            foreach (object o in clbOld.CheckedItems)
            {
                try { File.Delete(o.ToString()); removed++; Log("Удалена старая копия: " + o); }
                catch (Exception ex) { Log("Не удалось удалить " + o + ": " + ex.Message); }
            }
            // config.json: only the keys this wizard owns are changed
            string cfgPath = ConfigPath();
            Directory.CreateDirectory(Path.GetDirectoryName(cfgPath));
            Dictionary<string, object> cfg = ReadConfig();
            if (File.Exists(cfgPath))
            {
                try { File.Copy(cfgPath, cfgPath + ".bak_installer", true); } catch { }
            }
            string k9 = cbKey9.SelectedItem != null ? cbKey9.SelectedItem.ToString() : "KEY_F9";
            string k10 = cbKey10.SelectedItem != null ? cbKey10.SelectedItem.ToString() : "KEY_F10";
            cfg["hotkey"] = rbF10.Checked ? "NONE" : k9;
            cfg["ingame_dashboard_hotkey"] = k10;
            cfg["gameface_widget_hotkey"] = k10;
            cfg["ingame_dashboard"] = !rbF9.Checked;
            if (rbGame.Checked)
            {
                cfg["enable_gameface_widget"] = true;
                cfg["ingame_dashboard_mode"] = "gameface";
            }
            else
            {
                cfg["ingame_dashboard_mode"] = "app_window";
                if (cfg.ContainsKey("enable_gameface_widget")) cfg["enable_gameface_widget"] = false;
            }
            cfg["enable_battle_tracking"] = cbTrack.Checked;
            cfg["auto_backup"] = cbBackup.Checked;
            string id = tbAppId.Text.Trim();
            if (id.Length > 0) cfg["application_id"] = id;
            JavaScriptSerializer js = new JavaScriptSerializer();
            File.WriteAllText(cfgPath, js.Serialize(cfg), new System.Text.UTF8Encoding(false));
            Log("Настройки записаны: " + cfgPath);
            Log("");
            Log("Готово. Полностью перезапустите игру и зайдите в ангар.");
            Log(rbF10.Checked ? "F10 открывает дашборд." : (rbF9.Checked ? "F9 открывает дашборд в браузере." : "F9 - в браузере, F10 - окном поверх игры."));
            if (removed > 0) Log("Удалено старых копий: " + removed);
        }

        void DoRemove()
        {
            int n = 0;
            string modsRoot = Path.Combine(gameDir, "mods");
            if (Directory.Exists(modsRoot))
            {
                foreach (string sub in Directory.GetDirectories(modsRoot))
                    foreach (string f in Directory.GetFiles(sub))
                    {
                        string nm = Path.GetFileName(f).ToLowerInvariant();
                        if ((nm.StartsWith("stat_collector") || nm.StartsWith("statcollector")) && (nm.EndsWith(".mtmod") || nm.EndsWith(".wotmod")))
                        {
                            File.Delete(f); n++; Log("Удалён: " + f);
                        }
                    }
            }
            Log(n == 0 ? "Файлов мода не найдено." : "Мод удалён. Ваши данные остались в mods\\configs\\statcollector.");
        }
    }
}
