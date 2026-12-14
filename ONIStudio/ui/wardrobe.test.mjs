import assert from 'node:assert/strict'
import test from 'node:test'
import { availableOutfits, matchesSlot } from './src/suitLooks.ts'

const group = '日常服'
const pieces = new Map(['mannequin','dress_blue','gloves_basic_gold','pants_basic_black','shoes_basic_black','shorts_red'].map(k => [k,true]))
const meta = {
  items: {dress_blue:{group,slot:0,label:'蓝裙'},shorts_red:{group,slot:2,label:'红短裤'}},
  outfits: [
    {group,id:'dress',label:'蓝裙',ids:['dress_blue','','','']},
    {group,id:'combo',label:'混搭',ids:['dress_blue','','shorts_red','']},
    {group,id:'missing',label:'缺失',ids:['dress_blue','gloves_missing','','']}
  ]
}

test('keep distinct outfits sharing a top and only default unspecified slots', () => {
  const outfits = availableOutfits(group,pieces,meta)
  assert.deepEqual(outfits.map(o => o.id), ['dress','combo'])
  assert.deepEqual(availableOutfits('气压服',pieces,meta), [])
  assert.deepEqual(availableOutfits(group,pieces), [])
})

test('use game slots for dresses and shorts, preserve imported pieces', () => {
  assert(matchesSlot('dress_blue',group,0,meta))
  assert(matchesSlot('shorts_red',group,2,meta))
  assert(!matchesSlot('shorts_red',group,0,meta))
  assert(!matchesSlot('dress_blue','气压服',0,meta))
  assert(matchesSlot('pants_@custom',group,2,meta))
})

test('fall back to generated looks when metadata has no usable outfit', () => {
  const fallbackPieces = new Map([
    'mannequin', 'top_standard_yellow', 'gloves_basic_gold', 'pants_basic_black', 'shoes_basic_black'
  ].map(k => [k, true]))
  const metadata = {items: {}, outfits: [{group, id: 'missing', label: '缺失', ids: ['top_missing', '', '', '']}]}
  assert.equal(availableOutfits(group, fallbackPieces, metadata).length, 0)
})
