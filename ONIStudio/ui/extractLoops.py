"""Export looping KAnim parts for terrain playback from a local ExportedProject.
Run py -B ONIStudio/ui/extractLoops.py <ExportedProject> from the repository root.
Only referenced symbol frames are packed. Frame sampling preserves each loop's period.
"""
import gzip
import json
import math
import struct
import sys
from pathlib import Path

from PIL import Image
from extractEntities import build_frames, read, string, HERE

CREATURES = {
    'oilfloater': 'oilfloater', 'oilfloaterdecor': 'oilfloater', 'oilfloaterhightemp': 'oilfloater',
    'oilfloaterbaby': 'baby_oilfloater', 'wooddeer': 'ice_floof', 'wooddeerbaby': 'baby_ice_floof',
    'icebelly': 'ice_belly', 'icebellybaby': 'baby_icebelly', 'seal': 'seal', 'sealbaby': 'baby_seal',
    'staterpillar': 'caterpillar', 'staterpillarbaby': 'baby_caterpillar', 'squirrel': 'squirrel',
    'squirrelhug': 'squirrel', 'squirrelbaby': 'baby_squirrel', 'divergentbeetle': 'critter',
    'divergentbeetlebaby': 'baby_critter', 'divergentwormbaby': 'baby_worm',
    'crab': 'pincher', 'crabbaby': 'baby_pincher', 'hatch': 'hatch', 'hatchbaby': 'baby_hatch',
    'puftalpha': 'puft', 'puft': 'puft', 'puftbaby': 'baby_puft', 'pacu': 'pacu', 'pacubaby': 'baby_pacu',
    'lightbug': 'lightbug', 'lightbugbaby': 'baby_lightbug', 'drecko': 'drecko', 'dreckobaby': 'baby_drecko',
    'scoutrover': 'scout_bot',
}
CROPS = {
    'coldwheat': 'coldwheat', 'hardskinberryplant': 'ice_berry_bush', 'carrotplant': 'purpleroot',
    'swamplily': 'swamplily', 'basicsingleharvestplant': 'meallice', 'prickleflower': 'bristleblossom',
    'spicevine': 'vinespicenut', 'bluegrass': 'bluegrass', 'swampharvestplant': 'swampcrop',
    'saltplant': 'saltplant', 'beanplant': 'beanplant', 'oxyfern': 'oxy_fern', 'mushroomplant': 'fungusplant',
    'sealettuce': 'sea_lettuce', 'saltysticksplant': 'salty_sticks',
}
MACHINES = {
    'batterysmart': 'smartbattery',
    'liquidvent': 'ventliquid',
    'solidconduitinbox': 'conveyorin',
    'steamturbine2': 'steamturbine2',
    'gasvent': 'ventgas',
    'gaspump': 'pumpgas',
    'bottleemptierconduitliquid': 'bottle_emptier_liquid_conduit',
    'liquidconditioner': 'liquidconditioner',
    'liquidpump': 'pumpliquid',
    'powertransformersmall': 'transformer_small',
    'powertransformer': 'transformer',
    'solidvent': 'conveyer_dropper',
    'electrolyzer': 'electrolyzer',
    'gasventhighpressure': 'ventgas_powered',
    'compost': 'compost',
    'petroleumgenerator': 'generatorpetrol',
    'highenergyparticlespawner': 'radiation_collector',
    'highenergyparticleredirector': 'orb_transporter',
    'batterymedium': 'batterymed',
    'liquidpumpingstation': 'waterpump',
    'hydrogengenerator': 'generatormerc',
    'liquidminipump': 'miniwaterpump',
    'liquidheater': 'boiler',
    'bottleemptier': 'liquidator',
    'microbemusher': 'microbemusher',
    'washsink': 'wash_sink',
    'flushtoilet': 'toiletflush',
    'shower': 'shower',
    'gaslimitvalve': 'limit_valve_gas',
    'manualgenerator': 'generatormanual',
    'generator': 'generatorphos',
    'cookingstation': 'cookstation',
    'geneshuffler': 'geneshuffler',
    'rockcrusher': 'rockrefinery',
    'ethanoldistillery': 'ethanoldistillery',
    'waterpurifier': 'waterpurifier',
    'co2scrubber': 'co2scrubber',
    'gourmetcookingstation': 'cookstation_gourmet',
    'craftingtable': 'craftingstation',
    'gasminipump': 'minigaspump',
    'solarpanel': 'solar_panel',
    'rocketinteriorpowerplug': 'rocket_floor_plug',
    'handsanitizer': 'handsanitizer',
    'rocketcontrolstation': 'rocket_control_station',
    'gasfilter': 'filter_gas',
    'solidlimitvalve': 'limit_valve_solid',
    'powercontrolstation': 'electricianworkdesk',
    'gravitascontainer': 'gravitas_container',
    'morbrovermaker': 'gravitas_morb_tank',
    'gravitasbathroomstall': 'gravitas_toilet',
    'battery': 'batterysm',
    'massiveheatsink': 'massiveheatsink',
    'temporaltearopener': 'temporal_tear_opener',
    'researchcenter': 'research_center',
    'advancedresearchcenter': 'research_center2',
    'suitfabricator': 'suit_maker',
    'shearingstation': 'shearing_station',
    'phonobox': 'jukebot',
    'eggincubator': 'incubator',
    'oilrefinery': 'oilrefinery',
    'polymerizer': 'plasticrefinery',
    'metalrefinery': 'metalrefinery',
    'kiln': 'kiln',
    'verticalwindtunnel': 'wind_tunnel',
    'glassforge': 'glassrefinery',
    'bottleemptierconduitgas': 'bottle_emptier_gas_conduit',
    'dlc1cosmicresearchcenter': 'research_space',
    'apothecary': 'apothecary',
    'liquidlimitvalve': 'limit_valve_liquid',
    'diamondpress': 'diamond_press',
    'orbitalresearchcenter': 'orbital_research_station',
    'oxyliterefinery': 'oxylite_refinery',
    'chemicalrefinery': 'chemistry_lab',
    'supermaterialrefinery': 'supermaterial_refinery',
    'geotuner': 'geotuner',
    'railgunpayloadopener': 'railgun_emptier',
    'landingbeacon': 'landing_beacon',
    'railgun': 'rail_gun',
}
LOOPS = {tag: (file, 'idle_loop') for tag, file in CREATURES.items()}
LOOPS.update({tag: (file, 'idle_full') for tag, file in CROPS.items()})
LOOPS.update({tag: (file, 'working_loop') for tag, file in MACHINES.items()})
LOOPS.update({
    'minion': ('anim_idles_default', 'idle_default'),
    'bionicminion': ('anim_idles_default', 'idle_default'),
    'coldbreather': ('coldbreather', 'idle'), 'evilflower': ('potted_evilflower', 'idle'),
    'megabraintank': ('gravitas_megabrain', 'idle'), 'warpportal': ('warp_portal_sender', 'idle'),
    'suitlocker': ('changingarea', 'charging_loop'), 'telephone': ('telephone', 'on_loop'),
    'arcademachine': ('arcade_cabinet', 'working_loop_one_p'),
    'hijackedheadquarters': ('hijacked_hq', 'intercept_loop'),
    'hijackedheadquarters:ready': ('hijacked_hq', 'print_ready_loop'),
    'warpconduitreceiver': ('warp_conduit_receiver', 'working_loop'),
    'divergentworm': ('worm_head', 'idle_loop'),
    'modularlaunchpadportsolid': ('conduit_port_solid_loader', 'loading_loop'),
    'modularlaunchpadportsolidunloader': ('conduit_port_solid_unloader', 'unloading_loop'),
    'gravitascreaturemanipulator': ('gravitas_critter_manipulator', 'idle'),
    'spacetree:harvest_ready': ('syrup_tree', 'harvest_ready'),
    **{f'spacetree:harvest_ready_branch_{s}': ('syrup_tree', f'harvest_ready_branch_{s}') for s in 'bcdef'},
})
EDGE = 4096


def frames(root, file, bank):
    record = struct.Struct('<4i11f')
    with (root / f'TextAsset/{file}_anim.bytes').open('rb') as f:
        magic, version, _, _, count = read(f, '4s4i')
        assert magic == b'ANIM' and version == 5
        for _ in range(count):
            name = string(f)
            _, rate, length = read(f, 'ifi')
            samples = min(length, 40, math.ceil(length * 15 / rate)) if name == bank else 0
            picks = {i * length // samples for i in range(samples)}
            clip = []
            for i in range(length):
                n = read(f, '4fi')[-1] * record.size
                if i in picks:
                    clip.append(list(record.iter_unpack(f.read(n))))
                else:
                    f.seek(n, 1)
            if clip:
                return rate * samples / length, clip
    raise ValueError((file, bank))


def sheet(root, body):
    with (root / f'TextAsset/{body}_build.bytes').open('rb') as f:
        lookup = build_frames(f)
        names = {}
        for _ in range(read(f, 'i')[0]):
            key = read(f, 'i')[0]
            names[key] = string(f)
    image = Image.open(root / f'Texture2D/{body}_0.png').convert('RGBA')
    return {key: (body, names.get(key[0], ''), image, sprite) for key, sprite in lookup.items()}


def add_part(parts, entry, symbol, index):
    body, name, image, sprite = entry
    key = (body, symbol, index)
    if key not in parts:
        x, y, w, h, u, v, s, t = sprite
        part = image.crop((round(u*image.width), round(v*image.height), round(s*image.width), round(t*image.height)))
        if not part.getbbox():
            return None
        part.thumbnail((max(4, round(abs(w)*.325)), max(4, round(abs(h)*.325))), Image.Resampling.LANCZOS)
        parts[key] = len(parts), part, [x-w/2, y-h/2, w, h]
    return parts[key][0]


def extract(root, file, bank, parts, slots):
    if file == 'anim_idles_default':
        lookup = {}
        for body in ('body_comp_default', 'top_standard_yellow', 'gloves_basic_gold',
                     'pants_basic_black', 'shoes_basic_black'):
            lookup.update(sheet(root, body))
    elif file == 'worm_head':
        lookup = sheet(root, 'worm_build')
    else:
        body = file + '_build' if (root / f'TextAsset/{file}_build_build.bytes').exists() else file
        lookup = sheet(root, body)
    fps, clip = frames(root, file, bank)
    if file == 'worm_head':
        # SegmentedCreature uses five trailing segments, 0.2 cells apart.
        # Idle previews have no navigation trail. Lay them behind the head.
        for segment in range(1, 6):
            _, trail = frames(root, 'worm_tail' if segment == 5 else 'worm_torso', bank)
            for i, frame in enumerate(clip):
                for element in trail[(i-segment) % len(trail)]:
                    part = list(element)
                    part[12] -= segment * 40
                    part[13] -= 80
                    frame.append(part)
    result = []
    for frame in clip:
        layers = []
        for symbol, index, _, _, alpha, _, _, _, *matrix in frame:
            entry = lookup.get((symbol, index))
            if not entry or alpha <= 0 or entry[1] in ('tag', 'necklace', 'skirt', 'segmenttracker'):
                continue
            name = entry[1]
            face = name in ('snapto_eyes', 'snapto_headshape', 'snapto_mouth', 'snapto_hair')
            if name.startswith('snapto_') and not (file == 'anim_idles_default' and face):
                continue
            part = add_part(parts, entry, symbol, index)
            if part is None:
                continue
            if face:
                slots[part] = name[7:]
            layers.append([part, round(alpha, 3), *[round(v, 4) for v in matrix[:6]]])
        result.append(layers)
    if not all(result) or all(row == result[0] for row in result):
        raise ValueError(f'{file}/{bank}: empty or static')
    return {'fps': fps, 'frames': result}


def main(root):
    parts, banks, catalog, slots, swaps = {}, {}, {}, {}, {}
    for tag, (file, bank) in LOOPS.items():
        key = file + '/' + bank
        if key not in banks:
            banks[key] = extract(root, file, bank, parts, slots)
        catalog[tag] = key
    for body in ('head_swap', 'hair_swap'):
        for (symbol, index), entry in sheet(root, body).items():
            name = entry[1]
            if index == 0 and name.split('_')[0] in ('eyes', 'headshape', 'mouth', 'hair'):
                part = add_part(parts, entry, symbol, index)
                if part is not None:
                    swaps[name] = part
    atlas = Image.new('RGBA', (EDGE, EDGE))
    boxes = [None] * len(parts)
    x = y = height = 0
    for i, image, rect in sorted(parts.values(), key=lambda item: -item[1].height):
        if x + image.width > EDGE:
            x, y, height = 0, y + height, 0
        if y + image.height > EDGE:
            raise ValueError('Animation atlas overflow')
        atlas.paste(image, (x, y))
        boxes[i] = {'source': [x, y, image.width, image.height], 'rect': [round(v, 3) for v in rect]}
        x += image.width + 2
        height = max(height, image.height + 2)
    dest = HERE / 'public/terrain'
    atlas.crop((0, 0, EDGE, y + height)).save(dest / 'loops.webp', lossless=True, quality=85)
    data = json.dumps({'boxes': boxes, 'banks': banks, 'slots': slots, 'swaps': swaps}, separators=(',', ':')).encode()
    (dest / 'loops.bin').write_bytes(gzip.compress(data, mtime=0))
    (HERE / 'src/terrainLoops.json').write_text(json.dumps(catalog, indent=2, sort_keys=True)+'\n', encoding='utf8')
    print(len(catalog), 'keys,', len(banks), 'loops,', len(parts), 'parts, height', y+height)


if __name__ == '__main__':
    main(Path(sys.argv[1]) / 'Assets')
