# -*- coding: utf-8 -*-
"""Build dist/StatCollector-Setup-<version>.exe: the installer (tools/installer/Installer.cs, compiled by the csc that ships with
.NET Framework 4 - nothing to download) with the current dist/stat_collector.mtmod, the avatar and the version embedded.

    python tools/installer/build_installer.py            (run build.py first so that dist/stat_collector.mtmod is current)
"""
import io
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CSC = r"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"


def main():
    init = io.open(os.path.join(ROOT, "package", "res", "scripts", "client", "statcollector", "__init__.py"), encoding="utf-8").read()
    ver = re.search(r'VERSION\s*=\s*"([^"]+)"', init).group(1)
    mod = os.path.join(ROOT, "dist", "stat_collector.mtmod")
    if not os.path.isfile(mod):
        print("dist/stat_collector.mtmod is missing: run build.py first")
        return 1
    work = os.path.join(ROOT, "dist", "_installer")
    if not os.path.isdir(work):
        os.makedirs(work)
    vfile = os.path.join(work, "version.txt")
    io.open(vfile, "w", encoding="utf-8").write(ver)
    avatar = os.path.join(ROOT, "branding", "pages", "assets", "avatar_400.png")
    ico = os.path.join(work, "app.ico")
    try:
        from PIL import Image
        Image.open(avatar).convert("RGBA").save(ico, sizes=[(256, 256), (64, 64), (48, 48), (32, 32), (16, 16)])
    except Exception as e:
        print("icon not made:", e)
        ico = None
    out = os.path.join(ROOT, "dist", "StatCollector-Setup-%s.exe" % ver)
    cmd = [CSC, "/nologo", "/target:winexe", "/optimize+", "/codepage:65001", "/out:" + out,
           "/r:System.dll", "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", "/r:System.Web.Extensions.dll", "/r:System.IO.Compression.dll", "/r:System.IO.Compression.FileSystem.dll",
           "/resource:%s,stat_collector.mtmod" % mod, "/resource:%s,avatar.png" % avatar, "/resource:%s,version.txt" % vfile,
           "/resource:%s,eula.txt" % os.path.join(ROOT, "tools", "installer", "eula.txt")]
    if ico and os.path.isfile(ico):
        cmd.append("/win32icon:" + ico)
    cmd.append(os.path.join(ROOT, "tools", "installer", "Installer.cs"))
    r = subprocess.run(cmd, capture_output=True)
    sys.stdout.write(r.stdout.decode("cp866", "replace"))
    sys.stderr.write(r.stderr.decode("cp866", "replace"))
    if r.returncode != 0:
        return r.returncode
    print("built", out, os.path.getsize(out) // 1024, "KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
