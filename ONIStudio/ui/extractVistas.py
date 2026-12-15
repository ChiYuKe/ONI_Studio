"""Bake masked Vista layers for WebGL. Run with the ExportedProject directory.
The entity atlas also uses composite() for its static fallback.
"""
import json
import re
import sys
from pathlib import Path

from PIL import Image, ImageChops

HERE = Path(__file__).resolve().parent
PIXELS = 48
TAGS = {'ReefVista': 'reefvista', 'KelpVista': 'kelpvista', 'BeachVista': 'beachvista', 'AbyssVista': 'abyssvista'}


def guid_index(assets):
    out = {}
    for meta in assets.rglob('*.meta'):
        text = meta.read_text(encoding='utf8', errors='ignore')[:400]
        match = re.search(r'guid: ([0-9a-f]{32})', text)
        if match:
            out[match.group(1)] = meta.with_suffix('')
    return out


def sprite_info(path):
    text = path.read_text(encoding='utf8', errors='ignore')
    rect = re.search(r'm_Rect:\s*\n\s*serializedVersion: 2\s*\n\s*x: ([\d.eE+-]+)\s*\n\s*y: ([\d.eE+-]+)\s*\n\s*width: ([\d.eE+-]+)\s*\n\s*height: ([\d.eE+-]+)', text)
    ppu = re.search(r'm_PixelsToUnits: ([\d.]+)', text)
    texture = re.search(r'\n\s*texture: \{fileID: \d+, guid: ([0-9a-f]{32})', text)
    if not (rect and ppu and texture):
        return None
    pivot = vector(text, 'm_Pivot')
    return {'pivot': pivot, 'rect': [float(rect.group(i)) for i in range(1, 5)], 'ppu': float(ppu.group(1)),
            'texture': texture.group(1)}


def vector(block, name):
    match = re.search(name + r': \{x: ([-\d.eE+]+), y: ([-\d.eE+]+)', block)
    return tuple(map(float, match.groups()))


def renderers(path):
    # Unity stores transforms separately from renderers. Join by GameObject,
    # then accumulate the axis-aligned transforms of the vista hierarchy.
    text = path.read_text(encoding='utf8')
    transforms, owners, sprites = {}, {}, []
    for block in text.split('--- !u!')[1:]:
        kind, key = block.splitlines()[0].split(' &')
        if kind not in ('4', '212'):
            continue
        owner = re.search(r'm_GameObject: \{fileID: (\d+)', block)[1]
        if kind == '4':
            owners[owner] = key
            parent = re.search(r'm_Father: \{fileID: (\d+)', block)[1]
            transforms[key] = (parent, vector(block, 'm_LocalPosition'), vector(block, 'm_LocalScale'))
        else:
            sprite = re.search(r'm_Sprite: \{fileID: \d+, guid: ([0-9a-f]{32})', block)[1]
            order = int(re.search(r'm_SortingOrder: (-?\d+)', block)[1])
            material = re.search(r'm_Materials:\s*- \{fileID: \d+, guid: ([0-9a-f]{32})', block)[1]
            sprites.append((order, owner, sprite, material, 'm_FlipX: 1' in block))

    for _, owner, sprite, material, flip in sorted(sprites):
        key = owners[owner]
        x = y = 0
        sx = sy = 1
        while key != '0':
            key, (tx, ty), (kx, ky) = transforms[key]
            x, y = tx + kx*x, ty + ky*y
            sx, sy = sx*kx, sy*ky
        yield sprite, flip, x, y, sx, sy, material


def layers(root, name, guids, density):
    for sprite, flip, cx, cy, sx, sy, material in renderers(root / 'GameObject' / (name + '.prefab')):
        info = sprite_info(guids[sprite])
        x, y, w, h = (round(v) for v in info['rect'])
        with Image.open(guids[info['texture']]) as image:
            tile = image.crop((x, image.height-y-h, x+w, image.height-y)).convert('RGBA')
        px, py = info['pivot']
        if flip:
            tile = tile.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            px = 1-px
        # SpriteDrawMode.Simple uses the sprite rect and pixels per unit.
        width, height = w*sx/info['ppu'], h*sy/info['ppu']
        size = round(width*density), round(height*density)
        box = (cx-px*width, -cy-(1-py)*height, width, height)
        yield tile.resize(size, Image.Resampling.LANCZOS), box, (cx, -cy, sx, sy), guids[material]


def composite(root, name, guids):
    parts = [(tile, box[0], -box[1]) for tile, box, _, _ in layers(root, name, guids, PIXELS)]

    # The first renderer writes the stencil and the last draws its outline.
    # The oversized parallax layers between them must not expand the viewport.
    mask, mx, my = parts[0]
    border, bx, by = parts[-1]
    left, top = min(mx, bx), max(my, by)

    def offset(x, y):
        return round((x-left)*PIXELS), round((top-y)*PIXELS)

    u, v = offset(mx, my)
    i, j = offset(bx, by)
    size = max(u+mask.width, i+border.width), max(v+mask.height, j+border.height)
    out = Image.new('RGBA', size)
    for tile, x, y in parts[1:-1]:
        out.alpha_composite(tile, offset(x, y))
    clip = Image.new('L', size)
    clip.paste(mask.getchannel('A'), (u, v))
    out.putalpha(ImageChops.multiply(out.getchannel('A'), clip))
    out.alpha_composite(border, (i, j))
    # Vista.OnSpawn centres the visualizer half a 10-cell marker above its base.
    return out, left, top + 5


def parameters(path, transform):
    text = path.read_text(encoding='utf8')

    def scalar(name):
        match = re.search(name + r': ([-\d.eE+]+)', text)
        return float(match[1]) if match else 0

    distance = scalar('_Distance')
    if not distance:
        return [1, 1, 0, 0], [0, 0, 0, 0]
    u, v = vector(text, 'm_Scale')
    a, b = vector(text, 'm_Offset')
    # Atlas V runs downwards. Tiled axes scroll UVs instead of moving vertices.
    b = 1-v-b
    x, y, sx, sy = transform
    tx = scalar('_TileHorizontally')
    ty = scalar('_TileVertically')
    du, dv = tx*distance*u/sx, ty*distance*v/sy
    uv = [u, v, a+x*du, b+y*dv]
    motion = [(1-tx)*sx*distance, (1-ty)*sy*distance, du, dv]
    return uv, motion


def main():
    root = Path(sys.argv[1]) / 'Assets'
    guids = guid_index(root)
    groups, tiles = {}, []
    for name, tag in TAGS.items():
        groups[tag] = []
        for tile, box, transform, material in layers(root, name, guids, 32):
            uv, motion = parameters(material, transform)
            record = dict(box=box, uv=uv, motion=motion)
            groups[tag].append(record)
            tiles.append((tile, record))

    # Keep the draw order in JSON independent of the shelf packing order.
    width, gap = 4096, 8
    x = y = row = 0
    for tile, record in sorted(tiles, key=lambda pair: -pair[0].height):
        if x+tile.width > width:
            x, y, row = 0, y+row+gap, 0
        record['rect'] = [x, y, tile.width, tile.height]
        x += tile.width+gap
        row = max(row, tile.height)
    sheet = Image.new('RGBA', (width, y+row))
    for tile, record in tiles:
        sheet.paste(tile, record['rect'][:2])
    dest = HERE / 'public/terrain'
    sheet.save(dest / 'vistas.webp', lossless=True, quality=100)
    (dest / 'vistas.json').write_text(json.dumps(groups, indent=1) + '\n', encoding='utf8')
    print(len(tiles), 'layers', sheet.size)


if __name__ == '__main__':
    main()
