import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {connectionMask, networkPoses} from './src/terrainNetworks.ts'
import {spriteLayer} from './src/terrainLayers.ts'

const art = JSON.parse(fs.readFileSync(new URL('./public/terrain/entities.json', import.meta.url), 'utf8'))
const [sheetWidth, sheetHeight] = art.__size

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
    'rotpile', 'propgravitasfirstaidkit', 'fossilrock', 'crownmoulding', 'wire#0', 'wire#15', 'liquidconduit#3']) {
    assert.ok(Array.isArray(art[tag]), `missing ${tag}`)
  }
  for (const tag of tags) {
    const [u, v, w, h, x, y, sx, sy] = art[tag]
    assert.ok(w > 0 && h > 0, `${tag} has an empty rect`)
    assert.ok(u >= 0 && v >= 0 && u + w <= sheetWidth && v + h <= sheetHeight, `${tag} rect sits outside the sheet`)
    // Anchors are cells relative to the saved point: artwork never drifts more
    // than a few cells away and never collapses to a zero size.
    assert.ok(sx > 0 && sy > 0, `${tag} has a zero size`)
    // Vista set pieces are 17x10 markers under a ~30 cell backdrop.
    const limit = tag.endsWith('vista') ? 40 : 6
    assert.ok(Math.abs(x) < limit && Math.abs(y) < limit, `${tag} anchor (${x}, ${y}) is implausible`)
    assert.equal(tag, tag.toLowerCase(), `${tag} must be a lowercase prefab id`)
    const mask = tag.split('#')[1]
    if (mask !== undefined) assert.ok(Number(mask) >= 0 && Number(mask) < 16, `${tag} has an invalid mask`)
  }
})

test('utility networks draw behind machines while ore, debris and eggs stay in front', () => {
  const rank = tag => spriteLayer({tag})
  for (const tag of ['wire', 'wirerefined', 'logicwire', 'logicribbon', 'gasconduit', 'insulatedliquidconduit', 'solidconduit']) {
    assert.ok(rank(tag) < rank('generator'), `${tag} must draw under a machine`)
    assert.ok(rank(tag) > rank('propgravitaswall'), `${tag} must draw above a backwall`)
  }
  for (const tag of ['toxicsand', 'sand', 'nori', 'coldwheatseed', 'moleegg', 'urchin']) {
    assert.ok(rank(tag) > rank('generator'), `${tag} must draw in front of a machine`)
  }
  // Geysers and the rebaked plants are back-layer placements in the game.
  assert.ok(rank('geysergeneric_hot_po2') < rank('generator'))
  assert.ok(rank('wormplant') < rank('generator'))
})
