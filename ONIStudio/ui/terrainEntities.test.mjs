import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {connectionMask, networkPoses} from './src/terrainNetworks.ts'
import {isLooseItem,spriteLayer} from './src/terrainLayers.ts'

const art = JSON.parse(fs.readFileSync(new URL('./public/terrain/entities.json', import.meta.url), 'utf8'))
const [sheetWidth, sheetHeight] = art.__size

test('Vista bounds follow the masks and the five-cell visualizer offset', () => {
  for (const tag of ['beachvista', 'kelpvista', 'reefvista', 'abyssvista']) {
    const [, , w, h, x, y, width, height] = art[tag]
    assert.ok(Math.abs(width * 48 - w) < .05 && Math.abs(height * 48 - h) < .05, tag)
    // Reef and kelp sprites have slightly off-centre pivots.
    assert.ok(Math.abs(x + width / 2) < .2 && Math.abs(y + height / 2 + 5) < .4, tag)
  }
  const [, , , , , , width, height] = art.beachvista
  // BeachVista's outline is 1351 x 772 px at 100 px/cell and scale 1.305.
  assert.ok(Math.abs(width - 13.51 * 1.305) < .02)
  assert.ok(Math.abs(height - 7.72 * 1.305) < .02)
})

test('utility networks name their cell animation in L, R, U, D order', () => {
  assert.equal(networkPoses.length, 16)
  assert.equal(networkPoses[0], 'None')
  // UtilityNetworkManager.GetVisualizerString appends one letter per connection.
  assert.deepEqual(networkPoses.slice(1, 7), ['L', 'R', 'LR', 'U', 'LU', 'RU'])
  assert.equal(networkPoses[7], 'LRU')
  assert.equal(networkPoses[11], 'LRD')
  assert.equal(networkPoses[12], 'UD')
  assert.equal(networkPoses[15], 'LRUD')
})

test('connection masks follow Left=1, Right=2, Up=4, Down=8 and ignore diagonals', () => {
  const width = 5
  const build = cells => {
    const set = new Set(cells.map(([x, y]) => y * width + x))
    return (x, y) => connectionMask(x, y, width, cell => set.has(cell))
  }
  assert.equal(build([])(2, 2), 0)
  assert.equal(build([[1, 2]])(2, 2), 1)
  assert.equal(build([[3, 2]])(2, 2), 2)
  assert.equal(build([[2, 1]])(2, 2), 4)
  assert.equal(build([[2, 3]])(2, 2), 8)
  // A cross draws LRUD, a corner only two sides, a straight run its two ends.
  assert.equal(build([[1, 2], [3, 2], [2, 1], [2, 3]])(2, 2), 15)
  assert.equal(build([[1, 2], [2, 3]])(2, 2), 9)
  assert.equal(build([[1, 2], [3, 2]])(2, 2), 3)
  // Diagonal neighbours are not connections in the game's graph.
  assert.equal(build([[1, 1], [3, 1], [1, 3], [3, 3]])(2, 2), 0)
})

test('every baked entity has an atlas rect that fits the sheet and a sane anchor', () => {
  const tags = Object.keys(art).filter(tag => tag !== '__size')
  assert.ok(tags.length > 200, `expected the full sheet, got ${tags.length}`)
  for (const tag of ['toxicsand', 'sand', 'nori', 'coldwheatseed', 'moleegg', 'geysergeneric_hot_po2',
    'geysergeneric_murky_brine', 'wormplant', 'saptree', 'dewpalm', 'crittertrapplant', 'urchin', 'battery',
    'rotpile', 'propgravitasfirstaidkit', 'fossilrock', 'crownmoulding', 'wire#0', 'wire#15', 'liquidconduit#3',
    'ladder#0', 'ladder#4', 'ladder#8', 'ladder#12', 'ladderfast#15', 'propladder#2', 'firepole#0', 'firepole#12',
    'highwattagewire#0', 'wirerefinedhighwattage#15', 'wirerubber#7', 'liquidconduitradiant#12', 'traveltube#3',
    'wirebridge', 'wirebridgehighwattage', 'wirerefinedbridge', 'wirerefinedbridgehighwattage', 'wirerubberbridge',
    'gasconduitbridge', 'liquidconduitbridge', 'solidconduitbridge',
    // Added after auditing the user's later colonies: loose elements/food,
    // seeds, eggs, a baby critter, missing machines/plants and blueprints.
    'salt', 'siltstone', 'sandstone', 'dirtywater', 'crudeoil', 'water', 'sulfur', 'cuprite', 'copper',
    'oxyrock', 'coquina', 'corallium', 'ironore', 'clay', 'obsidian', 'fertilizer', 'snow', 'refinedcarbon',
    'sedimentaryrock', 'lead', 'diamond', 'brineice', 'iron', 'steel', 'glass', 'aluminum', 'goldamalgam',
    'cinnabar', 'zinc', 'pearl', 'fossil', 'mushroom', 'spicenut', 'swampfruit', 'pricklefruit',
    'swampforageplant', 'wormsuperfruit', 'rubberboots', 'lubricationstick', 'rubbergasket',
    'disposableelectrobank_rawmetal', 'evilflowerseed', 'saltplantseed', 'mushroomseed', 'prickleflowerseed',
    'oxyfernseed', 'pricklegrassseed', 'crittertrapplantseed', 'bulbloomseed', 'oxycoralseed', 'gasgrassseed',
    'winecupsseed', 'staterpillaregg', 'puftegg', 'pacutropicalegg', 'pacucleaneregg', 'dreckoegg', 'snailegg',
    'divergentwormegg', 'puftbleachstoneegg', 'crabfreshwateregg', 'lightbugorangeegg', 'beebaby',
    'batterymedium', 'batterysmart', 'rocketcontrolstation', 'clustercraftinteriordoor', 'superwormplant',
    'tileunderconstruction', 'ladderunderconstruction', 'wireunderconstruction', 'batteryunderconstruction',
    'manualgeneratorunderconstruction', 'researchcenterunderconstruction', 'liquidpumpingstationunderconstruction']) {
    assert.ok(Array.isArray(art[tag]), `missing ${tag}`)
  }
  for (const tag of tags) {
    const [u, v, w, h, x, y, sx, sy] = art[tag]
    assert.ok(w > 0 && h > 0, `${tag} has an empty rect`)
    assert.ok(u >= 0 && v >= 0 && u + w <= sheetWidth && v + h <= sheetHeight, `${tag} rect sits outside the sheet`)
    // Anchors are cells relative to the saved point: artwork never drifts more
    // than a few cells away and never collapses to a zero size.
    assert.ok(sx > 0 && sy > 0, `${tag} has a zero size`)
    // Vista masks extend above the saved base point.
    const limit = tag.endsWith('vista') ? 40 : 6
    assert.ok(Math.abs(x) < limit && Math.abs(y) < limit, `${tag} anchor (${x}, ${y}) is implausible`)
    assert.equal(tag, tag.toLowerCase(), `${tag} must be a lowercase prefab id`)
    const mask = tag.split('#')[1]
    if (mask !== undefined) assert.ok(Number(mask) >= 0 && Number(mask) < 16, `${tag} has an invalid mask`)
  }
})

test('utility networks draw behind machines while ore, debris and eggs stay in front', () => {
  const rank = tag => spriteLayer({tag})
  for (const tag of ['wire', 'wirerefined', 'highwattagewire', 'wirerefinedhighwattage', 'wirerubber',
    'logicwire', 'logicribbon', 'gasconduit', 'liquidconduitradiant', 'insulatedliquidconduit', 'solidconduit',
    'wirebridge', 'gasconduitbridge', 'liquidconduitbridge', 'solidconduitbridge']) {
    assert.ok(rank(tag) < rank('generator'), `${tag} must draw under a machine`)
    assert.ok(rank(tag) > rank('propgravitaswall'), `${tag} must draw above a backwall`)
  }
  for (const tag of ['toxicsand', 'sand', 'nori', 'coldwheatseed', 'moleegg', 'urchin']) {
    assert.ok(rank(tag) > rank('generator'), `${tag} must draw in front of a machine`)
  }
  for (const tag of ['salt', 'siltstone', 'dirtywater', 'cuprite', 'mushroom', 'spicenut', 'swampfruit',
    'pricklefruit', 'wormsuperfruit', 'fossil', 'rubbergasket', 'lubricationstick',
    'disposableelectrobank_rawmetal', 'spicevineseed', 'staterpillaregg']) {
    assert.ok(rank(tag) > rank('generator'), `${tag} must draw in front of a machine`)
    assert.equal(isLooseItem(tag), true, `${tag} loose-item classification`)
  }
  assert.equal(isLooseItem('beebaby'), false)
  assert.equal(isLooseItem('superwormplant'), false)
  for (const tag of ['swampforageplant', 'rubberboots']) {
    assert.equal(isLooseItem(tag), true)
    assert.ok(rank(tag) < rank('generator'))
  }
  assert.ok(rank('superwormplant') < rank('generator'))
  // Geysers and the rebaked plants are back-layer placements in the game.
  assert.ok(rank('geysergeneric_hot_po2') < rank('generator'))
  assert.ok(rank('wormplant') < rank('generator'))
})

test('Vista layers keep stationary masks and borders around moving scenery', () => {
  const groups = JSON.parse(fs.readFileSync(new URL('./public/terrain/vistas.json', import.meta.url), 'utf8'))
  assert.deepEqual(Object.keys(groups).sort(), Object.keys(art).filter(tag => tag.endsWith('vista')).sort())
  let slots = 0
  for (const [tag, layers] of Object.entries(groups)) {
    slots += 1 + 4 * layers.length
    for (const layer of [layers[0], layers.at(-1)]) {
      assert.ok(layer.motion.every(n => n === 0), tag)
    }
    const speeds = new Set()
    for (const {rect, box, uv, motion} of layers) {
      for (const v of [rect, box, uv, motion]) assert.ok(v.length === 4 && v.every(Number.isFinite), tag)
      assert.ok(rect[2] > 0 && rect[3] > 0 && box[2] > 0 && box[3] > 0, tag)
      assert.ok(motion[0] > -1 && motion[1] > -1, tag)
      if (motion[0]) speeds.add(motion[0])
    }
    assert.ok(speeds.size >= 2, tag)
  }
  assert.ok(slots <= 128)
  const far = groups.beachvista[1]
  assert.ok(far.motion[2] < 0 && far.motion[3] < 0)
  assert.deepEqual(far.uv.slice(0, 2), [.1, .1])
})

test('cold worlds resolve mercury, waste, machinery, loose items and syrup branches',()=>{
  const palette=JSON.parse(fs.readFileSync(new URL('./src/oniPalette.json',import.meta.url),'utf8'))
  const icons=JSON.parse(fs.readFileSync(new URL('./src/oniIcons.json',import.meta.url),'utf8'))
  for(const [hash,phase] of [[1732126099,'liquid'],[-232430636,'liquid'],[-497625153,'solid']]){
    assert.ok(fs.existsSync(new URL('./public/element-icons/'+icons[hash]+'.webp',import.meta.url)))
    assert.deepEqual(palette.filter(row=>row[2]===hash).map(row=>row[3]),[phase])
  }
  for(const tag of ['solidmercury','spacetreeseed','tallow','icebellyegg','hardskinberry','crushedice']){
    assert.ok(art[tag] && isLooseItem(tag),tag)
  }
  for(const tag of ['steamturbine2','logicgatebuffer','logicgatefilter','thermalblockunderconstruction',
    'liquidconduittemperaturesensor','geothermalvententity:blocked','geothermalvententity:open',
    'geothermalvententity:connected','digplacer'])assert.ok(art[tag],tag)
  for(const slot of 'bcdef'){
    for(const bank of ['branch_'+slot+'_idle','branch_'+slot+'_wilt','harvest_ready_branch_'+slot])
      assert.ok(art['spacetree:'+bank],bank)
  }
  assert.ok(spriteLayer({tag:'digplacer'})>spriteLayer({tag:'tile'}))
})
