from pathlib import Path
import zlib

p = Path('eas-build-failure-log.txt')
if not p.exists():
    raise FileNotFoundError(p)

b = p.read_bytes()

t = zlib.decompress(b, -15)
print('decompressed_size', len(t))
output_path = Path('decompressed_eas_build_log.txt')
output_path.write_text(t.decode('utf-8', 'replace'), encoding='utf-8')
print('wrote', output_path)
