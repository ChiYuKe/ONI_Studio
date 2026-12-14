"""Extract pedestal display poses from ArtifactConfig and its KAnim banks."""
import json
import re
import sys
from pathlib import Path
from PIL import Image
from extractPod import render_pose

root = Path(sys.argv[1]) / 'Assets'
dest = Path(__file__).resolve().parent / 'public/terrain'
config = (root/'Scripts/Assembly-CSharp/ArtifactConfig.cs').read_text(encoding='utf8')
entries = re.findall(r'list.Add\(CreateArtifact\("(\w+)".*?DESCRIPTION, "(\w+)".*?"(artifacts\w*)_kanim"', config)
entries += [(name+'_entombed',pose.replace('idle_', 'entombed_'),bank) for name,pose,bank in entries]
sheet = Image.new('RGBA',(2048, 2304))
slots = {}
for slot,(name,pose,bank) in enumerate(entries):
    tile = render_pose(root,bank,pose,(512,512),(256,384))
    bounds = tile.getbbox()
    print(name,bounds)
    assert min(bounds[:2])>0 and max(bounds[2:])<512 and slot<72
    sheet.paste(tile.resize((256,256),Image.Resampling.LANCZOS),(slot%8*256,slot//8*256))
    slots['artifact_'+name.lower()] = slot
assert 'artifact_vhs' in slots and 'artifact_okayxray' in slots
sheet.save(dest/'artifacts.webp',lossless=True)
(dest/'artifacts.json').write_text(json.dumps(slots,indent=2)+'\n')
