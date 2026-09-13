from pathlib import Path
import brotli

p = Path('eas-build-failure-log.txt')
b = p.read_bytes()
print('size', len(b))
try:
    t = brotli.decompress(b)
    out = Path('eas-build-failure-log-decompressed.txt')
    out.write_text(t.decode('utf-8', 'replace'), encoding='utf-8')
    print('wrote', out, 'len', len(t))
except Exception as e:
    print('brotli failed', type(e).__name__, e)
