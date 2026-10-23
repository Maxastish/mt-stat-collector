# -*- coding: utf-8 -*-
"""Inline the extra dashboard tabs into dashboard.html.

Each tab lives in its own file tools/dashboard_tabs/<id>.js (ES5, registers itself with registerTab(...)). The page is one
HTML file, so before a build this script puts every such file between the two marker comments of dashboard.html
(replacing what was there). Run:  python tools/inline_tabs.py
"""
import glob
import io
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HTML = os.path.join(ROOT, "package", "res", "statcollector_data", "dashboard.html")
BEGIN = u"/* ===EXT_TABS_BEGIN=== (tools/inline_tabs.py fills this; edit tools/dashboard_tabs/*.js, not this block) */"
END = u"/* ===EXT_TABS_END=== */"


def main():
    s = io.open(HTML, encoding="utf-8", newline="").read()
    a = s.find(BEGIN)
    b = s.find(END)
    if a < 0 or b < 0 or b < a:
        print("markers not found in dashboard.html")
        return 1
    parts = []
    for p in sorted(glob.glob(os.path.join(ROOT, "tools", "dashboard_tabs", "*.js"))):
        name = os.path.basename(p)
        if name.startswith("test_"):
            continue
        body = io.open(p, encoding="utf-8", newline="").read().replace(u"\r\n", u"\n")
        if u"</script" in body.lower():
            print("%s contains </script - refused" % name)
            return 1
        parts.append(u"/* ---- %s ---- */\n%s\n" % (name, body.rstrip(u"\n")))
    new = s[:a + len(BEGIN)] + u"\n" + u"".join(parts) + s[b:]
    if new != s:
        io.open(HTML, "w", encoding="utf-8", newline="").write(new)
    print("inlined %d tab file(s)" % len(parts))
    return 0


if __name__ == "__main__":
    sys.exit(main())
