# -*- coding: utf-8 -*-
"""Drive the World of Tanks client and the in-game dashboard with one short command per action (python 3, Windows).

    python tools/game_ctl.py <command> [args]

    status                 game / debug port / dashboard state
    start                  launch the game through Lesta Game Center (PLAY), wait for the hangar and the debug port
    close                  close the game gracefully (WM_CLOSE, never a kill) and wait for it
    replay [file]          start the game straight into a replay, no login (default: replays/replay_last_battle.mtreplay); the mod treats it
                           like a battle: afterwards drop the row it added to data/playtime.json and data/live/<arena>.json
    dash [open|close]      open (default) / close the dashboard (F10); waits until it really is so
    tab <id>               switch the open dashboard to a tab (home, summary, battles, maps, tanks, players, marks, lbz, ...)
    eval <js | @file.js>   run JS in the in-game dashboard page and print the result
    front                  bring the game window forward (restore, never minimise anything)
    shot [name]            screenshot of the whole screen -> %TEMP%/sc_shots/<name>.png (the path is printed: open it with the Read tool)
    key <vk>               press a key with a scan code (F10 = 121, Esc = 27, Enter = 13)
    click <x> <y> [n]      click at screen pixels (the game needs a first click to focus: n = 2 when it did nothing)
    drag <x1> <y1> <x2> <y2>   press at the first point, move to the second, release
    build | install | all  tools/dev_install.py: build dist/stat_collector.mtmod / copy it into the game's mods folders
    cycle [tab]            close + build + install + start + dash (+ tab) + shot: the whole "try my change in the game" loop

Nothing else is minimised or hidden: only the game (and Game Center, for PLAY) is brought forward. The game is never killed.
Environment: SC_GAME_DIR (default D:/games/Tanki), SC_SHOTS (screenshot folder).
"""
import ctypes
import ctypes.wintypes as wt
import datetime
import io
import os
import socket
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import game_cdp  # noqa: E402

GAME = os.environ.get("SC_GAME_DIR") or "D:/games/Tanki"
SHOTS = os.environ.get("SC_SHOTS") or os.path.join(tempfile.gettempdir(), "sc_shots")
HERE = os.path.dirname(os.path.abspath(__file__))
GC_EXE = os.environ.get("SC_GC_EXE") or "C:/games/Lesta/GameCenter/lgc.exe"

user32 = ctypes.windll.user32
try:
    user32.SetProcessDPIAware()          # physical pixels, like the screenshot
except Exception:
    pass
WM_CLOSE = 0x0010


# ---------------------------------------------------------------- processes and windows
def pids(image):
    out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq " + image, "/FO", "CSV", "/NH"], capture_output=True, text=True).stdout
    res = []
    for line in out.splitlines():
        parts = [p.strip('"') for p in line.split('","')]
        if len(parts) > 1 and parts[0].lower() == image.lower():
            res.append(int(parts[1]))
    return res


def windows_of(pid_list):
    found = []
    EnumProc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

    def cb(hwnd, _):
        p = wt.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(p))
        if p.value in pid_list and user32.IsWindowVisible(hwnd):
            r = wt.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(r))
            found.append((max(0, r.right - r.left) * max(0, r.bottom - r.top), hwnd, r))
        return True
    user32.EnumWindows(EnumProc(cb), 0)
    found.sort(key=lambda t: -t[0])
    return found


def game_window():
    p = pids("Tanki.exe")
    w = windows_of(p) if p else []
    return (p[0], w[0][1]) if w else (p[0] if p else None, None)


def front(hwnd):
    user32.ShowWindow(hwnd, 9)           # restore (never minimise)
    user32.SetForegroundWindow(hwnd)
    time.sleep(0.4)


def port_open():
    try:
        socket.create_connection(("127.0.0.1", 9222), timeout=1).close()
        return True
    except OSError:
        return False


def dash_open():
    if not port_open():
        return False
    try:
        game_cdp.evaluate("1")
        return True
    except game_cdp.ViewClosed:
        return False


# ---------------------------------------------------------------- input and screen
def press(vk):
    pid, hwnd = game_window()
    if not hwnd:
        sys.exit("the game is not running")
    front(hwnd)
    sc = user32.MapVirtualKeyW(vk, 0)
    user32.keybd_event(vk, sc, 0, 0)
    time.sleep(0.07)
    user32.keybd_event(vk, sc, 2, 0)


def click(x, y, n=1):
    pid, hwnd = game_window()
    if hwnd:
        front(hwnd)
    for _ in range(n):
        user32.SetCursorPos(int(x), int(y))
        time.sleep(0.15)
        user32.mouse_event(2, 0, 0, 0, 0)
        time.sleep(0.08)
        user32.mouse_event(4, 0, 0, 0, 0)
        time.sleep(0.7)


def drag(x1, y1, x2, y2, steps=12):
    pid, hwnd = game_window()
    if hwnd:
        front(hwnd)
    user32.SetCursorPos(int(x1), int(y1))
    time.sleep(0.2)
    user32.mouse_event(2, 0, 0, 0, 0)

    def _abs(x, y):      # an absolute MOVE event: the game's pages get mousemove from it (SetCursorPos alone moves the cursor but delivers none)
        w, h = user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
        user32.mouse_event(0x8001, int(x * 65535 / max(1, w - 1)), int(y * 65535 / max(1, h - 1)), 0, 0)
    for i in range(1, steps + 1):
        _abs(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps)
        time.sleep(0.05)
    time.sleep(0.15)
    user32.mouse_event(4, 0, 0, 0, 0)
    time.sleep(0.7)


def shot(name=None):
    from PIL import ImageGrab
    os.makedirs(SHOTS, exist_ok=True)
    path = os.path.join(SHOTS, (name or "shot_" + time.strftime("%H%M%S")) + ".png")
    ImageGrab.grab(all_screens=False).save(path)
    return path


# ---------------------------------------------------------------- commands
def hangar_ready_since(t0):
    log = os.path.join(GAME, "python.log")
    if not os.path.isfile(log):
        return False
    last = None
    with io.open(log, encoding="utf-8", errors="replace") as f:
        for line in f:
            if "HANGAR READY" in line:
                last = line
    if not last:
        return False
    try:
        return datetime.datetime.strptime(last[:19], "%Y-%m-%d %H:%M:%S") >= t0
    except ValueError:
        return False


def status():
    pid, hwnd = game_window()
    if pid:
        hung = bool(hwnd and user32.IsHungAppWindow(hwnd))
        print("game:       running (pid %d, %s)" % (pid, "NOT RESPONDING" if hung else "responding"))
    else:
        print("game:       closed")
    print("debug port: " + ("open" if port_open() else "closed"))
    print("dashboard:  " + ("open" if dash_open() else "closed"))


def start():
    if pids("Tanki.exe"):
        print("game already running")
        return
    t0 = datetime.datetime.now().replace(microsecond=0)
    def gc_win():
        gc = pids("lgc.exe")
        big = [w for w in (windows_of(gc) if gc else []) if w[0] > 400 * 300]     # the tray stubs are tiny
        return big[0] if big else None
    w = gc_win()
    if not w:                                  # Game Center sits in the tray after a game: starting it again shows its window
        os.startfile(GC_EXE)
        for _ in range(15):
            time.sleep(1)
            w = gc_win()
            if w:
                break
    if not w:
        sys.exit("Lesta Game Center has no window (SC_GC_EXE = %s)" % GC_EXE)
    hwnd, r = w[1], w[2]
    front(hwnd)
    time.sleep(1.5)
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    # the PLAY button: 325 px from the left edge of the Game Center window, 82 px above its bottom edge (measured 2026-10-22)
    click(r.left + 325, r.bottom - 82, 1)
    for _ in range(40):
        if pids("Tanki.exe"):
            break
        time.sleep(2)
    else:
        sys.exit("the game did not start (is PLAY where it was? use: shot, then click)")
    print("game started, loading...")
    for _ in range(120):
        if hangar_ready_since(t0):
            break
        time.sleep(3)
    else:
        sys.exit("no HANGAR READY within 6 minutes")
    for _ in range(30):
        if port_open():
            break
        time.sleep(2)
    time.sleep(3)
    print("hangar ready")


def replay(path=None):
    """What a double click on a .mtreplay does: Tanki.exe "<file>". The working directory must be the game folder (the mod keeps its data
    relative to it). A real battle scene without a battle: spotting, the countdown, the mod's own capture - for measuring hitches."""
    if pids("Tanki.exe"):
        sys.exit("the game is already running")
    path = os.path.abspath(path) if path else os.path.join(GAME, "replays", "replay_last_battle.mtreplay")
    if not os.path.isfile(path):
        sys.exit("no such replay: %s" % path)
    subprocess.Popen([os.path.join(GAME, "win64", "Tanki.exe"), path], cwd=GAME)
    print("replay started: %s" % path)


def close():
    pid, hwnd = game_window()
    if not pid:
        print("game already closed")
        return
    # the theme steps of the dashboard are applied one after another and guarded by a crash marker that is cleared ~3.5 s after the last
    # step: a game closed inside that window is read as a crash and the steps (rounding, frames, glow) are switched off for good. So wait
    # until the marker is gone (at most ~12 s; no dashboard / no debug port = nothing to wait for).
    for _ in range(12):
        try:
            if game_cdp.evaluate("(window.GF&&GF.theme&&GF.theme.info&&GF.theme.info().pending)?'wait':'ok'") != "wait":
                break
        except Exception:
            break
        time.sleep(1)
    if hwnd:
        user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
    for _ in range(45):
        if not pids("Tanki.exe"):
            print("game closed")
            return
        time.sleep(2)
    print("the game is still closing (not killed): check again with status")


def dash(want="open"):
    is_open = dash_open()
    if want == "close":
        if is_open:
            press(121)
            time.sleep(2)
        print("dashboard " + ("STILL OPEN" if dash_open() else "closed"))
        return
    if is_open:
        print("dashboard already open")
        return
    for _ in range(3):                    # the game drops the first key now and then
        press(121)
        for _ in range(8):
            if dash_open():
                break
            time.sleep(1)
        if dash_open():
            break
    print("dashboard " + ("open" if dash_open() and page_ready() else "DID NOT OPEN (hangar not ready? see: shot)"))


def page_ready(wait=20):
    """the dashboard view exists a moment before its scripts have run: wait until the page answers"""
    for _ in range(wait):
        try:
            if game_cdp.evaluate("typeof navGo === 'function' && !!document.getElementById('main') && document.getElementById('main').children.length > 0") == "true":
                return True
        except game_cdp.ViewClosed:
            return False
        time.sleep(1)
    return False


def tab(tab_id):
    if not page_ready():
        sys.exit("the dashboard page did not become ready")
    print(game_cdp.evaluate("navGo(%r); 'tab ' + %r" % (tab_id, tab_id)))
    time.sleep(3)


def evaluate(arg):
    if arg.startswith("@"):
        with io.open(arg[1:], encoding="utf-8") as f:
            arg = f.read()
    try:
        print(game_cdp.evaluate(arg))
    except game_cdp.ViewClosed as e:
        sys.exit("NO_VIEW (%s)" % e)


def dev(what):
    subprocess.run([sys.executable, os.path.join(HERE, "dev_install.py"), what], check=True)


def main(argv):
    cmd = argv[0] if argv else "status"
    a = argv[1:]
    if cmd == "status":
        status()
    elif cmd == "start":
        start()
    elif cmd == "close":
        close()
    elif cmd == "replay":
        replay(a[0] if a else None)
    elif cmd == "dash":
        dash(a[0] if a else "open")
    elif cmd == "tab":
        tab(a[0])
    elif cmd == "eval":
        evaluate(" ".join(a))
    elif cmd == "front":
        pid, hwnd = game_window()
        if not hwnd:
            sys.exit("the game has no window")
        front(hwnd)
        print("game in front")
    elif cmd == "shot":
        print(shot(a[0] if a else None))
    elif cmd == "key":
        press(int(a[0]))
        print("key", a[0])
    elif cmd == "click":
        click(int(a[0]), int(a[1]), int(a[2]) if len(a) > 2 else 1)
        print("clicked")
    elif cmd == "drag":
        drag(*[int(v) for v in a[:4]])
        print("dragged")
    elif cmd in ("build", "install", "all"):
        dev(cmd)
        if cmd != "build" and pids("Tanki.exe"):
            print("(the game is running: restart it to load the new build)")
    elif cmd == "cycle":
        close()
        if pids("Tanki.exe"):
            sys.exit("the game did not close")
        dev("all")
        start()
        dash("open")
        if a:
            tab(a[0])
        print(shot("cycle"))
    else:
        sys.exit("unknown command %r (see the top of this file)" % cmd)


if __name__ == "__main__":
    main(sys.argv[1:])
