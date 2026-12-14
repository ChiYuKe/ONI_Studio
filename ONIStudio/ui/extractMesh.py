"""py -X utf8 Studio/ui/extractMesh.py <ExportedProject>  (requires Pillow)

Repack rotated mesh decorations as upright RGBA rectangles. Print the matching
meshDecor.ts rule table for review; never overwrite a source file.
"""
import re
import sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw

assets = Path(sys.argv[1]) / 'Assets'
out = Path(__file__).resolve().parent / 'public/terrain/mesh.png'


def lit(name):
    base = Image.open(assets / f'Texture2D/{name}.png').convert('RGBA')
    spec = Image.open(assets / f'Texture2D/{name}_spec.png').convert('RGB')
    # Treat the specular map as a weak static highlight, never as coverage.
    color = ImageChops.screen(base.convert('RGB'), spec.point(lambda v: v * .42))
    color.putalpha(base.getchannel('A'))
    return color


def blocks(name):
    text = (assets / f'MonoBehaviour/{name}.asset').read_text(encoding='utf8')
    return text.split('\n  - name: ')[1:]


def points(text, scale):
    return [(round(float(x) * scale[0]), round(float(y) * scale[1]))
            for x, y in re.findall(r'\{x: (.*?), y: ([^,}]+)', text)]


body = lit('tiles_mesh')
tops = lit('tiles_mesh_tops')
assert body.size == (1024, 1024) and tops.size == (512, 1024)
atlas = Image.new('RGBA', (1536, 1024))
atlas.paste(body, (0, 0))
items = {}
for item in blocks('tiles_mesh_tops'):
    name = item.splitlines()[0].split('/')[-1]
    geometry, coords = item.split('vertices:')[1].split('uvs:')
    verts = points(geometry, (256, 256))
    uv = points(coords, tops.size)
    left, right = min(x for x, y in uv), max(x for x, y in uv)
    low, high = min(y for x, y in uv), max(y for x, y in uv)
    tile = tops.crop((left, tops.height-high, right, tops.height-low))
    x0, y1 = min(x for x, y in verts), max(y for x, y in verts)
    polygon = [(x-x0, y1-y) for x, y in verts]
    if polygon != [(u-left, high-v) for u, v in uv]:
        assert polygon == [(high-v, right-u) for u, v in uv], name
        tile = tile.transpose(Image.Transpose.ROTATE_90)
    mask = Image.new('L', tile.size)
    ImageDraw.Draw(mask).polygon(polygon, fill=255)
    tile.putalpha(ImageChops.multiply(tile.getchannel('A'), mask))
    items[name] = tile, x0, y1

# Pack with a transparent gutter, keeping the body UV layout unchanged.
rects = {}
x, y, row_height = 864, 16, 0
for name, (tile, x0, y1) in sorted(items.items(), key=lambda pair: -pair[1][0].height):
    if x+tile.width+16 > atlas.width:
        x, y, row_height = 864, y+row_height+32, 0
    assert y+tile.height+16 <= atlas.height, name
    atlas.paste(tile, (x, y))
    rects[name] = (x, y, *tile.size, x0, y1)
    x += tile.width+32
    row_height = max(row_height, tile.height)

for rule in blocks('tiles_mesh_tops_decor_info'):
    required, forbidden, cutoff = re.findall(r'(?:requiredConnections|forbiddenConnections|probabilityCutoff): (\S+)', rule)
    variants = []
    for name, dx, dy in re.findall(r'name: (\S+)\s+offset: \{x: (.*?), y: (.*?),', rule):
        u, v, w, h, x0, y1 = rects[name]
        variants.append(f'[{u},{v},{w},{h},{float(dx)+x0/256:g},{float(dy)+y1/256:g}]')
    print(f'  [{required},{forbidden},{cutoff},{",".join(variants)}], // {rule.splitlines()[0]}')
atlas.save(out, optimize=True)
