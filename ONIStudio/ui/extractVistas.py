"""Bake the vista backdrops (SpriteRenderer set pieces) into one image per prefab.

Usage: py extractVistas.py <ExportedProject> [--look reef]
Writes public/terrain/vistas.webp + vistas.json (tag -> [u,v,w,h,x,y,sx,sy]).
"""
import json
import re
import sys
from pathlib import Path

from PIL import Image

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
    return {'rect': [float(rect.group(i)) for i in range(1, 5)], 'ppu': float(ppu.group(1)),
            'texture': texture.group(1)}


def renderers(path):
    text = path.read_text(encoding='utf8', errors='ignore')
    out = []
    for block in re.split(r'--- !u!212 ', text)[1:]:
        def value(name, default='0'):
            match = re.search(name + r': \{x: ([\d.eE+-]+), y: ([\d.eE+-]+)', block)
            return (float(match.group(1)), float(match.group(2))) if match else (float(default), float(default))
        sprite = re.search(r'm_Sprite: \{fileID: \d+, guid: ([0-9a-f]{32})', block)
        size = re.search(r'm_Size: \{x: ([\d.eE+-]+), y: ([\d.eE+-]+)', block)
        order = re.search(r'm_SortingOrder: (-?\d+)', block)
        if not sprite:
            continue
        out.append({'sprite': sprite.group(1), 'pos': value('m_LocalPosition'),
                    'scale': value('m_LocalScale'), 'order': int(order.group(1)) if order else 0,
                    'size': (float(size.group(1)), float(size.group(2))) if size else None})
    return sorted(out, key=lambda r: r['order'])


def composite(root, assets, name, guids):
    parts = []
    for item in renderers(root / 'GameObject' / (name + '.prefab')):
        path = guids.get(item['sprite'])
        if not path or path.suffix != '.asset':
            continue
        info = sprite_info(path)
        if not info:
            continue
        texture = guids.get(info['texture'])
        if not texture or not texture.exists():
            continue
        image = Image.open(texture).convert('RGBA')
        x, y, w, h = (round(v) for v in info['rect'])
        tile = image.crop((x, y, x + w, y + h))
        unit = tile.width / info['ppu'], tile.height / info['ppu']
        sx, sy = item['scale']
        parts.append((item, tile, unit, sx, sy))
    if not parts:
        raise SystemExit(name + ': no sprites')

    # Union box in cells, y up, relative to the prefab origin.
    left = bottom = 1e9
    right = top = -1e9
    for item, tile, unit, sx, sy in parts:
        width, height = (item['size'] if item['size'] else (unit[0] * sx, unit[1] * sy))
        cx, cy = item['pos']
        left = min(left, cx - width / 2)
        right = max(right, cx + width / 2)
        bottom = min(bottom, cy - height / 2)
        top = max(top, cy + height / 2)
    width_px, height_px = int((right - left) * PIXELS) + 1, int((top - bottom) * PIXELS) + 1
    out = Image.new('RGBA', (width_px, height_px))
    for item, tile, unit, sx, sy in parts:
        width, height = (item['size'] if item['size'] else (unit[0] * sx, unit[1] * sy))
        cx, cy = item['pos']
        # Unity tiles from the sprite's bottom-left, so scale the tile in place.
        tw, th = max(1, round(unit[0] * sx * PIXELS)), max(1, round(unit[1] * sy * PIXELS))
        scaled = tile.resize((tw, th), Image.Resampling.LANCZOS)
        x0 = int((cx - width / 2 - left) * PIXELS)
        y0 = int((top - (cy + height / 2)) * PIXELS)
        cols = max(1, round(width * PIXELS / tw))
        rows = max(1, round(height * PIXELS / th))
        for row in range(rows):
            for col in range(cols):
                out.alpha_composite(scaled, (x0 + col * tw, y0 + row * th))
    return out, left, top


def main():
    root = Path(sys.argv[1]) / 'Assets'
    guids = guid_index(root)
    only = None
    if '--look' in sys.argv:
        only = sys.argv[sys.argv.index('--look') + 1]
    if only:
        image, left, top = composite(root, root, {v: k for k, v in TAGS.items()}.get(only, only), guids)
        image.save(HERE.parents[1] / '.ai/tmp' / f'vista-{only}.png')
        print(only, image.size, 'left', left, 'top', top)
        return
    entries, tiles = {}, []
    for name, tag in TAGS.items():
        image, left, top = composite(root, root, name, guids)
        tiles.append((tag, image))
        entries[tag] = [left, -top, image.width / PIXELS, image.height / PIXELS]
    width = sum(image.width for _, image in tiles) + 2 * len(tiles)
    sheet = Image.new('RGBA', (width, max(image.height for _, image in tiles)))
    x, data = 0, {}
    for tag, image in tiles:
        sheet.paste(image, (x, 0))
        sx, sy = entries[tag][2], entries[tag][3]
        data[tag] = [x, 0, image.width, image.height,
                     round(entries[tag][0], 3), round(entries[tag][1], 3), round(sx, 3), round(sy, 3)]
        x += image.width + 2
    dest = HERE / 'public/terrain'
    sheet.save(dest / 'vistas.webp', lossless=True, quality=100)
    data['__size'] = [width, sheet.height]
    (dest / 'vistas.json').write_text(json.dumps(data, indent=1, sort_keys=True) + '\n', encoding='utf8')
    print(len(tiles), 'vistas ->', sheet.size)


if __name__ == '__main__':
    main()
