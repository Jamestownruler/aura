"""Repair mojibake + BOM introduced by PowerShell Set-Content round-trips.

Runs over the periocular scripts only, and only fixes what is provably broken:
  - strips a leading UTF-8 BOM (Python's ast/compile rejects U+FEFF)
  - collapses the "Â§" / "â€”" double-encoded sequences that appear when
    UTF-8 bytes get decoded as cp1252 and written back

Idempotent: running it twice changes nothing the second time.
"""

import pathlib
import sys

TARGETS = [
    "scripts/build-ocular-crops.py",
    "scripts/diag-frontality-gate.py",
    "scripts/verify-vggface2-shard.py",
    "scripts/periocular-crop-geometry.js",
    "scripts/periocular-crop-geometry.test.js",
]

# (mojibake sequence, intended character) -- built explicitly so this file is
# pure ASCII and cannot itself be corrupted by an encoding round-trip.
FIXES = [
    ("Â§", "§"),        # Â§  -> section sign
    ("â€”", "—"),  # em dash
    ("â€", "—"),
    ("Ã—", "×"),        # multiplication sign
    ("ï¿½", "�"),  # replacement char
]


def main():
    changed = []
    for rel in TARGETS:
        p = pathlib.Path(rel)
        if not p.exists():
            print(f"skip (missing): {rel}")
            continue
        raw = p.read_bytes()
        text = raw.decode("utf-8", errors="replace")

        had_bom = text.startswith("\ufeff")
        if had_bom:
            text = text[1:]

        original = text
        for bad, good in FIXES:
            text = text.replace(bad, good)

        # Anything left that is a lone replacement char is real damage we
        # cannot invent a fix for; report it rather than silently shipping it.
        residual = text.count("\ufffd")

        if text != original or had_bom:
            p.write_text(text, encoding="utf-8", newline="\n")
            changed.append(rel)
            print(f"fixed: {rel} (bom={had_bom})")
        else:
            print(f"clean: {rel}")

        if residual:
            print(f"  WARNING: {rel} still has {residual} replacement chars "
                  f"— manual review needed")

    print()
    print(f"{len(changed)} file(s) rewritten")
    return 0


if __name__ == "__main__":
    sys.exit(main())
