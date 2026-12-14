"""Pack Unity Substance shine masks and normal maps into a single RGB atlas."""
import json
import re
import sys
from pathlib import Path
from PIL import Image

root = Path(sys.argv[1]) / 'Assets'
dest = Path(__file__).resolve().parent / 'public/terrain'
atlas = Image.new('RGB', (2048, 1024))
slots = {}
records = {}

def files(folder, pattern):
    return {re.search(r'guid: (\w+)', p.open(encoding='utf8').read(128))[1]: p.with_suffix('')
            for p in (root/folder).glob(pattern)}

materials = files('Material', '*.mat.meta')
textures = files('Texture2D', '*.png.meta')

def pack(guid, mask):
    key = guid, mask
    if key not in slots:
        slot = len(slots)
        assert slot < 32
        image = Image.open(textures[guid])
        tile = image.getchannel('A') if mask else image.convert('RGB')
        atlas.paste(tile.resize((256, 256), Image.Resampling.LANCZOS), (slot%8*256, slot//8*256))
        slots[key] = slot
    return slots[key]

for item in (root/'Resources/SubstanceHookup.asset').read_text(encoding='utf8').split('  - name: ')[1:]:
    mat = re.search(r'material: .*guid: (\w+)', item)
    if not mat or mat[1] not in materials:
        continue
    content = materials[mat[1]].read_text(encoding='utf8')
    mask = re.search(r'_ShineMask:\s+m_Texture: .*guid: (\w+)', content)
    if not mask:
        continue
    normal = re.search(r'_NormalNoise:\s+m_Texture: .*guid: (\w+).*\s+m_Scale: (.*)\s+m_Offset: (.*)', content)
    key = re.search(r'elementID: (-?\d+)', item)[1]
    st = list(map(float, re.findall(r': ([-\d.]+)', normal[2]+normal[3])))
    color = list(map(float, re.findall(r': ([\d.]+)', re.search(r'_ShineColour: (.*)', content)[1])))
    freq = float(re.search(r'_Frequency: ([\d.]+)', content)[1])
    records[key] = [pack(mask[1], True)+1, pack(normal[1], False), round(freq*100), 0,
                    *[round(v*100) for v in st], *[round(v*255) for v in color]]
print(len(records), len(slots))
atlas.save(dest/'shine.webp', lossless=True)
(dest/'shine.json').write_text(json.dumps(records, indent=2)+'\n', encoding='utf8')
