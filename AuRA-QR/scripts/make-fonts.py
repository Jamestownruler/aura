#!/usr/bin/env python3
"""
Subset JetBrains Mono to the characters the PWA actually uses, and write it
out as woff2.

WHY SUBSET AND NOT SHIP THE TTF
  The full JetBrains Mono TTF is 112 KB a weight. Two weights of it would add
  224 KB to a 415 KB PWA - a 54% jump for two weights, on an app that has to
  work offline on a cheap phone. Subset to the characters the app can actually
  render and the same two weights come to 15 KB each.

  The number of characters is small because the app's mono text is: the mark,
  four digits, the answer code, an LRN, and the labels. The set below is
  ASCII printable plus the whitespace the layout needs.

WHY A SELF-HOSTED FONT AT ALL
  The PWA's security argument rests on there being no third-party script on the
  page (the HMAC secret lives in localStorage). A Google Fonts <link> is a
  third-party resource and a remote dependency, and it would break the app
  offline. So the font is vendored, precached, and served from this origin.

WHY THIS IS A SCRIPT AND NOT COMMITTED BINARIES
  Same rule as make-icons.mjs: the source of truth is the generator, so the
  weights and the character set can be changed in one place. The OUTPUT is
  committed, because the PWA has to be self-contained without a build step.

  python -m pip install fonttools brotli
  node scripts/make-icons.mjs        # the other half of the icon set
  python scripts/make-fonts.py
"""

import os
import sys

try:
    from fontTools import subset
    from fontTools.ttLib import TTFont
except ImportError:
    sys.exit(
        "fonttools is required: python -m pip install fonttools brotli"
    )

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT_DIR = os.path.join(ROOT, "pwa", "fonts")

# The package lives in this folder's own node_modules; the sibling kiosk app
# has it too, and is used as a fallback so the script works in a checkout where
# only the kiosk's dependencies were installed.
CANDIDATE_DIRS = [
    os.path.join(ROOT, "node_modules", "@expo-google-fonts", "jetbrains-mono"),
    os.path.join(
        os.path.dirname(ROOT), "kikodector-master", "node_modules",
        "@expo-google-fonts", "jetbrains-mono",
    ),
]

# ASCII printable, plus the whitespace the layout uses.
CHARS = (
    "0123456789"
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    "abcdefghijklmnopqrstuvwxyz"
    " .,:;!?@#%&()[]{}/\\-_'\"+=*<>|~^$`"
    "\n\t"
)

# weight folder -> (file name, family weight)
WEIGHTS = [
    ("400Regular", "JetBrainsMono-Regular.woff2", 400),
    ("800ExtraBold", "JetBrainsMono-ExtraBold.woff2", 800),
]


def find_package():
    for path in CANDIDATE_DIRS:
        if os.path.isdir(path):
            return path
    sys.exit(
        "Could not find @expo-google-fonts/jetbrains-mono. Run:\n"
        "  npm install --save-dev @expo-google-fonts/jetbrains-mono"
    )


def main():
    pkg = find_package()
    os.makedirs(OUT_DIR, exist_ok=True)

    total = 0
    for folder, out_name, weight in WEIGHTS:
        src = os.path.join(pkg, folder, f"JetBrainsMono_{folder}.ttf")
        if not os.path.exists(src):
            sys.exit(f"Missing source font: {src}")

        font = TTFont(src)
        options = subset.Options(
            layout_features=["kern", "liga", "calt"],
            drop_tables=["DSIG"],
            notdef_outline=True,
            # Keep the vertical metrics so the browser reserves the right
            # space before the file arrives, instead of reflowing the page.
            recalc_bounds=False,
        )
        subsetter = subset.Subsetter(options=options)
        subsetter.populate(text=CHARS)
        subsetter.subset(font)

        font.flavor = "woff2"
        out_path = os.path.join(OUT_DIR, out_name)
        font.save(out_path)

        size_kb = os.path.getsize(out_path) / 1024
        total += size_kb
        print(f"  {out_name}  weight {weight}  {size_kb:.1f} KB")

    print(f"\nwrote {len(WEIGHTS)} fonts to pwa/fonts/ ({total:.1f} KB total)")


if __name__ == "__main__":
    main()
