"""Rebuild the static GPU lookup data from an exported ONI Unity project (Python + Pillow)."""
from pathlib import Path
import re
import sys
import json
from PIL import Image

root = Path(sys.argv[1]) / 'Assets'
dest = Path(__file__).resolve().parent / 'public/terrain'
def text(name):
    return (root / name).read_text(encoding='utf8')

# GroundMasks.Initialize groups numbered variants and supplies missing rotations.
atlas = Image.open(root/'Texture2D/mask_atlas.png').convert('RGBA')
tiles = {}
sheet = Image.new('RGB', (16*192, 12*192))
pattern = r'name: (\w+)/([01]{4})_\d+\.png\s+uvBox: \{x: (.*?), y: (.*?), z: (.*?), w: (.*?)\}'
for i, (name, bits, x, y, z, w) in enumerate(re.findall(pattern, text('MonoBehaviour/mask_atlas.asset'))):
    tile = atlas.crop((float(x)*atlas.width, (1-float(y))*atlas.height,
                       float(z)*atlas.width, (1-float(w))*atlas.height))
    assert tile.size == (176,176) and i < 192
    # Store opacity separately from luminance to avoid the browser's premultiplied-alpha conversion.
    rgb = Image.merge('RGB', (tile.getchannel('R'),tile.getchannel('A'),tile.getchannel('B')))
    sheet.paste(rgb, ((i%16)*192+8,(i//16)*192+8))
    tiles.setdefault(name.replace('_',''),{}).setdefault(int(bits,2),[]).append(i)
sheet.save(dest/'masks.png',optimize=True)

zoneSource = text('Plugins/Assembly-CSharp-firstpass/ProcGen/SubWorld.cs').split('enum ZoneType')[1].split('}')[0]
zoneNames = re.findall(r'(\w+) = \d+',zoneSource)
prefab = text('GameObject/WorldRenderer.prefab').split('zoneColours:')[1].split('---')[0]
colors = [list(int(n).to_bytes(4,'little')[:3]) for n in re.findall(r'rgba: (\d+)',prefab)]
assert len(zoneNames)==len(colors)
masks=[]
for zone in zoneNames:
    group=tiles.get(zone.lower(),tiles['sandstone'])
    row=[[0,0,0]]
    for bits in range(1,16):
        src=bits
        for turns in range(4):
            if src in group:
                row.append([group[src][0],len(group[src]),turns])
                break
            src=((src&1)<<1)|((src&2)<<2)|((src&4)>>2)|((src&8)>>1)
        else:
            raise ValueError((zone,bits))
    masks.append(row)

def guid_table(folder,ext):
    return {re.search(r'guid: (\w+)',p.read_text()).group(1):p.with_suffix('') for p in (root/folder).glob('*.'+ext+'.meta')}
mats=guid_table('Material','mat')
materials={}
base = text('Resources/SubstanceHookup.asset').split('  - name: ')[1:]
expansion = text('MonoBehaviour/Expansion1SubstanceHookup.asset').split('  - name: ')[1:]
for rank,item in enumerate(base + expansion):
    key=re.search(r'elementID: (-?\d+)',item).group(1)
    if rank >= len(base) and key != '134298891':
        continue
    mat=re.search(r'material: .*guid: (\w+)',item)
    content=mats[mat[1]].read_text() if mat and mat[1] in mats else ''
    scale=re.search(r'_WorldUVScale: ([\d.]+)',content)
    gradient=[]
    for channels in re.findall(r'key[012]: \{r: ([^,]+), g: ([^,]+), b: ([^,]+),',item):
        gradient.append([round(float(v)*255) for v in channels])
    materials[key]=[rank+1,float(scale[1]) if scale else 8,int(re.search(r'texture: (\d+)',item)[1]),gradient]
# matUraniumOre uses Texture2D/uranium as its main texture.
with Image.open(root/'Texture2D/uranium.png') as ore:
    ore.convert('RGB').resize((256,256),Image.Resampling.LANCZOS).save(dest/'uranium.webp',lossless=True)
noise = text('Plugins/Assembly-CSharp-firstpass/PerlinSimplexNoise.cs').split('p = new int[256]')[1].split('}')[0]
perm = list(map(int,re.findall(r'\d+',noise)))
assert len(perm)==256
(dest/'unity.json').write_text(json.dumps(dict(colors=colors,masks=masks,materials=materials,perm=perm),separators=(',',':')))
gas=Image.open(root/'Texture2D/gasSteam01.png').convert('RGB')
# GasTest samples gasSteam01.r for oxygen and skullgas.a for all other elements.
bad=Image.open(root/'Texture2D/skullgas.png').getchannel('A')
Image.merge('RGB',(gas.getchannel('R'),bad,gas.getchannel('R'))).save(dest/'steam.webp',lossless=True)
liquids=Image.open(root/'Texture2DArray/bgarray_liquids.png')
spec=Image.open(root/'Texture2DArray/bgarray_liquids_specular.png')
detail=Image.new('RGB',(2048,2048))
for i in range(16):
    box=(0,i*1024,1024,(i+1)*1024)
    tile=Image.merge('RGB',(liquids.crop(box).getchannel('A'),spec.crop(box).getchannel('A'),liquids.crop(box).getchannel('R')))
    # Magma has nearly constant alpha. Its luminous veins are in the RGB artwork.
    if i == 0:
        tile = liquids.crop(box).convert('RGB')
    detail.paste(tile.resize((512,512),Image.Resampling.LANCZOS),(i%4*512,i//4*512))
detail.save(dest/'liquids.webp',quality=95)

# Preserve RGB and premultiplied specular colour for crude oil. Petroleum
# and other users of slice 3 still need the original packed channels.
oil_box = (0, 3*1024, 1024, 4*1024)
oil = liquids.crop(oil_box).convert('RGB')
reflection = spec.crop(oil_box)
highlight = Image.new('RGB', reflection.size)
highlight.paste(reflection, mask=reflection.getchannel('A'))
film = Image.new('RGB', (512, 1024))
for i, layer in enumerate((oil, highlight)):
    film.paste(layer.resize((512, 512), Image.Resampling.LANCZOS), (0, i*512))
film.save(dest/'crudeOil.webp', lossless=True)
# Stars_Surface: night and day each use a background and two transparent
# parallax layers. Array textures require matching dimensions.
for phase in ('', 'day_'):
    for layer in range(3):
        name = f'space_{phase}0{layer}'
        with Image.open(root/'Texture2D'/f'{name}.png') as image:
            image.resize((1024, 1024), Image.Resampling.LANCZOS).save(dest/f'{name}.webp', lossless=True)
print(len(zoneNames),'zones,',len(materials),'substances')
