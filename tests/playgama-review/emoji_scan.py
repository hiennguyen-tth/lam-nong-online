#!/usr/bin/env python3
"""Independent static scan: pictographic / emoji-like code points in the unpacked Playgama package (non-vendor files)."""
import sys, os, unicodedata, re
root = sys.argv[1]
def is_pict(c):
    o = ord(c)
    return (0x1F000 <= o <= 0x1FAFF or 0x2600 <= o <= 0x27BF or 0x2B00 <= o <= 0x2BFF or 0x2190 <= o <= 0x21FF
            or 0x2300 <= o <= 0x23FF or 0x25A0 <= o <= 0x25FF or o in (0xFE0F, 0x200D, 0x2122, 0x2139, 0x24C2, 0x3030, 0x303D, 0x3297, 0x3299, 0x00A9, 0x00AE)
            or 0x2700 <= o <= 0x27BF or 0x2900 <= o <= 0x297F or 0x2B50 == o)
hits = 0
for dp, dn, fn in os.walk(root):
    if '/vendor' in dp: continue
    for f in fn:
        if not f.endswith(('.js', '.json', '.html', '.css', '.txt')): continue
        p = os.path.join(dp, f)
        txt = open(p, encoding='utf-8', errors='replace').read()
        for i, line in enumerate(txt.split('\n'), 1):
            for m in re.finditer('.', line):
                c = m.group()
                if is_pict(c):
                    hits += 1
                    ctx = line[max(0, m.start()-50):m.start()+30]
                    print(f"{os.path.relpath(p, root)}:{i}: U+{ord(c):04X} {unicodedata.name(c, '?')} | {ctx!r}")
print('TOTAL', hits)
