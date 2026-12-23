#!/usr/bin/env node
// Legacy U60 source extractor / migration utility. The runtime catalog is built
// from versioned data packages by ../build-production-catalog.mjs; do not edit
// canonical rules here. Use this tool only to re-extract source-derived hints
// when preparing a new game-version data package.
// Extraction is staged only; it never overwrites the canonical data package.
// Usage:
//   node ONIStudio/ProductionCatalog/tools/extract-u60.mjs --source <U60 Assembly-CSharp parent>

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../../..')
const app = path.join(repo, 'ONIStudio')
const ui = path.join(app, 'ui')
const VERSION = 'U60-766861'
const CYCLE = 600
const args = process.argv.slice(2)
const sourceArgIndex = args.indexOf('--source')
const sourceRoot = sourceArgIndex >= 0 ? path.resolve(args[sourceArgIndex + 1] ?? '') : null

const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const readText = file => readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
const round = (value, digits = 10) => Number(value.toFixed(digits))
const formatNumber = value => Number.isFinite(value) ? String(Number(value.toFixed(3))) : ''
const ratio = numerator => round(numerator / CYCLE, 12)

// ---------- resources ---------------------------------------------------------

const palette = readJson(path.join(ui, 'src/oniPalette.json'))
const paletteByHash = new Map(palette.map(entry => [entry[2], { name: entry[0], color: entry[1], state: entry[3] }]))
const seedElements = Object.values(readJson(path.join(app, 'SeedCatalog/seed-elements.json')).entries)
const resources = []

for (const entry of seedElements) {
  const visual = paletteByHash.get(entry.simHash)
  const states = { Solid: 'Solid', Liquid: 'Liquid', Gas: 'Gas', Vacuum: 'Vacuum' }
  const state = states[entry.state] ?? (entry.state === 'Special' ? 'Special' : 'Special')
  const alt = [...new Set([visual?.name !== entry.label ? visual?.name : null, entry.name !== entry.label ? entry.name : null,
    ...(entry.aliases ?? [])].filter(Boolean))]
  resources.push({
    id: entry.id, name: entry.label, altNames: alt, state, hash: entry.simHash,
    color: visual?.color ?? '#8a8a8a', dlc: entry.dlcId || '', icon: state.toLowerCase(),
  })
}

const manualResources = [
  { id: 'EggShell', name: '蛋壳', altNames: ['Egg Shell'], state: 'Solid', hash: 2100000001, color: '#e7d3a4' },
  { id: 'CrabShell', name: '蟹壳', altNames: ['Crab Shell'], state: 'Solid', hash: 2100000002, color: '#c98061' },
  { id: 'Databank', name: '数据磁盘', altNames: ['数据银行', 'Databank'], state: 'Special', hash: 2100000004, color: '#5cc9ff' },
  { id: 'Compostable', name: '堆肥原料', altNames: ['可堆肥物', 'Compostable'], state: 'Solid', hash: 2100000005, color: '#8d7554' },
  { id: 'ResearchDatabank', name: '研究数据', altNames: ['研究点数载具', 'Research Databank'], state: 'Special', hash: 2100000006, color: '#62b6ff' },
  { id: 'OrbitalResearchDatabank', name: '星际研究数据', altNames: ['轨道研究数据', 'Orbital Research Databank'], state: 'Special', hash: 2100000007, color: '#a686ff' },
  { id: 'BasicFabric', name: '织物', altNames: ['布料', 'Basic Fabric'], state: 'Solid', hash: 2100000008, color: '#d5c7a3' },
  { id: 'SelfChargingElectrobank', name: '自充电电池', altNames: ['自充电电池组', 'Self Charging Electrobank'], state: 'Solid', hash: 2100000009, color: '#b7a7ff' },
  { id: 'ColdWheatSeed', name: '冰霜小麦粒', altNames: ['冰霜小麦', 'Sleet Wheat Grain', 'Cold Wheat Seed'], state: 'Solid', hash: 2100000010, color: '#d9e4c7' },
  { id: 'Meat', name: '肉', altNames: ['Meat'], state: 'Solid', hash: 2100000011, color: '#c47a72' },
  { id: 'FishMeat', name: '鱼肉', altNames: ['Fish Meat'], state: 'Solid', hash: 2100000012, color: '#c99188' },
  { id: 'ShellfishMeat', name: '贝肉', altNames: ['Shellfish Meat'], state: 'Solid', hash: 2100000013, color: '#d3a198' },
  { id: 'PlantMeat', name: '植物肉', altNames: ['Plant Meat'], state: 'Solid', hash: 2100000014, color: '#a8ba7e' },
  { id: 'RawEgg', name: '生蛋', altNames: ['Raw Egg'], state: 'Solid', hash: 2100000015, color: '#e7d7b4' },
  { id: 'Lettuce', name: '海生菜', altNames: ['Lettuce'], state: 'Solid', hash: 2100000016, color: '#82b85c' },
  { id: 'Mushroom', name: '蘑菇', altNames: ['Mushroom'], state: 'Solid', hash: 2100000017, color: '#c8a6a0' },
  { id: 'FeatherFabric', name: '羽毛纤维', altNames: ['Feather Fabric'], state: 'Solid', hash: 2100000018, color: '#d9c7ea' },
  { id: 'Atmo_Suit', name: '气压服', altNames: ['Atmo Suit'], state: 'Special', hash: 2100000019, color: '#f0a04b' },
  { id: 'Worn_Atmo_Suit', name: '磨损的气压服', altNames: ['Worn Atmo Suit'], state: 'Special', hash: 2100000020, color: '#bd8b61' },
  { id: 'Jet_Suit', name: '喷气服', altNames: ['Jet Suit'], state: 'Special', hash: 2100000021, color: '#6ab0d9' },
  { id: 'Worn_Jet_Suit', name: '磨损的喷气服', altNames: ['Worn Jet Suit'], state: 'Special', hash: 2100000022, color: '#7896a8' },
  { id: 'Lead_Suit', name: '铅服', altNames: ['Lead Suit'], state: 'Special', hash: 2100000023, color: '#7d858f' },
  { id: 'Worn_Lead_Suit', name: '磨损的铅服', altNames: ['Worn Lead Suit'], state: 'Special', hash: 2100000024, color: '#83817f' },
  { id: 'DehydratedSalsa', name: '干燥的浆果酿', altNames: ['Dehydrated Salsa'], state: 'Solid', hash: 2100000025, color: '#b46151' },
  { id: 'DehydratedMushroomWrap', name: '干燥的蘑菇卷', altNames: ['Dehydrated Mushroom Wrap'], state: 'Solid', hash: 2100000026, color: '#8d7853' },
  { id: 'DehydratedSurfAndTurf', name: '干燥的海陆双拼', altNames: ['Dehydrated Surf and Turf'], state: 'Solid', hash: 2100000027, color: '#965b4c' },
  { id: 'DehydratedSpiceBread', name: '干燥的火椒面包', altNames: ['Dehydrated Spice Bread'], state: 'Solid', hash: 2100000028, color: '#ba774a' },
  { id: 'DehydratedQuiche', name: '干燥的蘑菇乳蛋饼', altNames: ['Dehydrated Quiche'], state: 'Solid', hash: 2100000029, color: '#c2a35d' },
  { id: 'DehydratedCurry', name: '干燥的咖喱豆', altNames: ['Dehydrated Curry'], state: 'Solid', hash: 2100000030, color: '#b3953f' },
  { id: 'DehydratedSpicyTofu', name: '干燥的麻婆豆腐', altNames: ['Dehydrated Spicy Tofu'], state: 'Solid', hash: 2100000031, color: '#b35f42' },
  { id: 'DehydratedFoodPackage', name: '干燥口粮', altNames: ['Dehydrated Food Package'], state: 'Solid', hash: 2100000032, color: '#a5a081' },
  { id: 'DehydratedBerryPie', name: '干燥的混合浆果派', altNames: ['Dehydrated Berry Pie'], state: 'Solid', hash: 2100000033, color: '#9e5360' },
  { id: 'FruitCake', name: '水果蛋糕', altNames: ['Fruit Cake'], state: 'Solid', hash: 2100000034, color: '#d69b62' },
  { id: 'FishFood', name: '鱼食', altNames: ['Fish Food'], state: 'Solid', hash: 2100000035, color: '#b78d58' },
  { id: 'Antihistamine', name: '抗敏药', altNames: ['Antihistamine'], state: 'Solid', hash: 2100000036, color: '#e0c84f' },
  { id: 'IntermediateCure', name: '医疗包', altNames: ['Intermediate Cure'], state: 'Solid', hash: 2100000037, color: '#64b7a8' },
  { id: 'AdvancedCure', name: '血清瓶', altNames: ['Advanced Cure'], state: 'Solid', hash: 2100000038, color: '#c74f79' },
  { id: 'LightBugOrangeEgg', name: '阳光虫卵', altNames: ['Sun Bug Egg'], state: 'Solid', hash: 2100000039, color: '#e59b52' },
  { id: 'EmptyElectrobank', name: '空的复用移动电源', altNames: ['Empty Electrobank'], state: 'Solid', hash: 2100000040, color: '#7b8d8c' },
  { id: 'FetchDrone', name: '飞寻机', altNames: ['Fetch Drone'], state: 'Special', hash: 2100000041, color: '#9eb6c4' },
  { id: 'Oxygen_Mask', name: '氧气面罩', altNames: ['Oxygen Mask'], state: 'Special', hash: 2100000042, color: '#7fb7c8' },
  { id: 'Worn_Oxygen_Mask', name: '磨损的氧气面罩', altNames: ['Worn Oxygen Mask'], state: 'Special', hash: 2100000043, color: '#7c9399' },
  { id: 'RubberGasket', name: '橡胶密封圈', altNames: ['Rubber Gasket'], state: 'Solid', hash: 2100000044, color: '#8c7f72' },
  { id: 'PlasticGasket', name: '塑料密封圈', altNames: ['Plastic Gasket'], state: 'Solid', hash: 2100000045, color: '#a8a18e' },
  { id: 'DisposableElectrobank_UraniumOre', name: '铀矿移动电源', altNames: ['Uranium Ore Disposable Electrobank'], state: 'Special', hash: 2100000046, color: '#7e9e6d' },
  { id: 'DisposableElectrobank_RawMetal', name: '金属移动电源', altNames: ['Metal Disposable Electrobank'], state: 'Special', hash: 2100000047, color: '#8b9a9e' },
  { id: 'Warm_Vest', name: '保暖外套', altNames: ['Warm Vest'], state: 'Special', hash: 2100000048, color: '#b27a57' },
  { id: 'Funky_Vest', name: '新潮时装', altNames: ['Funky Vest'], state: 'Special', hash: 2100000049, color: '#ba6a8c' },
  { id: 'DrySuit', name: '泳装', altNames: ['Dry Suit'], state: 'Special', hash: 2100000050, color: '#4f8eaa' },
  { id: 'RubberBoots', name: '橡胶靴', altNames: ['Rubber Boots'], state: 'Special', hash: 2100000051, color: '#607c72' },
  { id: 'GarbageElectrobank', name: '移动电源废料', altNames: ['Garbage Electrobank'], state: 'Solid', hash: 2100000052, color: '#93a1a6' },
  { id: 'GoldBellyCrown', name: '皇犸兔头冠', altNames: ['Gold Belly Crown'], state: 'Solid', hash: 2100000053, color: '#d4af37' },
  { id: 'MissileLongRange', name: '宇宙内爆破弹', altNames: ['Long Range Missile'], state: 'Special', hash: 2100000054, color: '#c27a5a' },
]
for (const item of manualResources) if (!resources.some(resource => resource.id === item.id)) resources.push(item)
const resourceMap = new Map(resources.map(resource => [resource.id, resource]))

// Add familiar material aliases without changing matching ids.
const aliasAdditions = {
  Sand: ['过滤介质', 'Filtration Medium', 'Filter'],
  Carbon: ['Coal', '煤'],
  CarbonDioxide: ['CO2', '气态二氧化碳'],
  LiquidCarbonDioxide: ['液态CO2'],
  DirtyWater: ['Polluted Water', '污水'],
  Water: ['Clean Water', '清水'],
  SandStone: ['岩石', 'Rock', '砂岩'],
  Methane: ['Natural Gas', '天然气'],
  ToxicSand: ['Polluted Dirt', '污染泥'],
  WoodLog: ['建筑木料', 'Lumber', '木料', 'BuildingWood'],
}
for (const [id, aliases] of Object.entries(aliasAdditions)) {
  const resource = resourceMap.get(id)
  if (resource) resource.altNames = [...new Set([...(resource.altNames ?? []), ...aliases])]
}

// Localized prefab names are used for buildings/prefabs beyond the element palette.
const buildingNames = new Map()
const prefabNames = new Map()
const localizedByContext = new Map()
const poText = readText(path.join(app, 'SeedData/strings/strings_preinstalled_zh_klei.po'))
let poContext = null
for (const line of poText.split(/\r?\n/)) {
  if (line.startsWith('msgctxt ')) {
    const value = line.slice(8).trim().replace(/^"|"$/g, '')
    poContext = value
  } else if (line.startsWith('msgstr ') && poContext) {
    const raw = line.slice(7).trim()
    if (raw.startsWith('"') && raw.endsWith('"')) {
      let text = raw.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/<[^>]+>/g, '').trim()
      if (!text) { poContext = null; continue }
      localizedByContext.set(poContext, text)
      const parts = poContext.split('.')
      const segment = parts[parts.length - 2]
      if (segment) {
        if (!prefabNames.has(segment)) prefabNames.set(segment, text)
        if (parts[1] === 'BUILDINGS' && parts[2] === 'PREFABS' && parts[3] === segment && parts[parts.length - 1] === 'NAME') buildingNames.set(segment, text)
      }
      text = null
    }
    poContext = null
  }
}

function localizedName(id) {
  const upper = id.toUpperCase()
  const aliases = { BasicFabricPlant: '顶针芦苇', BeanPlant: '小吃芽', BlueGrass: '气囊芦荟', SpiceVine: '火椒藤' }
  if (aliases[id]) return aliases[id]
  for (const key of [
    `STRINGS.CREATURES.SPECIES.${upper}.NAME`,
    `STRINGS.ITEMS.FOOD.${upper}.NAME`,
    `STRINGS.ITEMS.INDUSTRIAL_PRODUCTS.${upper}.NAME`,
    `STRINGS.ITEMS.SEEDS.${upper}.NAME`,
    `STRINGS.ITEMS.${upper}.NAME`,
    `STRINGS.BUILDINGS.PREFABS.${upper}.NAME`,
  ]) {
    const value = localizedByContext.get(key)
    if (value) return value
  }
  return null
}

function ensureResource(id, options = {}) {
  if (resourceMap.has(id)) return resourceMap.get(id)
  const upper = id.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()
  const compact = id.toUpperCase()
  const candidateLabel = localizedName(id) ?? prefabNames.get(compact) ?? prefabNames.get(upper) ?? prefabNames.get(id.toUpperCase())
  const label = options.name ?? (candidateLabel && candidateLabel.length <= 16 && !/[。！？]/.test(candidateLabel) ? candidateLabel : id)
  const resource = {
    id, name: label, altNames: [id], state: options.state ?? 'Solid',
    hash: 2200000000 + resources.length, color: options.color ?? '#93a1a6',
  }
  resources.push(resource)
  resourceMap.set(id, resource)
  return resource
}

// ---------- element YAML constants and transitions ---------------------------

const elementDir = path.join(app, 'SeedData/elements')
const elementInfo = new Map()
if (existsSync(elementDir)) {
  for (const fileName of readdirSync(elementDir).filter(name => name.endsWith('.yaml'))) {
    const chunks = readText(path.join(elementDir, fileName)).split(/^  - elementId: /m).slice(1)
    for (const chunk of chunks) {
      const id = chunk.split(/\s/)[0]
      const field = key => {
        const match = chunk.match(new RegExp(`^    ${key}: (.+)$`, 'm'))
        return match ? match[1].trim() : null
      }
      const number = key => {
        const value = field(key)
        if (value == null || value === '') return null
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : null
      }
      elementInfo.set(id, {
        file: `elements/${fileName}`,
        specificHeat: number('specificHeatCapacity'),
        lowTempK: number('lowTemp'),
        lowTempTarget: field('lowTempTransitionTarget'),
        highTempK: number('highTemp'),
        highTempTarget: field('highTempTransitionTarget'),
        highTempOre: field('highTempTransitionOreId'),
        highTempOreRatio: number('highTempTransitionOreMassConversion'),
      })
    }
  }
}
for (const resource of resources) {
  const info = elementInfo.get(resource.id)
  if (!info) continue
  resource.specificHeat = info.specificHeat
  resource.lowTempK = info.lowTempK
  resource.lowTempTarget = info.lowTempTarget
  resource.highTempK = info.highTempK
  resource.highTempTarget = info.highTempTarget
  resource.highTempOre = info.highTempOre
  resource.highTempOreRatio = info.highTempOreRatio
}

// ---------- recipe construction -----------------------------------------------

const recipes = []
const continuousPort = (role, resourceId, rate, label, extra = {}) => ({
  id: `${role === 'input' ? 'in' : 'out'}:${resourceId}`, resourceId, rate: rate == null ? null : round(rate, 15), ...(label ? { label } : {}), ...extra,
})
const batchPort = (role, resourceId, amount, label) => ({
  id: `${role === 'input' ? 'in' : 'out'}:${resourceId}`, resourceId, rate: null, amount: round(amount, 12), ...(label ? { label } : {}),
})

function addContinuous({ id, name, variant, producerId, producerName, producerKind = 'building', unit = '台', category = 'continuous',
  inputs, outputs, powerW = 0, generatedW = 0, exhaustKdtu = 0, selfHeatKdtu = 0, labor = null, workSeconds = null, batch = null,
  requiredDlc = [], forbiddenDlc = [], runBehavior = 'controllable', switchable = true, defaultMode = 'onDemand', temperatureDeltaK = null,
  thermalTransfer = null, source, basis, conditions = [], notes = [], tags = [], iconKey = producerId, defaultAverageRate = null, throughputFixed = true }) {
  const mappedInputs = inputs.map(item => continuousPort('input', ...item))
  const mappedOutputs = outputs.map(item => continuousPort('output', ...item))
  recipes.push({
    id, name, ...(variant ? { variant } : {}), category, producerId, producerName, producerKind, unit, iconKey,
    ...(requiredDlc.length ? { requiredDlc } : {}), ...(forbiddenDlc.length ? { forbiddenDlc } : {}),
    inputs: mappedInputs, outputs: mappedOutputs, ...(workSeconds != null ? { workSeconds } : {}), ...(batch ? { batch } : {}),
    powerW, generatedW, exhaustKdtu, selfHeatKdtu, ...(labor ? { labor } : {}), runBehavior, switchable, defaultMode,
    ...(temperatureDeltaK != null ? { temperatureDeltaK } : {}), ...(thermalTransfer ? { thermalTransfer } : {}),
    ...(defaultAverageRate != null ? { defaultAverageRate } : {}), throughputFixed, source, version: VERSION, basis,
    ...(conditions.length ? { conditions } : {}), ...(notes.length ? { notes } : {}), ...(tags.length ? { tags } : {}),
  })
}

function addBatch({ id, name, variant, producerId, producerName, producerKind = 'building', unit = '台', inputs, outputs, workSeconds,
  powerW = 0, generatedW = 0, exhaustKdtu = 0, selfHeatKdtu = 0, labor = null, requiredDlc = [], runBehavior = 'controllable',
  switchable = true, defaultMode = 'onDemand', source, basis, conditions = [], notes = [], tags = [], iconKey = producerId }) {
  recipes.push({
    id, name, ...(variant ? { variant } : {}), category: 'batch', producerId, producerName, producerKind, unit, iconKey,
    ...(requiredDlc.length ? { requiredDlc } : {}), inputs: inputs.map(item => batchPort('input', ...item)),
    outputs: outputs.map(item => batchPort('output', ...item)), powerW, generatedW, exhaustKdtu, selfHeatKdtu,
    ...(labor ? { labor } : {}), runBehavior, switchable, defaultMode, workSeconds, batch: { workSeconds, timeBasis: '每批基础工时' },
    source, version: VERSION, basis, ...(conditions.length ? { conditions } : {}), ...(notes.length ? { notes } : {}), ...(tags.length ? { tags } : {}),
  })
}

// Core examples from the implementation plan, checked against U60 Assembly-CSharp.
addContinuous({
  id: 'Generator.coal', name: '煤炭发电机', producerId: 'Generator', producerName: '煤炭发电机',
  inputs: [['Carbon', 1]], outputs: [['CarbonDioxide', 0.02, '二氧化碳（直接排入环境）']],
  generatedW: 600, exhaustKdtu: 8, selfHeatKdtu: 1,
  source: 'Assembly-CSharp/GeneratorConfig.cs:18–23,40', basis: '每 1 kg 煤炭运行 1 秒，产电 600 W、CO₂ 0.02 kg/s；排热 8 kDTU/s，自热 1 kDTU/s。',
  notes: ['600 kg 是储存上限，不是每秒消耗量。', '按需：所需台数由当前目标反推；满负荷：该台数整台连续运行。'],
  tags: ['电力', '煤炭', '二氧化碳', '核心算例'],
})
addContinuous({
  id: 'MethaneGenerator.methane', name: '天然气发电机', variant: '天然气',
  producerId: 'MethaneGenerator', producerName: '天然气发电机',
  inputs: [['Methane', 0.09]], outputs: [['CarbonDioxide', 0.0225, '二氧化碳（气态，管道/环境）'], ['DirtyWater', 0.0675, '污染水（环境排放）']],
  generatedW: 800, exhaustKdtu: 2, selfHeatKdtu: 8,
  source: 'Assembly-CSharp/MethaneGeneratorConfig.cs:9–13,22–25,63–68', basis: '0.09 kg/s 天然气 → CO₂ 0.0225 kg/s + 污染水 0.0675 kg/s；发电 800 W。',
  notes: ['污染水直接排到环境，不自动进入水循环。'], tags: ['电力', '天然气', '二氧化碳', '核心算例'],
})
addContinuous({
  id: 'OilRefinery.crudeOil', name: '炼油厂', variant: '原油精炼',
  producerId: 'OilRefinery', producerName: '炼油厂',
  inputs: [['CrudeOil', 10]], outputs: [['Petroleum', 5], ['Methane', 0.09, '天然气（气态副产物）']],
  powerW: 480, exhaustKdtu: 2, selfHeatKdtu: 8,
  labor: { role: '操作员', workers: 1, continuous: true, note: '人工操作；全程值守 1 人，计 1 人秒/运行秒。' },
  conditions: [{ id: 'overpressure', label: '工作区域气压', kind: 'pressure', unit: 'kg/格', min: 4.5, max: 5, note: '平均质量达到 5 kg/格超压停机，降至 4.5 kg/格以下才恢复。' }],
  source: 'Assembly-CSharp/OilRefineryConfig.cs:14–16,25–26,41–66', basis: '10 kg/s 原油 → 5 kg/s 石油 + 0.09 kg/s 天然气；耗电 480 W，人工操作。',
  notes: ['劳动力、供电或超压条件不足时只按条件受限后的有效时间计算。'], tags: ['电力', '原油', '天然气', '热', '人工', '两层联动'],
})
addContinuous({
  id: 'CO2Scrubber.co2', name: '碳素脱离器', variant: '二氧化碳吸收',
  producerId: 'CO2Scrubber', producerName: '碳素脱离器',
  inputs: [['Water', 1, '水'], ['CarbonDioxide', 0.3, '二氧化碳']], outputs: [['DirtyWater', 1]],
  powerW: 120, exhaustKdtu: 0, selfHeatKdtu: 1,
  source: 'Assembly-CSharp/CO2ScrubberConfig.cs:9–10,16–18,54–60', basis: '每秒消耗水 1 kg + CO₂ 0.3 kg，产出污染水 1 kg，耗电 120 W，自热 1 kDTU/s。',
  notes: ['被动吸收附近 CO₂，量取速率上限 0.3 kg/s；页面不模拟气体扩散。'], tags: ['氧气', '水循环', '二氧化碳'],
})
addContinuous({
  id: 'WaterPurifier.pollutedWater', name: '净水器', variant: '污染水净化',
  producerId: 'WaterPurifier', producerName: '净水器',
  inputs: [['DirtyWater', 5, '污染水'], ['Sand', 1, '过滤介质（沙子）']], outputs: [['Water', 5, '水'], ['ToxicSand', 0.2, '污染土']],
  powerW: 120, exhaustKdtu: 0, selfHeatKdtu: 4,
  source: 'Assembly-CSharp/WaterPurifierConfig.cs:9–19,25–28,51–63', basis: '5 kg/s 污染水 + 1 kg/s 过滤介质 → 5 kg/s 水 + 0.2 kg/s 污染土；耗电 120 W，自热 4 kDTU/s。',
  notes: ['每次掉落 10 kg 污染土；整批未掉落部分留在设备内部，长期平均为 0.2 kg/s。'], tags: ['水循环', '过滤', '热'],
})
addContinuous({
  id: 'LiquidConditioner.water', name: '液温调节器', variant: '水降温 14 ℃',
  producerId: 'LiquidConditioner', producerName: '液温调节器', category: 'cooling',
  inputs: [['Water', 10, '水（输入 30 ℃ 示例）']], outputs: [['Water', 10, '水（输出 16 ℃ 示例）']],
  powerW: 1200, exhaustKdtu: 0, selfHeatKdtu: 0, temperatureDeltaK: -14,
  thermalTransfer: { direction: 'cooling', deltaK: 14, mediumPortId: 'in:Water' },
  source: 'Assembly-CSharp/LiquidConditionerConfig.cs:20,38–39; AirConditioner.cs:217–242; SeedData/elements/liquid.yaml Water', basis: '消耗 1200 W 将经过的水降温 14 K；转移率 = 质量流量 × 比热 4.179 × 14。',
  notes: ['冷却侧减少的热量等量出现在设备侧；无散热条件时保留热量去向提示，不自动消失。'], tags: ['热', '冷却', '电力'],
})
addBatch({
  id: 'RockCrusher.eggshellLime', name: '碎石机', variant: '蛋壳 → 石灰（整批）', producerId: 'RockCrusher', producerName: '碎石机',
  inputs: [['EggShell', 5]], outputs: [['Lime', 5]], workSeconds: 40, powerW: 240, selfHeatKdtu: 16,
  labor: { role: '操作员', workers: 1, continuous: true, note: '碎石机为人工操作设备。' },
  source: 'Assembly-CSharp/RockCrusherConfig.cs:18–21,113–145', basis: '5 kg 蛋壳经过 40 秒基础工时得到 5 kg 石灰；耗电 240 W，自热 16 kDTU/s。',
  notes: ['目标 6 kg 石灰：当期需 2 批，耗 10 kg 蛋壳、得 10 kg 石灰，富余 4 kg；平均批次为 1.2 批/周期。', '仅有 9 kg 蛋壳：当期完成 1 批，耗 5 kg，剩 4 kg 蛋壳，缺 1 kg 石灰。'], tags: ['批量', '多配方', '核心算例'],
})
addBatch({
  id: 'RockCrusher.crabShellLime', name: '碎石机', variant: '蟹壳 → 石灰（整批）', producerId: 'RockCrusher', producerName: '碎石机',
  inputs: [['CrabShell', 60]], outputs: [['Lime', 60]], workSeconds: 40, powerW: 240, selfHeatKdtu: 16,
  labor: { role: '操作员', workers: 1, continuous: true, note: '碎石机为人工操作设备。' },
  source: 'Assembly-CSharp/RockCrusherConfig.cs:133–146', basis: '60 kg 蟹壳经过 40 秒基础工时得到 60 kg 石灰；耗电 240 W，自热 16 kDTU/s。',
  tags: ['批量', '多配方'],
})
addBatch({
  id: 'RockCrusher.sandFromRock', name: '碎石机', variant: '砂岩 → 沙子（整批）', producerId: 'RockCrusher', producerName: '碎石机',
  inputs: [['SandStone', 100]], outputs: [['Sand', 100]], workSeconds: 40, powerW: 240, selfHeatKdtu: 16,
  labor: { role: '操作员', workers: 1, continuous: true, note: '碎石机为人工操作设备。' },
  source: 'Assembly-CSharp/RockCrusherConfig.cs:44–63', basis: '可粉碎岩石/矿物每 100 kg 经 40 秒得到 100 kg 沙子（本目录以砂岩作为可追溯代表）。',
  tags: ['批量', '多配方'],
})

addContinuous({
  id: 'Oxyfern.planted', name: '氧齿蕨', variant: '人工种植', producerId: 'Oxyfern', producerName: '氧齿蕨', producerKind: 'plant', unit: '株', category: 'plant',
  inputs: [['CarbonDioxide', 0.375 / CYCLE], ['Water', 19 / CYCLE], ['Dirt', 4 / CYCLE]], outputs: [['Oxygen', 18.75 / CYCLE]],
  runBehavior: 'controllable', switchable: false, defaultMode: 'onDemand',
  conditions: [
    { id: 'temperature', label: '生长温度', kind: 'temperature', unit: 'K', min: 253.15, max: 373.15 },
    { id: 'atmosphere', label: '气体环境', kind: 'atmosphere', required: '二氧化碳' },
    { id: 'irrigation', label: '灌溉', kind: 'irrigation', required: '水 19 kg/周期' },
    { id: 'fertilizer', label: '施肥', kind: 'fertilizer', required: '泥土 4 kg/周期' },
  ],
  source: 'Assembly-CSharp/OxyfernConfig.cs:12–20,27–44; Oxyfern.cs:124–133', basis: '人工种植一周期：CO₂ 0.375 kg、水 19 kg、泥土 4 kg → 氧气 18.75 kg。',
  notes: ['不可调节的自然行为不显示建筑负荷开关。', '野生变体仅靠吸收 CO₂，速率约为人工种植的四分之一，不要求灌溉和施肥。'], tags: ['植物', '氧气', '二氧化碳'],
})
addContinuous({
  id: 'Oxyfern.wild', name: '氧齿蕨', variant: '野生', producerId: 'Oxyfern', producerName: '氧齿蕨', producerKind: 'plant', unit: '株', category: 'plant',
  inputs: [['CarbonDioxide', 0.00015625]], outputs: [['Oxygen', 0.0078125]],
  runBehavior: 'controllable', switchable: false,
  source: 'Assembly-CSharp/OxyfernConfig.cs:59–68; Oxyfern.cs:124–134', basis: '野生状态 CO₂ 吸收 0.00015625 kg/s（人工种植的 1/4），氧气按 50 倍转换得约 4.6875 kg/周期；不要求水与泥土。',
  conditions: [{ id: 'temperature', label: '生长温度', kind: 'temperature', unit: 'K', min: 253.15, max: 373.15 }],
  tags: ['植物', '野生', '氧气'], notes: ['不可调节的自然行为不显示建筑负荷开关。'],
})
// U60 乔木树（原 Arbor Tree）五个枝位，每枝收获 300 kg 木材，周期 2700 秒。
// 人工种植由 ExtendPlantToIrrigated / Fertilizable 消耗污染水 7/60、泥土 1/60 kg/s。
addContinuous({
  id: 'ForestTree.planted', name: '乔木树', variant: '人工种植', producerId: 'ForestTree', producerName: '乔木树', producerKind: 'plant', unit: '棵', category: 'plant',
  inputs: [['DirtyWater', 7 / 60, '污染水（灌溉）'], ['Dirt', 1 / 60, '泥土（施肥）']],
  outputs: [['WoodLog', 5 * 300 / 2700, '木材（长期平均，最多五枝）']],
  runBehavior: 'controllable', switchable: false, defaultMode: 'onDemand',
  conditions: [
    { id: 'temperature', label: '生长温度', kind: 'temperature', unit: 'K', min: 288.15, max: 313.15 },
    { id: 'irrigation', label: '灌溉', kind: 'irrigation', required: '污染水 70 kg/周期' },
    { id: 'fertilizer', label: '施肥', kind: 'fertilizer', required: '泥土 10 kg/周期' },
  ],
  source: 'Assembly-CSharp/ForestTreeConfig.cs:14–20,35–61; ForestTreeBranchConfig.cs:10; Growing.cs:184',
  basis: '成熟人工种植乔木树最多 5 枝，每枝每 2700 秒收 300 kg 木材：5×300÷2700×600 = 333.333 kg/周期；耗污染水 7/60 kg/s = 70 kg/周期，泥土 1/60 kg/s = 10 kg/周期。',
  notes: ['产量为成熟满枝的长期平均；新树/刚收获后需等枝生长，不保证每个周期都能收到 333.333 kg。', '污染水需送达树的灌溉接口；世界原生自然生长树不按人工种植耗水。'],
  tags: ['植物', '乔木树', '木材', '污染水', '可再生燃料'],
})
addContinuous({
  id: 'ForestTree.wild', name: '乔木树', variant: '野生', producerId: 'ForestTree', producerName: '乔木树', producerKind: 'plant', unit: '棵', category: 'plant',
  inputs: [], outputs: [['WoodLog', 5 * 300 / 2700 / 4, '木材（长期平均，野生四分之一速率）']],
  runBehavior: 'controllable', switchable: false, defaultMode: 'onDemand',
  conditions: [{ id: 'temperature', label: '生长温度', kind: 'temperature', unit: 'K', min: 288.15, max: 313.15 }],
  source: 'Assembly-CSharp/ForestTreeConfig.cs:35–61; ForestTreeBranchConfig.cs:10; Growing.cs:182–184,321–323',
  basis: '野生乔木树不需灌溉/施肥，生长速率 0.00041666668 为人工 0.0016666667 的四分之一：5×300÷2700×600÷4 = 83.333 kg/周期。',
  notes: ['野生乔木树可自然长枝收获木材；此处按成熟五枝、四分之一生长速率给出长期平均。', '人工种植消耗污染水 70 kg/周期与泥土 10 kg/周期，是刷木材的主要路线。'],
  tags: ['植物', '野生', '乔木树', '木材'],
})
// DLC2 糖心树：枝收获 75 kg 木材/2700 秒；人工施肥雪 1/6 kg/s，最多五枝。
addContinuous({
  id: 'SpaceTree.planted', name: '糖心树', variant: '人工种植', producerId: 'SpaceTree', producerName: '糖心树', producerKind: 'plant', unit: '棵', category: 'plant',
  inputs: [['Snow', 1 / 6, '雪（施肥）']], outputs: [['WoodLog', 5 * 75 / 2700, '木材（枝收获，最多五枝）']],
  runBehavior: 'controllable', switchable: false, defaultMode: 'onDemand', requiredDlc: ['DLC2_ID'],
  conditions: [
    { id: 'temperature', label: '生长温度', kind: 'temperature', unit: 'K', min: 198.15, max: 258.15 },
    { id: 'fertilizer', label: '施肥', kind: 'fertilizer', required: '雪 100 kg/周期' },
    { id: 'light', label: '光照', kind: 'other', required: '枝叶生长需至少 300 Lux' },
  ],
  source: 'Assembly-CSharp/SpaceTreeConfig.cs:13–14,70–103,134–171; SpaceTreeBranchConfig.cs:16,166–178; WellFedShearable.cs',
  basis: 'DLC2 糖心树人工种植消耗雪 1/6 kg/s = 100 kg/周期；最多 5 枝，每枝每 2700 秒收 75 kg 木材：5×75÷2700×600 = 83.333 kg/周期。',
  notes: ['只计算可收获的枝条木材；树干糖水/糖浆等其它产出未并入此木材规则。'],
  tags: ['植物', '糖心树', 'DLC2', '木材'],
})
addContinuous({
  id: 'SpaceTree.wild', name: '糖心树', variant: '野生', producerId: 'SpaceTree', producerName: '糖心树', producerKind: 'plant', unit: '棵', category: 'plant',
  inputs: [], outputs: [['WoodLog', 5 * 75 / 2700 / 4, '木材（野生四分之一速率）']],
  runBehavior: 'controllable', switchable: false, defaultMode: 'onDemand', requiredDlc: ['DLC2_ID'],
  conditions: [{ id: 'temperature', label: '生长温度', kind: 'temperature', unit: 'K', min: 198.15, max: 258.15 }, { id: 'light', label: '光照', kind: 'other', required: '枝叶生长需至少 300 Lux' }],
  source: 'Assembly-CSharp/SpaceTreeConfig.cs:13–14,70–103,134–171; SpaceTreeBranchConfig.cs:16,166–178; Growing.cs:182–184',
  basis: '野生糖心树不施肥，四分之一生长速率：5×75÷2700×600÷4 = 20.833 kg/周期；人工种植耗雪 100 kg/周期。',
  tags: ['植物', '野生', '糖心树', 'DLC2', '木材'],
})
addContinuous({
  id: 'Hatch.rock', name: '哈奇', variant: '标准岩石食谱', producerId: 'Hatch', producerName: '哈奇', producerKind: 'critter', unit: '只', category: 'critter',
  inputs: [['SandStone', ratio(140), '岩石（砂岩等适用岩石）']], outputs: [['Carbon', ratio(70), '煤炭（长期平均排泄）'], ['Meat', 2 / 100 / CYCLE, '肉（成体100周期寿命屠宰均摊）']],
  runBehavior: 'controllable', switchable: false, defaultMode: 'onDemand',
  conditions: [{ id: 'diet', label: '食谱', kind: 'diet', required: '标准岩石食谱（砂岩等）' }, { id: 'taming', label: '饲养状态', kind: 'other', required: '普通哈奇，标准代谢' }],
  source: 'Assembly-CSharp/HatchConfig.cs:18–38; BaseHatchConfig.cs:13–19 BasicRockDiet; TUNING/CREATURES.cs:94–100', basis: '普通哈奇每周期摄食 140 kg 岩石，按 0.5 转化率长期平均排泄 70 kg 煤炭；成体寿命 100 周期、生命结束掉落 Meat 2 kg，长期均摊为 0.02 kg/周期。',
  notes: ['70 kg/周期煤炭是长期平均，不保证每周期恰好排出；首次排泄还受消化阈值影响。', '肉按一只成体一生一次 2 kg 均摊，不模拟繁殖、幼体成长、牧场容量或主动捕杀数量；稳定持续出肉需要另有繁殖管理。'], tags: ['小动物', '煤炭', '肉'],
})
// All other U60 adult critters and morphs. Their breeding, feeding and harvesting state
// machines are intentionally not guessed; each node asks for the player's actual long-term
// average acquisition rate of its primary product (or is marked as non-material).
const animalSources = [
  ['AlgaeStego', '叶块兽', 'Algae', '藻类（排泄）'],
  ['Bee', '辐射蜂', 'UraniumOre', '铀矿（蜂群采集交付）', '按蜂群实际送回蜂巢的铀矿平均速率填写。'],
  ['Butterfly', '拟蛾', 'ButterflyPlantSeed', '拟芽种子'],
  ['Chameleon', '逸蜥', 'BleachStone', '漂白石（排泄）'],
  ['Crab', '抛壳蟹', 'Sand', '沙子（排泄）'],
  ['CrabFreshWater', '沙泥蟹', 'Sand', '沙子（排泄）'],
  ['CrabWood', '木壳蟹', 'Sand', '沙子（排泄）'],
  ['DieselMoo', '魁梧海牛', 'RefinedLipid', '精炼脂（乳汁）'],
  ['DivergentBeetle', '甜素甲虫', 'Sucrose', '蔗糖（排泄）'],
  ['DivergentWorm', '虫果果虫', 'Mud', '泥（排泄）'],
  ['Drecko', '毛鳞壁虎', 'BasicFabric', '芦苇纤维（剪毛）'],
  ['DreckoPlastic', '滑鳞壁虎', 'Polypropylene', '塑料（剪毛）'],
  ['GlassDeer', '碎晶狐鹿', 'Glass', '玻璃（剪毛）'],
  ['Glom', '疫病章鱼', 'ContaminatedOxygen', '污染氧（排放）'],
  ['GoldBelly', '皇犸兔', 'GoldBellyCrown', '皇犸兔头冠（剪毛）'],
  ['HatchHard', '石壳哈奇', 'Carbon', '煤炭（排泄）'],
  ['HatchMetal', '光滑哈奇', 'Carbon', '煤炭（排泄）'],
  ['HatchVeggie', '草质哈奇', 'Carbon', '煤炭（排泄）'],
  ['IceBelly', '绒犸兔', 'BasicFabric', '纤维（剪毛）'],
  ['LightBugBlack', '深渊虫', null],
  ['LightBugBlue', '天蓝虫', null],
  ['LightBug', '发光虫', null],
  ['LightBugCrystal', '光耀虫', null],
  ['LightBugOrange', '阳光虫', null],
  ['LightBugPink', '珊瑚虫', null],
  ['LightBugPurple', '皇家虫', null],
  ['Mole', '锹环田鼠', 'Regolith', '浮土（排泄）'],
  ['MoleDelicacy', '珍馐田鼠', 'Ginger', '生姜（剪毛）'],
  ['Moo', '释气海牛', 'Methane', '天然气（排泄）'],
  ['Mosquito', '蚋虱', null],
  ['OilFloater', '浮油生物', 'CrudeOil', '原油（排泄）'],
  ['OilFloaterDecor', '长毛浮油生物', 'Meat', '肉（成体出栏）'],
  ['OilFloaterHighTemp', '熔岩浮油生物', 'Petroleum', '石油（排泄）'],
  ['PacuCleaner', '大嘴鱼', 'FishMeat', '鱼肉（成体出栏）'],
  ['Pacu', '帕库鱼', 'FishMeat', '鱼肉（成体出栏）'],
  ['PacuTropical', '热带帕库鱼', 'FishMeat', '鱼肉（成体出栏）'],
  ['ParrotFish', '灯喙鱼', 'FishMeat', '鱼肉（成体出栏）'],
  ['PrehistoricPacu', '颚鱼', 'FishMeat', '鱼肉（成体出栏）'],
  ['PufferFish', '鼓气鱼', 'Oxygen', '氧气（排放）'],
  ['PuftAlpha', '贵族飞鱼', 'SlimeMold', '菌泥（排泄）', '贵族飞鱼也可按气体种类排出漂白石或氧石，本条目只统计菌泥路线。'],
  ['PuftBleachstone', '洁净飞鱼', 'BleachStone', '漂白石（排泄）'],
  ['Puft', '喷浮飞鱼', 'SlimeMold', '菌泥（排泄）'],
  ['PuftOxylite', '厚壳飞鱼', 'OxyRock', '氧石（排泄）'],
  ['Raptor', '霸王鹦', 'FeatherFabric', '羽毛纤维（剪毛）'],
  ['SeaFairy', '藻蝌蚪', 'Nori', '海带（成体出栏）'],
  ['SeaHorse', '海马', 'FishMeat', '鱼肉（成体出栏）'],
  ['Seal', '栓角海豹', 'Ethanol', '乙醇（排泄）'],
  ['SeaTurtle', '矿甲龟', 'IronOre', '铁矿（剪毛）'],
  ['Snail', '缓螺', 'Dirt', '泥土（排泄）'],
  ['SnailIron', '金螺', 'Obsidian', '黑曜石（排泄）'],
  ['Squid', '彩斑鱿', 'SquidMeat', '鱿鱼肉（成体出栏）'],
  ['SquirrelAquatic', '树鼠鱼', 'Coquina', '贝壳岩（排泄）'],
  ['Squirrel', '树鼠', 'Dirt', '泥土（排泄）'],
  ['SquirrelHug', '毛绒树鼠', 'Dirt', '泥土（排泄）'],
  ['Staterpillar', '电弧蛞蝓', 'Iron', '精炼金属（代表铁）', '电弧蛞蝓按所吃金属矿石产出不同精炼金属；本条目以铁为代表。'],
  ['StaterpillarGas', '烟雾蛞蝓', null, null, '主要储存气体，不直接产出单一物质。'],
  ['StaterpillarLiquid', '海绵蛞蝓', null, null, '主要储存液体，不直接产出单一物质。'],
  ['Stego', '尖块兽', 'Peat', '泥炭（排泄）'],
  ['WoodDeer', '狐鹿', 'WoodLog', '木材（鹿角）'],
]
for (const [id, name, productId, productLabel, extraNote] of animalSources) {
  const productName = productId ? (productLabel ?? resourceMap.get(productId)?.name ?? productId) : null
  addContinuous({
    id: `animal:${id}`, name, variant: productName ? `养殖产出 · ${productName}` : '非产出型动物',
    producerId: id, producerName: name, producerKind: 'critter', unit: '只', category: 'critter',
    inputs: [], outputs: productId ? [[productId, 0, productLabel ?? productName]] : [],
    runBehavior: 'natural', switchable: false, defaultMode: 'natural',
    source: `Assembly-CSharp/${id}Config.cs`, basis: '按实际养殖规模填写长期平均获取速率（kg/s）；按 600 秒/周期换算为 kg/周期，未填写保持待补参数。',
    notes: [productId ? `仅统计${productName}；未模拟繁殖、幼体成长、饲料消耗与收集周期。` : '该动物主要提供光照、装饰或环境效果，没有可计量的固定物质产出。', ...(extraNote ? [extraNote] : [])],
    tags: ['小动物', name, ...(productName ? [productName] : [])],
  })
}
addContinuous({
  id: 'Duplicant.standard', name: '复制人', variant: '标准呼吸', producerId: 'Duplicant', producerName: '复制人', producerKind: 'duplicant', unit: '名', category: 'duplicant',
  inputs: [['Oxygen', 0.1, '氧气（连续正常呼吸）']], outputs: [['CarbonDioxide', 0.002, '二氧化碳（呼出）']],
  runBehavior: 'continuous', switchable: false, defaultMode: 'natural',
  conditions: [{ id: 'atmosphere', label: '呼吸介质', kind: 'atmosphere', required: '可呼吸气体' }, { id: 'traits', label: '复制人类型', kind: 'other', required: '标准复制人，无特质修正' }],
  source: 'Assembly-CSharp/BaseMinionConfig.cs:105; TUNING/DUPLICANTSTATS.cs:224–226; OxygenBreather.cs:188–194', basis: '标准复制人连续正常呼吸 600 秒：耗氧 60 kg，按 0.02 转换比例呼出 CO₂ 1.2 kg。',
  notes: ['复制人不可用「按需/满负荷」启停逻辑；按整名基础产能计算，目标 1 kg/周期时 1 人产 1.2 kg，富余 0.2 kg。'], tags: ['复制人', '氧气', '二氧化碳', '核心算例'],
})

// Additional continuous processors for breadth and traceability.
addContinuous({
  id: 'Electrolyzer.water', name: '电解器', variant: '水电解',
  producerId: 'Electrolyzer', producerName: '电解器', inputs: [['Water', 1]], outputs: [['Oxygen', 0.888], ['Hydrogen', 0.112]],
  powerW: 120, exhaustKdtu: 0.25, selfHeatKdtu: 1,
  source: 'Assembly-CSharp/ElectrolyzerConfig.cs', basis: '1 kg/s 水 → 0.888 kg/s 氧气 + 0.112 kg/s 氢气；耗电 120 W，排热 0.25、自热 1 kDTU/s。',
  tags: ['氧气', '氢气', '电力', '热'],
})
addContinuous({
  id: 'AlgaeDistillery.slime', name: '藻类蒸馏器', variant: '菌泥 → 藻类',
  producerId: 'AlgaeDistillery', producerName: '藻类蒸馏器', inputs: [['SlimeMold', 0.6]], outputs: [['Algae', 0.2], ['DirtyWater', 0.4]],
  powerW: 120, exhaustKdtu: 0.5, selfHeatKdtu: 1,
  source: 'Assembly-CSharp/AlgaeDistilleryConfig.cs', basis: '0.6 kg/s 菌泥 → 0.2 kg/s 藻类 + 0.4 kg/s 污染水；耗电 120 W。',
  tags: ['藻类', '污染水', '电力'],
})
addContinuous({
  id: 'FertilizerMaker.fertilizer', name: '肥料合成器', variant: '肥料',
  producerId: 'FertilizerMaker', producerName: '肥料合成器',
  inputs: [['DirtyWater', 0.039], ['Dirt', 0.065], ['Phosphorite', 0.026]], outputs: [['Fertilizer', 0.12]],
  powerW: 120, exhaustKdtu: 1, selfHeatKdtu: 2,
  source: 'Assembly-CSharp/FertilizerMakerConfig.cs', basis: '0.039 kg/s 污染水 + 0.065 kg/s 泥土 + 0.026 kg/s 磷矿 → 0.12 kg/s 肥料，耗电 120 W。',
  tags: ['肥料', '多输入'],
})
addContinuous({
  id: 'SublimationStation.pollutedDirt', name: '升华站', variant: '污染土 → 污染氧', producerId: 'SublimationStation', producerName: '升华站',
  inputs: [['ToxicSand', 1]], outputs: [['ContaminatedOxygen', 0.66]], requiredDlc: ['EXPANSION1_ID'],
  source: 'Assembly-CSharp/SublimationStationConfig.cs', basis: 'DLC《眼冒金星》：1 kg/s 污染土 → 0.66 kg/s 污染氧。',
  tags: ['DLC', '眼冒金星', '氧气'],
})
addContinuous({
  id: 'Campfire.buildingWood', name: '营火', variant: '木料燃烧', producerId: 'Campfire', producerName: '营火',
  inputs: [['WoodLog', 0.025, '木材（BuildingWood 标签燃料）']], outputs: [['CarbonDioxide', 0.004]], requiredDlc: ['DLC2_ID'],
  runBehavior: 'controllable', switchable: true,
  source: 'Assembly-CSharp/CampfireConfig.cs', basis: 'DLC2《寒霜行星包》：0.025 kg/s 建筑木料 → 0.004 kg/s 二氧化碳；基础排热为 0。',
  tags: ['DLC', '寒霜行星包', '燃烧'],
})
addBatch({
  id: 'DataMiner.databank', name: '数据挖掘器', variant: '塑料 → 数据磁盘', producerId: 'DataMiner', producerName: '数据挖掘器',
  inputs: [['Polypropylene', 5, '塑料']], outputs: [['Databank', 1, '数据磁盘']], workSeconds: 200, powerW: 1000, exhaustKdtu: 0.5, selfHeatKdtu: 3,
  requiredDlc: ['DLC3_ID'], labor: { role: '操作员', workers: 1, continuous: true, note: '需要复制人操作。' },
  source: 'Assembly-CSharp/DataMinerConfig.cs', basis: 'DLC3《仿生增幅包》：5 kg 塑料 → 1 数据磁盘，基础工时 200 秒，耗电 1000 W，排热 0.5、自热 3 kDTU/s。',
  tags: ['DLC', '仿生增幅包', '批量'],
})
addContinuous({
  id: 'PeatGenerator.peat', name: '泥炭发电机', variant: '泥炭',
  producerId: 'PeatGenerator', producerName: '泥炭发电机',
  inputs: [['Peat', 1]], outputs: [['CarbonDioxide', 0.04, '二氧化碳（直接排入环境）'], ['DirtyWater', 0.2, '污染水（环境排放）']],
  generatedW: 480, exhaustKdtu: 4, selfHeatKdtu: 0.5, requiredDlc: ['DLC4_ID'],
  source: 'Assembly-CSharp/PeatGeneratorConfig.cs', basis: 'DLC4《史前行星包》：1 kg/s 泥炭 → CO₂ 0.04 kg/s + 污染水 0.2 kg/s，发电 480 W。',
  tags: ['DLC', '史前行星包', '电力', '燃烧'],
})
addContinuous({
  id: 'RubberMaker.latex', name: '橡胶制造机', variant: '乳胶 → 橡胶', producerId: 'RubberMaker', producerName: '橡胶制造机',
  inputs: [['Latex', 100 / 40, '乳胶']], outputs: [['Rubber', 100 / 40, '橡胶'], ['CarbonDioxide', 0.05]],
  workSeconds: 40, powerW: 480, exhaustKdtu: 1, selfHeatKdtu: 16, requiredDlc: ['DLC5_ID'],
  source: 'Assembly-CSharp/RubberMakerConfig.cs', basis: 'DLC5《水生行星包》：每批 40 秒，100 kg 乳胶 → 100 kg 橡胶，期间副产 CO₂ 0.05 kg/s；耗电 480 W，排热 1、自热 16 kDTU/s。',
  tags: ['DLC', '水生行星包', '橡胶', '热'],
})

// ---------- U60 source extraction: converters, generators and complex fabricators -----

const sourceDir = sourceRoot && existsSync(path.join(sourceRoot, 'Assembly-CSharp')) ? path.join(sourceRoot, 'Assembly-CSharp') : null
const sourceTexts = new Map()
const buildingSpecs = new Map()
const classIds = new Map()

function stripComments(text) {
  let out = '', i = 0, quote = null
  while (i < text.length) {
    const ch = text[i], next = text[i + 1]
    if (quote) {
      out += ch
      if (ch === '\\') { out += next ?? ''; i += 2; continue }
      if (ch === quote) quote = null
      i++; continue
    }
    if (ch === '"' || ch === "'") { quote = ch; out += ch; i++; continue }
    if (ch === '/' && next === '/') { while (i < text.length && text[i] !== '\n') i++; continue }
    if (ch === '/' && next === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i += 2; continue }
    out += ch; i++
  }
  return out
}

function dlcListFromText(text) {
  const map = { EXPANSION1: 'EXPANSION1_ID', EXPANSION1_ID: 'EXPANSION1_ID', DLC2: 'DLC2_ID', DLC2_ID: 'DLC2_ID', DLC3: 'DLC3_ID', DLC3_ID: 'DLC3_ID', DLC4: 'DLC4_ID', DLC4_ID: 'DLC4_ID', DLC5: 'DLC5_ID', DLC5_ID: 'DLC5_ID' }
  return [...new Set([...text.matchAll(/DlcManager\.(EXPANSION1_ID|DLC2_ID|DLC3_ID|DLC4_ID|DLC5_ID|EXPANSION1|DLC2|DLC3|DLC4|DLC5)\b/g)].map(match => map[match[1]]).filter(Boolean))]
}

function numericConstants(text) {
  const vars = {}
  for (const match of text.matchAll(/(?:(?:public|private|protected|internal)\s+)?(?:static\s+)?(?:readonly\s+)?(?:const\s+)?(?:float|double|int|short)\s+([A-Za-z_]\w*)\s*=\s*([^;]+);/g)) {
    if (!(match[1] in vars)) vars[match[1]] = match[2].trim()
  }
  return vars
}

function symbolicConstants(text) {
  const vars = {}
  for (const match of text.matchAll(/(?:(?:public|private|protected|internal)\s+)?(?:static\s+)?(?:readonly\s+)?(?:const\s+)?(?:Tag|SimHashes|string)\s+([A-Za-z_]\w*)\s*=\s*([^;]+);/g)) {
    if (!(match[1] in vars)) vars[match[1]] = match[2].trim()
  }
  for (const match of text.matchAll(/(?:^|\n)\s*(?:Tag|SimHashes|var)\s+([a-z_]\w*)\s*=\s*([^;]+);/g)) {
    if (!(match[1] in vars)) vars[match[1]] = match[2].trim()
  }
  return vars
}

function evalNumber(expression, vars, depth = 0) {
  if (expression == null || depth > 12) return null
  let expressionText = String(expression).trim().replace(/;$/, '')
  if (!expressionText) return null
  // Static crop yields use Unity rounding helpers inside otherwise constant expressions.
  if (/Mathf\.(?:RoundToInt|FloorToInt|CeilToInt)\s*\(/.test(expressionText)) {
    expressionText = expressionText.replace(/Mathf\.(RoundToInt|FloorToInt|CeilToInt)\s*\(([^()]+)\)/g, (_whole, mode, inner) => {
      const value = evalNumber(inner, vars, depth + 1)
      if (value == null) return '\u0000'
      const rounded = mode === 'FloorToInt' ? Math.floor(value) : mode === 'CeilToInt' ? Math.ceil(value) : Math.round(value)
      return String(rounded)
    })
    if (expressionText.includes('\u0000')) return null
    return evalNumber(expressionText, vars, depth + 1)
  }
  if (/^(?:TUNING\.)?FOOD\.RECIPES\.STANDARD_COOK_TIME$/.test(expressionText)) return 50
  if (/^[\d.\s+\-*/()eEfFdDmM]+$/.test(expressionText) && !/[A-Za-z_]{2,}/.test(expressionText.replace(/[fFdDmM]/g, ''))) {
    try { const value = Function(`"use strict"; return (${expressionText.replace(/(\d(?:\.\d+)?)[fFdDmM]\b/g, '$1')});`)(); return Number.isFinite(value) ? value : null } catch { return null }
  }
  const token = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.exec(expressionText)
  if (token) {
    const key = expressionText.replace(/^this\./, '')
    if (key in vars) return evalNumber(vars[key], vars, depth + 1)
    return null
  }
  let replaced = expressionText.replace(/\b(\d(?:\.\d+)?)[fFdDmM]\b/g, '$1')
  replaced = replaced.replace(/\b[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\b/g, name => {
    const value = evalNumber(name, vars, depth + 1)
    return value == null ? '\u0000' : `(${value})`
  })
  if (replaced.includes('\u0000') || !/^[\d.\s+\-*/()eE]+$/.test(replaced)) return null
  try { const value = Function(`"use strict"; return (${replaced});`)(); return Number.isFinite(value) ? value : null } catch { return null }
}

const categoryTagMap = {
  Water: 'Water', Dirt: 'Dirt', Methane: 'Methane', CombustibleGas: 'Methane', CombustibleLiquid: 'Petroleum',
  PlastifiableLiquid: 'Petroleum', AnyWater: 'Water', Compostable: 'Compostable', Filter: 'Sand',
  // U60 element YAML: WoodLog, FabricatedWood and PalmWood all carry this tag.
  // WoodLog is the harvestable lumber representative; other two remain separate fuel variants.
  BuildingWood: 'WoodLog',
  // GameTags.BasicRefinedMetals is the single-element tag set containing Iron.
  BasicRefinedMetals: 'Iron',
}

function normalizeTagResource(name) {
  if (!name) return null
  const cleaned = name.replace(/^"|"$/g, '')
  if (categoryTagMap[cleaned]) return categoryTagMap[cleaned]
  if (cleaned === 'Filter') return 'Sand'
  if (cleaned === 'Vacuum' || cleaned === 'Void') return null
  return cleaned
}

function resolveResourceExpression(expression, vars, depth = 0) {
  if (expression == null || depth > 10) return null
  const text = String(expression).trim()
  if (!text) return null
  let match = /\bSimHashes\.(\w+)/.exec(text)
  if (match) return normalizeTagResource(match[1])
  match = /\bnew Tag\s*\(\s*"([^"]+)"\s*\)/.exec(text)
  if (match) return normalizeTagResource(match[1])
  match = /^"([^"]+)"(?:\.ToTag\(\))?$/.exec(text)
  if (match) return normalizeTagResource(match[1])
  match = /\bGameTags\.(\w+)/.exec(text)
  if (match) return normalizeTagResource(match[1])
  match = /\bTagManager\.Create\s*\(\s*"([^"]+)"\s*\)/.exec(text)
  if (match) return normalizeTagResource(match[1])
  match = /\bnew Tag\s*\[[^\]]*\]\s*\{\s*"([^"]+)"/.exec(text)
  if (match) return normalizeTagResource(match[1])
  match = /^([A-Za-z_]\w*)\.ID$/.exec(text)
  if (match && classIds.has(match[1])) return normalizeTagResource(classIds.get(match[1]))
  if (match && match[1].endsWith('Config')) return normalizeTagResource(match[1].slice(0, -6))
  match = /^([A-Za-z_]\w*)\.TAG$/.exec(text)
  if (match && classIds.has(match[1])) return normalizeTagResource(classIds.get(match[1]))
  const tokenMatch = /^([A-Za-z_]\w*)(?:\.tag|\.CreateTag\(\))?$/.exec(text)
  if (tokenMatch) {
    const key = tokenMatch[1]
    if (key in vars) return resolveResourceExpression(vars[key], vars, depth + 1)
    if (classIds.has(key)) return normalizeTagResource(classIds.get(key))
  }
  if (/\.tag$/.test(text)) {
    const inner = text.replace(/\.tag$/, '')
    const fromInner = resolveResourceExpression(inner, vars, depth + 1)
    if (fromInner) return fromInner
  }
  return null
}

function balancedCallArguments(text, startIndex) {
  let depth = 1, i = startIndex, quote = null
  const args = []
  let current = ''
  while (i < text.length && depth > 0) {
    const ch = text[i]
    if (quote) {
      current += ch
      if (ch === '\\') { current += text[i + 1] ?? ''; i += 2; continue }
      if (ch === quote) quote = null
      i++; continue
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; i++; continue }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; if (depth > 1) current += ch; i++; continue }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth--
      if (depth === 0) { args.push(current.trim()); break }
      current += ch; i++; continue
    }
    if (ch === ',' && depth === 1) { args.push(current.trim()); current = ''; i++; continue }
    current += ch; i++
  }
  return { args: args.filter((arg, index, list) => !(index === list.length - 1 && arg === '')), end: i + 1 }
}

function extractCalls(text, marker) {
  const calls = []
  let from = 0
  while (true) {
    const index = text.indexOf(marker, from)
    if (index < 0) break
    const { args, end } = balancedCallArguments(text, index + marker.length)
    calls.push({ index, args })
    from = end
  }
  return calls
}

if (sourceDir) {
  for (const fileName of readdirSync(sourceDir).filter(name => name.endsWith('.cs'))) {
    sourceTexts.set(fileName, stripComments(readText(path.join(sourceDir, fileName))))
  }
  for (const fileName of readdirSync(sourceDir).filter(name => name.endsWith('.cs'))) {
    const raw = readText(path.join(sourceDir, fileName))
    const className = fileName.replace(/\.cs$/, '')
    const idMatch = /public\s+const\s+string\s+ID\s*=\s*"([^"]+)"/.exec(raw) ?? /public\s+const\s+string\s+ID\s*=\s*"([^"]+)"/.exec(sourceTexts.get(fileName) ?? '')
    if (idMatch) classIds.set(className, idMatch[1])
  }
  for (const [fileName, text] of sourceTexts) {
    if (!/:\s*IBuildingConfig\b/.test(text)) continue
    const idMatch = /public\s+const\s+string\s+ID\s*=\s*"([^"]+)"/.exec(text)
    if (!idMatch) continue
    const id = idMatch[1]
    const number = pattern => {
      const match = pattern.exec(text)
      return match ? evalNumber(match[1], numericConstants(text)) : null
    }
    const powerW = number(/EnergyConsumptionWhenActive\s*=\s*([^;]+);/) ?? 0
    const generatedW = number(/GeneratorWattageRating\s*=\s*([^;]+);/) ?? 0
    const exhaust = number(/ExhaustKilowattsWhenActive\s*=\s*([^;]+);/) ?? 0
    const selfHeat = number(/SelfHeatKilowattsWhenActive\s*=\s*([^;]+);/) ?? 0
    const dlcs = dlcListFromText(text)
    buildingSpecs.set(id, {
      id, name: buildingNames.get(id.toUpperCase()) ?? prefabNames.get(id.toUpperCase()) ?? id,
      powerW: powerW ?? 0, generatedW: generatedW ?? 0, exhaustKdtu: exhaust ?? 0, selfHeatKdtu: selfHeat ?? 0,
      labor: /(?:isManuallyOperated|duplicantOperated)\s*=\s*true|ComplexFabricatorWorkable/.test(text),
      requiredDlc: dlcs, sourceFile: fileName,
    })
  }
}

function sourceRecipeSlug(parts) {
  return parts.join('-').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 120)
}

function existingRecipeSignature(producerId, inputs, outputs) {
  const canonical = ports => ports.map(p => `${p.resourceId}:${Number(p.rate ?? p.amount ?? 0).toFixed(6)}`).sort().join(',')
  return [producerId, canonical(inputs), canonical(outputs)].join('|')
}
const recipeSignatures = new Set(recipes.map(recipe => existingRecipeSignature(recipe.producerId, recipe.inputs, recipe.outputs)))

function addExtractedContinuous(spec, raw) {
  const inputs = raw.inputs.filter(port => port.resourceId && port.rate > 0)
  const outputs = raw.outputs.filter(port => port.resourceId && port.rate > 0)
  if (!inputs.length || (!outputs.length && !raw.allowNoOutputs)) return
  for (const port of [...inputs, ...outputs]) ensureResource(port.resourceId)
  const signature = existingRecipeSignature(spec.id, inputs, outputs)
  if (recipeSignatures.has(signature)) return
  recipeSignatures.add(signature)
  const inputLabel = inputs.map(port => resourceMap.get(port.resourceId).name).join(' + ')
  const outputLabel = outputs.map(port => resourceMap.get(port.resourceId).name).join(' + ')
  const baseId = `source:${spec.id}:${sourceRecipeSlug([...inputs.map(p => p.resourceId), 'to', ...outputs.map(p => p.resourceId)])}`
  let id = baseId, suffix = 2
  while (recipes.some(recipe => recipe.id === id)) id = `${baseId}:${suffix++}`
  addContinuous({
    id, name: spec.name, variant: outputs.length === 1 ? `${inputLabel} → ${outputLabel}` : `${inputLabel} → ${outputLabel}`,
    producerId: spec.id, producerName: spec.name, iconKey: spec.id,
    inputs: inputs.map(port => [port.resourceId, port.rate, port.label]),
    outputs: outputs.map(port => [port.resourceId, port.rate, port.label]),
    powerW: spec.powerW, generatedW: spec.generatedW, exhaustKdtu: spec.exhaustKdtu, selfHeatKdtu: spec.selfHeatKdtu,
    labor: spec.labor ? { role: '操作员', workers: 1, continuous: true, note: 'U60 配置为人工操作设备，需全程值守。' } : null,
    requiredDlc: spec.requiredDlc, source: `Assembly-CSharp/${spec.sourceFile}`, basis: raw.basis,
    notes: ['由 U60 配置源码自动提取；按额定连续速率计算。'], tags: ['源码提取', raw.kind],
  })
}

if (sourceDir) {
  for (const [fileName, text] of sourceTexts) {
    if (!/:\s*IBuildingConfig\b/.test(text)) continue
    const idMatch = /public\s+const\s+string\s+ID\s*=\s*"([^"]+)"/.exec(text)
    if (!idMatch) continue
    const spec = buildingSpecs.get(idMatch[1])
    if (!spec) continue
    const vars = { ...numericConstants(text), ...symbolicConstants(text) }

    // ElementConverter groups: consumed block immediately followed by its output block.
    const groups = []
    const blocks = []
    for (const match of text.matchAll(/consumedElements\s*=\s*new ElementConverter\.ConsumedElement\s*\[[^\]]*\]\s*\{([\s\S]*?)\}\s*;/g)) blocks.push({ kind: 'in', index: match.index, body: match[1] })
    for (const match of text.matchAll(/outputElements\s*=\s*new ElementConverter\.OutputElement\s*\[[^\]]*\]\s*\{([\s\S]*?)\}\s*;/g)) blocks.push({ kind: 'out', index: match.index, body: match[1] })
    blocks.sort((a, b) => a.index - b.index)
    for (const block of blocks) {
      if (block.kind === 'in') {
        const calls = extractCalls(block.body, 'new ElementConverter.ConsumedElement(')
        const inputs = calls.map(call => ({ resourceId: resolveResourceExpression(call.args[0], vars), rate: evalNumber(call.args[1], vars) }))
        groups.push({ inputs, outputs: [], index: block.index })
      } else if (groups.length) {
        const calls = extractCalls(block.body, 'new ElementConverter.OutputElement(')
        const outputs = calls.map(call => ({ resourceId: resolveResourceExpression(call.args[1], vars), rate: evalNumber(call.args[0], vars), temperatureK: evalNumber(call.args[2], vars) }))
        const target = groups[groups.length - 1]
        target.outputs.push(...outputs)
      }
    }
    for (const group of groups) {
      if (process.env.DEBUG_EXTRACT) console.error('CONV', spec.id, JSON.stringify(group))
      if (group.inputs.some(port => !port.resourceId || port.rate == null || port.rate <= 0)) continue
      if (group.outputs.some(port => !port.resourceId || port.rate == null || port.rate <= 0)) continue
      const inputSummary = group.inputs.map(port => `${resourceMap.get(port.resourceId)?.name ?? (ensureResource(port.resourceId).name)} ${round(port.rate, 6)} kg/s`).join(' + ')
      const outputSummary = group.outputs.map(port => `${resourceMap.get(port.resourceId)?.name ?? (ensureResource(port.resourceId).name)} ${round(port.rate, 6)} kg/s`).join(' + ')
      addExtractedContinuous(spec, { kind: 'element-converter', inputs: group.inputs, outputs: group.outputs, basis: `U60 ElementConverter：${inputSummary} → ${outputSummary}。` })
    }

    // EnergyGenerator simple and explicit formulas.
    for (const call of extractCalls(text, 'EnergyGenerator.CreateSimpleFormula(')) {
      const input = { resourceId: resolveResourceExpression(call.args[0], vars), rate: evalNumber(call.args[1], vars) }
      const outputs = []
      for (let i = 3; i < call.args.length - 1; i++) {
        if (!/SimHashes\.|GameTagExtensions|\.CreateTag\(\)/.test(call.args[i])) continue
        const outRes = resolveResourceExpression(call.args[i], vars)
        const outRate = evalNumber(call.args[i + 1], vars)
        if (outRes && outRate != null && outRate > 0) { outputs.push({ resourceId: outRes, rate: outRate }); break }
      }
      if (input.resourceId && input.rate > 0) {
        addExtractedContinuous(spec, { kind: 'energy-generator', inputs: [input], outputs: outputs.filter(port => port.rate > 0), allowNoOutputs: !outputs.length, basis: `U60 EnergyGenerator 简化公式：${resourceMap.get(input.resourceId)?.name ?? ensureResource(input.resourceId).name} ${round(input.rate, 6)} kg/s，额定发电 ${spec.generatedW} W。` })
      }
    }
    for (const match of text.matchAll(/new EnergyGenerator\.Formula\s*\{([\s\S]*?)\n\s*\};/g)) {
      const formula = match[1]
      const inputs = extractCalls(formula, 'new EnergyGenerator.InputItem(').map(call => ({ resourceId: resolveResourceExpression(call.args[0], vars), rate: evalNumber(call.args[1], vars) }))
      const outputs = extractCalls(formula, 'new EnergyGenerator.OutputItem(').map(call => ({ resourceId: resolveResourceExpression(call.args[0], vars), rate: evalNumber(call.args[1], vars), temperatureK: evalNumber(call.args[4], vars) }))
      if (inputs.length && inputs.every(port => port.resourceId && port.rate > 0) && outputs.every(port => port.resourceId && port.rate > 0)) {
        addExtractedContinuous(spec, { kind: 'energy-generator', inputs, outputs, basis: `U60 EnergyGenerator 显式公式：${inputs.map(port => `${resourceMap.get(port.resourceId)?.name ?? ensureResource(port.resourceId).name} ${round(port.rate, 6)} kg/s`).join(' + ')} → ${outputs.map(port => `${resourceMap.get(port.resourceId)?.name ?? ensureResource(port.resourceId).name} ${round(port.rate, 6)} kg/s`).join(' + ') || '无质量产出'}，额定发电 ${spec.generatedW} W。` })
      }
    }
  }
}

// ComplexFabricator / ComplexRecipe extraction. Arrays are resolved to the latest
// declaration before each constructor call; dynamic loop recipes stay in the raw
// inventory unless explicitly covered below.
if (sourceDir) {
  let extractedComplex = 0
  for (const [fileName, text] of sourceTexts) {
    if (!text.includes('new ComplexRecipe(')) continue
    const vars = { ...numericConstants(text), ...symbolicConstants(text) }
    const declarations = []
    for (const match of text.matchAll(/ComplexRecipe\.RecipeElement\[\]\s+([A-Za-z_]\w*)\s*=\s*new ComplexRecipe\.RecipeElement\s*\[[^\]]*\]\s*\{([\s\S]*?)\n\s*\}\s*;/g)) {
      declarations.push({ name: match[1], index: match.index, body: match[2] })
    }
    const declarationFor = (name, before) => {
      let found = null
      for (const item of declarations) if (item.name === name && item.index < before) found = item
      return found
    }
    const elementArrayBody = (expression, callIndex) => {
      const value = expression.trim()
      const nameMatch = /^([A-Za-z_]\w*)$/.exec(value)
      if (nameMatch) return declarationFor(nameMatch[1], callIndex)?.body ?? null
      if (/^new ComplexRecipe\.RecipeElement\s*\[/.test(value)) {
        const brace = value.indexOf('{')
        if (brace < 0) return null
        const close = value.lastIndexOf('}')
        return close > brace ? value.slice(brace + 1, close) : null
      }
      return null
    }
    const parseElementArray = (body, callIndex) => {
      if (!body) return null
      const elements = []
      for (const call of extractCalls(body, 'new ComplexRecipe.RecipeElement(')) {
        if (call.args.length < 2) return null
        const resourceId = resolveResourceExpression(call.args[0], vars)
        const amount = evalNumber(call.args[1], vars)
        if (!resourceId || amount == null || amount <= 0) return null
        elements.push({ resourceId, amount })
      }
      void callIndex
      return elements.length ? elements : null
    }
    const calls = extractCalls(text, 'new ComplexRecipe(')
    for (let callIndex = 0; callIndex < calls.length; callIndex++) {
      const call = calls[callIndex]
      if (call.args.length < 3) continue
      const recipeIdExpression = call.args[0]
      const inputs = parseElementArray(elementArrayBody(call.args[1], call.index), call.index)
      const outputs = parseElementArray(elementArrayBody(call.args[2], call.index), call.index)
      if (!inputs || !outputs) continue
      const tailStart = call.index
      const tailEnd = callIndex + 1 < calls.length ? calls[callIndex + 1].index : Math.min(text.length, tailStart + 2400)
      const tail = text.slice(call.index, Math.max(tailEnd, call.index + 400))
      const idMatch = /MakeRecipeID\s*\(\s*"([^"]+)"/.exec(recipeIdExpression)
        ?? /new ComplexRecipe\s*\(\s*"([^"]+)"/.exec(text.slice(call.index, call.index + 240))
      if (!idMatch) continue
      const fabricatorId = idMatch[1]
      const timeMatch = /\btime\s*=\s*([^,;}\n]+)/.exec(tail)
      const explicitAssignment = new RegExp(`(?:${fileName.replace(/\.cs$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|complexRecipe|recipe)\\s*\\.time\\s*=\\s*([^;]+);`).exec(tail)
      const timeExpression = explicitAssignment?.[1] ?? timeMatch?.[1]
      const workSeconds = evalNumber(timeExpression, vars)
      if (workSeconds == null || workSeconds <= 0) {
        if (process.env.DEBUG_EXTRACT) console.error('COMPLEX-TIME', fileName, fabricatorId, timeExpression)
        continue
      }
      const spec = buildingSpecs.get(fabricatorId) ?? {
        id: fabricatorId, name: buildingNames.get(fabricatorId.toUpperCase()) ?? prefabNames.get(fabricatorId.toUpperCase()) ?? fabricatorId,
        powerW: 0, generatedW: 0, exhaustKdtu: 0, selfHeatKdtu: 0, labor: false, requiredDlc: [], sourceFile: fileName,
      }
      for (const port of [...inputs, ...outputs]) ensureResource(port.resourceId)
      const signature = existingRecipeSignature(spec.id, inputs.map(p => ({ resourceId: p.resourceId, amount: p.amount })), outputs.map(p => ({ resourceId: p.resourceId, amount: p.amount })))
      if (recipeSignatures.has(signature)) continue
      recipeSignatures.add(signature)
      const inputLabel = inputs.map(port => resourceMap.get(port.resourceId).name).join(' + ')
      const outputLabel = outputs.map(port => resourceMap.get(port.resourceId).name).join(' + ')
      const baseId = `source:${spec.id}:batch:${sourceRecipeSlug([...inputs.map(p => p.resourceId), 'to', ...outputs.map(p => p.resourceId)])}`
      let id = baseId, suffix = 2
      while (recipes.some(recipe => recipe.id === id)) id = `${baseId}:${suffix++}`
      // Config files can mention several DLCs for unrelated creature/ore branches.
      // Do not smear those mentions across every recipe in the same fabricator.
      const dlcs = []
      addBatch({
        id, name: spec.name, variant: `${inputLabel} → ${outputLabel}`, producerId: spec.id, producerName: spec.name,
        inputs: inputs.map(port => [port.resourceId, port.amount]), outputs: outputs.map(port => [port.resourceId, port.amount]),
        workSeconds, powerW: spec.powerW, generatedW: spec.generatedW, exhaustKdtu: spec.exhaustKdtu, selfHeatKdtu: spec.selfHeatKdtu,
        labor: spec.labor ? { role: '操作员', workers: 1, continuous: true, note: 'U60 配置为人工操作制造设备，每批需全程值守。' } : null,
        requiredDlc: dlcs, source: `Assembly-CSharp/${fileName}`, basis: `U60 ComplexRecipe：每批 ${inputs.map(port => `${resourceMap.get(port.resourceId).name} ${round(port.amount, 6)} kg`).join(' + ')} → ${outputs.map(port => `${resourceMap.get(port.resourceId).name} ${round(port.amount, 6)} kg`).join(' + ')}，基础工时 ${round(workSeconds, 3)} 秒。`,
        notes: ['由 U60 ComplexRecipe 源码自动提取；多选一材料或动态质量循环未自动展开时不会出现在本规则中。'], tags: ['源码提取', 'complex-recipe'],
      })
      extractedComplex++
    }
  }
  if (process.env.DEBUG_EXTRACT) console.error('COMPLEX-COUNT', extractedComplex)
}

// Batch recipes whose C# recipe lists are generated by loops or runtime material
// selectors. The values below mirror the fixed U60 branches in the referenced configs.
const batchLabor = note => ({ role: '操作员', workers: 1, continuous: true, note })
const manualBatch = ({ id, name, variant, producerId, inputs, outputs, workSeconds, powerW = 0, generatedW = 0, exhaustKdtu = 0, selfHeatKdtu = 0, labor = null, requiredDlc = [], source, basis, notes = [] }) => {
  for (const port of [...inputs, ...outputs]) ensureResource(port[0])
  const signature = existingRecipeSignature(producerId, inputs.map(port => ({ resourceId: port[0], amount: port[1] })), outputs.map(port => ({ resourceId: port[0], amount: port[1] })))
  if (recipeSignatures.has(signature)) return
  recipeSignatures.add(signature)
  addBatch({
    id, name, variant, producerId, producerName: name, inputs, outputs, workSeconds, powerW, generatedW, exhaustKdtu, selfHeatKdtu,
    labor, requiredDlc, source, basis, notes, tags: ['源代码逐个核对', '批量'],
  })
}

// Metal Refinery: every solid Metal-tagged element whose high-temperature transition
// returns to a different solid, plus the fixed Steel blend. The loop itself is dynamic;
// reading ElementLoader yields the same ore transitions represented by SeedData.
const refineryOres = [
  ['Cuprite', 'Copper', '铜矿 → 铜'], ['IronOre', 'Iron', '铁矿 → 铁'], ['GoldAmalgam', 'Gold', '金汞齐 → 金'],
  ['Wolframite', 'Tungsten', '黑钨矿 → 钨'], ['AluminumOre', 'Aluminum', '铝矿 → 铝'], ['FoolsGold', 'Iron', '黄铁矿 → 铁'],
  ['Cobaltite', 'Cobalt', '钴矿 → 钴'], ['NickelOre', 'Nickel', '镍矿 → 镍'], ['ZincOre', 'Zinc', '锌矿 → 锌'], ['Electrum', 'Gold', '银金矿 → 金'],
]
for (const [ore, metal, variant] of refineryOres) {
  manualBatch({
    id: `MetalRefinery.${ore}`, name: '金属精炼器', variant, producerId: 'MetalRefinery', inputs: [[ore, 100]], outputs: [[metal, 100]], workSeconds: 40,
    powerW: 1200, selfHeatKdtu: 16, labor: batchLabor('金属精炼器为人工操作设备；精炼过程消耗操作员并同时需要冷却液带走设备热量。'),
    source: 'Assembly-CSharp/MetalRefineryConfig.cs:68–122', basis: `${variant}：100 kg 原矿经 40 秒得到 100 kg 精炼金属，电耗按 1200 W × 40 秒。`,
    notes: ['按固定原料与产物复算；未模拟冷却液温升。'],
  })
}
manualBatch({
  id: 'MetalRefinery.steel', name: '金属精炼器', variant: '铁 + 精炼碳 + 石灰 → 钢', producerId: 'MetalRefinery',
  inputs: [['Iron', 70], ['RefinedCarbon', 20], ['Lime', 10]], outputs: [['Steel', 100]], workSeconds: 40,
  powerW: 1200, selfHeatKdtu: 16, labor: batchLabor('金属精炼器为人工操作设备；钢的批量配方同样需要全程操作。'),
  source: 'Assembly-CSharp/MetalRefineryConfig.cs:124–143', basis: '固定钢配方：铁 70 kg + 精炼碳 20 kg + 石灰 10 kg → 钢 100 kg，基础工时 40 秒。',
  notes: ['钢产出后升温可继续由元素相变规则算成熔融钢。'],
})
manualBatch({
  id: 'GlassForge.moltenGlass', name: '玻璃熔炉', variant: '沙子 → 熔融玻璃', producerId: 'GlassForge', inputs: [['Sand', 100]], outputs: [['MoltenGlass', 25]], workSeconds: 40,
  powerW: 1200, selfHeatKdtu: 16, labor: batchLabor('玻璃熔炉为人工操作设备，每批 40 秒需操作员。'),
  source: 'Assembly-CSharp/GlassForgeConfig.cs:67–84', basis: '沙子 100 kg 经 40 秒得到熔融玻璃 25 kg；1200 W、自热 16 kDTU/s。',
})
manualBatch({
  id: 'Kiln.ceramic', name: '窑炉', variant: '黏土 + 煤炭 → 陶瓷', producerId: 'Kiln', inputs: [['Clay', 100], ['Carbon', 25]], outputs: [['Ceramic', 100]], workSeconds: 40,
  exhaustKdtu: 16, selfHeatKdtu: 4, source: 'Assembly-CSharp/KilnConfig.cs:66–99', basis: '陶瓷配方：黏土 100 kg，燃料以煤炭 25 kg 代表，经 40 秒得陶瓷 100 kg；不需电力、不占人工。',
  notes: ['窑炉的原版燃料选择包含木材/煤炭/泥炭；本条目用煤炭作代表，其他燃料与批量大小需另按配方换算。'],
})
manualBatch({
  id: 'Kiln.refinedCarbon.coal', name: '窑炉', variant: '煤炭 → 精炼碳', producerId: 'Kiln', inputs: [['Carbon', 200]], outputs: [['RefinedCarbon', 100]], workSeconds: 40,
  exhaustKdtu: 16, selfHeatKdtu: 4, source: 'Assembly-CSharp/KilnConfig.cs:100–122', basis: '精炼碳配方：以煤炭 200 kg 代表木料燃料，经 40 秒得精炼碳 100 kg；不需电力、不占人工。',
  notes: ['原版按燃料种类取 200/200/200/125/300 kg 等不同投入；此处仅给出煤炭代表路线。'],
})
manualBatch({
  id: 'Kiln.refinedCarbon.peat', name: '窑炉', variant: '泥炭 → 精炼碳', producerId: 'Kiln', inputs: [['Peat', 300]], outputs: [['RefinedCarbon', 100]], workSeconds: 40,
  exhaustKdtu: 16, selfHeatKdtu: 4, source: 'Assembly-CSharp/KilnConfig.cs:100–122', basis: '精炼碳配方：以泥炭 300 kg 代表木料燃料，经 40 秒得精炼碳 100 kg；不需电力、不占人工。',
})
const superLabor = batchLabor('分子熔炉为人工操作，批量制造 80 秒需操作员。')
manualBatch({
  id: 'SupermaterialRefinery.fullerene', name: '分子熔炉', variant: '石墨 + 硫 + 铝 → 富勒烯', producerId: 'SupermaterialRefinery',
  inputs: [['Graphite', 90], ['Sulfur', 5], ['Aluminum', 5]], outputs: [['Fullerene', 100]], workSeconds: 80,
  powerW: 1600, selfHeatKdtu: 16, labor: superLabor, requiredDlc: ['EXPANSION1_ID'],
  source: 'Assembly-CSharp/SupermaterialRefineryConfig.cs:40–66', basis: '石墨 90 kg + 硫 5 kg + 铝 5 kg → 富勒烯 100 kg，基础工时 80 秒，1600 W，自热 16 kDTU/s。',
  notes: ['源码将富勒烯配方置于 DLC1 生效分支内。'],
})
manualBatch({
  id: 'SupermaterialRefinery.hardPolypropylene', name: '分子熔炉', variant: '导热质 + 塑料 + 咸乳蜡 → 塑料质', producerId: 'SupermaterialRefinery',
  inputs: [['TempConductorSolid', 15], ['Polypropylene', 70], ['MilkFat', 15]], outputs: [['HardPolypropylene', 100]], workSeconds: 80,
  powerW: 1600, selfHeatKdtu: 16, labor: superLabor,
  source: 'Assembly-CSharp/SupermaterialRefineryConfig.cs:67–90', basis: '导热质 15 kg + 塑料 70 kg + 咸乳蜡 15 kg → 塑料质 100 kg，基础工时 80 秒。',
})
manualBatch({
  id: 'SupermaterialRefinery.superInsulator', name: '分子熔炉', variant: '异构树液 + 深渊晶石 + 织物 → 隔热质', producerId: 'SupermaterialRefinery',
  inputs: [['Isoresin', 15], ['Katairite', 80], ['BasicFabric', 5]], outputs: [['SuperInsulator', 100]], workSeconds: 80,
  powerW: 1600, selfHeatKdtu: 16, labor: superLabor,
  source: 'Assembly-CSharp/SupermaterialRefineryConfig.cs:91–118', basis: '异构树液 15 kg + 深渊晶石 80 kg + 织物 5 kg → 隔热质 100 kg，基础工时 80 秒。',
})
manualBatch({
  id: 'SupermaterialRefinery.tempConductor', name: '分子熔炉', variant: '铌 + 钨 → 导热质', producerId: 'SupermaterialRefinery',
  inputs: [['Niobium', 5], ['Tungsten', 95]], outputs: [['TempConductorSolid', 100]], workSeconds: 80,
  powerW: 1600, selfHeatKdtu: 16, labor: superLabor,
  source: 'Assembly-CSharp/SupermaterialRefineryConfig.cs:119–146', basis: '铌 5 kg + 钨 95 kg → 导热质 100 kg，基础工时 80 秒。',
})
const chemLabor = batchLabor('化学精炼器为人工操作设备；每批 80 秒需要值守。')
manualBatch({
  id: 'ChemicalRefinery.superCoolant', name: '化学精炼器', variant: '富勒烯 + 金 + 石油 → 超级冷却剂', producerId: 'ChemicalRefinery',
  inputs: [['Fullerene', 1], ['Gold', 49.5], ['Petroleum', 49.5]], outputs: [['SuperCoolant', 100]], workSeconds: 80,
  powerW: 480, selfHeatKdtu: 1, labor: chemLabor,
  source: 'Assembly-CSharp/ChemicalRefineryConfig.cs:111–125', basis: '富勒烯 1 kg + 金 49.5 kg + 石油 49.5 kg → 超级冷却剂 100 kg，基础工时 80 秒。',
})
manualBatch({
  id: 'ChemicalRefinery.viscoGel', name: '化学精炼器', variant: '异构树液 + 石油 → 粘性凝胶流体', producerId: 'ChemicalRefinery',
  inputs: [['Isoresin', 35], ['Petroleum', 65]], outputs: [['ViscoGel', 100]], workSeconds: 80,
  powerW: 480, selfHeatKdtu: 1, labor: chemLabor,
  source: 'Assembly-CSharp/ChemicalRefineryConfig.cs:126–146', basis: '异构树液 35 kg + 石油 65 kg → 粘性凝胶流体 100 kg，基础工时 80 秒。',
})
// Crafting Table (DLC3) six recipes: oxygen mask/repair, gaskets, disposable
// electrobanks. BasicMetalOres uses StartingMetalOres + IronOre; IronOre is used
// as the canonical metal ore, and StartingMetalOres includes IronOre.
manualBatch({
  id: 'CraftingTable.oxygenMask', name: '工作台', variant: '金属矿石 → 氧气面罩',
  producerId: 'CraftingTable', inputs: [['IronOre', 50]], outputs: [['Oxygen_Mask', 1]],
  workSeconds: 20, powerW: 60, requiredDlc: ['DLC3_ID'],
  labor: batchLabor('工作台为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/CraftingTableConfig.cs:77–92; TUNING/EQUIPMENT.cs OXYMASK_FABTIME=20; GameTags.BasicMetalOres',
  basis: '氧气面罩：50 kg 基础金属矿石（BasicMetalOres，含起始金属矿与铁矿）→ 1 个氧气面罩，20 秒，60 W，DLC3。',
  notes: ['BasicMetalOres 代表成员取铁矿；其他起始金属矿为替代投入，未逐一列出。'],
})
manualBatch({
  id: 'CraftingTable.repairOxygenMask', name: '工作台', variant: '磨损的氧气面罩 → 氧气面罩',
  producerId: 'CraftingTable', inputs: [['Worn_Oxygen_Mask', 1]], outputs: [['Oxygen_Mask', 1]],
  workSeconds: 20, powerW: 60, requiredDlc: ['DLC3_ID'],
  labor: batchLabor('工作台为人工操作制造设备，修补面罩需 20 秒。'),
  source: 'Assembly-CSharp/CraftingTableConfig.cs:93–111; TUNING/EQUIPMENT.cs OXYMASK_FABTIME=20',
  basis: '修补氧气面罩：磨损的氧气面罩 1 个 → 氧气面罩 1 个，不额外耗材，20 秒，60 W，DLC3。',
})
manualBatch({
  id: 'CraftingTable.disposableElectrobank.uranium', name: '工作台', variant: '铀矿 → 铀矿移动电源',
  producerId: 'CraftingTable', inputs: [['UraniumOre', 10]], outputs: [['DisposableElectrobank_UraniumOre', 1]],
  workSeconds: 60, powerW: 60, requiredDlc: ['DLC3_ID'],
  labor: batchLabor('工作台为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/CraftingTableConfig.cs:57–75; TUNING/INDUSTRIAL.cs STANDARD_FABRICATION_TIME=30',
  basis: '铀矿移动电源：10 kg 铀矿 → 1 个一次性铀矿移动电源，基础工时 30 × 2 = 60 秒，60 W，DLC3。',
  notes: ['源码分支同时要求 EXPANSION1 与 DLC3 开启；目录以该配方注册的 DLC3 限制为准。'],
})
manualBatch({
  id: 'CraftingTable.disposableElectrobank.metal', name: '工作台', variant: '金属矿石 → 金属移动电源',
  producerId: 'CraftingTable', inputs: [['IronOre', 200]], outputs: [['DisposableElectrobank_RawMetal', 1]],
  workSeconds: 60, powerW: 60, requiredDlc: ['DLC3_ID'],
  labor: batchLabor('工作台为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/CraftingTableConfig.cs:44–46,140–160; TUNING/INDUSTRIAL.cs STANDARD_FABRICATION_TIME=30',
  basis: '金属移动电源：200 kg 起始金属矿石（StartingMetalOres 含铁矿）→ 1 个一次性金属移动电源，基础工时 30 × 2 = 60 秒，60 W，DLC3。',
  notes: ['StartingMetalOres 取代表成员铁矿；不同起始金属矿为替代投入，质量均为 200 kg。'],
})
manualBatch({
  id: 'CraftingTable.rubberGasket', name: '工作台', variant: '橡胶 → 橡胶密封圈',
  producerId: 'CraftingTable', inputs: [['Rubber', 50]], outputs: [['RubberGasket', 1]],
  workSeconds: 30, powerW: 60, requiredDlc: ['DLC5_ID'],
  labor: batchLabor('工作台为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/CraftingTableConfig.cs:112–129; TUNING/INDUSTRIAL.cs STANDARD_FABRICATION_TIME=30',
  basis: '橡胶密封圈：50 kg 橡胶 → 1 个橡胶密封圈，30 秒，60 W，DLC5。',
})
manualBatch({
  id: 'CraftingTable.plasticGasket', name: '工作台', variant: '塑料 → 塑料密封圈',
  producerId: 'CraftingTable', inputs: [['Polypropylene', 50]], outputs: [['PlasticGasket', 1]],
  workSeconds: 30, powerW: 60,
  labor: batchLabor('工作台为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/CraftingTableConfig.cs:130–150; TUNING/INDUSTRIAL.cs STANDARD_FABRICATION_TIME=30',
  basis: '塑料密封圈：50 kg 聚丙烯/塑料 → 1 个塑料密封圈，30 秒，60 W。',
})

// Clothing Fabricator: clothing items built from fabric/rubber.
manualBatch({
  id: 'ClothingFabricator.warmVest', name: '纺织机', variant: '织物 → 保暖外套',
  producerId: 'ClothingFabricator', inputs: [['BasicFabric', 4]], outputs: [['Warm_Vest', 1]],
  workSeconds: 180, powerW: 240,
  labor: batchLabor('纺织机为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/ClothingFabricatorConfig.cs:38–51; TUNING/EQUIPMENT.cs VESTS.WARM_VEST_FABTIME=180, WARM_VEST_MASS=4',
  basis: '保暖外套：4 份织物（BasicFabric 或 FeatherFabric）→ 1 件保暖外套，180 秒，240 W。',
})
manualBatch({
  id: 'ClothingFabricator.funkyVest', name: '纺织机', variant: '织物 → 新潮时装',
  producerId: 'ClothingFabricator', inputs: [['BasicFabric', 4]], outputs: [['Funky_Vest', 1]],
  workSeconds: 180, powerW: 240,
  labor: batchLabor('纺织机为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/ClothingFabricatorConfig.cs:52–66; TUNING/EQUIPMENT.cs VESTS.FUNKY_VEST_FABTIME=180, FUNKY_VEST_MASS=4',
  basis: '新潮时装：4 份织物 → 1 件新潮时装，180 秒，240 W；织物标签取基础织物为代表。',
})
manualBatch({
  id: 'ClothingFabricator.drySuit', name: '纺织机', variant: '橡胶 + 织物 → 泳装',
  producerId: 'ClothingFabricator', inputs: [['Rubber', 100], ['BasicFabric', 2]], outputs: [['DrySuit', 1]],
  workSeconds: 180, powerW: 240, requiredDlc: ['DLC5_ID'],
  labor: batchLabor('纺织机为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/ClothingFabricatorConfig.cs:67–88; TUNING/EQUIPMENT.cs SUITS.DRY_SUIT_MASS=100, VESTS.WARM_VEST_FABTIME=180',
  basis: '泳装（DrySuit）：100 kg 橡胶 + 2 份织物 → 1 件泳装，180 秒，240 W，DLC5。',
})
manualBatch({
  id: 'ClothingFabricator.rubberBoots', name: '纺织机', variant: '橡胶 → 橡胶靴',
  producerId: 'ClothingFabricator', inputs: [['Rubber', 50]], outputs: [['RubberBoots', 1]],
  workSeconds: 20, powerW: 240, requiredDlc: ['DLC5_ID'],
  labor: batchLabor('纺织机为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/ClothingFabricatorConfig.cs:89–111; TUNING/EQUIPMENT.cs SHOES.BOOTS_FABRICATIONTIME=20, BOOTS_RUBBER_FABRICATION_MASS=50',
  basis: '橡胶靴：50 kg 橡胶 → 1 双橡胶靴，20 秒，240 W，DLC5。',
})

// Shower: a continuous ElementConverter missed by the converter scan because it
// is neither a ComplexRecipe nor an energy generator.
addContinuous({
  id: 'Shower.water', name: '淋浴间', variant: '清水 → 污染水', producerId: 'Shower', producerName: '淋浴间',
  inputs: [['Water', 1]], outputs: [['DirtyWater', 1]], powerW: 0, exhaustKdtu: 0.25,
  source: 'Assembly-CSharp/ShowerConfig.cs; ElementConverter consumedElements Water 1 kg/s, outputElements DirtyWater 1 kg/s',
  basis: '淋浴间运行：消耗清水 1 kg/s → 排放污染水 1 kg/s，环境排热 0.25 kDTU/s；无电力输入。',
  notes: ['这是复制人生活用水转化为污染水的连续转换，不是制造配方；水量按设备连续运行折算，不含实际洗澡次数/空闲占空比。'],
  tags: ['连续转换', '生活用水'],
})

// Advanced Crafting Table (DLC3): all three recipes use single-element inputs
// and are skipped only because their time is an arithmetic constant expression.
manualBatch({
  id: 'AdvancedCraftingTable.emptyElectrobank', name: '焊接台', variant: '深渊晶石 → 空的复用移动电源',
  producerId: 'AdvancedCraftingTable', inputs: [['Katairite', 200]], outputs: [['EmptyElectrobank', 1]],
  workSeconds: 60, powerW: 480, requiredDlc: ['DLC3_ID'],
  labor: batchLabor('焊接台为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/AdvancedCraftingTableConfig.cs:48–70; TUNING/INDUSTRIAL.cs:35 STANDARD_FABRICATION_TIME=30',
  basis: '空的复用移动电源：200 kg 深渊晶石 → 1 个空电池，基础工时 30 × 2 = 60 秒，480 W，DLC3。',
})
manualBatch({
  id: 'AdvancedCraftingTable.fetchDrone.plastic', name: '焊接台', variant: '塑料 → 飞寻机',
  producerId: 'AdvancedCraftingTable', inputs: [['Polypropylene', 200]], outputs: [['FetchDrone', 1]],
  workSeconds: 120, powerW: 480, requiredDlc: ['DLC3_ID'],
  labor: batchLabor('焊接台为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/AdvancedCraftingTableConfig.cs:71–88; TUNING/INDUSTRIAL.cs:35',
  basis: '飞寻机（塑料路线）：200 kg 聚丙烯/塑料 → 1 台飞寻机，基础工时 30 × 4 = 120 秒，480 W，DLC3。',
})
manualBatch({
  id: 'AdvancedCraftingTable.fetchDrone.hardPlastic', name: '焊接台', variant: '塑料质 → 飞寻机',
  producerId: 'AdvancedCraftingTable', inputs: [['HardPolypropylene', 200]], outputs: [['FetchDrone', 1]],
  workSeconds: 120, powerW: 480, requiredDlc: ['DLC3_ID'],
  labor: batchLabor('焊接台为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/AdvancedCraftingTableConfig.cs:89–106; TUNING/INDUSTRIAL.cs:35',
  basis: '飞寻机（塑料质路线）：200 kg 塑料质 → 1 台飞寻机，基础工时 30 × 4 = 120 秒，480 W，DLC3。',
  notes: ['聚丙烯与硬聚丙烯两条飞寻机配方产出相同，是游戏提供的二选一材料路线；两条均保留，不能同时算作两台。'],
})

// Microbe Musher branches skipped by the generic extractor: FruitCake has
// per-alternative amounts, while FishFood is a DLC2 ingredient-tag recipe.
manualBatch({
  id: 'MicrobeMusher.fruitCake', name: '食物压制器', variant: '冰霜小麦粒 + 毛刺果 → 水果蛋糕',
  producerId: 'MicrobeMusher', inputs: [['ColdWheatSeed', 5], ['PrickleFruit', 1]], outputs: [['FruitCake', 1]],
  workSeconds: 50, powerW: 240, exhaustKdtu: 0.5, selfHeatKdtu: 2,
  labor: batchLabor('食物压制器为人工操作制造设备，每批需全程值守。'),
  source: 'Assembly-CSharp/MicrobeMusherConfig.cs:106–135; TUNING/FOOD.cs:50 STANDARD_COOK_TIME',
  basis: '水果蛋糕：5 kg 冰霜小麦粒（或蕨类食物）+ 1 kg 毛刺果（或 2 kg 刺壳果）→ 1 份水果蛋糕，50 秒，240 W，环境排热 0.5 kDTU/s、自热 2 kDTU/s。',
  notes: ['毛刺果/刺壳果为不同质量的替代投入，以毛刺果 1 kg 为代表；不把 2 kg 刺壳果重复计为额外产出。'],
})
manualBatch({
  id: 'MicrobeMusher.fishFood', name: '食物压制器', variant: '作物种子 + 水 → 鱼食',
  producerId: 'MicrobeMusher', inputs: [['ColdWheatSeed', 6], ['Water', 30]], outputs: [['FishFood', 6]],
  workSeconds: 30, powerW: 240, exhaustKdtu: 0.5, selfHeatKdtu: 2,
  labor: batchLabor('食物压制器为人工操作制造设备，每批需全程值守。'), requiredDlc: ['DLC2_ID'],
  source: 'Assembly-CSharp/MicrobeMusherConfig.cs:167–199; TUNING/FOOD.cs:48 SMALL_COOK_TIME',
  basis: '鱼食：6 kg 作物种子（米虱木/毛刺花/夜幕菇/海生菜/豆/冰霜小麦任一）+ 30 kg 水（或菌泥/黏液）→ 6 kg 鱼食，30 秒，240 W，环境排热 0.5 kDTU/s、自热 2 kDTU/s；DLC2。',
  notes: ['六种种子共用同一标签，按每颗种子等量 1:1 取；以冰霜小麦粒 6 kg 为代表路线，不枚举全部种子组合。'],
})
// Apothecary recipes missed by the extractor because inputs use alternative tags.
manualBatch({
  id: 'Apothecary.antihistamine', name: '配药桌', variant: '植物副产品 + 泥土 → 抗敏药',
  producerId: 'Apothecary', inputs: [['Kelp', 10], ['Dirt', 1]], outputs: [['Antihistamine', 10]],
  workSeconds: 100,
  source: 'Assembly-CSharp/AntihistamineConfig.cs:20–44; STRINGS.ITEMS.PILLS.ANTIHISTAMINE',
  basis: '抗敏药：10 植物副产品（或 1 毛刺花种子）+ 1 kg 泥土 → 10 份抗敏药，100 秒，配药桌无电力输入。',
  notes: ['毛刺花种子与植物副产品按不同数量二选一；本规则以植物副产品 10 kg 为代表。'],
})
manualBatch({
  id: 'Apothecary.intermediateCure', name: '配药桌', variant: '药用性植物 + 磷矿 → 医疗包',
  producerId: 'Apothecary', inputs: [['SwampLilyFlower', 1], ['Phosphorite', 1]], outputs: [['IntermediateCure', 1]],
  workSeconds: 100,
  source: 'Assembly-CSharp/IntermediateCureConfig.cs:14–30',
  basis: '医疗包：1 药用性植物（香脂百合花）+ 1 kg 磷矿 → 1 份医疗包，100 秒，配药桌无电力输入。',
})
manualBatch({
  id: 'Apothecary.advancedCure', name: '配药桌', variant: '钢 + 阳光虫卵 → 血清瓶',
  producerId: 'Apothecary', inputs: [['Steel', 1], ['LightBugOrangeEgg', 1]], outputs: [['AdvancedCure', 1]],
  workSeconds: 200,
  source: 'Assembly-CSharp/AdvancedCureConfig.cs; STRINGS.ITEMS.PILLS.ADVANCEDCURE',
  basis: '血清瓶：1 kg 钢 + 1 个阳光虫卵 → 1 份血清瓶，200 秒，配药桌无电力输入。',
})

// Gourmet Cooking Station's Berry Pie is under an Expansion1 branch and uses
// alternative-tag arrays with per-material amounts, so the generic extractor skips it.
manualBatch({
  id: 'GourmetCookingStation.berryPie', name: '燃气灶', variant: '冰霜小麦粒 + 良种虫果 + 炙烤刺果 → 混合浆果派',
  producerId: 'GourmetCookingStation', inputs: [['ColdWheatSeed', 3], ['WormSuperFruit', 4], ['GrilledPrickleFruit', 1]],
  outputs: [['BerryPie', 1]], workSeconds: 50, powerW: 240, exhaustKdtu: 1, selfHeatKdtu: 8,
  labor: batchLabor('燃气灶为人工操作制造设备，每批需全程值守。'), requiredDlc: ['EXPANSION1_ID'],
  source: 'Assembly-CSharp/GourmetCookingStationConfig.cs:239–267; TUNING/FOOD.cs:150; EdiblesManager cooking station energy',
  basis: '混合浆果派：3 kg 冰霜小麦粒（或蕨类食物）+ 4 kg 良种虫果 + 1 kg 炙烤刺果（或其他灼热水果）→ 1 份混合浆果派，50 秒，240 W，环境排热 1 kDTU/s、设备自热 8 kDTU/s。',
  notes: ['原配方部分材料为多选一标签：冰霜小麦粒/蕨类食物、炙烤刺果/烤碧桃果/藤果，后两者的替代质量分别约 1.6667 kg、6.153 kg；此规则以单条代表路线给出，不把全部替代比例当成可同时投入。'],
})

// Food Dehydrator: nine fixed foods (eight base + Expansion1 Berry Pie). Each batch
// consumes 6,000,000 kcal worth of food (6,000,000 / CaloriesPerUnit kg) + 12 kg
// Polypropylene + 5 kg methane, then produces 6 kg dehydrated food + 6 kg water.
{
  const dehydrator = [
    ['Salsa', 4400000, 'DehydratedSalsa', '浆果酿', []],
    ['MushroomWrap', 4800000, 'DehydratedMushroomWrap', '蘑菇卷', []],
    ['SurfAndTurf', 6000000, 'DehydratedSurfAndTurf', '海陆双拼', []],
    ['SpiceBread', 4000000, 'DehydratedSpiceBread', '火椒面包', []],
    ['Quiche', 6400000, 'DehydratedQuiche', '蘑菇乳蛋饼', []],
    ['Curry', 5000000, 'DehydratedCurry', '咖喱豆', []],
    ['SpicyTofu', 4000000, 'DehydratedSpicyTofu', '麻婆豆腐', []],
    ['Burger', 6000000, 'DehydratedFoodPackage', '冰霜汉堡', []],
    ['BerryPie', 4200000, 'DehydratedBerryPie', '混合浆果派', ['EXPANSION1_ID']],
  ]
  for (const [inputId, calories, outputId, label, requiredDlc] of dehydrator) {
    const foodKg = round(6000000 / calories, 12)
    const outputLabel = resourceMap.get(outputId)?.name ?? outputId
    manualBatch({
      id: `FoodDehydrator.${outputId}`, name: '食物脱水机', variant: `${label} → ${outputLabel}`,
      producerId: 'FoodDehydrator', inputs: [[inputId, foodKg], ['Polypropylene', 12], ['Methane', 5]],
      outputs: [[outputId, 6], ['Water', 6], ['CarbonDioxide', 1.25]], workSeconds: 250,
      powerW: 0, selfHeatKdtu: 4, requiredDlc,
      source: 'Assembly-CSharp/FoodDehydratorConfig.cs:87–126; FOODDEHYDRATORTUNING.cs:5–25; TUNING/FOOD.cs food calories',
      basis: `每批按 6,000,000 千卡食物 + 12 kg 聚丙烯 + 5 kg 甲烷（0.02 kg/s × 250 秒）→ 6 kg ${outputLabel} + 6 kg 水 + 1.25 kg 二氧化碳（0.005 kg/s × 250 秒）；${inputId} 热量 ${calories} 千卡/单位，需 ${foodKg} kg。250 秒，无电力输入，设备自热 4 kDTU/s。`,
      notes: ['脱水机由机器自行运行（duplicantOperated=false），因此不计持续操作员人工；装料/出料人工时间未另加。', '甲烷是持续供给的燃料标签，按满负荷 250 秒折成每批 5 kg；二氧化碳排入环境（348.15 K），本模型列作副产物但不模拟精确排气温度。'],
    })
  }
}

// Food Rehydrator: reverse of the dehydrator, one 1 kg package + 1 kg water
// yields one unit of the original food. Work 5 s, 60 W, self-heat 0.5 kDTU/s.
{
  const rehydrator = [
    ['DehydratedSalsa', 'Salsa', []],
    ['DehydratedMushroomWrap', 'MushroomWrap', []],
    ['DehydratedSurfAndTurf', 'SurfAndTurf', []],
    ['DehydratedSpiceBread', 'SpiceBread', []],
    ['DehydratedQuiche', 'Quiche', []],
    ['DehydratedCurry', 'Curry', []],
    ['DehydratedSpicyTofu', 'SpicyTofu', []],
    ['DehydratedFoodPackage', 'Burger', []],
    ['DehydratedBerryPie', 'BerryPie', ['EXPANSION1_ID']],
  ]
  for (const [packageId, foodId, requiredDlc] of rehydrator) {
    manualBatch({
      id: `FoodRehydrator.${foodId}`, name: '充水机', variant: `${resourceMap.get(packageId)?.name ?? packageId} + 水 → ${resourceMap.get(foodId)?.name ?? foodId}`,
      producerId: 'FoodRehydrator', inputs: [[packageId, 1], ['Water', 1]], outputs: [[foodId, 1]], workSeconds: 5,
      powerW: 60, selfHeatKdtu: 0.5, requiredDlc,
      labor: batchLabor('充水机需复制人搬运/操作食品包，每份再水化占用 5 秒。'),
      source: 'Assembly-CSharp/FoodRehydratorConfig.cs:9–51; FoodRehydrator/DehydratedManager.cs:85–96; DehydratedFoodPackage.cs:73–78,153–162; DehydratedSalsaConfig.cs MASS=1',
      basis: '每份脱水食品包 1 kg + 水 1 kg → 原料理 1 份（1 kg），工作时长 5 秒，60 W，设备自热 0.5 kDTU/s；再水化后原食物附带 600 秒「再水化食物」-1 士气效果，本表不模拟复制人消耗与士气。',
      notes: ['每个食品包固定质量 1 kg，因此产出 1 kg 原料理、耗水 1 kg；脱水机的 6 kg 批次产出对应 6 份。', '再水化不会恢复脱水前的原始质量，只还原一份原料理（游戏以 1,000,000 千卡与固定份数处理）；二者是游戏设定的物料循环，不是质量守恒配方。'],
    })
  }
}

// Suit Fabricator: fixed suit and repair recipes (Fabrics = BasicFabric/FeatherFabric;
// BasicRefinedMetals = Iron; Glasses = Glass/Diamond — canonical members are used here).
manualBatch({
  id: 'SuitFabricator.atmoSuit', name: '服装制造机', variant: '铁 + 织物 → 气压服', producerId: 'SuitFabricator',
  inputs: [['Iron', 300], ['BasicFabric', 2]], outputs: [['Atmo_Suit', 1]], workSeconds: 40,
  powerW: 480, labor: batchLabor('服装制造机为人工操作设备，制造一套气压服需 40 秒。'),
  source: 'Assembly-CSharp/SuitFabricatorConfig.cs:40–59; GameTags.cs Fabrics/BasicRefinedMetals', basis: '300 kg 基础精炼金属（标签唯一成员为铁）+ 2 织物 → 气压服 1 套，基础工时 TUNING.EQUIPMENT.SUITS.ATMOSUIT_FABTIME=40 秒，480 W。',
  notes: ['原版基础精炼金属可取铁，织物可取基础织物或羽毛纤维；此处为可追溯代表路线。'],
})
manualBatch({
  id: 'SuitFabricator.repairAtmoSuit', name: '服装制造机', variant: '磨损的气压服 + 织物 → 气压服', producerId: 'SuitFabricator',
  inputs: [['Worn_Atmo_Suit', 1], ['BasicFabric', 1]], outputs: [['Atmo_Suit', 1]], workSeconds: 40,
  powerW: 480, labor: batchLabor('服装制造机为人工操作设备，修补气压服需 40 秒。'),
  source: 'Assembly-CSharp/SuitFabricatorConfig.cs:59–74', basis: '磨损的气压服 1 套 + 织物 1 份 → 气压服 1 套，40 秒，480 W。',
})
manualBatch({
  id: 'SuitFabricator.jetSuit', name: '服装制造机', variant: '钢 + 织物 → 喷气服', producerId: 'SuitFabricator',
  inputs: [['Steel', 200], ['BasicFabric', 2]], outputs: [['Jet_Suit', 1]], workSeconds: 40,
  powerW: 480, labor: batchLabor('服装制造机为人工操作设备，制造喷气服需 40 秒。'),
  source: 'Assembly-CSharp/SuitFabricatorConfig.cs:79–93', basis: '钢 200 kg + 织物 2 份 → 喷气服 1 套，40 秒，480 W。',
})
manualBatch({
  id: 'SuitFabricator.repairJetSuit', name: '服装制造机', variant: '磨损的喷气服 + 织物 → 喷气服', producerId: 'SuitFabricator',
  inputs: [['Worn_Jet_Suit', 1], ['BasicFabric', 1]], outputs: [['Jet_Suit', 1]], workSeconds: 40,
  powerW: 480, labor: batchLabor('服装制造机为人工操作设备，修补喷气服需 40 秒。'),
  source: 'Assembly-CSharp/SuitFabricatorConfig.cs:97–112', basis: '磨损的喷气服 1 套 + 织物 1 份 → 喷气服 1 套，40 秒，480 W。',
})
manualBatch({
  id: 'SuitFabricator.leadSuit', name: '服装制造机', variant: '铅 + 玻璃 → 铅服', producerId: 'SuitFabricator',
  inputs: [['Lead', 200], ['Glass', 10]], outputs: [['Lead_Suit', 1]], workSeconds: 40,
  powerW: 480, labor: batchLabor('服装制造机为人工操作设备，制造铅服需 40 秒。'),
  source: 'Assembly-CSharp/SuitFabricatorConfig.cs:113–133', basis: '铅 200 kg + 10 kg Glasses 标签材料 → 铅服 1 套，40 秒，480 W。',
  notes: ['Glasses 标签包含玻璃、钻石等；本规则以玻璃为代表，不是完整材料枚举。'],
})
manualBatch({
  id: 'SuitFabricator.repairLeadSuit', name: '服装制造机', variant: '磨损的铅服 + 玻璃 → 铅服', producerId: 'SuitFabricator',
  inputs: [['Worn_Lead_Suit', 1], ['Glass', 5]], outputs: [['Lead_Suit', 1]], workSeconds: 40,
  powerW: 480, labor: batchLabor('服装制造机为人工操作设备，修补铅服需 40 秒。'),
  source: 'Assembly-CSharp/SuitFabricatorConfig.cs:138–154', basis: '磨损的铅服 1 套 + 5 kg Glasses 标签材料（以玻璃代表）→ 铅服 1 套，40 秒，480 W。',
})

// Rock Crusher's raw-mineral branch and metal branch are loop-generated in U60.
const crusherLabor = batchLabor('碎石机为人工操作设备，人工投入为设备操作；不把复制人计作物料。')
for (const [rock, label] of [['SandStone', '砂岩'], ['IgneousRock', '火成岩'], ['Obsidian', '黑曜石'], ['Granite', '花岗岩'], ['MaficRock', '镁铁质岩'], ['Regolith', '浮土'], ['SedimentaryRock', '沉积岩']]) {
  manualBatch({
    id: `RockCrusher.${rock}`, name: '碎石机', variant: `${label} → 沙子`, producerId: 'RockCrusher', inputs: [[rock, 100]], outputs: [['Sand', 100]], workSeconds: 40,
    powerW: 240, selfHeatKdtu: 16, labor: crusherLabor,
    source: 'Assembly-CSharp/RockCrusherConfig.cs:45–72', basis: `${label} 100 kg 经 40 秒粉碎成沙子 100 kg；电耗 240 W，自热 16 kDTU/s。`,
  })
}
for (const [ore, metal, label] of refineryOres) {
  manualBatch({
    id: `RockCrusher.${ore}`, name: '碎石机', variant: `${label.split(' → ')[0]} → ${resourceMap.get(metal).name} + 沙子`, producerId: 'RockCrusher',
    inputs: [[ore, 100]], outputs: [[metal, 50], ['Sand', 50]], workSeconds: 40, powerW: 240, selfHeatKdtu: 16, labor: crusherLabor,
    source: 'Assembly-CSharp/RockCrusherConfig.cs:73–112', basis: `金属原矿 ${ore} 100 kg 经 40 秒粉碎为 ${resourceMap.get(metal).name} 50 kg + 沙子 50 kg（原版 METAL_ORE_EFFICIENCY=0.5）。`,
  })
}

// ---------- geysers -----------------------------------------------------------

const geyserCatalog = readJson(path.join(app, 'SeedCatalog/seed-geysers.json'))
const geyserTypes = new Map()
const geyserSource = sourceRoot ? path.join(sourceRoot, 'Assembly-CSharp/GeyserGenericConfig.cs') : null
if (geyserSource && existsSync(geyserSource)) {
  const text = readText(geyserSource)
  for (const match of text.matchAll(/new GeyserConfigurator\.GeyserType\("([^"]+)",\s*SimHashes\.(\w+)/g)) geyserTypes.set(match[1], match[2])
} else {
  // Fallback used only when rebuilding without the local U60 reference source.
  const known = {
    steam: 'Steam', hot_steam: 'Steam', hot_water: 'Water', slush_water: 'DirtyWater', filthy_water: 'DirtyWater',
    slush_salt_water: 'Brine', salt_water: 'SaltWater', small_volcano: 'Magma', big_volcano: 'Magma', liquid_co2: 'LiquidCarbonDioxide',
    hot_co2: 'CarbonDioxide', hot_hydrogen: 'Hydrogen', hot_po2: 'ContaminatedOxygen', slimy_po2: 'ContaminatedOxygen',
    chlorine_gas: 'ChlorineGas', chlorine_gas_cool: 'ChlorineGas', methane: 'Methane', molten_copper: 'MoltenCopper',
    molten_iron: 'MoltenIron', molten_gold: 'MoltenGold', molten_aluminum: 'MoltenAluminum', molten_tungsten: 'MoltenTungsten',
    molten_niobium: 'MoltenNiobium', molten_cobalt: 'MoltenCobalt', oil_drip: 'CrudeOil', liquid_sulfur: 'LiquidSulfur', murky_brine: 'MurkyBrine',
  }
  for (const [type, resource] of Object.entries(known)) geyserTypes.set(type, resource)
}
for (const entry of Object.values(geyserCatalog.entries)) {
  const type = entry.type?.replace(/^legacy_/, '').replace(/_geyser$/, '')
  const resourceId = geyserTypes.get(entry.type) ?? geyserTypes.get(type) ?? (entry.prefab === 'ChlorineGeyser' ? 'ChlorineGas' : null)
  if (!resourceId || !resourceMap.has(resourceId)) continue
  const uniqueType = entry.type ?? entry.prefab
  addContinuous({
    id: `geyser:${entry.prefab}`, name: entry.label || entry.english || entry.prefab, variant: `喷发：${resourceMap.get(resourceId).name}`,
    producerId: entry.prefab, producerName: entry.label || entry.english || entry.prefab, producerKind: 'geyser', unit: '口', category: 'geyser',
    iconKey: 'Geyser', inputs: [], outputs: [[resourceId, null, `${resourceMap.get(resourceId).name}（长期平均）`]],
    defaultAverageRate: 0.1, requiredDlc: entry.requiredDlc ?? [], runBehavior: 'natural', switchable: false, defaultMode: 'natural',
    throughputFixed: false, source: `Assembly-CSharp/GeyserGenericConfig.cs; SeedCatalog/seed-geysers.json (${entry.prefab}; ${uniqueType})`,
    basis: `长期全周期平均 ${resourceMap.get(resourceId).name}，量已含活跃与休眠时间；每周期长期平均量 = 平均速率 kg/s × 600。示例默认 0.1 kg/s → 60 kg/周期，需按实例填写。`,
    notes: ['默认平均速率只是测试实例值 0.1 kg/s，需按实际喷泉填写；平均值不保证休眠时也有连续供给。', entry.requiredDlc?.length ? `需要内容包：${entry.requiredDlc.join(', ')}` : '本体内容。'],
    tags: ['间歇泉', ...(entry.requiredDlc ?? []), resourceId], conditions: [{ id: 'active', label: '喷发周期', kind: 'other', required: '长期平均值已折减活跃/休眠；非连续供给' }],
  })
}

// ---------- phase changes from element definitions ---------------------------

for (const resource of [...resources].sort((a, b) => a.id.localeCompare(b.id))) {
  const info = elementInfo.get(resource.id)
  if (!info) continue
  const addTransition = (kind, targetId, mainRatio, thresholdK, oreId, oreRatio, basis) => {
    if (!targetId || targetId === resource.id || !resourceMap.has(targetId)) return
    if (mainRatio <= 0 && !(oreId && resourceMap.has(oreId))) return
    const outputs = []
    if (mainRatio > 0) outputs.push([targetId, mainRatio, `${resourceMap.get(targetId).name}（${round(mainRatio * 100, 4)}%）`])
    if (oreId && resourceMap.has(oreId) && oreRatio > 0) outputs.push([oreId, oreRatio, `${resourceMap.get(oreId).name}（次生 ${round(oreRatio * 100, 4)}%）`])
    const condition = kind === 'high'
      ? { id: 'temperature', label: '高温相变阈值', kind: 'temperature', unit: 'K', min: thresholdK, note: basis }
      : { id: 'temperature', label: '低温相变阈值', kind: 'temperature', unit: 'K', max: thresholdK, note: basis }
    recipes.push({
      id: `transition:${resource.id}:${kind}`, name: `${resource.name}相变`, variant: `${kind === 'high' ? '升温' : '降温'} → ${outputs.map(item => resourceMap.get(item[0]).name).join(' + ')}`,
      category: 'transition', producerId: `Element:${resource.id}`, producerName: resource.name, producerKind: 'element', unit: '份', iconKey: resource.id,
      inputs: [{ id: `in:${resource.id}`, resourceId: resource.id, rate: null, amount: 1, state: resource.state }],
      outputs: outputs.map(([id, amount, label], index) => ({ id: `out:${id}:${index}`, resourceId: id, rate: null, amount: round(amount, 12), label })),
      powerW: 0, generatedW: 0, exhaustKdtu: 0, selfHeatKdtu: 0, runBehavior: 'controllable', switchable: false,
      throughputFixed: false, temperatureDeltaK: null, source: `Assembly-CSharp Element transition; SeedData/${info.file} (${resource.id})`, version: VERSION,
      basis: `相变阈值 ${thresholdK} K。${basis}`,
      conditions: [condition], notes: ['相变是玩家手动添加的独立步骤；仅给定温度阈值时没有固定吞吐量，需给出可用流量或热源/热流条件。'],
      tags: ['元素变化', '相变', resource.state],
    })
  }
  if (info.highTempTarget && info.highTempK != null) {
    const oreRatio = info.highTempOreRatio ?? 0
    addTransition('high', info.highTempTarget, info.highTempOre ? 1 - oreRatio : 1, info.highTempK, info.highTempOre, oreRatio,
      `${resource.name} 达到 ${info.highTempK} K 转化为 ${resourceMap.get(info.highTempTarget)?.name ?? info.highTempTarget}${info.highTempOre ? `，并按质量比例次生 ${resourceMap.get(info.highTempOre)?.name ?? info.highTempOre}` : ''}。`)
  }
  if (info.lowTempTarget && info.lowTempK != null) {
    addTransition('low', info.lowTempTarget, 1, info.lowTempK, null, 0, `${resource.name} 降至 ${info.lowTempK} K 转化为 ${resourceMap.get(info.lowTempTarget)?.name ?? info.lowTempTarget}。`)
  }
}

// Harvestable U60 crops: fixed CropVal declarations plus irrigation/fertilization
// ConsumeInfo blocks. Branch/forage sub-prefabs are not independent planted crops and
// are intentionally excluded; the manually audited trees above cover branch harvests.
if (sourceDir) {
  const plantProducers = new Set(recipes.filter(recipe => recipe.category === 'plant').map(recipe => recipe.producerId))
  for (const [fileName, text] of sourceTexts) {
    if (/BranchConfig\.cs$/.test(fileName) || !text.includes('ExtendEntityToBasicPlant(')) continue
    const harvestMatch = /Crop\.CropVal\s+([A-Z_]*HARVEST[A-Z_]*)\s*=\s*new Crop\.CropVal\(\s*([^,]+?)\s*,\s*([^,]+?)(?:\s*,\s*([^,\n]+))?\s*\)/.exec(text)
    if (!harvestMatch) continue
    const idMatch = /public\s+(?:const|static(?:\s+readonly)?)\s+string\s+ID\s*=\s*"([^"]+)"/.exec(text)
    if (!idMatch || plantProducers.has(idMatch[1])) continue
    const cropId = idMatch[1]
    const vars = { ...numericConstants(text), ...symbolicConstants(text) }
    const harvested = resolveResourceExpression(harvestMatch[2], vars)
    const cropDuration = evalNumber(harvestMatch[3], vars)
    const cropAmount = harvestMatch[4] == null ? 1 : evalNumber(harvestMatch[4], vars)
    if (!harvested || cropDuration == null || cropDuration <= 0 || cropAmount == null || cropAmount <= 0) {
      if (process.env.DEBUG_EXTRACT) console.error('CROP-SKIP', fileName, harvestMatch[2], harvestMatch[3], harvestMatch[4])
      continue
    }
    const inputPorts = []
    let inputResolutionFailed = false
    const consumeArrays = new Map()
    for (const match of text.matchAll(/PlantElementAbsorber\.ConsumeInfo\[\]\s+([A-Za-z_]\w*)\s*=\s*new PlantElementAbsorber\.ConsumeInfo\s*\[[^\]]*\]\s*\{([\s\S]*?)\n\s*\}\s*;/g)) consumeArrays.set(match[1], match[2])
    for (const methodName of ['ExtendPlantToIrrigated', 'ExtendPlantToFertilizable']) {
      for (const call of extractCalls(text, `${methodName}(`)) {
        let body = call.args.slice(1).join(',')
        const variable = /^\s*([A-Za-z_]\w*)\s*$/.exec(body)
        if (variable && consumeArrays.has(variable[1])) body = consumeArrays.get(variable[1])
        const blocks = [...body.matchAll(/new PlantElementAbsorber\.ConsumeInfo\s*\{([\s\S]*?)\}/g)]
        if (!blocks.length) inputResolutionFailed = true
        for (const block of blocks) {
          const tagMatch = /\btag\s*=\s*([^,\n]+)/.exec(block[1])
          const rateMatch = /\bmassConsumptionRate\s*=\s*([^,\n}]+)/.exec(block[1])
          const resourceId = tagMatch ? resolveResourceExpression(tagMatch[1], vars) : null
          const rate = rateMatch ? evalNumber(rateMatch[1], vars) : null
          if (!resourceId || rate == null || rate <= 0) inputResolutionFailed = true
          else inputPorts.push({ resourceId, rate, kind: methodName === 'ExtendPlantToIrrigated' ? 'irrigation' : 'fertilizer' })
        }
      }
    }
    if (inputResolutionFailed) {
      if (process.env.DEBUG_EXTRACT) console.error('CROP-INPUT-SKIP', fileName, cropId, JSON.stringify(inputPorts))
      continue
    }
    const basicCall = extractCalls(text, 'ExtendEntityToBasicPlant(')[0]
    const warningLow = basicCall ? evalNumber(basicCall.args[3], vars) : null
    const warningHigh = basicCall ? evalNumber(basicCall.args[4], vars) : null
    const name = localizedName(cropId) ?? buildingNames.get(cropId.toUpperCase()) ?? prefabNames.get(cropId.toUpperCase()) ?? cropId
    const outputRate = cropAmount / cropDuration
    for (const port of inputPorts) ensureResource(port.resourceId)
    ensureResource(harvested)
    const inputs = inputPorts.map(port => [port.resourceId, port.rate, `${resourceMap.get(port.resourceId).name}（${port.kind === 'irrigation' ? '灌溉' : '施肥'}）`])
    const conditions = []
    if (warningLow != null && warningHigh != null && warningHigh > warningLow) conditions.push({ id: 'temperature', label: '生长温度', kind: 'temperature', unit: 'K', min: warningLow, max: warningHigh })
    for (const port of inputPorts) conditions.push({
      id: port.kind, label: port.kind === 'irrigation' ? '灌溉' : '施肥', kind: port.kind,
      required: `${resourceMap.get(port.resourceId).name} ${formatNumber(port.rate * CYCLE)} kg/周期`,
    })
    const dlcs = dlcListFromText(text)
    addContinuous({
      id: `crop:${cropId}.planted`, name, variant: '人工种植', producerId: cropId, producerName: name, producerKind: 'plant', unit: '株', category: 'plant',
      inputs, outputs: [[harvested, outputRate, `${resourceMap.get(harvested).name}（每 ${formatNumber(cropDuration)} 秒收 ${formatNumber(cropAmount)} kg）`]],
      runBehavior: 'controllable', switchable: false, defaultMode: 'onDemand', requiredDlc: dlcs, conditions,
      source: `Assembly-CSharp/${fileName} ${harvestMatch[1]}; ExtendEntityToBasicPlant / ExtendPlantToIrrigated / ExtendPlantToFertilizable`,
      basis: `U60 ${harvestMatch[1]}：每 ${formatNumber(cropDuration)} 秒收获 ${formatNumber(cropAmount)} kg ${resourceMap.get(harvested).name}，即 ${formatNumber(cropAmount / cropDuration * CYCLE)} kg/周期；${inputPorts.length ? inputPorts.map(port => `${resourceMap.get(port.resourceId).name} ${formatNumber(port.rate * CYCLE)} kg/周期`).join('、') : '无灌溉/施肥输入'}。`,
      notes: ['按人工种植稳定成熟植株的长期平均收获速率计算；不模拟种子轮作、突变或首个收获前等待。'],
      tags: ['植物', '作物', resourceMap.get(harvested).name, ...(dlcs.length ? ['DLC限定'] : [])],
    })
    addContinuous({
      id: `crop:${cropId}.wild`, name, variant: '野生', producerId: cropId, producerName: name, producerKind: 'plant', unit: '株', category: 'plant',
      inputs: [], outputs: [[harvested, outputRate / 4, `${resourceMap.get(harvested).name}（野生四分之一速率）`]],
      runBehavior: 'controllable', switchable: false, defaultMode: 'onDemand', requiredDlc: dlcs,
      conditions: warningLow != null && warningHigh != null ? [{ id: 'temperature', label: '生长温度', kind: 'temperature', unit: 'K', min: warningLow, max: warningHigh }] : [],
      source: `Assembly-CSharp/${fileName} ${harvestMatch[1]}; Growing.cs:182–184,321–323`,
      basis: `野生不灌溉/施肥，成熟生长速率为人工的 1/4：${formatNumber(cropAmount / cropDuration * CYCLE / 4)} kg/周期。`,
      notes: ['仅计算可收获产物的长期平均，不模拟种子、突变或其它副产物。'],
      tags: ['植物', '野生', '作物', resourceMap.get(harvested).name],
    })
    plantProducers.add(cropId)
    if (process.env.DEBUG_EXTRACT) console.error('CROP', cropId, name, harvested, cropAmount, cropDuration, inputs.map(port => port.join(':')).join(','), dlcs)
  }
}

{
  const worm = recipes.find(recipe => recipe.id === 'crop:WormPlant.planted')
  if (worm) {
    const superWorm = JSON.parse(JSON.stringify(worm))
    superWorm.id = 'crop:WormPlant.super'
    superWorm.variant = '人工种植 · 良种虫果（照料变体）'
    superWorm.outputs = [{
      ...worm.outputs[0], id: 'out:WormSuperFruit', resourceId: 'WormSuperFruit', rate: round(8 / 4800, 15),
      label: '良种虫果（每 4800 秒收 8 kg）',
    }]
    superWorm.conditions = [...(worm.conditions ?? []), { id: 'taming', label: '照料状态', kind: 'other', required: '经变异小动物照料后产生良种收获' }]
    superWorm.basis = 'U60 WormPlantConfig.SUPER_HARVEST = CropVal("WormSuperFruit", 4800s, 8kg)：8/4800 kg/s = 1 kg/周期；同株经照料后替代普通虫果收获。'
    superWorm.notes = ['与贫瘠虫果是同一植株的不同收获状态，不能把两条规则同时记作两份额外产能。']
    superWorm.tags = [...new Set([...(worm.tags ?? []), '照料变体'])]
    recipes.push(superWorm)
  }
}

// Prefer a hand-audited recipe when an automatically extracted duplicate omits a
// by-product (for example RubberMaker's continuous CO2 stream).
for (let index = recipes.length - 1; index >= 0; index--) {
  const candidate = recipes[index]
  if (!candidate.id.startsWith('source:')) continue
  const sameInputs = manual => {
    const key = recipe => recipe.inputs.map(port => port.resourceId).sort().join(',')
    return key(manual) === key(candidate)
  }
  const coversOutputs = manual => candidate.outputs.every(port => manual.outputs.some(other => other.resourceId === port.resourceId))
  if (recipes.some(recipe => !recipe.id.startsWith('source:') && recipe.producerId === candidate.producerId && sameInputs(recipe) && coversOutputs(recipe))) recipes.splice(index, 1)
}

// BuildingWood is a U60 element tag, not a separate resource. The source recipes for
// Campfire, Ethanol Distillery and Wood Burner accept any element carrying that tag.
// Keep a canonical WoodLog recipe for the Arbor Tree route and expose the other two
// tag members as equivalent fuel variants rather than losing them behind one guess.
const tagFuelProducers = new Set(['Campfire', 'EthanolDistillery', 'WoodGasGenerator'])
for (const original of [...recipes]) {
  if (!tagFuelProducers.has(original.producerId) || original.inputs.length !== 1 || original.inputs[0].resourceId !== 'WoodLog') continue
  for (const alternate of ['FabricatedWood', 'PalmWood']) {
    const alternateResource = resourceMap.get(alternate)
    if (!alternateResource) continue
    const cloned = JSON.parse(JSON.stringify(original))
    cloned.id = `${original.id}.fuel.${alternate}`
    if (recipes.some(recipe => recipe.id === cloned.id)) continue
    cloned.variant = `${original.variant ?? original.name} · ${alternateResource.name}燃料`
    cloned.inputs[0].id = `in:${alternate}`
    cloned.inputs[0].resourceId = alternate
    cloned.inputs[0].label = `燃料（BuildingWood 标签替代：${alternateResource.name}）`
    cloned.basis = `${original.basis} 原版燃料按 BuildingWood 标签匹配，${alternateResource.name}也带有该标签，因此以相同速率提供等效燃料路线。`
    cloned.notes = [...(original.notes ?? []), `U60 的 BuildingWood 标签兼容 WoodLog、FabricatedWood、PalmWood；本条目代表使用${alternateResource.name}。`]
    cloned.tags = [...new Set([...(original.tags ?? []), '燃料替代'])]
    recipes.push(cloned)
  }
}

// Any element consumed by an extracted recipe but not manufactured by a fixed-rate
// recipe is a natural/world resource. Keep its source relation visible, but do not
// invent a throughput: it is a geyser-style required instance parameter (average kg/s).
{
  const producedIds = new Set(recipes.flatMap(recipe => recipe.outputs.map(port => port.resourceId)))
  const usedIds = new Set(recipes.flatMap(recipe => recipe.inputs.map(port => port.resourceId)))
  for (const id of [...usedIds].sort()) {
    if (producedIds.has(id) || !elementInfo.has(id)) continue
    const resource = resourceMap.get(id)
    if (!resource) continue
    addContinuous({
      id: `natural:${id}`, name: `自然来源 · ${resource.name}`, variant: '世界地块/生态（需填采集速率）',
      producerId: `natural:${id}`, producerName: '自然环境', producerKind: 'process', unit: '处', category: 'natural',
      inputs: [], outputs: [[id, null, '该处长期平均可采集量']],
      runBehavior: 'natural', switchable: false, defaultMode: 'natural', throughputFixed: false,
      requiredDlc: resource.dlc ? [resource.dlc] : [],
      source: `U60 element ${id} (SeedData/elements); no fixed-rate crafting producer extracted`,
      basis: `${resource.name}是 U60 世界元素/生态资源；当前规则中没有固定产率的建筑或相变配方生产它。以“自然来源”保留关系，采集速率必须按实际矿藏/生态给定，不注入虚构产率。`,
      notes: ['矿藏总量有限或生态再生时，应填该处可持续的平均采集 kg/s；不保证长期持续。', '未填写平均速率时保持待补参数，不自动当作无限来源或按需可用。', '若游戏中该资源可由尚未移植的建筑/生物产出，这里只补外部采集关系，不代表它只有天然来源。'],
      tags: ['自然来源', '世界资源', '需给定平均速率'],
    })
  }
}

// Non-element consumed prefabs whose life-cycle/farming producer is not yet a
// fixed-rate recipe. Preserve an explicit source relation with a required average
// collection kg/s instead of leaving “no matching source” or inventing a rate.
{
  const ecological = {
    Compostable: ['有机废弃物', '可堆肥食物残渣/植物废料被堆肥堆消耗；来源是农场与厨房废料流，需给出该基地实际可堆肥 kg/s。'],
    EggShell: ['孵化后的蛋壳', 'U60 小动物卵孵化后留下蛋壳；需按实际孵化/收集平均速率提供。'],
    CrabShell: ['蟹类死亡外壳', 'U60 螃蟹成体死亡掉落 CrabShell；需按养殖出栏/死亡收集平均速率提供。'],
    RawEgg: ['小动物产蛋', 'U60 可产蛋小动物周期性产卵；RawEgg 是蛋类代表，需按实际产蛋平均速率提供。'],
    FishMeat: ['帕库鱼死亡', 'U60 Pacu 等水生小动物死亡掉落 FishMeat；需按养殖出栏/死亡收集平均速率提供。'],
    ShellfishMeat: ['蟹/龟等贝肉', 'U60 Crab、CrabFreshWater、CrabWood、SeaTurtle 等死亡掉落 ShellfishMeat；需按养殖出栏平均速率提供。'],
    SquidMeat: ['鱿鱼死亡', 'U60 Squid 成体死亡掉落 SquidMeat 12 kg；需按养殖出栏平均速率提供。'],
    DinosaurMeat: ['掠食恐龙死亡', 'U60 Raptor/Stego 等成体死亡掉落 DinosaurMeat（5/12 kg）；需按养殖出栏平均速率提供。'],
    Nori: ['海仙女死亡', 'U60 SeaFairy 死亡掉落 Nori 10 kg；需按养殖出栏平均速率提供。'],
    Ginger: ['鼹鼠类剪毛产物', 'U60 MoleDelicacy 剪毛掉落 Ginger；需按饲喂剪毛平均速率提供。'],
    ButterflyPlantSeed: ['拟种（蝴蝶产物）', 'U60 蝴蝶类小动物死亡掉落 ButterflyPlantSeed；同时它是拟芽作物种子，需按实际收集平均速率提供。'],
    WormSuperFruit: ['良种虫果（照料变异）', 'U60 WormPlant 的 SUPER_HARVEST 为 WormSuperFruit 8 kg / 4800 秒；需照料后才会生产，本来源仅保留该生态/照料关系并要求填写实际平均 kg/s。'],
    IceBellyPoop: ['绒犸兔排泄物', 'U60 IceBelly 绒犸兔的排泄碎片；需按实际饲喂后的平均排泄速率提供。'],
    GoldBellyCrown: ['金肚兽产物', 'U60 GoldBelly 金肚兽相关可收集产物；需按实际养成/收集平均速率提供。'],
    GarbageElectrobank: ['废弃电池回收物', 'U60 仿生类电池耗尽/弃置形成的废电池；需按实际报废/回收平均速率提供，未推定使用周期。'],
    Worn_Atmo_Suit: ['使用后磨损的气压服', 'U60 复制人穿着气压服消耗耐久后归还的磨损装备；需按实际使用/磨损回收平均速率提供。'],
    Worn_Jet_Suit: ['使用后磨损的喷气服', 'U60 复制人使用喷气服消耗耐久后归还的磨损装备；需按实际使用/磨损回收平均速率提供。'],
    Worn_Lead_Suit: ['使用后磨损的铅服', 'U60 复制人使用铅服消耗耐久后归还的磨损装备；需按实际使用/磨损回收平均速率提供。'],
    LightBugOrangeEgg: ['阳光虫产卵', 'U60 阳光虫（LightBugOrange）成体产下的蛋；用于血清瓶配方，需按实际养殖产蛋平均速率提供，未推定生命周期/产率。'],
    Worn_Oxygen_Mask: ['使用后磨损的氧气面罩', 'U60 复制人使用氧气面罩消耗耐久后归还的磨损装备；需按实际使用/磨损回收平均速率提供。'],
  }
  const producedIds = new Set(recipes.flatMap(recipe => recipe.outputs.map(port => port.resourceId)))
  const usedIds = new Set(recipes.flatMap(recipe => recipe.inputs.map(port => port.resourceId)))
  for (const id of [...usedIds].sort()) {
    if (producedIds.has(id)) continue
    const resource = resourceMap.get(id)
    if (!resource) continue
    const [label, note] = ecological[id] ?? ['外部供给', '当前 U60 自动提取中未找到固定产率配方；作为外部来源保留关系，需填写实际平均 kg/s。']
    addContinuous({
      id: `ecological:${id}`, name: `生态来源 · ${resource.name}`, variant: `${label}（需填平均获取速率）`,
      producerId: `ecological:${id}`, producerName: '生态/养殖来源', producerKind: 'process', unit: '处', category: 'natural',
      inputs: [], outputs: [[id, null, '该来源长期平均可获取量']],
      runBehavior: 'natural', switchable: false, defaultMode: 'natural', throughputFixed: false,
      requiredDlc: resource.dlc ? [resource.dlc] : [],
      source: 'U60 creature/product relationship; steady harvesting rate is not a fixed-rate building recipe',
      basis: note,
      notes: ['这是关系来源，不是固定产率配方；生命周期、繁殖、喂养、照料或废弃量未模拟，必须手动填写实际平均获取 kg/s。', '未填平均速率时保持待补参数，不按需无限供应。'],
      tags: ['生态来源', '需给定平均速率'],
    })
  }
}

// Validate every resource reference before writing.
const missing = []
for (const recipe of recipes) for (const port of [...recipe.inputs, ...recipe.outputs]) if (!resourceMap.has(port.resourceId)) missing.push(`${recipe.id}:${port.resourceId}`)
if (missing.length) throw new Error(`Missing resources: ${missing.slice(0, 20).join(', ')}`)

resources.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id))
recipes.sort((a, b) => a.id.localeCompare(b.id))

// ---------- raw inventory and audit --------------------------------------------

const dlcDefs = [
  { id: '', name: '本体', short: '本体' },
  { id: 'EXPANSION1_ID', name: '眼冒金星', short: '眼冒金星' },
  { id: 'DLC2_ID', name: '寒霜行星包', short: '寒霜行星' },
  { id: 'DLC3_ID', name: '仿生增幅包', short: '仿生增幅' },
  { id: 'DLC4_ID', name: '史前行星包', short: '史前行星' },
  { id: 'DLC5_ID', name: '水生行星包', short: '水生行星' },
  { id: 'COSMETIC1_ID', name: '中子装扮包', short: '中子装扮', cosmetic: true, note: '外观内容包，U60 无生产配方；不影响计算。' },
  { id: 'COSMETIC2_ID', name: '经典小动物装扮包', short: '小动物装扮', cosmetic: true, note: '外观内容包，U60 无生产配方；不影响计算。' },
]

const ruleCounts = {}
for (const recipe of recipes) ruleCounts[recipe.category] = (ruleCounts[recipe.category] ?? 0) + 1
const dlcCounts = {}
for (const dlc of dlcDefs) {
  const required = dlc.id
  dlcCounts[dlc.id || 'base'] = recipes.filter(recipe => required === '' ? !(recipe.requiredDlc?.length) : recipe.requiredDlc?.includes(required)).length
}

let inventory = null
if (sourceRoot && existsSync(path.join(sourceRoot, 'Assembly-CSharp'))) {
  const assembly = path.join(sourceRoot, 'Assembly-CSharp')
  const configs = readdirSync(assembly).filter(name => name.endsWith('Config.cs'))
  const entries = []
  for (const file of configs) {
    const text = readText(path.join(assembly, file))
    if (!/class\s+\w+\s*:\s*(?:[^{]*\b)?(?:IBuildingConfig|IEntityConfig|IMultiEntityConfig|IHasDlcRestrictions)/.test(text) && !/IBuildingConfig|IEntityConfig|IMultiEntityConfig/.test(text)) continue
    const dlcs = [...new Set([...text.matchAll(/DlcManager\.(EXPANSION1|DLC2|DLC3|DLC4|DLC5)/g)].map(match => match[1] === 'EXPANSION1' ? 'EXPANSION1_ID' : `${match[1]}_ID`))].sort()
    const classes = [...text.matchAll(/class\s+(\w+)\s*:\s*([^{]+)/g)].map(match => `${match[1]}:${match[2].trim()}`)
    entries.push({
      file, classes, dlcs,
      signals: {
        elementConverter: /ElementConverter/.test(text), energyGenerator: /EnergyGenerator/.test(text),
        complexFabricator: /ComplexFabricator/.test(text), plant: /IEntityConfig/.test(text) && /Plant|Harvest|Crop/i.test(text),
        entity: /IEntityConfig/.test(text), geyser: /Geyser/i.test(text),
      },
    })
  }
  inventory = {
    version: VERSION, source: 'U60 Assembly-CSharp reference', configFileCount: configs.length,
    productionCandidateCount: entries.length,
    categories: {
      buildingConfigs: entries.filter(entry => entry.classes.some(value => /IBuildingConfig/.test(value))).length,
      entityConfigs: entries.filter(entry => entry.classes.some(value => /IEntityConfig/.test(value))).length,
      elementConverter: entries.filter(entry => entry.signals.elementConverter).length,
      energyGenerator: entries.filter(entry => entry.signals.energyGenerator).length,
      complexFabricator: entries.filter(entry => entry.signals.complexFabricator).length,
    },
    entries,
  }
}

const generatedAt = '2026-12-21T00:00:00.000Z'
const auditNotes = [
  '资源与配方运行数据取自 U60-766861 只读参考；运行时不依赖本机游戏源码。',
  '本目录实现了可计算规则；IBuildingConfig/实体配置中涉及未移植的自定义组件、状态机或模组内容时，不把条目宣称为已支持。',
  'COSMETIC1_ID/COSMETIC2_ID 在 DlcManager 中为外观内容包，没有生产规则。',
  '全部数值使用未舍入值传递，只在显示层按 3 位小数呈现。',
]
const catalog = {
  meta: { version: VERSION, schema: 1, generatedAt, source: 'U60-766861 decompiled reference + SeedCatalog/SeedData snapshots', periodSeconds: CYCLE },
  dlcs: dlcDefs, resources,
  recipes: recipes.map(recipe => ({ ...recipe, version: recipe.version ?? VERSION })),
  audit: { version: VERSION, generatedAt, sourceSnapshot: 'U60-766861', ruleCounts, dlcCounts, ...(inventory ? { sourceConfigCount: inventory.configFileCount, productionCandidateCount: inventory.productionCandidateCount } : {}), notes: auditNotes },
}

// ---------- write artifacts ---------------------------------------------------

const staging = path.join(here, 'out', VERSION)
mkdirSync(staging, { recursive: true })
writeFileSync(path.join(staging, `catalog.${VERSION}.json`), JSON.stringify(catalog, null, 2) + '\n')
if (inventory) writeFileSync(path.join(staging, `raw-inventory.${VERSION}.json`), JSON.stringify(inventory, null, 2) + '\n')
writeFileSync(path.join(staging, 'catalog.candidate.generated.ts'),
  `// Staged migration candidate from tools/extract-u60.mjs. Do not import at runtime.\n` +
  `import type { CatalogData } from './model.ts'\n\nexport const generatedCatalog = ${JSON.stringify(catalog)} as CatalogData\n`)

const byDlcTable = dlcDefs.map(dlc => `| ${dlc.id || '本体'} | ${dlc.name} | ${dlc.cosmetic ? '外观内容包（无生产规则）' : dlcCounts[dlc.id || 'base']} |`).join('\n')
const categoryTable = Object.entries(ruleCounts).sort(([a], [b]) => a.localeCompare(b)).map(([key, count]) => `| ${key} | ${count} |`).join('\n')
const dlcRecipes = dlcDefs.filter(dlc => dlc.id).map(dlc => {
  const list = recipes.filter(recipe => recipe.requiredDlc?.includes(dlc.id))
  return `### ${dlc.name}（${dlc.id}）\n\n` + (list.length ? list.map(recipe => `- \`${recipe.id}\` · ${recipe.name}${recipe.variant ? `（${recipe.variant}）` : ''} — ${recipe.source}`).join('\n') : '- U60 目录中无独立生产配方（外观包）。') + '\n'
}).join('\n')
const auditDoc = [
  '# 生产链目录与 U60-766861 覆盖审计', '',
  `目录版本 **${VERSION}**。构建产物：\`ONIStudio/ui/src/production/catalog.generated.ts\`；规范 JSON：\`ONIStudio/ProductionCatalog/catalog.${VERSION}.json\`。`,
  '',
  '## 版本与原始清点', '',
  `- 游戏版本：\`${VERSION}\`，周期 600 秒。`,
  '- 元素资源来自 `SeedCatalog/seed-elements.json` 与 `SeedData/elements/*.yaml`（物态、相变温度、次生产物、比热），颜色/图标键沿用 `oniPalette.json`；蛋壳、蟹壳、建筑木料、数据磁盘、堆肥原料、研究数据、织物、自充电电池及制造/食物配方引用的 prefab 物品另从本地化 `.po` 补齐中文名称。缺少非元素图标时界面使用通用物态图标。',
  inventory
    ? `- 本次扫描 \`${inventory.configFileCount}\` 个 U60 配置源码文件，登记 \`${inventory.productionCandidateCount}\` 个建筑/实体配置候选（建筑 ${inventory.categories.buildingConfigs}、实体 ${inventory.categories.entityConfigs}；直接可见元素转换 ${inventory.categories.elementConverter}、发电 ${inventory.categories.energyGenerator}、制造 ${inventory.categories.complexFabricator}）。完整列表见 \`ONIStudio/ProductionCatalog/raw-inventory.${VERSION}.json\`。`
    : '- 原始清点：运行生成器时传入 `--source` 可重建 `raw-inventory`；当前产物未包含该次扫描计数。',
  '- DLC ID 与排序来自 U60 `DlcManager.cs`：本体、EXPANSION1_ID、DLC2_ID、DLC3_ID、DLC4_ID、DLC5_ID、COSMETIC1_ID、COSMETIC2_ID。没有混用旧版本 DLC 数量。',
  '- 原始候选不全部等于可计算规则：本次实现收录下方列出的规则；未移植的复杂状态机/自定义组件不会用零值或猜测公式填充。每个已收录条目均保留来源文件与行号/方法，可逐条复核。',
  '',
  '## 内容包分项', '', '| 包 ID | 名称 | 已收录独立规则数 |', '| --- | --- | ---: |', byDlcTable, '',
  '## 七类规则统计', '', '| 类别 | 数量 |', '| --- | ---: |', categoryTable, '',
  '## 各类独立复算依据', '',
  '- **连续/发电建筑**：人工核对的核心示例（Generator、MethaneGenerator、OilRefinery、CO2Scrubber、WaterPurifier、AlgaeDistillery、Electrolyzer、FertilizerMaker、LiquidConditioner、PetroleumGenerator 等），以及从 U60 `ElementConverter` / `EnergyGenerator` 配置按额定速率自动提取的脱盐器、聚合物压塑器、乙醇蒸馏器、氧石精炼炉、汞灯、氢气/石油/木材发电机等。',
  '- **批次加工**：RockCrusher 蛋壳/蟹壳/砂岩、DataMiner（DLC3）、RubberMaker（DLC5）；已补入金属精炼器（十种金属原矿 + 钢）、玻璃熔炉、窑炉陶瓷/精炼碳、分子熔炉富勒烯/塑料质/隔热质/导热质、化学精炼器超级冷却剂/粘性凝胶，以及从 U60 `ComplexRecipe` 自动提取的钻石压机、食物压制器、电动烤炉、油炸锅、燃气灶、配药桌、铀素离心机等批次配方。',
  '- **碎石机**：蛋壳/蟹壳/砂岩之外，补入七种可粉碎岩石制沙、十种金属原矿的 50% 金属 + 50% 沙子支路，以及自动提取的珊瑚质/化石等配方。',
  '- **植物**：Oxyfern 人工种植/野生。',
  '- **小动物**：收录 U60 全部 60 种成体动物及变种（含 DLC 动物）；哈奇保留固定食谱与排泄/出肉规则，其余动物按实际养殖规模的长期平均获取速率参数计算，其中 10 种非产出型动物标记为无固定物质产出。',
  '- **复制人**：Duplicant 标准呼吸（整名连续运行，不套用启停逻辑）。',
  '- **间歇泉**：由 `seed-geysers.json` 与 `GeyserGenericConfig.cs` 的类型→元素映射生成全部可映射喷口；液态 CO₂ 只产 `LiquidCarbonDioxide`，不直接满足气态 CO₂ 需求。',
  '- **元素变化**：读取 `SeedData/elements/*.yaml` 的低/高温阈值、目标物态与次生矿物比例生成相变步骤；仅给阈值时不推定固定吞吐量。',
  '',
  '## 按内容包的已实现规则', '', dlcRecipes,
  '## 覆盖差异', '',
  `- 当前已收录 ${recipes.length} 条可计算规则（其中大量为元素相变与喷口实例，${recipes.filter(recipe => recipe.id.startsWith('source:')).length} 条为带 \`source:\` 前缀的源码自动提取规则）；本体示例与计划列出的炼油厂/碳素脱离器/净水器/氧齿蕨/哈奇/复制人/冷却器/碎石机均有独立规则。`,
  '- 仍非全量建筑移植：`ComplexRecipe` 自动提取仅覆盖固定质量常量可直接求值的配方；循环按 `ElementLoader` 动态生成的配方需人工迁移（金属精炼器/碎石机已补，其他动态列表仍可能缺项）。原版用数组表示的“任选其一”燃料/材料在自动提取时取首个候选，窑炉另有代表性燃料条目；自动化/物流逻辑、完整食物状态与温度相变链仍未移植，不宣称所有建筑均已可计算。动物规则除哈奇外按实际养殖平均获取速率参数计算，不模拟繁殖、幼体成长、饲喂与剪毛状态机。',
  '- 未自动解析的候选仍保留在 raw-inventory；已提取规则的 `basis` 说明数值或代表项，源码中的多分支替代材料不视为完整枚举。',
  '- 间歇泉只提供长期平均输入，不模拟喷发/休眠瞬态。新建节点默认填充测试实例 0.1 kg/s，界面必须标明需按实际实例改写。',
  '- 冷却/加热设备可计算热量转移；跨热区网络、相变与温度约束通过 `thermal.ts`/`conditions.ts` 检验，未给出条件时标为估算前提。',
  '- 部署与界面验收记录另见实施交接文档；本审计只说明数据范围。', '',
].join('\n')
writeFileSync(path.join(staging, 'PRODUCTION_CATALOG_AUDIT.md'), auditDoc)

process.stdout.write(`Built ${recipes.length} recipes, ${resources.length} resources, ${dlcDefs.length} DLC entries.\n`)
process.stdout.write(`Rule counts: ${JSON.stringify(ruleCounts)}\n`)
process.stdout.write(`DLC counts: ${JSON.stringify(dlcCounts)}\n`)
