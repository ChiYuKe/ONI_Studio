"""Rebuild connected tile atlases and the metal tile shine inputs."""
from pathlib import Path
import json
import os
import re
import sys

from PIL import Image


ASSETS = Path(sys.argv[1]) / 'Assets'
HERE = Path(__file__).resolve().parent
DEST = HERE / 'public/terrain'
WORKSPACE = HERE.parents[1]
SIZE = 416
# The renderer indexes frames as column = down + 2*right, row = left + 2*up.
# Most source atlases already use that order. These were packed as sprites by
# Unity and need their frames moved into the renderer's state grid. The two
# late-added sheets are listed as well so one command rebuilds every sheet
# whose layout was not a plain 4 x 4 crop.
STYLES = ('wood', 'snow', 'rubber', 'gasmembrane', 'rocket_wall_int')


def bake_style(style):
    atlas = Image.open(ASSETS / 'Texture2D' / f'tiles_{style}.png').convert('RGBA')
    metadata = (ASSETS / 'MonoBehaviour' / f'tiles_{style}.asset').read_text(encoding='utf8')
    pattern = (r'- name: (?:.*/)?([01]{8})_([01]{8})\.png\s+'
               r'uvBox: \{x: ([\d.]+), y: ([\d.]+), z: ([\d.]+), w: ([\d.]+)\}')
    frames = []
    for required, forbidden, x, y, z, w in re.findall(pattern, metadata):
        box = (round(float(x) * atlas.width), round((1-float(y)) * atlas.height),
               round(float(z) * atlas.width), round((1-float(w)) * atlas.height))
        frames.append((int(required, 2), int(forbidden, 2), box))
    if len(frames) != 16:
        raise ValueError(f'{style} has {len(frames)} connected frames, expected 16')
    if atlas.width < 832 or atlas.height < 832:
        raise ValueError(f'{style} atlas is unexpectedly small: {atlas.size}')
    states = []
    direct_order = True
    for left in range(2):
        for up in range(2):
            for right in range(2):
                for down in range(2):
                    connections = (0x10*left) | (0x40*up) | (0x08*right) | (0x02*down)
                    frame = next((item for item in frames
                        if item[0] & connections == item[0] and item[1] & connections == 0), None)
                    if frame is None:
                        raise ValueError(f'{style} has no frame for connection mask {connections:#04x}')
                    column = down + 2*right
                    row = left + 2*up
                    x, y, _, _ = frame[2]
                    direct_order &= (round(x / 208), round(y / 208)) == (column, row)
                    states.append((frame, column, row))
    if direct_order:
        # Preserve the full-atlas resampling used by the existing tile sheets.
        return atlas.crop((0, 0, 832, 832)).resize((SIZE, SIZE), Image.Resampling.LANCZOS)

    # Some source atlases are packed as sprites instead of the runtime 4 x 4
    # state order. Resize the whole texture first so frame edges keep their
    # original filtering, then place the selected 96 px sprites in that order.
    scaled = atlas.resize((atlas.width // 2, atlas.height // 2), Image.Resampling.LANCZOS)
    sheet = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
    for (frame, column, row) in states:
        x, y, right, bottom = frame[2]
        sprite = scaled.crop((x // 2, y // 2, right // 2, bottom // 2))
        if sprite.size != (96, 96):
            raise ValueError(f'{style} frame size is {sprite.size}, expected (96, 96)')
        sheet.paste(sprite, (column*104+4, row*104+4))
    return sheet


def main():
    index_path = DEST / 'index.json'
    data = json.loads(index_path.read_text(encoding='utf8'))
    objects_path = DEST / 'objects.webp'
    existing = Image.open(objects_path).convert('RGBA')
    names = [f'tiles_{style}' for style in STYLES]
    entries = [data['objects'].get(name) for name in names]
    if all(entries):
        positions = [(entry[0], entry[1]) for entry in entries]
    else:
        placed = [(entry[0], entry[1]) for entry in entries if entry]
        y = max([existing.height, *(py+SIZE for _, py in placed)])
        occupied_x = {px for px, py in placed if py == y}
        available_x = [x for x in (0, SIZE) if x not in occupied_x]
        positions = []
        for i, entry in enumerate(entries):
            if entry:
                positions.append((entry[0], entry[1]))
            else:
                x = available_x.pop(0)
                positions.append((x, y))

    sheets = [bake_style(style) for style in STYLES]
    width = max(existing.width, *(x+SIZE for x, _ in positions))
    height = max(existing.height, *(y+SIZE for _, y in positions))
    packed = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    packed.paste(existing, (0, 0))
    for name, sheet, (x, y) in zip(names, sheets, positions):
        packed.paste(sheet, (x, y))
        data['objects'][name] = [x, y, SIZE, SIZE, 0, 0, 1, 1]

    temp = WORKSPACE / '.ai' / 'tmp'
    temp.mkdir(parents=True, exist_ok=True)
    packed_path = temp / 'objects.tile-atlases.webp'
    packed.save(packed_path, format='WEBP', lossless=True, method=6)
    os.replace(packed_path, objects_path)
    index_temp = temp / 'index.tile-atlases.json'
    index_temp.write_text(json.dumps(data, separators=(',', ':')), encoding='utf8')
    os.replace(index_temp, index_path)
    print(f'Updated {", ".join(names)} at {positions}')

    # Metal tiles use a separate specular mask and normal map. The mask shares
    # the tile UVs, so it is baked into the same 4 x 4 state order.
    spec = bake_style('metal_spec')
    temp_spec = temp / 'metalSpec.webp'
    spec.save(temp_spec, format='WEBP', lossless=True, method=6)
    os.replace(temp_spec, DEST / 'metalSpec.webp')
    normal = Image.open(ASSETS / 'Texture2D' / 'normal_metal.png').convert('RGB')
    temp_normal = temp / 'metalNormal.webp'
    normal.save(temp_normal, format='WEBP', lossless=True, method=6)
    os.replace(temp_normal, DEST / 'metalNormal.webp')
    print('Updated metalSpec.webp and metalNormal.webp')


if __name__ == '__main__':
    main()
