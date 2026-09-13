from pathlib import Path
import zlib

p = Path('eas-build-failure-log.txt')
if not p.exists():
    raise FileNotFoundError(p)

b = p.read_bytes()
try:
    t = zlib.decompress(b, -15)
except Exception as e:
    raise
print('decompressed size', len(t))
print('sample:')
print(t[:2000].decode('utf-8', 'replace'))
