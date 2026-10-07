# -*- coding: utf-8 -*-
"""Rebuild package/res/statcollector_data/symbols.ttf: a tiny subset of DejaVu Sans with only the symbols the in-game
page uses (gf_font.js, the opt-in "Шрифт для символов" experiment).

    python tools/make_symbols_font.py <path to DejaVuSans.ttf> [out.ttf]

Needs fontTools (pip install fonttools). The source font: DejaVu Sans 2.37, https://github.com/dejavu-fonts/dejavu-fonts
(release version_2_37, dejavu-fonts-ttf-2.37.zip, ttf/DejaVuSans.ttf). Licence: Bitstream Vera + Arev + public domain
changes, see THIRD_PARTY_NOTICES.md. The licence allows subsetting if the result is renamed (no "Bitstream" / "Vera" /
"Arev" in the names) and the copyright + permission notice stay with it - this script renames the family to "SCSym" and
keeps name ids 0 (copyright), 13 (licence description) and 14 (licence URL).
"""
import os
import sys

# the stand-ins gf_compat.js (GLYPH_HTML / ASCII_MAP) substitutes: the engine font draws every one of them as a missing-glyph
# box. U+23F8 (pause) is NOT in DejaVu Sans, so it stays a small SVG; emoji (thumbs, decorative) stay dropped / ASCII.
# gf_font.js carries the same list (RANGE_CHARS) - tests/gf_compat_test.js checks that the two agree with the font file.
CODEPOINTS = [0x25BC, 0x25B2, 0x25B6, 0x25CF, 0x25C9, 0x25AE, 0x2605, 0x2606, 0x2212, 0x2715, 0x22EE, 0x22EF,
              0x2502, 0x250A, 0x2501, 0x2504]
FAMILY = u"SCSym"


def main(argv):
    from fontTools import subset
    from fontTools.ttLib import TTFont
    if len(argv) < 2:
        print(__doc__)
        return 2
    src = argv[1]
    dst = argv[2] if len(argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "package", "res",
                                                      "statcollector_data", "symbols.ttf")
    opts = subset.Options()
    opts.layout_features = []
    opts.hinting = False
    opts.glyph_names = False
    opts.notdef_outline = True
    opts.name_IDs = [0, 13, 14]
    opts.name_legacy = False
    opts.drop_tables += ["DSIG", "GDEF", "GPOS", "GSUB", "kern", "BASE", "MATH", "meta"]
    font = TTFont(src)
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=CODEPOINTS)
    sub.subset(font)
    name = font["name"]
    for pid, eid, lid in ((3, 1, 0x409), (1, 0, 0)):
        name.setName(FAMILY, 1, pid, eid, lid)
        name.setName(u"Regular", 2, pid, eid, lid)
        name.setName(FAMILY + u" Regular", 3, pid, eid, lid)
        name.setName(FAMILY, 4, pid, eid, lid)
        name.setName(FAMILY + u"-Regular", 6, pid, eid, lid)
    font.save(dst)
    print("%s: %d bytes, %d glyphs" % (dst, os.path.getsize(dst), len(font.getGlyphOrder())))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
