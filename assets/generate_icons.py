import struct
import zlib
import os

def create_png(width, height, color=(26, 115, 232)):
    """Create a minimal valid PNG file with a solid color."""
    def chunk(chunk_type, data):
        c = chunk_type + data
        crc = struct.pack('>I', zlib.crc32(c) & 0xffffffff)
        return struct.pack('>I', len(data)) + c + crc

    # IHDR
    ihdr = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)

    # IDAT
    raw = b''
    for y in range(height):
        raw += b'\x00'  # filter: none
        for x in range(width):
            raw += bytes(color)

    compressed = zlib.compress(raw)

    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', ihdr)
    png += chunk(b'IDAT', compressed)
    png += chunk(b'IEND', b'')

    return png

script_dir = os.path.dirname(os.path.abspath(__file__))

for size in [16, 32, 48, 128]:
    data = create_png(size, size)
    filepath = os.path.join(script_dir, f'icon{size}.png')
    with open(filepath, 'wb') as f:
        f.write(data)
    print(f'Created icon{size}.png ({len(data)} bytes)')

print('Done! All icon files created.')
