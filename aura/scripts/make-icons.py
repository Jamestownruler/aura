#!/usr/bin/env python3
"""
Rebuild the kiosk's launcher icons on the app's own system.

WHY THIS EXISTS
  The kiosk's icon was a glossy white "A" on azure #399DFC, over a faint grid.
  That blue is not in the app's palette at all - the brand is Aurora indigo -
  and the gloss contradicts the theme file's own rule ("one light source, top-
  left key light"). The PWA's icons were brought onto the system at the same
  time, so the two apps' launcher icons are siblings rather than
  coincidences: flat Aurora ground, white mark, no gradient, no highlight.

  The MARK is unchanged. The "A" is the brand - the splash already shows it -
  and this is a treatment change, not a redesign.

  The android adaptive icon gets a solid Aurora background with the mark on a
  transparent foreground, because the launcher crops the foreground to whatever
  shape the device uses; the mark has to sit inside the central 66%.

  python scripts/make-icons.py
"""

import os
import sys

try:
    from PIL import Image
except ImportError:
    sys.exit("Pillow is required: python -m pip install pillow")

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(os.path.dirname(HERE), "assets", "images")

# Aurora 600, from src/constants/theme.ts.
AURORA = (0x5B, 0x5B, 0xD6)
WHITE = (0xFF, 0xFF, 0xFF)


def load_mark():
    """The white 'A' as an alpha mask, cropped to its ink."""
    src = Image.open(os.path.join(ASSETS, "splash-icon.png")).convert("RGBA")
    alpha = src.getchannel("A")
    box = alpha.getbbox()
    if box is None:
        sys.exit("splash-icon.png has no ink - the mark could not be found")
    return alpha.crop(box)


def compose(size, mark, mark_fraction, ground, mark_colour, pad_fraction=0.0):
    """
    A square icon: the ground, with the mark centred on it.

    mark_fraction  the mark's height as a fraction of the canvas
    pad_fraction   the adaptive-icon foreground's extra inset
    """
    canvas = Image.new("RGBA", (size, size), ground)

    target_h = int(size * mark_fraction * (1 - pad_fraction))
    scale = target_h / mark.height
    target_w = max(1, int(mark.width * scale))
    resized = mark.resize((target_w, target_h), Image.LANCZOS)

    tinted = Image.new("RGBA", resized.size, mark_colour + (0,))
    tinted.putalpha(resized)

    x = (size - target_w) // 2
    y = (size - target_h) // 2
    canvas.alpha_composite(tinted, (x, y))
    return canvas


def main():
    mark = load_mark()
    written = []

    # The launcher icon: Aurora ground, white mark.
    icon = compose(1024, mark, 0.52, AURORA + (255,), WHITE)
    icon.save(os.path.join(ASSETS, "icon.png"))
    written.append("icon.png 1024")

    # The favicon: the same mark, small.
    fav = compose(48, mark, 0.62, AURORA + (255,), WHITE)
    fav.save(os.path.join(ASSETS, "favicon.png"))
    written.append("favicon.png 48")

    # The android adaptive icon: a solid background, and the mark alone on a
    # transparent foreground, inset into the central safe zone.
    bg = Image.new("RGBA", (512, 512), AURORA + (255,))
    bg.save(os.path.join(ASSETS, "android-icon-background.png"))
    written.append("android-icon-background.png 512")

    fg = compose(512, mark, 0.44, (0, 0, 0, 0), WHITE, pad_fraction=0.12)
    fg.save(os.path.join(ASSETS, "android-icon-foreground.png"))
    written.append("android-icon-foreground.png 512")

    # The monochrome layer: the launcher tints this itself, so it is the mark
    # alone in opaque black on transparent.
    mono = compose(432, mark, 0.44, (0, 0, 0, 0), (0, 0, 0), pad_fraction=0.12)
    mono.save(os.path.join(ASSETS, "android-icon-monochrome.png"))
    written.append("android-icon-monochrome.png 432")

    # The v2 variant, same treatment.
    icon.save(os.path.join(ASSETS, "icon.v2.png"))
    written.append("icon.v2.png 1024")

    for line in written:
        print("  " + line)


if __name__ == "__main__":
    main()
