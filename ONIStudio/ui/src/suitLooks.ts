export const groups = {
  日常服: {slots:['top','gloves','pants','shoes'], tabs:['套装','上衣与连体衣','手套','下身','鞋子']},
  气压服: {slots:['atmo_helmet','atmosuit','atmo_gloves','atmo_belt','atmo_shoes'], tabs:['套装','头盔','服装','手套','腰带','鞋子']},
  喷气服: {slots:['jet_helmet','jetsuit','jet_gloves','jet_shoes'], tabs:['套装','头盔','服装','手套','鞋子']}
}
export type Group = keyof typeof groups

export type Outfit = {id:string; group:Group; label:string; ids:string[]}
export type WardrobeMeta = {
  items:Record<string,{group:Group; slot:number; label:string}>
  outfits:Outfit[]
}

export const defaults:Record<Group,string[]> = {
  日常服:['top_standard_yellow','gloves_basic_gold','pants_basic_black','shoes_basic_black'],
  气压服:['atmo_helmet_clear','atmosuit_basic_blue','atmo_gloves_blue','atmo_belt_basic_blue','atmo_shoes_basic_black'],
  喷气服:['jet_helmet_00_default','jetsuit_black_default','jet_gloves_default','jet_shoes_basic_black']
}

export function availableOutfits(group:Group,pieces:Map<string,unknown>,meta?:WardrobeMeta) {
  if (!pieces.has('mannequin')) return []
  return meta?.outfits.filter(o => o.group === group && o.ids.length === groups[group].slots.length &&
    o.ids.every((id,i) => pieces.has(id || defaults[group][i]))) ?? []
}

export function matchesSlot(id:string,group:Group,index:number,meta?:WardrobeMeta) {
  const item = meta?.items[id]
  return item ? item.group === group && item.slot === index : id.startsWith(groups[group].slots[index]+'_')
}

const names:Record<string,string> = {
  sparkle_red:'红色亮片', sparkle_blue:'蓝色亮片', sparkle_green:'绿色亮片', sparkle_purple:'紫色亮片',
  sparkle_lavender:'淡紫色亮片', sparkle_black:'黑色亮片', limone_lime:'青柠', puft:'漂浮生物',
  charcoal_orange:'大黄蜂', white_charcoal:'清爽木炭', orange:'橘色', default:'标准', basic_white:'白色',
  basic_black:'黑色', neutronium:'皇家中子', hatch:'哈奇', cantaloupe:'哈密瓜', stego:'剑龙', raptor:'迅猛龙',
  turtle:'海龟', chameleo:'变色龙', paculacanth:'远古帕库鱼', '80s':'复古', clear:'透明', biocircuit:'生物电路',
  diving_khaki_tan:'潜水', diving_tan:'潜水', tap_01:'水龙头', tap_electro_rubble:'电子', triangles_turq:'三角纹',
  clubshirt_purple:'紫色舞会', cummerbund_red:'红色礼服', overalls_red:'红色工装', workout_lavender:'运动',
  gaudysweater_purple:'紫色毛衣', mondrian_blue_red_yellow:'蒙德里安', atomic_gloom:'原子黄',
  hatchstone_obelus:'岩灰', kelly_obelus:'翠绿', magenta_obelus:'品红', red_obelus:'深红',
  torpor_obelus:'淡蓝', ultra_obelus:'群青', gloom:'暗色', obelus:'灰色'
}

export function suitTitle(group:Group,id:string) {
  const {slots,tabs} = groups[group]
  const i = slots.findIndex(slot => id.startsWith(slot+'_'))
  const suffix = id.slice(slots[i].length+1).replace(/^00_/,'')
  return (names[suffix] ?? suffix.replaceAll('_',' ')) + group + (i === 1 ? '' : tabs[i+1])
}

// Some helmets share accessories or use a different material name on the suit.
const atmo:Record<string,string[]> = {
  limone_lime:['basic_yellow','lime','basic_lime','basic_yellow'],
  clear:['basic_blue','white','basic_grey','basic_black'],
  diving_khaki_tan:['diving_khaki_tan','diving_khaki_tan','diving_tan','diving_tan'],
  triangles_turq:['print_triangles_turq','gold','basic_gold','basic_yellow'],
  clubshirt_purple:['basic_purple','purple','2tone_purple','basic_purple'],
  cummerbund_red:['multi_red_black','white','basic_grey','basic_black'],
  overalls_red:['multi_red_black','brown','2tone_brown','basic_black'],
  workout_lavender:['basic_neon_pink','stripes_lavender','basic_neon_pink','basic_lavender'],
  gaudysweater_purple:['basic_purple_wildberry','plum','3tone_purple','basic_green'],
  mondrian_blue_red_yellow:['multi_blue_yellow_red','blue','basic_blue','basic_black'],
  biocircuit:['basic_orange','biocircuit','biocircuit','biocircuit'],
  tap_01:['tap_01','tap_01','floatie','tap_01'],
  tap_electro_rubble:['basic_rubble_electro','electro','duckie_gasball','basic_electro']
}

function matchingParts(group:Group,helmet:string) {
  if (group === '喷气服') {
    if (helmet === '00_default') return ['black_default','default','basic_black']
    if (helmet.startsWith('00_')) {
      const [,color,gloves] = helmet.split('_')
      const base = ['charcoal','atomic','magenta'].includes(color) ? 'white' : 'black'
      return [base+'_'+color,gloves,'basic_'+base]
    }
    return [helmet,helmet,helmet]
  }
  if (helmet.startsWith('sparkle_')) {
    const color = helmet.replace('purple','lavender')
    return [color,color,color,'sparkle_black']
  }
  return atmo[helmet] ?? [helmet,helmet,helmet,helmet]
}

export function suitLooks(group:Group,pieces:Map<string,unknown>) {
  const {slots} = groups[group]
  const keys = [...pieces.keys()]
  const first = group === '气压服' ? ['limone_lime','puft','sparkle_red','sparkle_blue','sparkle_green','sparkle_purple']
    : ['00_default','00_charcoal_orange','00_magenta_obelus','00_red_obelus','00_atomic_gloom']
  const helmets = keys.filter(k => k.startsWith(slots[0]+'_')).map(k => k.slice(slots[0].length+1))
  const fallback = slots.map(slot => keys.find(k => k.startsWith(slot+'_')))
  if (!pieces.has('mannequin') || fallback.some(k => !k)) return []
  return [...new Set([...first,...helmets])].filter(h => helmets.includes(h)).map(h => {
    const suffixes = [h,...matchingParts(group,h)]
    const ids = slots.map((slot,i) => {
      const id = slot+'_'+suffixes[i]
      return pieces.has(id) ? id : fallback[i]!
    })
    return {label:suitTitle(group,ids[0]).replace(/头盔$/,'套装'),ids}
  })
}
