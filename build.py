# -*- coding: utf-8 -*-
"""Package ``package/`` into ``dist/stat_collector.wotmod``.

A .wotmod file is just a ZIP archive whose root contains ``meta.xml`` and the
``res/`` tree. Run:  python build.py
"""

import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "package")
OUT_DIR = os.path.join(HERE, "dist")
OUT = os.path.join(OUT_DIR, "stat_collector.wotmod")

SKIP_DIRS = {"__pycache__"}
SKIP_EXT = {".pyc", ".pyo"}


def main():
    if not os.path.isdir(SRC):
        raise SystemExit("missing package/ directory")
    if not os.path.isdir(OUT_DIR):
        os.makedirs(OUT_DIR)
    if os.path.isfile(OUT):
        os.remove(OUT)

    count = 0
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_STORED) as zf:
        for root, dirs, files in os.walk(SRC):
            dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
            for name in files:
                if os.path.splitext(name)[1] in SKIP_EXT:
                    continue
                full = os.path.join(root, name)
                arc = os.path.relpath(full, SRC).replace(os.sep, "/")
                zf.write(full, arc)
                count += 1

    size = os.path.getsize(OUT)
    print("built {0}".format(OUT))
    print("  {0} files, {1:.1f} KB".format(count, size / 1024.0))
    with zipfile.ZipFile(OUT) as zf:
        for n in sorted(zf.namelist()):
            print("   ", n)


if __name__ == "__main__":
    main()
