"""Bake the 1x2 bunker entrance. Usage: py extractPoiDoor.py <ExportedProject>"""
from pathlib import Path
import sys

from PIL import Image
from extractPod import render_pose


if __name__ == '__main__':
    root = Path(sys.argv[1]) / 'Assets'
    # Half-cell gutter around each pose, with the pivot at the bottom cell's base.
    sheet = Image.new('RGBA', (1024, 384))
    for i, pose in enumerate(('sealed', 'closed', 'open', 'locked')):
        frame = render_pose(root, 'door_poi', pose, (256, 384), (128, 320))
        print(pose, frame.getbbox())
        sheet.paste(frame, (256*i, 0))
    sheet.save(Path(__file__).resolve().parent / 'public/terrain/poiDoor.png', optimize=True)
