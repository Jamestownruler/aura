from pathlib import Path
import re
p = Path('eas-build-failure-log.txt')
assert p.exists(), 'missing file'
b = p.read_bytes()
print('size', len(b))
print('first16', b[:16].hex())
print('first32', b[:32].hex())
for offset in range(0, 16):
    print('offset', offset, 'header', b[offset:offset+4].hex())
    try:
        import zlib
        d = zlib.decompress(b[offset:], -15)
        print('  zlib raw ok len', len(d), 'sample', repr(d[:100]))
    except Exception as e:
        pass
    try:
        import gzip
        d = gzip.decompress(b[offset:])
        print('  gzip ok len', len(d), 'sample', repr(d[:100]))
    except Exception as e:
        pass

for pattern in [b'Install dependencies', b'ERROR', b'Exception', b'Command:', b'fail', b'failure', b'build', b'node_modules', b'npm', b'yarn', b'pod']:
    idx = b.find(pattern)
    print(pattern, 'idx', idx)

for i in range(0, min(200, len(b))):
    if 32 <= b[i] <= 126:
        pass
    else:
        if i < 50 and i % 16 == 0:
            pass

# Try decode entire file as latin-1 and print first 400 chars
print('\nlatin1 sample:')
print(b[:400].decode('latin1', 'replace'))
