from pathlib import Path
import gzip
import zlib
import lzma
import bz2

p = Path('eas-build-failure-log.txt')
if not p.exists():
    raise FileNotFoundError(p)

b = p.read_bytes()
print('size', len(b))
print('hex', b[:16].hex())
print('first32', b[:32])
print('startswith_gzip', b.startswith(b'\x1f\x8b'))
print('startswith_brotli', b[:4].hex())
print('startswith_zip', b[:4].hex())

formats = [
    ('gzip', gzip.decompress),
    ('zlib', zlib.decompress),
    ('raw', lambda d: zlib.decompress(d, -15)),
    ('bz2', bz2.decompress),
    ('lzma', lzma.decompress),
]
for name, fn in formats:
    try:
        t = fn(b)
        print(name, 'ok', len(t))
        print(t[:500].decode('utf-8', 'replace'))
    except Exception as e:
        print(name, 'err', type(e).__name__, e)
