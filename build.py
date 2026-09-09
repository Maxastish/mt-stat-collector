# -*- coding: utf-8 -*-
"""Package ``package/`` into ``dist/stat_collector.mtmod``.

"Мир танков" (Lesta) loads mods with the **.mtmod** extension from
``<game>/mods/<version>/``. The archive is a plain ZIP that mirrors a working
sample (``players_online.mtmod``):

* Python code ships as **.pyc compiled with Python 2.7** (the client's runtime);
  source ``.py`` files are not included.
* directory entries are stored explicitly,
* everything is STORED (uncompressed),
* no ``meta.xml`` (the loader keys off the filename).

Run with Python 3 (it shells out to Python 2.7 to compile):

    python build.py [--py2 "C:\\Python27\\python.exe"] [--wotmod] [--keep-source]

``--wotmod``      also emit a classic ``dist/stat_collector.wotmod`` with a
                  ``meta.xml`` and ``.py`` sources (for older WoT clients).
``--keep-source`` include ``.py`` next to ``.pyc`` in the .mtmod.
"""

import os
import shutil
import subprocess
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "package")
OUT_DIR = os.path.join(HERE, "dist")

SKIP_DIRS = {"__pycache__"}
SKIP_EXT = {".pyc", ".pyo"}

PY2_CANDIDATES = [
    r"C:\Python27\python.exe",
    r"C:\Python27\pythonw.exe",
    os.path.expanduser(r"~\AppData\Local\Programs\Python\Python27\python.exe"),
    "python2.7", "python2",
]


def find_py2(explicit=None):
    for c in ([explicit] if explicit else []) + PY2_CANDIDATES:
        if not c:
            continue
        try:
            out = subprocess.check_output([c, "-c", "import sys;print(sys.version[:3])"],
                                          stderr=subprocess.STDOUT)
            if out.decode().strip() == "2.7":
                return c
        except Exception:
            continue
    return None


def compile_tree_py2(py2, src_scripts, dst_scripts):
    """Copy .py tree to dst then compile in place with Python 2.7, keeping .pyc."""
    shutil.copytree(src_scripts, dst_scripts)
    rc = subprocess.call([py2, "-m", "compileall", "-q", "-f", dst_scripts])
    if rc != 0:
        raise SystemExit("Python 2.7 compileall failed (rc={0})".format(rc))


def zip_dir(zip_path, root, keep_ext=None, drop_ext=None, add_dir_entries=True,
            extra_files=None):
    if os.path.isfile(zip_path):
        os.remove(zip_path)
    seen_dirs = set()
    n = 0
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_STORED) as zf:
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
            for name in sorted(filenames):
                ext = os.path.splitext(name)[1]
                if drop_ext and ext in drop_ext:
                    continue
                if keep_ext and ext not in keep_ext:
                    continue
                full = os.path.join(dirpath, name)
                arc = os.path.relpath(full, root).replace(os.sep, "/")
                if add_dir_entries:
                    parts = arc.split("/")[:-1]
                    for i in range(1, len(parts) + 1):
                        d = "/".join(parts[:i]) + "/"
                        if d not in seen_dirs:
                            zf.writestr(d, b"")
                            seen_dirs.add(d)
                zf.write(full, arc)
                n += 1
        for arc, disk in (extra_files or []):
            zf.write(disk, arc)
            n += 1
    return n


def build_mtmod(py2, keep_source):
    tmp = tempfile.mkdtemp(prefix="statcollector_build_")
    try:
        stage_scripts = os.path.join(tmp, "res", "scripts", "client")
        os.makedirs(stage_scripts)
        compile_tree_py2(py2, os.path.join(SRC, "res", "scripts", "client"), os.path.join(stage_scripts, "_x"))
        # move contents of _x up to client/
        moved = os.path.join(stage_scripts, "_x")
        for item in os.listdir(moved):
            shutil.move(os.path.join(moved, item), os.path.join(stage_scripts, item))
        os.rmdir(moved)
        # bundled data files (dashboard, wn8exp, achievements) -> res/statcollector_data
        shutil.copytree(os.path.join(SRC, "res", "statcollector_data"),
                        os.path.join(tmp, "res", "statcollector_data"))

        drop = set() if keep_source else {".py"}
        out = os.path.join(OUT_DIR, "stat_collector.mtmod")
        n = zip_dir(out, tmp, drop_ext=drop, add_dir_entries=True)
        _report(out, n)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def build_wotmod():
    out = os.path.join(OUT_DIR, "stat_collector.wotmod")
    n = zip_dir(out, SRC, drop_ext=SKIP_EXT, add_dir_entries=False)
    _report(out, n)


def _report(path, n):
    size = os.path.getsize(path)
    print("built {0}".format(path))
    print("  {0} entries, {1:.1f} KB".format(n, size / 1024.0))
    with zipfile.ZipFile(path) as zf:
        for info in zf.infolist():
            print("   {0:>8}  {1}".format(info.file_size, info.filename))


def main():
    args = sys.argv[1:]
    explicit_py2 = None
    if "--py2" in args:
        explicit_py2 = args[args.index("--py2") + 1]
    keep_source = "--keep-source" in args
    also_wotmod = "--wotmod" in args

    if not os.path.isdir(OUT_DIR):
        os.makedirs(OUT_DIR)

    py2 = find_py2(explicit_py2)
    if not py2:
        raise SystemExit(
            "Python 2.7 not found. Install it (winget install Python.Python.2) "
            "or pass --py2 <path to python2.7>.")
    print("using Python 2.7: {0}".format(py2))
    build_mtmod(py2, keep_source)
    if also_wotmod:
        build_wotmod()


if __name__ == "__main__":
    main()
