from pathlib import Path
import zlib

p = Path('eas-build-failure-log.txt')
b = p.read_bytes()
print('size', len(b))
print('hex', b[:16].hex())
obj = zlib.decompressobj(-15)
out = obj.decompress(b)
print('out len', len(out))
print('out repr', repr(out))
print('unused_data len', len(obj.unused_data))
print('unconsumed_tail len', len(obj.unconsumed_tail))
print('eof', obj.eof)
if obj.unused_data:
    print('unused hex', obj.unused_data[:64].hex())
    print('unused repr', repr(obj.unused_data[:100]))
