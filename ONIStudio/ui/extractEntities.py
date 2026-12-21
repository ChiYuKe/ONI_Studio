"""Bake the entity sprite sheet for prefabs the legacy objects.webp atlas misses.

Usage (from the repository root):
    py -X utf8 ONIStudio/ui/extractEntities.py E:\\Unity\\NOI1018\\ExportedProject [--check] [--tags a,b] [--sheet x.png]

Layout convention, following the KAnim data and the game's own placement code:
  * one cell = 200 KAnim units, so UNIT px per unit at PIXELS px per cell
  * the animation origin is the saved point: bottom-centre of the origin cell for
    placed entities (BuildingDef.CellToPosCBC), the cell centre for loose items
  * EntityTemplates.ConfigPlacedEntity shifts even-width art by +0.5 cell
Writes public/terrain/entities.webp and entities.json as
    tag -> [u, v, w, h, x, y, sx, sy]
where (u,v,w,h) is the atlas rect in pixels and (x,y,sx,sy) the sprite box in cells
relative to the saved point (x right, y down), matching index.json's format.
"""
import argparse
import json
import struct
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
PIXELS = 96                      # bake resolution, px per cell
UNIT = PIXELS / 200              # px per KAnim unit
ATLAS = 4096

# Loose ores: EntityTemplates.CreateOreEntity plays "idle1" and binds the element's
# own substance anim, so the mapping comes from Assets/Resources/SubstanceHookup.asset
# rather than from a naming convention (wood log -> wood, lime -> limestone, ...).
# The artwork is already element coloured; the game applies no tint in normal view.
ORES = {
    'solidmercury': 'mercury_refined', 'tallow': 'tallow', 'crushedice': 'crushed_ice',
    'solidpetroleum': 'wolframite', 'sucrose': 'sucrose', 'rust': 'iron_oxide',
    'maficrock': 'igneous_rock', 'cobalt': 'cobalt_refined', 'mud': 'sludge',
    'gold': 'gold_refined', 'solidcrudeoil': 'frozen_crude_oil', 'cobaltite': 'cobalt_ore',
    'wolframite': 'wolframite', 'solidoxygen': 'solid_oxygen', 'ceramic': 'ceramic',
    'phosphorus': 'phosphorus', 'aluminumore': 'aluminum_ore', 'tungsten': 'tungsten_refined',
    'fullerene': 'fullerene', 'sugarwater': 'liquid_syrup', 'oxygen': 'gas_tank',
    'carbondioxide': 'gas_tank', 'nuclearwaste': 'nuclear_waste_barrel',
    **dict.fromkeys(('ethanol', 'mercury', 'saltwater', 'brine', 'supercoolant', 'naphtha'), 'liquid_tank'),
    'toxicsand': 'toxic_sand', 'solidcarbondioxide': 'solid_carbon_dioxide',
    'woodlog': 'wood', 'sand': 'sand', 'regolith': 'sand', 'dirt': 'dirt',
    'toxicmud': 'polluted_sludge', 'katairite': 'katairite', 'ice': 'ice',
    'lime': 'limestone', 'slimemold': 'slime_mold', 'solidchlorine': 'solid_chlorine',
    'solidnuclearwaste': 'radium', 'uraniumore': 'radium', 'phosphorite': 'phosphorite',
    'zincore': 'zincore', 'polypropylene': 'polypropylene', 'igneousrock': 'igneous_rock',
    'palmwood': 'palmwood', 'graphite': 'graphite', 'dirtyice': 'dirty_ice',
    'granite': 'granite', 'carbon': 'carbon', 'bleachstone': 'bleach_stone', 'algae': 'algae',
    # The remaining elements from SubstanceHookup that can be dropped as chunks
    # in the player saves. GeneratedOre.CreateLiquidOreEntity uses the same
    # idle1 ore template; liquids use their bottle/container substance artwork.
    'salt': 'salt', 'siltstone': 'siltstone', 'sandstone': 'sand_stone',
    'dirtywater': 'liquid_tank', 'crudeoil': 'liquid_jerrycan', 'water': 'liquid_tank',
    'sulfur': 'sulfur', 'cuprite': 'cuprite', 'copper': 'copper_refined',
    'oxyrock': 'oxyrock', 'coquina': 'coquina', 'corallium': 'corallium',
    'ironore': 'hematite', 'clay': 'clay', 'obsidian': 'obsidian',
    'fertilizer': 'fertilizer', 'snow': 'snow', 'refinedcarbon': 'carbon',
    'sedimentaryrock': 'sedimentary_rock', 'lead': 'lead', 'diamond': 'diamond',
    'brineice': 'frozen_brine', 'iron': 'iron_refined', 'steel': 'steel',
    'glass': 'glass', 'aluminum': 'aluminum', 'goldamalgam': 'gold_amalgam',
    'cinnabar': 'cinnabar', 'zinc': 'zinc', 'pearl': 'pearl', 'fossil': 'fossil',
}
# Seeds bake the flat "object" bank; every plant has its own seed sheet.
SEEDS = {
    'hardskinberryplantseed': 'seed_ice_berry', 'bluegrassseed': 'seed_bluegrass',
    'spacetreeseed': 'seed_syrup_tree', 'carrotplantseed': 'seed_purpleroot', 'iceflowerseed': 'seed_ice_flower',
    'coldwheatseed': 'seed_coldwheat', 'sealettuceseed': 'seed_sealettuce',
    'basicfabricmaterialplantseed': 'seed_swampreed', 'basicsingleharvestplantseed': 'seed_meallice',
    'wormplantseed': 'seed_wormwood', 'toeplantseed': 'seed_potted_toes',
    'swampharvestplantseed': 'seed_swampcrop', 'saltysticksplantseed': 'seed_salty_sticks',
    'cactusplantseed': 'seed_potted_cactus', 'foresttreeseed': 'seed_tree',
    'planktoncoralseed': 'seed_parrotfish_coral', 'cylindricaseed': 'seed_potted_cylindricafan',
    'swamplilyseed': 'seed_swamplily', 'leafyplantseed': 'seed_potted_leafy',
    'urchinplantseed': 'seed_urchin_plant', 'tubewormseed': 'seed_tube_worm',
    'spicevineseed': 'seed_spicenut', 'watercupsseed': 'seed_watercups',
    'beanplantseed': 'seed_beanplant', 'bulbplantseed': 'seed_potted_bulb',
    'coldbreatherseed': 'seed_coldbreather', 'dewpalmseed': 'seed_rubbertree',
    'filamentplantseed': 'seed_potted_petta_pouf',
    'evilflowerseed': 'seed_potted_evilflower', 'saltplantseed': 'seed_saltplant',
    'mushroomseed': 'seed_fungusplant', 'prickleflowerseed': 'seed_bristleblossom',
    'oxyfernseed': 'seed_oxyfern', 'pricklegrassseed': 'seed_bristlebriar',
    'crittertrapplantseed': 'seed_critter_trap', 'bulbloomseed': 'seed_bulbloom',
    'oxycoralseed': 'seed_thalassaire_coral', 'gasgrassseed': 'seed_gassygrass',
    'winecupsseed': 'seed_potted_cups',
}
# Eggs share one sheet per species (EggConfig.CreateEgg plays "idle").
EGGS = {
    'icebellyegg': 'egg_icebelly', 'wooddeeregg': 'egg_ice_floof',
    'moleegg': 'egg_driller', 'moledelicacyegg': 'egg_driller', 'crabegg': 'egg_pincher',
    'squidegg': 'egg_squid', 'oilfloateregg': 'egg_oilfloater',
    'oilfloaterhightempegg': 'egg_oilfloater', 'oilfloaterdecoregg': 'egg_oilfloater',
    'seaturtleegg': 'egg_turtle', 'pufferfishegg': 'egg_blowfish',
    'parrotfishegg': 'egg_bioluminescent', 'pacuegg': 'egg_pacu', 'lightbugegg': 'egg_lightbug',
    'squirrelegg': 'egg_squirrel', 'seahorseegg': 'egg_seahorse', 'snailironegg': 'egg_snail',
    'puftalphaegg': 'egg_puft', 'divergentbeetleegg': 'egg_critter',
    'staterpillaregg': 'egg_caterpillar', 'puftegg': 'egg_puft',
    'pacutropicalegg': 'egg_pacu', 'pacucleaneregg': 'egg_pacu',
    'dreckoegg': 'egg_drecko', 'snailegg': 'egg_snail',
    'divergentwormegg': 'egg_worm', 'puftbleachstoneegg': 'egg_puft',
    'crabfreshwateregg': 'egg_pincher', 'lightbugorangeegg': 'egg_lightbug',
}
# Loose food and material chunks use the "object" bank.
FOOD = {
    'nori': 'nori', 'basicfabric': 'swampreedwool', 'wormbasicfruit': 'wormwood_basic_fruit',
    'saltysticksfood': 'saltysticksfood', 'basicplantfood': 'meallicegrain', 'rotpile': 'rotfood',
    'spicenut': 'spicenut', 'swampfruit': 'swampcrop_fruit',
    'pricklefruit': 'bristleberry', 'swampforageplant': 'swamptuber_vegetable',
    'wormsuperfruit': 'wormwood_super_fruits', 'mushroom': 'funguscap',
}
# Other loose pickupables whose initial bank differs from the dictionaries above.
ITEMS = {
    'rubberboots': ('rubber_boots_item', 'object', {}),
    'lubricationstick': ('lubricant_applicator', 'idle1', {}),
    'rubbergasket': ('rubber_gasket', 'object', {}),
    'disposableelectrobank_rawmetal': ('electrobank_popcan', 'object', {}),
}
# Baby bee uses its larva body directly; it is a creature, not an egg.
CREATURES = {
    'beebaby': ('baby_blarva', 'idle_loop', {}),
}
# Placed prefabs that only exist as a KAnim.
PLACED = {
    # Geysers keep one fixed kanim each (GeyserGenericConfig pairs id and anim literally).
    'geysergeneric_hot_po2': ('geyser_gas_po2_hot', 'inactive', {'dx': 0.5}),
    'geysergeneric_murky_brine': ('geyser_liquid_murkybrine', 'inactive', {'dx': 0.5}),
    'propgravitasfirstaidkit': ('gravitas_first_aid_kit', 'off', {}),
    'propfacilitydisplay2': ('gravitas_display2', 'off', {'dx': 0.5}),
    'propdrysuithanger': ('unlock_clothing_aquatic', 'on', {}),
    # Plants the atlas never included.
    'wormplant': ('wormwood', 'basic_idle_full', {}),
    'saptree': ('gravitas_sap_tree', 'idle', {}),
    'dewpalm': ('rubber_tree', 'idle_full', {}),
    'crittertrapplant': ('venus_critter_trap', 'harvestable_loop', {}),
    'urchin': ('urchin_pod', 'object', {}),
    # Dig sites, mouldings and the wild muckroot plant.
    'fossilrock': ('fossil_rock', 'object', {}),
    'fossilresin': ('fossil_resin', 'object', {}),
    'fossilice': ('fossil_ice', 'object', {}),
    'crownmoulding': ('crown_moulding', 'S_U', {}),
    'cornermoulding': ('corner_tile', 'corner', {}),
    'basicforageplantplanted': ('muckroot', 'idle', {}),
    # Logic buildings are plain animated objects, not connection tiles.
    'logicgateand': ('logic_and', 'off', {'dx': 0.5}),
    'logicgatenot': ('logic_not', 'off', {'dx': 0.5}),
    'logicwirebridge': ('logic_bridge', 'off', {}),
    # Wire and conduit bridges are ordinary animated buildings with their own
    # connection ports; the network cells pick their mask from the save.
    'wirebridge': ('utilityelectricbridge', 'off', {}),
    'wirebridgehighwattage': ('heavywatttile', 'off', {}),
    'wirerefinedbridge': ('utilityelectricbridgeconductive', 'off', {}),
    'wirerefinedbridgehighwattage': ('heavywatttile_conductive', 'off', {}),
    'wirerubberbridge': ('utilityelectricbridgerubber', 'off', {}),
    'gasconduitbridge': ('utilitygasbridge', 'off', {}),
    'liquidconduitbridge': ('utilityliquidbridge', 'off', {}),
    'solidconduitbridge': ('utilities_conveyorbridge', 'off', {}),
    'solidconduitinbox': ('conveyorin', 'off', {}),
    # The basic battery is the small 1x2 sheet, not the medium one.
    'battery': ('batterysm', 'off', {}),
    'batterymedium': ('batterymed', 'off', {'dx': 0.5}),
    'batterysmart': ('smartbattery', 'off', {'dx': 0.5}),
    'rocketcontrolstation': ('rocket_control_station', 'off', {'dx': 0.5}),
    'clustercraftinteriordoor': ('rocket_hatch_door', 'closed', {}),
    'superwormplant': ('wormwood', 'super_idle_full', {}),
    # BuildingLoader.CreateBuildingUnderConstruction uses the finished building's
    # kanim and the "place" bank. Wire is a connection tile, so use its isolated
    # construction bank until mask-aware construction sites are supported.
    'tileunderconstruction': ('floor_basic', 'place', {}),
    'ladderunderconstruction': ('ladder', 'place', {}),
    'wireunderconstruction': ('utilities_electric', 'None_place', {}),
    'batteryunderconstruction': ('batterysm', 'place', {}),
    'manualgeneratorunderconstruction': ('generatormanual', 'place', {'dx': 0.5}),
    'researchcenterunderconstruction': ('research_center', 'place', {'dx': 0.5}),
    'liquidpumpingstationunderconstruction': ('waterpump', 'place', {'dx': 0.5}),
}
# Utility networks: one whole-cell anim per 4-bit connection mask.
# UtilityConnections uses Left=1 Right=2 Up=4 Down=8 and the anim name is the
# subset in L,R,U,D order ("None" for an isolated cell).
NETWORKS = {
    'wire': 'utilities_electric',
    'wirerefined': 'utilities_electric_conduct',
    'highwattagewire': 'utilities_electric_insulated',
    'wirerefinedhighwattage': 'utilities_electric_conduct_hiwatt',
    'wirerubber': 'utilities_electric_rubber',
    'logicwire': 'logic_wires',
    'logicribbon': 'logic_ribbon',
    'gasconduit': 'utilities_gas',
    'gasconduitradiant': 'utilities_gas_radiant',
    'insulatedgasconduit': 'utilities_gas_insulated',
    'liquidconduit': 'utilities_liquid',
    'liquidconduitradiant': 'utilities_liquid_radiant',
    'insulatedliquidconduit': 'utilities_liquid_insulated',
    'solidconduit': 'utilities_conveyor',
    'traveltube': 'travel_tube',
}
MASK_NAMES = [''.join(name for bit, name in ((1, 'L'), (2, 'R'), (4, 'U'), (8, 'D')) if mask & bit) or 'None'
              for mask in range(16)]
# KAnimHashedString("outline"): the selection-highlight layer inside the refined
# wire animations. Wire.OnSpawn and LogicWire.OnSpawn hide it, so bake without it.
OUTLINE = -1694273502

# tag: (kanim, pose, extras)
#   pose   animation bank to bake
#   frame  animation frame index (default 0)
#   dx     extra x offset in cells
ENTRIES = {tag: (kanim, 'idle1', {}) for tag, kanim in ORES.items()}
ENTRIES.update({tag: (kanim, 'object', {}) for tag, kanim in SEEDS.items()})
ENTRIES.update({tag: (kanim, 'idle', {}) for tag, kanim in EGGS.items()})
ENTRIES.update({tag: (kanim, 'object', {}) for tag, kanim in FOOD.items()})
ENTRIES.update(PLACED)
ENTRIES.update(ITEMS)
ENTRIES.update(CREATURES)
ENTRIES.update({
    'hardskinberry': ('iceBerry', 'object', {}),
    'carrot': ('purplerootVegetable', 'object', {}),
    'berrypie': ('wormwood_berry_pie', 'object', {}),
    'cookedpikeapple': ('iceberry_cooked', 'object', {}),
    'pinkrock': ('pinkrock', 'idle', {}),
    'pinkrockcarved': ('pinkrock_decor', 'idle', {}),
    'icebellypoop': ('bammoth_poop', 'idle3', {}),
    'icecavesforageplantplanted': ('frozenberries', 'idle', {}),
    'plasticgasket': ('gasket', 'object', {}),
    'atmo_suit': ('suit_oxygen', 'object', {}),
    'oxygen_mask': ('oxygen_mask', 'object', {}),
    'railgunpayload': ('railgun_capsule', 'landed', {}),
    'scoutrover': ('scout_bot', 'idle_loop', {}),
    'thermalblockunderconstruction': ('thermalblock', 'place', {}),
    'steamturbine2': ('steamturbine2', 'off', {}),
    'liquidconduittemperaturesensor': ('liquid_temperature_sensor', 'off', {}),
    'logicgatebuffer': ('logic_buffer', 'off', {'dx': 0.5}),
    'logicgatefilter': ('logic_filter', 'off', {'dx': 0.5}),
    'ladderbed': ('ladder_bed', 'off', {'dx': 0.5}),
    'modularlaunchpadportsolid': ('conduit_port_solid_loader', 'idle', {'dx': 0.5}),
    'modularlaunchpadportsolidunloader': ('conduit_port_solid_unloader', 'idle', {'dx': 0.5}),
    'propcerespostera': ('poster_ceres_a', 'art_a', {}),
    'propceresposterb': ('poster_ceres_b', 'art_b', {}),
    'keepsake_hijackheadquarters': ('keepsake_hijacked_hq', 'idle', {}),
    'geothermalvententity:blocked': ('gravitas_geospout', 'pooped', {'connected': False}),
    'geothermalvententity:open': ('gravitas_geospout', 'on', {'connected': False}),
    'geothermalvententity:connected': ('gravitas_geospout', 'on', {'connected': True}),
})
# SpaceTreeBranchConfig uses five banks, all relative to the trunk origin.
for bank in ('grown', 'harvest_ready', 'wilt3'):
    ENTRIES['spacetree:' + bank] = ('syrup_tree', bank, {})
for slot in 'bcdef':
    for bank in (f'branch_{slot}_idle', f'branch_{slot}_wilt', f'harvest_ready_branch_{slot}'):
        ENTRIES['spacetree:' + bank] = ('syrup_tree', bank, {})

# Utility cells are written as "<tag>#<mask>".
for tag, kanim in NETWORKS.items():
    for mask, pose in enumerate(MASK_NAMES):
        ENTRIES[f'{tag}#{mask}'] = (kanim, pose, {'hide': (OUTLINE,)})

# Ladders and fire poles draw a body plus separate cap_top/cap_bottom symbols.
# AnimTileable hides a cap when the neighbouring cell has the same prefab, so
# bake all four-neighbour variants and let the renderer select one by its mask.
CAP_TOP = 1852456520
CAP_BOTTOM = -1575385480
END_CAP_BUILDINGS = {
    'ladder': 'ladder',
    'ladderfast': 'ladder_plastic',
    'propladder': 'ladder_poi',
    'firepole': 'firepole',
}
for tag, kanim in END_CAP_BUILDINGS.items():
    for mask in range(16):
        hide = tuple(symbol for bit, symbol in ((4, CAP_TOP), (8, CAP_BOTTOM)) if mask & bit)
        ENTRIES[f'{tag}#{mask}'] = (kanim, 'off', {'hide': hide})

# Existing atlas rows used to verify the placement convention. These are not baked.
CHECK = {
    'geysergeneric_gas_steam': ('geyser_gas_steam', 'inactive', {'dx': 0.5}),
    'geysergeneric_molten_iron': ('geyser_molten_iron', 'inactive', {'dx': 0.5}),
    'ladder': ('ladder', 'off', {}),
    'outhouse': ('outhouse', 'on', {'dx': 0.5}),
    'floorlamp': ('floorlamp', 'off', {}),
    'headquarters': ('hqbase', 'idle', {}),
}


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


def poses(root, kanim):
    """Every bank name in a KAnim, in file order."""
    element = struct.Struct('<4i11f')
    with (root / f'TextAsset/{kanim}_anim.bytes').open('rb') as f:
        magic, version, _, _, banks = read(f, '4s4i')
        if magic != b'ANIM' or version != 5:
            raise ValueError('Expected a version 5 KAnim animation')
        names = []
        for _ in range(banks):
            names.append(string(f))
            _, _, frames = read(f, 'ifi')
            for _ in range(frames):
                *_, count = read(f, '4fi')
                f.seek(count * element.size, 1)
    return list(dict.fromkeys(names))


def read_pose(stream, pose, frame=0):
    magic, version, _, _, banks = read(stream, '4s4i')
    if magic != b'ANIM' or version != 5:
        raise ValueError('Expected a version 5 KAnim animation')
    element = struct.Struct('<4i11f')
    for _ in range(banks):
        name = string(stream)
        _, _, frames = read(stream, 'ifi')
        chosen = None
        for index in range(frames):
            *_, count = read(stream, '4fi')
            if name == pose and index == frame:
                chosen = list(element.iter_unpack(stream.read(element.size * count)))
                continue
            stream.seek(count * element.size, 1)
        if chosen is not None:
            return chosen
    raise ValueError(f'Missing {pose} pose')


def render(root, kanim, pose, frame, hide=(), connected=None):
    """Return the cropped artwork and its top-left offset in cells from the anim origin."""
    with (root / f'TextAsset/{kanim}_anim.bytes').open('rb') as f:
        elements = read_pose(f, pose, frame)
        if connected is not None:
            # GeothermalVent and ConnectionManager replace the two target
            # symbols with meter animations at their translated pivots.
            meters = {2132840007: ('meter', 0), 1798515517: ('meter_connected', int(connected))}
            parts = []
            for part in elements:
                if part[0] not in meters:
                    parts.append(part)
                    continue
                f.seek(0)
                for layer in read_pose(f, *meters[part[0]]):
                    parts.append((*layer[:12], layer[12] + part[12], layer[13] + part[13], layer[14]))
            elements = parts
    with (root / f'TextAsset/{kanim}_build.bytes').open('rb') as f:
        lookup = build_frames(f)
    atlas = Image.open(root / f'Texture2D/{kanim}_0.png').convert('RGBA')
    size = 1024 if kanim in ('gravitas_geospout', 'syrup_tree', 'steamturbine2', 'conduit_port_solid_loader', 'conduit_port_solid_unloader') else 512
    origin = (size // 2, size // 2 + 64)
    out = Image.new('RGBA', (size, size))
    drawn = 0
    for symbol, index, _, _, alpha, _, _, _, a, b, c, d, tx, ty, _ in reversed(elements):
        det = a * d - b * c
        if symbol in hide or alpha <= 0 or abs(det) < 1e-8 or (symbol, index) not in lookup:
            continue
        px, py, w, h, u, v, s, t = lookup[symbol, index]
        part = atlas.crop((int(u * atlas.width), int(v * atlas.height), int(s * atlas.width), int(t * atlas.height)))
        if alpha < 1:
            part.putalpha(part.getchannel('A').point(lambda value: round(value * alpha)))
        x = origin[0] + UNIT * (tx + a * (px - w / 2) + c * (py - h / 2))
        y = origin[1] + UNIT * (ty + b * (px - w / 2) + d * (py - h / 2))
        sx = part.width / (w * det * UNIT)
        sy = part.height / (h * det * UNIT)
        inverse = (d * sx, -c * sx, (c * y - d * x) * sx, -b * sy, a * sy, (b * x - a * y) * sy)
        out.alpha_composite(part.transform(out.size, Image.Transform.AFFINE, inverse, Image.Resampling.BICUBIC))
        drawn += 1
    if not drawn:
        raise ValueError(f'{kanim}: no sprites in {pose}')
    box = out.getbbox()
    if not box:
        raise ValueError(f'{kanim}: empty {pose}')
    left, top, right, bottom = box
    return out.crop(box), (left - origin[0]) / PIXELS, (top - origin[1]) / PIXELS


def tinted(image, colour):
    if not colour:
        return image
    rgb = [int(colour[i:i + 2], 16) for i in (1, 3, 5)]
    bands = list(image.split())
    for index, value in enumerate(rgb):
        bands[index] = bands[index].point(lambda channel: channel * value // 255)
    return Image.merge('RGBA', bands)


def bake(root, spec):
    kanim, pose, extra = spec
    image, x, y = render(root, kanim, pose, extra.get('frame', 0), extra.get('hide', ()), extra.get('connected'))
    image = tinted(image, extra.get('tint'))
    return image, [x + extra.get('dx', 0), y, image.width / PIXELS, image.height / PIXELS]


def vista_tiles(root):
    """Composite the four SpriteRenderer set pieces the way the game does."""
    from extractVistas import PIXELS as VISTA_PIXELS, TAGS as VISTA_TAGS, composite, guid_index
    guids = guid_index(root.parent)
    out = []
    for name, tag in VISTA_TAGS.items():
        image, left, top = composite(root, name, guids)
        out.append((tag, image, [left, -top, image.width / VISTA_PIXELS, image.height / VISTA_PIXELS]))
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('project', help='ExportedProject root (contains Assets)')
    parser.add_argument('--check', action='store_true', help='compare the convention against the existing atlas')
    parser.add_argument('--tags', default='', help='comma separated subset of ENTRIES')
    parser.add_argument('--sheet', default='', help='write a QA contact sheet to this path')
    args = parser.parse_args()
    root = Path(args.project) / 'Assets'

    if args.check:
        legacy = json.loads((HERE / 'public/terrain/index.json').read_text(encoding='utf8'))['objects']
        for tag, spec in CHECK.items():
            old = legacy.get(tag)
            kanim, pose, extra = spec
            if not old:
                print(f'{tag:26s} atlas none')
                continue
            rows = []
            for candidate in poses(root, kanim):
                try:
                    _, [x, y, sx, sy] = bake(root, (kanim, candidate, extra))
                except Exception:
                    continue
                score = abs(x - old[4]) + abs(y - old[5]) + abs(sx - old[6]) + abs(sy - old[7])
                rows.append((score, candidate, x, y, sx, sy))
            if not rows:
                print(f'{tag:26s} FAILED no pose')
                continue
            score, candidate, x, y, sx, sy = min(rows)
            print(f'{tag:26s} best={candidate:16s} err={score:.2f} mine x={x:+.2f} y={y:+.2f} {sx:.2f}x{sy:.2f}'
                  f' | atlas x={old[4]:+.2f} y={old[5]:+.2f} {old[6]:.2f}x{old[7]:.2f}')
        return

    wanted = [t for t in args.tags.split(',') if t] or list(ENTRIES)
    baked = []
    for tag in wanted:
        image, box = bake(root, ENTRIES[tag])
        baked.append((tag, image, box))
    # DigPlacer uses a foreground material, with the saved point at cell bottom.
    if not args.tags:
        icon = Image.open(root / 'Texture2D/digIcon.png').convert('RGBA')
        icon.thumbnail((PIXELS, PIXELS), Image.Resampling.LANCZOS)
        baked.append(('digplacer', icon, [-0.5, -1, 1, 1]))
    baked.extend(vista_tiles(root))

    # Keep tall buildings together so the sheet fits a 4096px texture.
    baked.sort(key=lambda item: item[1].height, reverse=True)
    slots, x, y, row_height = {}, 0, 0, 0
    for tag, image, box in baked:
        if x + image.width > ATLAS:
            x, y, row_height = 0, y + row_height, 0
        slots[tag] = (x, y, image.width, image.height, box)
        x += image.width + 2
        row_height = max(row_height, image.height + 2)
    height = y + row_height
    sheet = Image.new('RGBA', (ATLAS, height))
    for tag, image, box in baked:
        u, v, _, _, _ = slots[tag]
        sheet.paste(image, (u, v))

    dest = HERE / 'public/terrain'
    sheet.save(dest / 'entities.webp', lossless=True, quality=100)
    data = {tag: [u, v, w, h, round(box[0], 3), round(box[1], 3), round(box[2], 3), round(box[3], 3)]
            for tag, (u, v, w, h, box) in slots.items()}
    # Sheet bounds so tests and tooling can validate the rects without decoding the webp.
    data['__size'] = [ATLAS, height]
    (dest / 'entities.json').write_text(json.dumps(data, indent=1, sort_keys=True) + '\n', encoding='utf8')
    print(f'{len(data)} sprites -> {dest / "entities.webp"} ({ATLAS}x{height})')
    for tag in sorted(data):
        if tag == '__size':
            continue
        _, _, _, _, bx, by, bsx, bsy = data[tag]
        print(f'{tag:28s} x={bx:+.2f} y={by:+.2f} {bsx:.2f}x{bsy:.2f} cells')
    if args.sheet:
        columns, cell = 10, 132
        rows = (len(baked) + columns - 1) // columns
        grid = Image.new('RGBA', (columns * cell, rows * cell), (32, 32, 32, 255))
        for index, (tag, image, _) in enumerate(baked):
            scaled = image.copy()
            scaled.thumbnail((cell - 10, cell - 10), Image.Resampling.LANCZOS)
            grid.alpha_composite(scaled, (index % columns * cell + 5, index // columns * cell + 5))
        grid.save(args.sheet)
        print('sheet', args.sheet)


if __name__ == '__main__':
    main()
