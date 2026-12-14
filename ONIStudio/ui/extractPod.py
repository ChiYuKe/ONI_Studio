"""Bake the aquatic printing pod's idle pose. Usage: py extractPod.py <ExportedProject>"""
from pathlib import Path
import struct
import sys

from PIL import Image


def read(stream, fmt):
    record = struct.Struct('<' + fmt)
    return record.unpack(stream.read(record.size))


def string(stream):
    length, = read(stream, 'I')
    return stream.read(length).decode('utf-8')


def build_frames(stream):
    magic, version, count, _ = read(stream, '4siii')
    if magic != b'BILD' or version != 10:
        raise ValueError('Expected a version 10 KAnim build')
    string(stream)
    lookup = {}
    for _ in range(count):
        symbol, _, _, _, frames = read(stream, '5i')
        for _ in range(frames):
            start, duration, page, *sprite = read(stream, '3i8f')
            if page != 0:
                raise ValueError('Expected a single atlas')
            for index in range(start, start + max(1, duration)):
                lookup[symbol, index] = sprite
    return lookup


def first_frame(stream, pose):
    magic, version, _, _, banks = read(stream, '4s4i')
    if magic != b'ANIM' or version != 5:
        raise ValueError('Expected a version 5 KAnim animation')
    element = struct.Struct('<4i11f')
    for _ in range(banks):
        name = string(stream)
        _, _, frames = read(stream, 'ifi')
        for _ in range(frames):
            *_, count = read(stream, '4fi')
            if name == pose:
                return list(element.iter_unpack(stream.read(element.size * count)))
            stream.seek(count * element.size, 1)
    raise ValueError(f'Missing {pose} pose')


def render_pose(root, anim, pose, size, origin):
    with (root / f'TextAsset/{anim}_build.bytes').open('rb') as f:
        lookup = build_frames(f)
    with (root / f'TextAsset/{anim}_anim.bytes').open('rb') as f:
        frame = first_frame(f, pose)
    atlas = Image.open(root / f'Texture2D/{anim}_0.png').convert('RGBA')
    out = Image.new('RGBA', size)
    scale = 128 * .005  # KGlobalAnimParser.ANIM_SCALE
    for symbol, index, _, _, alpha, _, _, _, a, b, c, d, tx, ty, _ in reversed(frame):
        det = a*d - b*c
        if alpha <= 0 or abs(det) < 1e-8:
            continue
        px, py, w, h, u, v, s, t = lookup[symbol, index]
        part = atlas.crop((int(u*atlas.width), int(v*atlas.height),
                           int(s*atlas.width), int(t*atlas.height)))
        if alpha < 1:
            part.putalpha(part.getchannel('A').point(lambda value: round(value * alpha)))
        # Pillow expects the inverse of Studio's pivoted PreviewGeometry transform.
        x = origin[0] + scale * (tx + a*(px-w/2) + c*(py-h/2))
        y = origin[1] + scale * (ty + b*(px-w/2) + d*(py-h/2))
        sx = part.width / (w * det * scale)
        sy = part.height / (h * det * scale)
        inverse = (d*sx, -c*sx, (c*y-d*x)*sx, -b*sy, a*sy, (b*x-a*y)*sy)
        out.alpha_composite(part.transform(out.size, Image.Transform.AFFINE, inverse, Image.Resampling.BICUBIC))
    if not out.getbbox():
        raise ValueError(f'Empty {anim} {pose}')
    return out


def render(root):
    # 128 px/cell with a quarter-cell margin around the 4x4 pod.
    return render_pose(root, 'hqbase_aquatic', 'idle', (576, 576), (288, 544))


if __name__ == '__main__':
    image = render(Path(sys.argv[1]) / 'Assets')
    image.save(Path(__file__).resolve().parent / 'public/terrain/pod.png', optimize=True)
    print('permit_hqbase_aquatic: rect=(-1.75, -4.25, 4.5, 4.5), alpha bounds:', image.getbbox())
