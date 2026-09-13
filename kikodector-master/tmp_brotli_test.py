from pathlib import Path
import zlib
from pathlib import Path
p=Path('eas-build-failure-log.txt')
b=p.read_bytes()
print('size', len(b))
print('hex', b[:8].hex())
try:
    import brotli
    try:
        t=brotli.decompress(b)
        print('brotli ok', len(t))
        print(t[:500].decode('utf-8','replace'))
    except Exception as e:
        print('brotli err', type(e).__name__, e)
except Exception as e:
    print('brotli import failed', type(e).__name__, e)
try:
    import zstandard as zstd
    try:
        d=zstd.ZstdDecompressor()
        t=d.decompress(b)
        print('zstd ok', len(t))
        print(t[:500].decode('utf-8','replace'))
    except Exception as e:
        print('zstd err', type(e).__name__, e)
except Exception as e:
    print('zstd import failed', type(e).__name__, e)
for offset in range(0, 16):
    try:
        t=zlib.decompress(b[offset:], -15)
        print('raw offset', offset, 'ok', len(t), repr(t[:40]))
    except Exception as e:
        pass
