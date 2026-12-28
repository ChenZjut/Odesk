"""Read the two pinned RGB recordings for the test-only screen source."""
import hashlib
from pathlib import Path
import struct
import sys
import zlib

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / 'desktop/docs/images/fixtures'


def paeth(a, b, c):
    da, db, dc = abs(b-c), abs(a-c), abs(a+b-2*c)
    return a if da <= db and da <= dc else b if db <= dc else c


def frame(name, spec, width=960, height=600):
    data = (FIXTURES / name).read_bytes()
    row = next(line for line in spec.splitlines() if '/' + name + ')' in line)
    if hashlib.sha256(data).hexdigest() not in row or struct.unpack('>IIBBBBB', data[16:29]) != (
            width, height, 8, 2, 0, 0, 0):
        raise ValueError(name)
    packed = bytearray()
    pos = 8
    while pos < len(data):
        n = int.from_bytes(data[pos:pos+4], 'big')
        if data[pos+4:pos+8] == b'IDAT':
            packed.extend(data[pos+8:pos+8+n])
        pos += n + 12
    raw = zlib.decompress(packed)
    stride = width*3
    if len(raw) != height*(stride+1):
        raise ValueError(name)
    above = bytearray(stride+3)
    for y in range(height):
        i = y*(stride+1)
        method = raw[i]
        if method > 4:
            raise ValueError(name)
        line = bytearray(3) + raw[i+1:i+1+stride]
        if method:
            for x in range(3,stride+3):
                a, b = line[x-3], above[x]
                v = a if method == 1 else b if method == 2 else (a+b)//2 if method == 3 else paeth(a,b,above[x-3])
                line[x] = (line[x]+v) & 255
        yield line[3:]
        above = line


if __name__ == '__main__':
    spec = (ROOT / 'docs/testing/fixtures-1.0.md').read_text(encoding='utf-8')
    with open(sys.argv[1], 'xb') as out:
        if sys.argv[2:] == ['--v1']:
            images = [list(frame(name, spec)) for name in ('source.png', 'build-terminal.png')]
            for first in (0, 1):
                for left, right in zip(images[first], images[1-first]):
                    row = left + right
                    bgra = bytearray(b'\xff' * (1920 * 4))
                    bgra[0::4], bgra[1::4], bgra[2::4] = row[2::3], row[1::3], row[0::3]
                    out.write(bgra)
        elif sys.argv[2:] == ['--v3']:
            for row in frame('cpu-history.png', spec, 1486, 948):
                bgra = bytearray(b'\xff' * (1486 * 4))
                bgra[0::4], bgra[1::4], bgra[2::4] = row[2::3], row[1::3], row[0::3]
                out.write(bgra * 3)
        else:
            for filename in ('source.png', 'build-terminal.png'):
                out.writelines(frame(filename, spec))
