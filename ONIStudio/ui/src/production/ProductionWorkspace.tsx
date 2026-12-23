import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import {
  AlertTriangle, ArrowRight, Banknote, Factory, LayoutGrid, List, Box, Bug, ChevronLeft, ChevronRight,
  CircleCheck, CircleHelp, Clock3, Crosshair, Flame, Gauge, Info, Leaf, Link2, ListFilter, Minus, PanelLeftClose,
  PanelLeftOpen, PanelRightClose, PanelRightOpen, Plus, RefreshCw, Repeat2, Scan, Search, Target, Thermometer,
  Trash2, Unplug, UserRound, Users, Waves, X, Zap,
} from 'lucide-react'
import './production.css'
import { SeedSelect as StudioSelect } from '../SeedSelect'
import { arrangeColumns } from './canvasLayout'
import buildingIconMap from '../buildingIcons.json'
import { ElementIcon } from '../ElementIcon'
import { productionCatalog, STATE_LABELS, CATEGORY_LABELS, type ProductionCatalog } from './catalog'
import { evaluateRecipe, type RecipeDrive } from './calculate'
import { evaluateGraph, type GraphEvaluation, type NodeResult } from './graph'
import { analyzeCycles, applyCycleStartupGate, type CycleAnalysis, type ReturnFlowSummary } from './cycles'
import { parsePositiveInteger, parseQuantity, formatNumber, formatEnergy, formatPower, formatPercent, formatSeconds, formatQuantity, formatPersonSeconds, formatTemperature, formatInUnit, MASS_RATE_UNITS } from './units'
import {
  CYCLE_SECONDS, type CatalogSelection, type EdgeKind, type LoadMode, type PortDef,
  type ProductionEdgeState, type ProductionGraphState, type ProductionNodeState, type RecipeDef, type RecipeEvaluation,
  type ResourceDef, type TimeInterval,
} from './model'
import type { Menus } from '../Shell'

const catalog: ProductionCatalog = productionCatalog
const buildingIcons: Record<string, number> = buildingIconMap
const catalogSelection: CatalogSelection = { dlcs: productionCatalog.dlcs.map(dlc => dlc.id), gameMode: 'survival' }
type AddCategory = 'animal' | 'plant' | 'building' | 'material'
const ADD_CATEGORY_LABELS: Record<AddCategory, string> = { animal: '动物', plant: '植物', building: '建筑', material: '材料' }
const ADD_CATEGORIES: AddCategory[] = ['animal', 'plant', 'building', 'material']
const RECIPE_DRAG = 'application/x-oni-production-recipe'
const CATEGORY_ART = { animal: '哈奇', plant: '米虱木', building: '电解器', material: '水' }
const categoryRecipes = new Map(ADD_CATEGORIES.map(category =>
  [category, catalog.recipes.find(recipe => addCategoryOf(recipe) === category && recipe.producerName === CATEGORY_ART[category])] as const))
const ADD_ICONS = { animal: Bug, plant: Leaf, building: Factory, material: Box }

function addCategoryOf(recipe: RecipeDef): AddCategory {
  if (recipe.category === 'plant') return 'plant'
  if (recipe.category === 'critter' || recipe.category === 'duplicant') return 'animal'
  if (recipe.category === 'material') return 'material'
  return 'building'
}
const ADD_CATEGORY_COUNTS = ADD_CATEGORIES.reduce<Record<AddCategory, number>>((counts, category) => {
  counts[category] = catalog.recipes.filter(recipe => addCategoryOf(recipe) === category).length
  return counts
}, { animal: 0, plant: 0, building: 0, material: 0 })

// Prefer a related supplied sprite for the few U60 buildings/crops that are not
// present in the current sheet rather than showing the neutral box/leaf placeholder.
const BUILDING_ICON_ALIAS: Record<string, string> = {
  RubberMaker: 'ChemicalRefinery', SushiBar: 'GourmetCookingStation',
  Clam: 'CrabShell', DewPalm: 'Dinofern', PlanktonCoral: 'KelpPlant',
  SaltySticksPlant: 'GardenFoodPlant', TubeWorm: 'KelpPlant', UrchinPlant: 'KelpPlant',
}
const CRITTER_ICON_ALIAS: Record<string, string> = {
  OilFloater: 'Oilfloater', OilFloaterDecor: 'OilfloaterDecor', OilFloaterHighTemp: 'OilfloaterHighTemp',
}
const CRITTER_ICONS_WITHOUT_SPRITE = new Set(['Butterfly', 'Mosquito', 'Chameleon'])
const resource = (id: string) => catalog.resource(id)

type PickerContext =
  | { kind: 'source'; nodeId: string; portId: string }
  | { kind: 'shortage'; nodeId: string; portId: string; amount: number }
  | { kind: 'usage'; nodeId: string; portId: string }
  | { kind: 'return'; nodeId: string; portId: string }

interface Candidate {
  recipe: RecipeDef
  preview: RecipeEvaluation
  inputPortId?: string
  outputPortId?: string
  requestAmount?: number
  unavailable?: string
  blocked?: boolean
}

interface ReplacePrompt {
  title: string
  message: string
  removed: string[]
  preserved: string[]
  apply: () => void
}

// When several recipes tie on cost, prefer the primary ore named after the metal
// (IronOre → Iron) over an alternative source (FoolsGold → Iron). This only breaks ties.
function directInputRank(recipe: RecipeDef): number {
  const primary = recipe.inputs.some(input => recipe.outputs.some(output =>
    input.resourceId !== output.resourceId && input.resourceId.toLowerCase().includes(output.resourceId.toLowerCase())))
  return primary ? 0 : 1
}

function manualNodeFixedCount(recipe: RecipeDef): number | null {
  return recipe.category === 'geyser' || recipe.category === 'natural' || recipe.category === 'transition' || recipe.category === 'material'
    || (recipe.category === 'critter' && recipe.runBehavior === 'natural') ? null : 1
}

interface NodeViewProps {
  node: ProductionNodeState
  result: NodeResult
  selected: boolean
  connectingResource: string | null
  onSelect: () => void
  onDragStart: (event: ReactPointerEvent<HTMLElement>) => void
  onMode: (mode: LoadMode) => void
  onPickSource: (portId: string) => void
  onPickUsage: (portId: string) => void
  onPickReturn: (portId: string) => void
  onPortClick: (portId: string) => void
  onGapClick: (portId: string, amount?: number) => void
  incomingById: Map<string, { label: string; kind: EdgeKind; flow?: ReturnFlowSummary; suppliers?: string[] }>
  canReturn: (resourceId: string) => boolean
}

function RecipeGlyph({ recipe, size = 34 }: { recipe: RecipeDef; size?: number }) {
  const iconKey = recipe.iconKey ?? recipe.producerId
  const index = buildingIcons[BUILDING_ICON_ALIAS[iconKey] ?? iconKey]
  if (recipe.producerKind === 'element') {
    const target = resource(recipe.inputs[0]?.resourceId ?? '')
    return <span className="prod-glyph element"><ElementIcon id={target.hash} color={target.color}/></span>
  }
  if (recipe.category === 'material') {
    const materialResource = recipe.outputs[0]?.resourceId
    return <span className="prod-glyph element">{materialResource ? <ResourceGlyph resourceId={materialResource}/> : <Box size={size * 0.5}/>}</span>
  }
  if (recipe.category === 'natural') {
    const sourceResource = recipe.outputs[0]?.resourceId
    return <span className="prod-glyph element">{sourceResource ? <ResourceGlyph resourceId={sourceResource}/> : <Box size={size * 0.5}/>}</span>
  }
  // The supplied sprite sheet already contains many crops and geysers; prefer those
  // artwork over the generic category glyph.
  if (Number.isInteger(index)) {
    return <span className="prod-glyph building" style={{ width: size, height: size }} aria-hidden>
      <span className="prod-building-sprite" style={spriteStyle(index, size > 34 ? size - 4 : 32)}/>
    </span>
  }
  if (recipe.producerKind === 'plant') return <span className="prod-glyph plant" style={{ width: size, height: size }}><Leaf size={size * 0.52}/></span>
  if (recipe.producerKind === 'critter') {
    const critterIcon = CRITTER_ICON_ALIAS[iconKey] ?? iconKey
    if (!CRITTER_ICONS_WITHOUT_SPRITE.has(critterIcon)) return <span className="prod-glyph critter" style={{ width: size, height: size }} aria-hidden><img src={`./entity-icons/critters/${critterIcon}.webp`} alt="" style={{ width: size * 0.9, height: size * 0.9, objectFit: 'contain' }}/></span>
    return <span className="prod-glyph critter" style={{ width: size, height: size }}><Bug size={size * 0.52}/></span>
  }
  if (recipe.producerKind === 'duplicant') return <span className="prod-glyph duplicant" style={{ width: size, height: size }}><UserRound size={size * 0.54}/></span>
  if (recipe.producerKind === 'geyser') return <span className="prod-glyph geyser" style={{ width: size, height: size }}><Waves size={size * 0.52}/></span>
  return <span className="prod-glyph building" style={{ width: size, height: size }}><Box size={size * 0.5}/></span>
}

function spriteStyle(index: number, size: number): CSSProperties {
  return {
    width: size, height: size,
    backgroundSize: `${size * 32}px auto`,
    backgroundPosition: `${-size * (index % 32)}px ${-size * Math.floor(index / 32)}px`,
  }
}

// Some newly extracted prefab items have no direct icon key in oniIcons/buildingIcons.
// Use the closest existing game artwork rather than an unrelated coloured square.
const RESOURCE_ICON_ALIAS: Record<string, string> = {
  ColdWheatSeed: 'ColdWheat', Compostable: 'Dirt', Corium: 'Magma', Fallout: 'UraniumOre',
  Yellowcake: 'UraniumOre', Radium: 'UraniumOre', EnrichedUranium: 'UraniumOre',
  DepletedUranium: 'UraniumOre', MoltenUranium: 'UraniumOre', Void: 'Vacuum',
  SpiceNut: 'SpiceVine', FernFood: 'Dinofern', DewDrip: 'DewDripperPlant', PrickleFruit: 'PrickleFlower',
  Edamame: 'BeanPlant', Mushroom: 'MushroomPlant', Butterfly: 'ButterflyPlant',
  ButterflyPlantSeed: 'ButterflyPlant', BeanPlantSeed: 'BeanPlant', SmokedFish: 'FishMeat',
  SaltySticksFood: 'Salt', SwampLilyFlower: 'SwampLily', Carrot: 'CarrotPlant', SwampFruit: 'SwampHarvestPlant',
  BasicFabric: 'BasicFabricPlant', Kelp: 'KelpPlant', Databank: 'ResearchDatabank',
  DreamJournal: 'ResearchDatabank', Urchin: 'KelpPlant', UrchinMeat: 'FishMeat',
  FeatherFabric: 'BasicFabricPlant', Atmo_Suit: 'SuitLocker', Worn_Atmo_Suit: 'SuitLocker',
  Jet_Suit: 'JetSuitLocker', Worn_Jet_Suit: 'JetSuitLocker',
  Lead_Suit: 'LeadSuitLocker', Worn_Lead_Suit: 'LeadSuitLocker',
  DehydratedSalsa: 'Salsa', DehydratedMushroomWrap: 'MushroomWrap', DehydratedSurfAndTurf: 'SurfAndTurf',
  DehydratedSpiceBread: 'SpiceBread', DehydratedQuiche: 'Quiche', DehydratedCurry: 'Curry',
  DehydratedSpicyTofu: 'SpicyTofu', DehydratedFoodPackage: 'Burger', DehydratedBerryPie: 'BerryPie',
  FishFood: 'BasicPlantFood', LightBugOrangeEgg: 'RawEgg',
  Oxygen_Mask: 'OxygenMaskLocker', Worn_Oxygen_Mask: 'OxygenMaskLocker',
  RubberGasket: 'BasicFabric', PlasticGasket: 'BasicFabric',
  DisposableElectrobank_UraniumOre: 'Electrobank', DisposableElectrobank_RawMetal: 'Electrobank',
  Warm_Vest: 'SuitLocker', Funky_Vest: 'SuitLocker', DrySuit: 'SuitLocker', RubberBoots: 'SuitLocker',
}
const RESOURCE_CRITTER_ICON: Record<string, string> = {
  Nori: 'SeaFairy', Ginger: 'MoleDelicacy', SquidMeat: 'Squid', Maki: 'Squid', Nigiri: 'Squid',
}

function ResourceGlyph({ resourceId }: { resourceId: string }) {
  const item = resource(resourceId)
  const index = buildingIcons[resourceId]
  if (Number.isInteger(index)) return <span className="prod-resource-glyph"><span className="prod-building-sprite" style={spriteStyle(index, 17)}/></span>
  const alias = RESOURCE_ICON_ALIAS[resourceId]
  if (alias) {
    const aliasedIndex = buildingIcons[alias]
    if (Number.isInteger(aliasedIndex)) return <span className="prod-resource-glyph"><span className="prod-building-sprite" style={spriteStyle(aliasedIndex, 17)}/></span>
    const aliased = productionCatalog.resourceById.get(alias)
    if (aliased) return <span className="prod-resource-glyph"><ElementIcon id={aliased.hash} color={aliased.color}/></span>
  }
  const critter = RESOURCE_CRITTER_ICON[resourceId]
  if (critter) return <span className="prod-resource-glyph"><img className="element-icon" src={`./entity-icons/critters/${critter}.webp`} alt="" draggable={false}/></span>
  return <span className="prod-resource-glyph"><ElementIcon id={item.hash} color={item.color}/></span>
}

/** Input that commits valid finite values on Enter/blur and keeps invalid drafts out of calculations. */
function CommitNumberField({ label, value, onCommit, placeholder, suffix, min = 0, integer = false }: {
  label: string
  value: number | null | undefined
  onCommit: (value: number | null) => void
  placeholder?: string
  suffix?: string
  min?: number
  integer?: boolean
}) {
  const external = value == null ? '' : String(value)
  const [draft, setDraft] = useState(external)
  useEffect(() => setDraft(external), [external])
  function commit() {
    const text = draft.trim()
    if (text === '') return onCommit(null)
    const parsed = Number(text)
    if (!Number.isFinite(parsed) || parsed < min || (integer && !Number.isInteger(parsed))) {
      setDraft(external)
      return
    }
    if (parsed !== value) onCommit(parsed)
  }
  return <label className="prod-field compact">
    <span>{label}</span>
    <span className="prod-input-wrap">
      <input aria-label={label} type="text" inputMode={integer ? 'numeric' : 'decimal'} value={draft} placeholder={placeholder}
        onChange={event => setDraft(event.target.value)} onBlur={commit}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); (event.target as HTMLInputElement).blur() } }}/>
      {suffix && <em>{suffix}</em>}
    </span>
  </label>
}

function formatDuration(value: number | null | undefined): string {
  return value == null ? '—' : `${formatNumber(value, 3)} 秒`
}

function intervalText(intervals: TimeInterval[] | undefined): string {
  return (intervals ?? []).map(item => `${formatNumber(item.start, 2)}-${formatNumber(item.end, 2)}`).join(', ')
}

function parseIntervals(text: string): TimeInterval[] | null {
  const trimmed = text.trim()
  if (!trimmed) return []
  const out: TimeInterval[] = []
  for (const piece of trimmed.split(/[，,;；]+/)) {
    const match = piece.trim().match(/^(\d+(?:\.\d+)?)\s*[-~到]\s*(\d+(?:\.\d+)?)$/)
    if (!match) return null
    const start = Number(match[1])
    const end = Number(match[2])
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < 0) return null
    out.push({ start, end })
  }
  return out
}

function IntervalField({ label, value, onCommit, placeholder }: {
  label: string
  value: TimeInterval[] | undefined
  onCommit: (intervals: TimeInterval[] | undefined) => void
  placeholder?: string
}) {
  const external = intervalText(value)
  const [draft, setDraft] = useState(external)
  useEffect(() => setDraft(external), [external])
  function commit() {
    if (draft.trim() === external.trim()) return
    const parsed = parseIntervals(draft)
    if (parsed == null) { setDraft(external); return }
    onCommit(parsed.length ? parsed : undefined)
  }
  return <label className="prod-field compact">
    <span>{label}</span>
    <span className="prod-input-wrap">
      <input aria-label={label} type="text" value={draft} placeholder={placeholder ?? '例如 30-90, 120-180'}
        onChange={event => setDraft(event.target.value)} onBlur={commit}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); (event.target as HTMLInputElement).blur() } }}/>
      <em>秒</em>
    </span>
  </label>
}

function ModeBadge({ mode }: { mode: LoadMode }) {
  if (mode === 'fullLoad') return <span className="prod-badge mode full">满负荷</span>
  if (mode === 'natural') return <span className="prod-badge mode natural">自然 / 持续</span>
  return <span className="prod-badge mode">按需</span>
}

function nodeStatusText(result: NodeResult): string {
  if (!result.availability.available) return result.disabledReason ?? '当前内容包不可用'
  const status = result.evaluation.status
  if (status === 'theoretical') return '满负荷理论值'
  if (status === 'pending') return '待填写驱动'
  if (status === 'missing-parameter') return '待补参数'
  if (status === 'constrained') return '条件受限'
  return result.evaluation.plan.theoretical ? '满负荷理论值' : '计划可运行'
}

function EvaluationGapList({ result, onGapClick }: { result: NodeResult; onGapClick: (portId: string, amount?: number) => void }) {
  const gaps = result.evaluation.gaps
  if (!gaps.length) return null
  return <div className="prod-gap-list" aria-label="缺口与提示">
    {gaps.filter(gap => gap.kind !== 'parameter' || result.evaluation.status === 'missing-parameter' || result.demand).slice(0, 6).map((gap, index) => {
      const clickable = gap.kind === 'material' || gap.kind === 'power' || gap.kind === 'labor' || gap.kind === 'condition' || gap.kind === 'target' || gap.kind === 'parameter'
      const button = clickable
        ? <button type="button" className="prod-gap" title={gap.cause} onClick={event => { event.stopPropagation(); onGapClick(gap.portId ?? '', gap.kind === 'material' ? gap.amount : gap.kind === 'target' ? gap.amount : undefined) }}>
            <AlertTriangle size={12}/><span>{gap.kind === 'material' ? `缺少 ${formatNumber(gap.amount)} kg/周期 ${resource(gap.resourceId ?? '').name} · 选来源` : gap.label}</span>
          </button>
        : <span className="prod-gap" key={index} title={gap.cause}><AlertTriangle size={12}/>{gap.label}</span>
      return <span key={`${gap.kind}-${gap.label}-${index}`}>{button}</span>
    })}
  </div>
}

function NodeCard({ node, result, selected, connectingResource, onSelect, onDragStart, onMode, onPickSource, onPickUsage, onPickReturn, onPortClick, onGapClick, incomingById, canReturn }: NodeViewProps) {
  const recipe = catalog.recipe(node.recipeId)
  if (!recipe) return null
  const evaluation = result.evaluation
  const plan = evaluation.plan
  const support = evaluation.support
  const theoretical = plan.theoretical || evaluation.status === 'theoretical'
  const unavailable = !result.availability.available
  const switchable = recipe.switchable !== false && (recipe.runBehavior ?? 'controllable') === 'controllable'
  const constrained = evaluation.status === 'constrained'
  const loadText = plan.averageLoad == null ? '—' : formatPercent(plan.averageLoad)
  const actualLoadText = support.averageLoad == null ? null : formatPercent(support.averageLoad)
  const batchText = plan.batches != null ? `${formatNumber(plan.batches)} 批` : null
  const originLabel = { demand: node.target ? '目标起点' : '上游来源', material: '原料起点', building: '建筑起点', usage: '下游用途', manual: '手动' }[node.origin]

  return <div className={`prod-node${selected ? ' selected' : ''}${unavailable ? ' unavailable' : ''}${theoretical ? ' theoretical' : ''}${constrained ? ' constrained' : ''}`}
    data-node-id={node.id} style={{ left: node.x, top: node.y }}
    onPointerDown={event => { event.stopPropagation(); onSelect() }}>
    <div className="prod-node-head">
      <button type="button" className="prod-drag" aria-label={`拖动 ${recipe.producerName}`} title="拖动节点（只改布局，不触发重算）" onPointerDown={onDragStart}><span>⋮⋮</span></button>
      <RecipeGlyph recipe={recipe}/>
      <div className="prod-node-title">
        <div><b>{recipe.producerName}</b>{recipe.variant && <em>{recipe.variant}</em>}</div>
        <small>{originLabel} · {CATEGORY_LABELS[recipe.category]}{recipe.requiredDlc?.length ? ` · ${recipe.requiredDlc.map(id => catalog.dlc(id)?.short ?? id).join('+')}` : ' · 本体'}</small>
      </div>
      <span className={`prod-status-dot ${unavailable ? 'bad' : constrained ? 'warn' : 'ok'}`} title={nodeStatusText(result)}/>
    </div>

    {unavailable && <div className="prod-node-alert error"><AlertTriangle size={13}/><span>{result.disabledReason} · 已暂停向下游供给</span></div>}

    <div className="prod-node-meta">
      {switchable ? <div className="prod-mode-toggle" role="group" aria-label={`${recipe.producerName} 负荷模式`}>
        <button type="button" aria-pressed={evaluation.mode === 'onDemand'} onClick={event => { event.stopPropagation(); onMode('onDemand') }}>按需</button>
        <button type="button" aria-pressed={evaluation.mode === 'fullLoad'} onClick={event => { event.stopPropagation(); onMode('fullLoad') }}>满负荷</button>
      </div> : <ModeBadge mode={evaluation.mode}/>} 
      <span className="prod-node-count"><b>{plan.count || '—'}</b> {recipe.unit}</span>
    </div>
    <div className="prod-node-metrics">
      {theoretical ? <><span className="prod-theory-tag">满负荷理论值</span><span>整周期 {formatSeconds(plan.fullLoadSeconds)} · 未分配</span></>
        : <><span>运行 <b>{formatDuration(plan.seconds)}</b></span><span>平均负荷 <b>{loadText}</b></span>{batchText && <span>当期 <b>{batchText}</b></span>}</>}
    </div>
    {constrained && actualLoadText && !theoretical && <div className="prod-node-support-line"><Gauge size={12}/>可支持运行 {formatDuration(support.seconds)} · 实际平均负荷 {actualLoadText}</div>}
    {node.target && <div className="prod-node-target"><Target size={12}/>目标：{resource(node.target.resourceId).name} {formatNumber(node.target.amountKgPerCycle, 3)} kg/周期</div>}

    <div className="prod-ports">
      <div className="prod-port-column inputs">
        <div className="prod-port-heading">投入</div>
        {recipe.inputs.length === 0 && <span className="prod-no-port">无投入</span>}
        {recipe.inputs.map(port => {
          const planFlow = plan.inputs[port.id]
          const supportFlow = support.inputs[port.id]
          const incoming = incomingById.get(port.id)
          const compatibleReturn = connectingResource === port.resourceId
          const planned = planFlow?.kg ?? 0
          const actual = supportFlow?.supportedKg ?? 0
          const valueText = theoretical ? `理论 ${formatNumber(planned)} kg/周期` : constrained && Math.abs(planned - actual) > 1e-7 ? `${formatNumber(actual)} / 计划 ${formatNumber(planned)} kg/周期` : `${formatNumber(actual)} kg/周期`
          return <div key={port.id} className={`prod-port-row input${compatibleReturn ? ' connect-target' : ''}`}
            onClick={event => { if (connectingResource === port.resourceId) { event.stopPropagation(); onPortClick(port.id) } }}>
            <span className="prod-anchor in" data-anchor-node={node.id} data-anchor-port={port.id} data-anchor-side="in"/>
            <div className="prod-port-copy">
              <div><ResourceGlyph resourceId={port.resourceId}/><b>{resource(port.resourceId).name}</b>{port.label && <em>{port.label}</em>}</div>
              <small>{valueText}</small>
              {incoming && <span className={`prod-incoming kind-${incoming.kind}`}>{incoming.kind === 'return' ? <Repeat2 size={11}/> : <Link2 size={11}/>}<span>{incoming.label}</span></span>}
            </div>
            {!unavailable && !theoretical && incoming?.kind !== 'usage' && <button type="button" className="prod-port-action" onClick={event => { event.stopPropagation(); onPickSource(port.id) }}>{incoming?.kind === 'source' ? '换来源' : '选来源'}</button>}
          </div>
        })}
      </div>
      <div className="prod-port-divider" aria-hidden/>
      <div className="prod-port-column outputs">
        <div className="prod-port-heading">产出</div>
        {recipe.outputs.map(port => {
          const planFlow = plan.outputs[port.id]
          const supportFlow = support.outputs[port.id]
          const outputAccount = result.outputs.find(item => item.portId === port.id)
          const planned = planFlow?.kg ?? 0
          const actual = supportFlow?.supportedKg ?? 0
          const remainder = outputAccount?.remainderKg ?? 0
          const valueText = theoretical ? `理论 ${formatNumber(planned)} kg/周期` : constrained && Math.abs(planned - actual) > 1e-7 ? `${formatNumber(actual)} / 计划 ${formatNumber(planned)} kg/周期` : `${formatNumber(actual)} kg/周期`
          const canDistribute = !unavailable && evaluation.support.allocatable && remainder > 1e-7
          return <div key={port.id} className="prod-port-row output">
            <div className="prod-port-copy">
              <div><b>{resource(port.resourceId).name}</b><ResourceGlyph resourceId={port.resourceId}/></div>
              <small>{valueText}</small>
              {remainder > 1e-7 && !theoretical && <span className="prod-remainder">可分配 {formatNumber(remainder)} kg</span>}
              {port.label && <em className="prod-port-note">{port.label}</em>}
            </div>
            {canDistribute && <div className="prod-output-actions">
              <button type="button" className="prod-port-action" onClick={event => { event.stopPropagation(); onPickUsage(port.id) }}>选用途</button>
              {canReturn(port.resourceId) && <button type="button" className="prod-port-action subtle" title="连接到已有节点的兼容输入形成回流" onClick={event => { event.stopPropagation(); onPickReturn(port.id) }}>连接已有节点</button>}
            </div>}
            <span className="prod-anchor out" data-anchor-node={node.id} data-anchor-port={port.id} data-anchor-side="out"/>
          </div>
        })}
      </div>
    </div>
    {!unavailable && <EvaluationGapList result={result} onGapClick={(portId, amount) => onGapClick(portId, amount)}/>}
  </div>
}

function EdgeLayer({ graph, evaluation, cycles, anchors, view, selectedEdgeId, onSelectEdge, bottom }: {
  graph: ProductionGraphState
  evaluation: GraphEvaluation
  cycles: CycleAnalysis
  anchors: Record<string, { x: number; y: number }>
  view: { x: number; y: number; zoom: number }
  selectedEdgeId: string | null
  onSelectEdge: (id: string) => void
  bottom: number
}) {
  let lane = 0
  const toScreen = (point: { x: number; y: number }) => ({ x: point.x * view.zoom + view.x, y: point.y * view.zoom + view.y })
  return <svg className="prod-edge-layer" aria-label="生产链连线" width="100%" height="100%">
    <defs>
      {['source', 'usage', 'return', 'muted'].map(kind => <marker key={kind} id={`prod-arrow-${kind}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" className={`prod-arrow ${kind}`}/>
      </marker>)}
    </defs>
    {graph.edges.map(edge => {
      const from = anchors[`${edge.fromNode}|out|${edge.fromPort}`]
      const to = anchors[`${edge.toNode}|in|${edge.toPort}`]
      if (!from || !to) return null
      const a = toScreen(from)
      const b = toScreen(to)
      const s = toScreen({ x: from.x + 4, y: from.y })
      const t = toScreen({ x: to.x - 4, y: to.y })
      const backward = t.x < s.x || edge.kind === 'return'
      let d: string
      let labelX = (s.x + t.x) / 2
      let labelY = (s.y + t.y) / 2 - 8
      if (backward) {
        const routeY = Math.max(s.y, t.y, bottom) + 18 + lane++ * 24
        const outX = s.x + 46
        const inX = t.x - 46
        d = `M ${s.x} ${s.y} C ${s.x + 42} ${s.y}, ${s.x + 46} ${s.y + 24}, ${outX} ${Math.min(routeY, s.y + 64)} L ${outX} ${routeY} L ${inX} ${routeY} L ${inX} ${t.y + 32} C ${inX} ${t.y + 12}, ${t.x - 32} ${t.y}, ${t.x} ${t.y}`
        labelX = (outX + inX) / 2
        labelY = routeY + 16
      } else {
        const bend = Math.max(34, Math.min(120, (t.x - s.x) * 0.48))
        d = `M ${s.x} ${s.y} C ${s.x + bend} ${s.y}, ${t.x - bend} ${t.y}, ${t.x} ${t.y}`
      }
      const edgeResult = evaluation.edges[edge.id]
      const allocated = edgeResult?.allocatedKgPerCycle ?? 0
      const returnFlow = cycles.returnFlowsByEdge[edge.id]
      const selected = selectedEdgeId === edge.id
      const kind = edge.kind
      const blockedReturn = kind === 'return' && cycles.cycles.some(cycle => cycle.returnEdgeIds.includes(edge.id) && cycle.water && !cycle.water.startup.canStart)
      const marker = `url(#prod-arrow-${kind === 'return' ? 'return' : kind})`
      const label = blockedReturn ? '未启动 · 可分配 0'
        : kind === 'return'
        ? `回用 ${formatNumber(returnFlow?.reusedKgPerCycle ?? 0)} kg/周期`
        : allocated > 1e-7 ? `${formatNumber(allocated)} kg/周期` : (edge.kind === 'source' ? '待提供' : '未分配')
      const labelWidth = Math.max(58, [...label].reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? 11 : 6.3), 14))
      return <g key={edge.id} className={`prod-edge ${kind}${selected ? ' selected' : ''}${blockedReturn ? ' blocked' : ''}${allocated <= 1e-7 && kind !== 'return' ? ' zero' : ''}`}
        onClick={event => { event.stopPropagation(); onSelectEdge(edge.id) }}>
        <path className="prod-edge-hit" d={d} fill="none" stroke="transparent" strokeWidth="15"/>
        <path className="prod-edge-line" d={d} fill="none" markerEnd={marker}/>
        <g className="prod-edge-label" opacity={!selected && !backward && t.x - s.x < labelWidth + 6 ? 0 : 1} transform={`translate(${labelX - labelWidth / 2} ${labelY - 10})`}>
          <rect width={labelWidth} height="20" rx="10"/>
          <text x={labelWidth / 2} y="14" textAnchor="middle">{label}</text>
        </g>
      </g>
    })}
  </svg>
}

function PortFlowTable({ result }: { result: NodeResult }) {
  const recipe = catalog.recipe(result.recipeId)
  if (!recipe) return null
  const evaluation = result.evaluation
  if (evaluation.status === 'pending' || evaluation.status === 'missing-parameter') return null
  const rows: { kind: '投入' | '产出'; port: PortDef; planned: number; supported: number }[] = []
  for (const port of recipe.inputs) rows.push({ kind: '投入', port, planned: evaluation.plan.inputs[port.id]?.kg ?? 0, supported: evaluation.support.inputs[port.id]?.supportedKg ?? 0 })
  for (const port of recipe.outputs) rows.push({ kind: '产出', port, planned: evaluation.plan.outputs[port.id]?.kg ?? 0, supported: evaluation.support.outputs[port.id]?.supportedKg ?? 0 })
  return <table className="prod-flow-table">
    <thead><tr><th>方向</th><th>物质</th><th>计划 kg/周期</th><th>可支持 kg/周期</th></tr></thead>
    <tbody>{rows.map(row => <tr key={`${row.kind}-${row.port.id}`}>
      <td><span className={`prod-flow-kind ${row.kind === '投入' ? 'in' : 'out'}`}>{row.kind}</span></td>
      <td><span className="prod-flow-resource"><ResourceGlyph resourceId={row.port.resourceId}/>{resource(row.port.resourceId).name}{row.port.label && <small>{row.port.label}</small>}</span></td>
      <td>{formatNumber(row.planned)}</td>
      <td>{evaluation.support.allocatable ? formatNumber(row.supported) : '理论未分配'}</td>
    </tr>)}</tbody>
  </table>
}

function TargetEditor({ node, recipe, onSet, onClear }: {
  node: ProductionNodeState
  recipe: RecipeDef
  onSet: (target: NonNullable<ProductionNodeState['target']>) => void
  onClear: () => void
}) {
  const [amount, setAmount] = useState(node.target ? formatNumber(node.target.amountKgPerCycle, 4) : '1')
  const [unit, setUnit] = useState('kg/周期')
  const [portId, setPortId] = useState(node.target?.portId ?? recipe.outputs.find(port => (port.rate ?? 0) > 0 || (port.amount ?? 0) > 0)?.id ?? recipe.outputs[0]?.id ?? '')
  useEffect(() => {
    setAmount(node.target ? formatNumber(node.target.amountKgPerCycle, 4) : '1')
    setPortId(node.target?.portId ?? recipe.outputs.find(port => (port.rate ?? 0) > 0 || (port.amount ?? 0) > 0)?.id ?? recipe.outputs[0]?.id ?? '')
  }, [node.id, node.target?.portId, node.target?.amountKgPerCycle, recipe.id])
  const port = recipe.outputs.find(item => item.id === portId) ?? recipe.outputs[0]
  function apply() {
    if (!port) return
    const parsed = parseQuantity(amount, unit)
    if (!parsed.ok) return
    onSet({ portId: port.id, resourceId: port.resourceId, amountKgPerCycle: parsed.kgPerCycle, raw: { value: parsed.value, unit: parsed.unit } })
  }
  const parsed = parseQuantity(amount, unit)
  return <div className="prod-inspector-section">
    <h3><Target size={14}/>生产目标</h3>
    {node.target && <div className="prod-target-current">
      <span>当前目标：{resource(node.target.resourceId).name} {formatNumber(node.target.amountKgPerCycle)} kg/周期</span>
      <button type="button" className="prod-link-button danger" onClick={onClear}>清除目标</button>
    </div>}
    <div className="prod-form-row">
      <label className="prod-field compact grow"><span>{node.target ? '调整目标产物' : '添加目标产物'}</span>
        <StudioSelect label="目标产物端口" value={port?.id ?? ''} onChange={setPortId}
          options={recipe.outputs.map(item => ({ id: item.id, label: resource(item.resourceId).name + ' · ' + STATE_LABELS[resource(item.resourceId).state] }))}/>
      </label>
    </div>
    <div className="prod-form-row">
      <label className="prod-field compact grow"><span>目标数量</span><input aria-label="节点目标数量" type="text" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)}/></label>
      <label className="prod-field compact"><span>单位</span><StudioSelect label="节点目标单位" value={unit} options={MASS_RATE_UNITS} onChange={setUnit}/></label>
      <button type="button" className="prod-accent-button" disabled={!parsed.ok || !port} onClick={apply}>{node.target ? '更新目标' : '设为目标'}</button>
    </div>
    {!parsed.ok && <small className="prod-field-error">{parsed.error}</small>}
    
  </div>
}

function ConstraintEditor({ node, updateNode }: {
  node: ProductionNodeState
  updateNode: (patch: Partial<ProductionNodeState>) => void
}) {
  const power = node.constraints?.power
  const labor = node.constraints?.labor
  const env = node.constraints?.environment
  function setPower(patch: Partial<NonNullable<NonNullable<ProductionNodeState['constraints']>['power']>>) {
    const next = { ...power, ...patch }
    const hasAny = next.supplyW != null || next.storageKJ != null || next.dischargeW != null || (next.intervals?.length ?? 0) > 0
    updateNode({ constraints: { ...node.constraints, power: hasAny ? next : undefined } })
  }
  function setLabor(patch: Partial<NonNullable<NonNullable<ProductionNodeState['constraints']>['labor']>>) {
    const next = { ...labor, ...patch }
    const hasAny = next.availablePersonSeconds != null || next.workers != null || (next.intervals?.length ?? 0) > 0
    updateNode({ constraints: { ...node.constraints, labor: hasAny ? next : undefined } })
  }
  function setEnv(patch: Partial<NonNullable<NonNullable<ProductionNodeState['constraints']>['environment']>>) {
    const next = { ...env, ...patch }
    const hasAny = next.temperatureK != null || next.pressureKgPerCell != null || next.atmosphere != null || next.irrigated != null || next.fertilized != null
    updateNode({ constraints: { ...node.constraints, environment: hasAny ? next : undefined } })
  }
  return <div className="prod-inspector-section">
    <h3><Gauge size={14}/>运行条件 <small>留空 = 按满足估算</small></h3>
    <div className="prod-condition-group">
      <h4><Zap size={12}/>供电网络</h4>
      <div className="prod-form-grid">
        <CommitNumberField label="恒定供电功率 W" value={power?.supplyW} onCommit={value => setPower({ supplyW: value === null ? undefined : value })} placeholder="未指定"/>
        <CommitNumberField label="可用储能 kJ" value={power?.storageKJ} onCommit={value => setPower({ storageKJ: value === null ? undefined : value })} placeholder="0"/>
        <CommitNumberField label="最大放电功率 W" value={power?.dischargeW} onCommit={value => setPower({ dischargeW: value === null ? undefined : value })} placeholder="足够"/>
      </div>
      <IntervalField label="供电时段" value={power?.intervals} onCommit={intervals => setPower({ intervals })}/>
    </div>
    <div className="prod-condition-group">
      <h4><Users size={12}/>劳动力</h4>
      <div className="prod-form-grid">
        <CommitNumberField label="可用人秒" value={labor?.availablePersonSeconds} onCommit={value => setLabor({ availablePersonSeconds: value === null ? undefined : value })} placeholder="未指定"/>
        <CommitNumberField label="可用人数" value={labor?.workers} onCommit={value => setLabor({ workers: value === null ? undefined : value })} placeholder="未指定"/>
      </div>
      <IntervalField label="人员在岗时段" value={labor?.intervals} onCommit={intervals => setLabor({ intervals })}/>
    </div>
    <div className="prod-condition-group">
      <h4><Thermometer size={12}/>环境与温度</h4>
      <div className="prod-form-grid">
        <CommitNumberField label="环境温度 K" value={env?.temperatureK} onCommit={value => setEnv({ temperatureK: value === null ? undefined : value })} placeholder="未指定"/>
        <CommitNumberField label="环境气压 kg/格" value={env?.pressureKgPerCell} onCommit={value => setEnv({ pressureKgPerCell: value === null ? undefined : value })} placeholder="未指定"/>
      </div>
      <label className="prod-field compact full"><span>环境气氛</span><input aria-label="环境气氛" type="text" defaultValue={env?.atmosphere ?? ''} placeholder="例如 二氧化碳"
        onBlur={event => setEnv({ atmosphere: event.target.value.trim() || undefined })}
        onKeyDown={event => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }}/></label>
      <div className="prod-check-row">
        <label><input type="checkbox" checked={env?.irrigated === true} onChange={event => setEnv({ irrigated: event.target.checked ? true : undefined })}/>已灌溉</label>
        <label><input type="checkbox" checked={env?.fertilized === true} onChange={event => setEnv({ fertilized: event.target.checked ? true : undefined })}/>已施肥</label>
      </div>
    </div>
  </div>
}

function CycleSection({ cycles, inputs, setInputs, selectedEdgeId, onEditReturn }: {
  cycles: CycleAnalysis
  inputs: { water: string; dirtyWater: string; makeup: string; powerW: string; storageKJ: string }
  setInputs: (inputs: { water: string; dirtyWater: string; makeup: string; powerW: string; storageKJ: string }) => void
  selectedEdgeId: string | null
  onEditReturn: (edgeId: string, patch: Partial<ProductionEdgeState>) => void
}) {
  if (!cycles.cycles.length) return null
  const num = (text: string, fallback = 0) => { const value = Number(text); return Number.isFinite(value) && value >= 0 ? value : fallback }
  return <div className="prod-inspector-section prod-cycle-section">
    <h3><Repeat2 size={14}/>循环详情 <small>{cycles.cycles.length} 个回路</small></h3>
    {cycles.cycles.map(cycle => {
      const water = cycle.water
      return <div key={cycle.id} className="prod-cycle-card">
        <div className="prod-cycle-title"><b>{water ? '水循环' : '物料回路'}</b><span>{cycle.nodeIds.length} 节点 · {cycle.returnEdgeIds.length} 条回流线</span></div>
        {cycle.returnFlows.map(flow => <div key={flow.edgeId} className="prod-return-summary">
          <div><Repeat2 size={12}/>{resource(flow.resourceId).name} 回用 <b>{formatNumber(flow.reusedKgPerCycle)} kg/周期</b> · 回用率 {flow.reuseRate == null ? '不适用' : formatPercent(flow.reuseRate, 1)}</div>
          <small>发回 {formatNumber(flow.sentKgPerCycle)} → 途中损失 {formatNumber(flow.lossKgPerCycle)} → 到达 {formatNumber(flow.arrivedKgPerCycle)}；外部仍需补 {formatNumber(flow.externalMakeupKgPerCycle)} kg/周期</small>
          <div className="prod-return-edit">
            <CommitNumberField label="回流损失 %" value={Number((flow.lossFraction * 100).toFixed(4))} onCommit={value => onEditReturn(flow.edgeId, { loss: Math.min(0.999999, Math.max(0, (value ?? 0) / 100)) })} suffix="%"/>
            <CommitNumberField label="输送延迟" value={flow.delaySeconds} onCommit={value => onEditReturn(flow.edgeId, { delaySeconds: value ?? 0 })} suffix="秒"/>
          </div>
          {flow.notes.map(note => <small key={note} className="prod-note">{note}</small>)}
        </div>)}
        {water && <>
          <div className="prod-cycle-grid">
            <div><span>启动库存水</span><input aria-label="启动库存水 kg" type="text" inputMode="decimal" value={inputs.water} onChange={event => setInputs({ ...inputs, water: event.target.value })}/><em>kg</em></div>
            <div><span>启动污染水</span><input aria-label="启动库存污染水 kg" type="text" inputMode="decimal" value={inputs.dirtyWater} onChange={event => setInputs({ ...inputs, dirtyWater: event.target.value })}/><em>kg</em></div>
            <div><span>每周期补水</span><input aria-label="每周期外部补水 kg" type="text" inputMode="decimal" value={inputs.makeup} placeholder="0" onChange={event => setInputs({ ...inputs, makeup: event.target.value })}/><em>kg</em></div>
            <div><span>启动供电</span><input aria-label="启动供电 W" type="text" inputMode="decimal" value={inputs.powerW} placeholder="按满足" onChange={event => setInputs({ ...inputs, powerW: event.target.value })}/><em>W</em></div>
            <div><span>启动储能</span><input aria-label="启动储能 kJ" type="text" inputMode="decimal" value={inputs.storageKJ} placeholder="0" onChange={event => setInputs({ ...inputs, storageKJ: event.target.value })}/><em>kJ</em></div>
          </div>
          <div className="prod-cycle-metrics">
            <div><span>长期稳定回用率</span><b>{water.steady.reuseRate == null ? '不适用' : formatPercent(water.steady.reuseRate, 1)}</b></div>
            <div><span>稳定回用 / 需补水</span><b>{formatNumber(water.steady.reusedKg)} / {formatNumber(water.steady.externalWaterMakeupKg)} kg</b></div>
            <div><span>周期净耗水</span><b>{formatNumber(water.steady.netWaterConsumptionKg)} kg</b></div>
            <div><span>合计用电 / 平均功率</span><b>{formatEnergy(water.steady.totalEnergyKJ)} · {formatPower(water.steady.averagePowerW)}</b></div>
            <div><span>同时运行峰值功率</span><b>{formatPower(water.steady.concurrentPowerW)}</b></div>
            <div><span>设备自热</span><b>{formatQuantity(water.steady.selfHeatKdtu, 'kDTU')}</b></div>
          </div>
          <div className={`prod-startup-status ${water.startup.canStart ? water.startup.sustainable ? 'ok' : 'warn' : 'bad'}`}>
            {water.startup.canStart && water.startup.sustainable ? <CircleCheck size={14}/> : <AlertTriangle size={14}/>}
            <div><b>{water.startup.status}</b><small>{water.startup.canStart ? (water.startup.sustainable ? '完整重复周期后库存、在途与设备状态可恢复；在给定条件下可持续。' : water.startup.earliestStopReason) : water.startup.earliestStopReason || '尚未具备启动条件'}</small></div>
          </div>
          {water.startup.earliestStopSeconds != null && <div className="prod-startup-stop"><Clock3 size={12}/>最早停机 {formatSeconds(water.startup.earliestStopSeconds)}：{water.startup.earliestStopReason}</div>}
          <div className="prod-cycle-kv">
            <span>所需启动水 / 可用</span><b>{formatNumber(water.startup.requiredInitialWaterKg)} / {formatNumber(water.startup.availableWaterKg)} kg</b>
            <span>尚缺启动水</span><b>{formatNumber(water.startup.missingWaterKg)} kg</b>
            <span>首周期结束水库存</span><b>{water.startup.firstCycleEndWaterKg == null ? '无法完成首周期' : `${formatNumber(water.startup.firstCycleEndWaterKg)} kg`}</b>
            <span>首周期结束污染水</span><b>{water.startup.firstCycleEndDirtyWaterKg == null ? '—' : `${formatNumber(water.startup.firstCycleEndDirtyWaterKg)} kg`}</b>
            <span>过滤介质消耗</span><b>{formatNumber(water.steady.filterConsumedKg)} kg/周期 · 污染土 {formatNumber(water.steady.wasteProducedKg)} kg/周期</b>
          </div>
          {water.startup.equipmentGates.map(gate => <small key={`${gate.resourceId}-${gate.label}`} className={`prod-gate ${gate.satisfied === false ? 'bad' : gate.satisfied === null ? 'unknown' : 'ok'}`}>
            {gate.equipment} · {gate.label} {gate.satisfied === false ? '不足' : gate.satisfied === null ? '待补参数' : '满足'}（{formatNumber(gate.amountKg)} kg{gate.availableKg != null ? ` / 可用 ${formatNumber(gate.availableKg)} kg` : ''}）
          </small>)}
          <details className="prod-cycle-details"><summary>展开计算前提与启动时序</summary>
            {water.startup.assumptions.map(item => <small key={item}>{item}</small>)}
            {water.startup.milestones.map((item, index) => <small key={index}><b>{formatNumber(item.atSeconds, 2)} 秒</b> · {item.label}：{item.detail}</small>)}
            <small>污染水启动门槛按 1 秒配方检查 5 kg 污染水与 1 kg 过滤介质；未给出开机动画/管道容量时只作为设备门槛，不能冒充整条循环的最低启动水量。</small>
          </details>
        </>}
        {selectedEdgeId && cycle.returnEdgeIds.includes(selectedEdgeId) && <small className="prod-note">当前选中回流线。断开回流线会恢复下游外部需求与上游可分配产出，不删除设备。</small>}
        {!water && cycle.returnFlows.some(flow => flow.resourceId === 'Methane') && <small className="prod-note">净电量为正不等于可启动：若首批天然气由循环内炼油厂产出，还需初始天然气或启动电源；在节点运行条件中填写供电/燃料库存后可逐项核对。</small>}
      </div>
    })}
  </div>
}

function OverviewPanel({ evaluation, formulas, cycles, onLocateNode }: {
  evaluation: GraphEvaluation
  formulas: ReturnType<typeof summarizeGraph>
  cycles: CycleAnalysis
  onLocateNode: (id: string) => void
}) {
  const target = evaluation.totals.target
  const nodes = Object.values(evaluation.nodes)
  return <div className="prod-overview">
    {nodes.length === 0 ? <div className="prod-empty-inspector">
      <h2>从画布上的节点开始</h2>
      <p>点击画布左下角的「动物」「植物」「建筑」菜单自由选择节点。节点只根据画布上的台数、目标、外部供应和连线计算。</p>
      <p>在节点端口上继续<strong>选来源</strong>或<strong>选用途</strong>；点击缺口可补给，点击产物「连接已有节点」可闭合回流线。</p>
    </div> : <>
      <div className="prod-overview-heading"><h2>本次计算</h2><span>{nodes.length} 个节点 · {evaluation.edges ? Object.keys(evaluation.edges).length : 0} 条连线</span></div>
      {target && <div className={`prod-target-summary ${target.satisfied ? 'ok' : 'bad'}`}>
        {target.satisfied ? <CircleCheck size={17}/> : <AlertTriangle size={17}/>}
        <div><b>{target.satisfied ? '目标已满足' : '目标尚有缺口'} {formatNumber(target.deliveredKgPerCycle)} / {formatNumber(target.requestedKgPerCycle)} kg/周期</b>
          <small>{target.satisfied ? '按当前已知供给与条件支持的实际交付量。' : `尚缺 ${formatNumber(target.gapKgPerCycle)} kg/周期 ${resource(target.resourceId).name}。`}</small></div>
      </div>}
      {!target && nodes.length > 0 && <div className="prod-target-summary neutral"><Info size={17}/><div><b>当前没有生产目标，按节点台数、外部供应与连线计算</b><small>点击任一节点查看计划值、可支持值、条件与依据。</small></div></div>}
      <div className="prod-inspector-section">
        <h3><Gauge size={14}/>汇总与平衡</h3>
        <div className="prod-kv-grid">
          <span>可支持净电量</span><b className={evaluation.totals.energy.supportedNetKJ >= 0 ? 'good' : 'warn'}>{formatEnergy(evaluation.totals.energy.supportedNetKJ)}</b>
          <span>发电 / 耗电</span><b>{formatEnergy(evaluation.totals.energy.supportedGeneratedKJ)} / {formatEnergy(evaluation.totals.energy.supportedConsumedKJ)}</b>
          <span>周期平均净功率</span><b>{formatPower(evaluation.totals.energy.averageSupportedNetW)}</b>
          <span>劳动力</span><b>{formatPersonSeconds(evaluation.totals.supportedLaborPersonSeconds)}</b>
          <span>设备自热</span><b>{formatQuantity(evaluation.totals.supportedHeatKdtu.self, 'kDTU', 1)}</b>
          <span>环境排热</span><b>{formatQuantity(evaluation.totals.supportedHeatKdtu.exhaust, 'kDTU', 1)}</b>
          <span>热量转移</span><b>{formatQuantity(evaluation.totals.supportedHeatKdtu.transfer, 'kDTU', 1)}</b>
        </div>
        {formulas.remaining.length > 0 && <div className="prod-remaining-list"><h4>未分配余量</h4>{formulas.remaining.slice(0, 8).map(item => <span key={item.resourceId}><ResourceGlyph resourceId={item.resourceId}/>{resource(item.resourceId).name} <b>{formatNumber(item.kgPerCycle)} kg/周期</b></span>)}</div>}
      </div>
      {evaluation.totals.gaps.length > 0 && <div className="prod-inspector-section">
        <h3><AlertTriangle size={14}/>缺口与定位 <small>{evaluation.totals.gaps.length} 项</small></h3>
        <div className="prod-overview-gaps">{evaluation.totals.gaps.slice(0, 10).map((gap, index) => <button type="button" key={`${gap.nodeId}-${gap.kind}-${index}`} onClick={() => onLocateNode(gap.nodeId)} title={gap.cause}>
          <span className="prod-gap-node">{catalog.recipe(evaluation.nodes[gap.nodeId]?.recipeId ?? '')?.producerName ?? gap.nodeId}</span><span>{gap.label}</span>
        </button>)}</div>
      </div>}
      {evaluation.totals.disabledNodeIds.length > 0 && <div className="prod-overview-note warn"><AlertTriangle size={14}/><span>{evaluation.totals.disabledNodeIds.length} 个节点因内容包/模式不可用已暂停供给；位置与计划保留。</span></div>}
      {cycles.cycles.length > 0 && <div className="prod-overview-note ok"><Repeat2 size={14}/><span>检测到 {cycles.cycles.length} 个闭环回路，选择回流线或节点查看循环详情与启动检查。</span></div>}
    </>}
  </div>
}

function summarizeGraph(evaluation: GraphEvaluation) {
  return {
    remaining: Object.values(evaluation.totals.remainingByResource).filter(item => item.kgPerCycle > 1e-7).sort((a, b) => b.kgPerCycle - a.kgPerCycle),
  }
}

function describeNodeSource(evaluation: GraphEvaluation, node: ProductionNodeState): string {
  const recipe = catalog.recipe(node.recipeId)
  return recipe ? `${recipe.producerName}${recipe.variant ? `（${recipe.variant}）` : ''}` : node.id
}

export function ProductionWorkspace({ active, publishMenu, onStatus }: {
  active: boolean
  publishMenu: (items: Menus[string]) => void
  onStatus: (status: string) => void
}) {
  const [inputVersion, setInputVersion] = useState(1)
  const [graph, setGraph] = useState<ProductionGraphState>({ nodes: [], edges: [], entryTarget: null })
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null)
  const [picker, setPicker] = useState<PickerContext | null>(null)
  const [replacePrompt, setReplacePrompt] = useState<ReplacePrompt | null>(null)
  const [view, setView] = useState({ x: 60, y: 70, zoom: 0.92 })
  const [candidatesOpen, setCandidatesOpen] = useState(false)
  const [directoryView, setDirectoryView] = useState<'grid' | 'list' | null>(null)
  const [visibleLimit, setVisibleLimit] = useState(72)
  const pendingDrop = useRef<{ id: string; x: number; y: number } | null>(null)
  const draggedRecipe = useRef<string | null>(null)
  const [addCategory, setAddCategory] = useState<AddCategory>('building')
  const [inspectorOpen, setInspectorOpen] = useState(() => window.innerWidth > 1120)
  const [dataError, setDataError] = useState<string | null>(null)
  const [actionMessage, setActionMessage] = useState('')
  const [cycleInputs, setCycleInputs] = useState({ water: '0', dirtyWater: '0', makeup: '', powerW: '', storageKJ: '' })

  // The canvas is free-form: the node directory is searched only when adding a node.
  const [candidateQuery, setCandidateQuery] = useState('')

  const showDetails = directoryView ? directoryView === 'list' : Boolean(candidateQuery.trim())
  const gridView = !picker && !showDetails
  const directoryRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { directoryRef.current?.scrollTo(0, 0) }, [candidateQuery, gridView])
  const canvasRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const sizesRef = useRef<Record<string, { w: number; h: number }>>({})
  const viewRef = useRef(view)
  viewRef.current = view
  const graphRef = useRef(graph)
  graphRef.current = graph
  const actionLock = useRef(false)
  const idCounter = useRef(0)
  const [anchors, setAnchors] = useState<Record<string, { x: number; y: number }>>({})
  const [canvasTick, setCanvasTick] = useState(0)

  const lookup = useCallback((id: string) => catalog.resource(id), [])
  const baseEvaluation = useMemo(() => evaluateGraph(graph, catalog, catalogSelection, inputVersion), [graph, inputVersion])
  const cycles = useMemo(() => {
    const hasWaterReturn = graph.edges.some(edge => edge.kind === 'return')
    if (!hasWaterReturn) return { cycles: [], returnFlowsByEdge: {}, notes: [] } as CycleAnalysis
    const num = (text: string, fallback = 0) => { const value = Number(text); return Number.isFinite(value) && value >= 0 ? value : fallback }
    const powerSpecified = cycleInputs.powerW.trim() !== '' || cycleInputs.storageKJ.trim() !== ''
    const waterStartup = {
      inventoryKg: { Water: num(cycleInputs.water), DirtyWater: num(cycleInputs.dirtyWater) },
      externalMakeupPerCycleKg: cycleInputs.makeup.trim() === '' ? 0 : num(cycleInputs.makeup),
      ...(powerSpecified ? { power: { externalPowerW: cycleInputs.powerW.trim() === '' ? 0 : num(cycleInputs.powerW), storedKJ: cycleInputs.storageKJ.trim() === '' ? 0 : num(cycleInputs.storageKJ), dischargeW: cycleInputs.storageKJ.trim() === '' ? 0 : Infinity } } : {}),
    }
    return analyzeCycles(graph, catalog, catalogSelection, baseEvaluation, { waterStartup })
  }, [graph, baseEvaluation, cycleInputs])
  // Steady projections stay in the cycle view; until startup resources/power are sufficient,
  // closed-loop equipment exposes zero allocatable output to the rest of the canvas.
  const evaluation = useMemo(() => applyCycleStartupGate(baseEvaluation, cycles), [baseEvaluation, cycles])
  const summary = useMemo(() => summarizeGraph(evaluation), [evaluation])
  const selectedNode = selectedNodeId ? graph.nodes.find(node => node.id === selectedNodeId) ?? null : null
  const selectedEdge = selectedEdgeId ? graph.edges.find(edge => edge.id === selectedEdgeId) ?? null : null
  const selectedNodeResult = selectedNodeId ? evaluation.nodes[selectedNodeId] ?? null : null

  const newId = (prefix: string) => { idCounter.current += 1; return `${prefix}-${idCounter.current}` }
  const bumpVersion = () => setInputVersion(value => value + 1)
  function mutateGraph(mutator: (previous: ProductionGraphState) => ProductionGraphState) {
    setGraph(previous => mutator(previous))
  }
  function updateNode(id: string, patch: Partial<ProductionNodeState> | ((node: ProductionNodeState) => ProductionNodeState)) {
    mutateGraph(previous => ({ ...previous, nodes: previous.nodes.map(node => node.id === id ? (typeof patch === 'function' ? patch(node) : { ...node, ...patch }) : node) }))
  }
  function updateNodeTarget(nodeId: string, target: ProductionNodeState['target']) {
    mutateGraph(previous => {
      const nextNodes = previous.nodes.map(node => node.id === nodeId ? { ...node, target } : node)
      const previousTarget = previous.nodes.find(node => node.id === nodeId)?.target ?? null
      let entryTarget = previous.entryTarget
      if (target != null) {
        const replacesEntryTarget = !previous.entryTarget || previous.entryTarget.resourceId === target.resourceId
        if (replacesEntryTarget) entryTarget = target
      } else if (previousTarget && previous.entryTarget && previous.entryTarget.resourceId === previousTarget.resourceId && previous.entryTarget.amountKgPerCycle === previousTarget.amountKgPerCycle) {
        entryTarget = nextNodes.find(node => node.target)?.target ?? null
      }
      return { ...previous, entryTarget, nodes: nextNodes }
    })
    setSelectedNodeId(nodeId)
    setSelectedEdgeId(null)
  }
  function updateEdge(edgeId: string, patch: Partial<ProductionEdgeState>) {
    mutateGraph(previous => ({ ...previous, edges: previous.edges.map(edge => edge.id === edgeId ? { ...edge, ...patch } : edge) }))
  }

  // Remove nodes that have neither an explicit drive nor any remaining outgoing branch.
  // Shared upstream branches with another consumer remain untouched.
  function pruneOrphans(state: ProductionGraphState, removedNodeIds: string[] = []): ProductionGraphState {
    let nodes = state.nodes.filter(node => !removedNodeIds.includes(node.id))
    let edges = state.edges.filter(edge => nodes.some(node => node.id === edge.fromNode) && nodes.some(node => node.id === edge.toNode))
    let changed = true
    while (changed) {
      changed = false
      const outgoing = new Set(edges.map(edge => edge.fromNode))
      const incoming = new Set(edges.map(edge => edge.toNode))
      const keep = new Set<string>()
      for (const node of nodes) {
        const recipe = catalog.recipe(node.recipeId)
        const explicitDrive = node.origin === 'manual' || Boolean(node.target) || node.fixedCount != null || (recipe?.category === 'geyser' || recipe?.category === 'natural')
          || Object.values(node.feeds ?? {}).some(value => value != null && Number.isFinite(value))
          || node.origin === 'building' || node.origin === 'material'
        const drivenByUpstream = node.origin === 'usage' && incoming.has(node.id)
        const demandedByConsumer = node.origin === 'demand' && outgoing.has(node.id)
        if (explicitDrive || drivenByUpstream || demandedByConsumer) keep.add(node.id)
      }
      if (keep.size !== nodes.length) {
        nodes = nodes.filter(node => keep.has(node.id))
        edges = edges.filter(edge => keep.has(edge.fromNode) && keep.has(edge.toNode))
        changed = true
      }
    }
    return { ...state, nodes, edges }
  }

  function arrangeGraph() {
    const positions = arrangeColumns(graphRef.current, sizesRef.current)
    setGraph(previous => ({ ...previous, nodes: previous.nodes.map(n => ({ ...n, ...positions.get(n.id) })) }))
    requestAnimationFrame(() => fitView())
  }

  const fittedSize = useRef({ width: 0, height: 0 })
  function fitView() {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const nodes = graphRef.current.nodes
    if (!rect.width || !rect.height) return
    fittedSize.current = { width: canvas.clientWidth, height: canvas.clientHeight }
    if (!nodes.length) { setView({ x: 60, y: 70, zoom: 0.92 }); return }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const node of nodes) {
      const size = sizesRef.current[node.id] ?? { w: 330, h: 260 }
      minX = Math.min(minX, node.x)
      minY = Math.min(minY, node.y)
      maxX = Math.max(maxX, node.x + size.w)
      maxY = Math.max(maxY, node.y + size.h)
    }
    const returns = graphRef.current.edges.filter(e => e.kind === 'return').length
    const reserve = returns ? 24 * returns + 24 : 0
    const pad = returns ? 62 : 24
    const bw = Math.max(1, maxX - minX)
    const bh = Math.max(1, maxY - minY)
    const zoom = Math.max(0.16, Math.min(1.05, Math.min((rect.width - pad * 2) / bw, (rect.height - 116 - reserve) / bh)))
    setView({ zoom, x: (rect.width - bw * zoom) / 2 - minX * zoom, y: (rect.height - reserve - bh * zoom) / 2 - minY * zoom })
  }
  function locateNode(id: string) {
    setSelectedNodeId(id)
    setSelectedEdgeId(null)
    if (!inspectorOpen && window.innerWidth > 1120) setInspectorOpen(true)
    const node = graphRef.current.nodes.find(item => item.id === id)
    const canvas = canvasRef.current
    if (!node || !canvas) return
    const rect = canvas.getBoundingClientRect()
    const size = sizesRef.current[node.id] ?? { w: 330, h: 260 }
    const zoom = Math.max(0.16, Math.min(1.05, Math.max(viewRef.current.zoom, 1), (rect.width - 24) / size.w))
    setView(previous => ({ ...previous, zoom, x: rect.width / 2 - (node.x + size.w / 2) * zoom, y: rect.height / 2 - (node.y + size.h / 2) * zoom }))
  }
  function locateProblem() {
    if (evaluation.totals.gaps.length) return locateNode(evaluation.totals.gaps[0].nodeId)
    if (selectedNodeId) return locateNode(selectedNodeId)
    completeSelectionNotice('当前没有缺口可定位。')
  }
  function completeSelectionNotice(message: string) { setActionMessage(message) }
  useEffect(() => { if (!actionMessage) return; const timer = setTimeout(() => setActionMessage(''), 3600); return () => clearTimeout(timer) }, [actionMessage])

  const openAddNodePanel = () => { setPicker(null); setCandidateQuery(''); setCandidatesOpen(true); setActionMessage('') }
  const openAddCategory = (category: AddCategory) => {
    setPicker(null)
    setCandidateQuery('')
    setVisibleLimit(72)
    setAddCategory(category)
    setCandidatesOpen(true)
    setActionMessage('')
  }
  const apiRef = useRef({ fit: fitView, locate: locateNode, toggleInspector: () => setInspectorOpen(value => !value), toggleCandidates: () => setCandidatesOpen(value => !value), addNode: openAddNodePanel })
  apiRef.current = { fit: fitView, locate: locateNode, toggleInspector: () => setInspectorOpen(value => !value), toggleCandidates: () => setCandidatesOpen(value => !value), addNode: openAddNodePanel }
  useEffect(() => {
    publishMenu?.([
      { text: '添加节点', action: () => apiRef.current.addNode() },
      { text: '适配画布', action: () => apiRef.current.fit() },
      { text: '定位选中项', action: () => { const id = selectedNodeId; if (id) apiRef.current.locate(id) } },
      null,
      { text: '显示/隐藏节点目录', action: () => apiRef.current.toggleCandidates() },
      { text: '显示/隐藏节点详情', action: () => apiRef.current.toggleInspector() },
    ])
  }, [publishMenu, selectedNodeId])

  // Status bar summary.
  useEffect(() => {
    if (!active) return
    let status = '就绪'
    if (dataError) status = `生产目录读取失败：${dataError}`
    else if (evaluation.totals.target) status = evaluation.totals.target.satisfied
      ? `目标已满足 ${formatNumber(evaluation.totals.target.deliveredKgPerCycle)} / ${formatNumber(evaluation.totals.target.requestedKgPerCycle)} kg/周期`
      : `目标尚缺 ${formatNumber(evaluation.totals.target.gapKgPerCycle)} kg/周期 ${resource(evaluation.totals.target.resourceId).name}`
    else if (graph.nodes.length) {
      const theoretical = Object.values(evaluation.nodes).some(node => node.evaluation.plan.theoretical)
      status = theoretical ? `满负荷理论预览 · ${graph.nodes.length} 个节点未占用库存` : `生产链已计算 · ${graph.nodes.length} 个节点 · 净电量 ${formatEnergy(evaluation.totals.energy.supportedNetKJ)}`
    }
    if (picker) status = picker.kind === 'usage' ? '选用途：为产物选择下游消费者' : picker.kind === 'return' ? '连接已有节点：选择同资源的输入端口' : '选来源：为投入选择上游生产者'
    onStatus(status)
  }, [active, dataError, evaluation, graph.nodes, picker, onStatus])

  // Measure port anchor positions in world units whenever layout/graph changes.
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const world = worldRef.current
    if (!canvas || !world) return
    const canvasRect = canvas.getBoundingClientRect()
    const zoom = view.zoom
    const nextAnchors: Record<string, { x: number; y: number }> = {}
    const sizes: Record<string, { w: number; h: number }> = {}
    world.querySelectorAll<HTMLElement>('[data-node-id]').forEach(element => {
      const id = element.dataset.nodeId
      if (!id) return
      const rect = element.getBoundingClientRect()
      sizes[id] = { w: rect.width / zoom, h: rect.height / zoom }
    })
    world.querySelectorAll<HTMLElement>('[data-anchor-node][data-anchor-side][data-anchor-port]').forEach(element => {
      const id = element.dataset.anchorNode, port = element.dataset.anchorPort, side = element.dataset.anchorSide
      if (!id || !port || !side) return
      const rect = element.getBoundingClientRect()
      if (!rect.width && !rect.height) return
      const key = `${id}|${side}|${port}`
      if (nextAnchors[key]) return
      nextAnchors[key] = {
        x: (rect.left + rect.width / 2 - canvasRect.left - view.x) / zoom,
        y: (rect.top + rect.height / 2 - canvasRect.top - view.y) / zoom,
      }
    })
    const drop = pendingDrop.current
    if (drop && sizes[drop.id]) {
      pendingDrop.current = null
      // The first node can open the inspector and shrink the canvas before paint.
      fittedSize.current = { width: canvas.clientWidth, height: canvas.clientHeight }
      const size = sizes[drop.id]
      const halfWidth = size.w * zoom / 2
      const center = Math.max(halfWidth, Math.min(drop.x, canvas.clientWidth - halfWidth))
      const top = Math.max(0, Math.min(drop.y - 24 * zoom, canvas.clientHeight - size.h * zoom))
      setView(old => ({ ...old, x: old.x + center - drop.x + (168 - size.w / 2) * zoom, y: old.y + top - drop.y + 24 * zoom }))
    }
    sizesRef.current = sizes
    setAnchors(nextAnchors)
  }, [graph, view, candidatesOpen, inspectorOpen, picker, selectedNodeId, selectedEdgeId, canvasTick])

  // Observe canvas resizing so edges stay attached when panels collapse.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let width = canvas.clientWidth, height = canvas.clientHeight
    const observer = new ResizeObserver(() => {
      if (!canvas.clientWidth || !canvas.clientHeight) return
      const dx = (canvas.clientWidth - width) / 2, dy = (canvas.clientHeight - height) / 2
      width = canvas.clientWidth
      height = canvas.clientHeight
      if ((dx || dy) && (fittedSize.current.width !== width || fittedSize.current.height !== height)) setView(old => ({ ...old, x: old.x + dx, y: old.y + dy }))
      fittedSize.current = { width, height }
      setCanvasTick(value => value + 1)
    })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  // Wheel zoom around the pointer (native non-passive listener).
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    function wheel(event: WheelEvent) {
      event.preventDefault()
      const rect = canvas!.getBoundingClientRect()
      const px = event.clientX - rect.left
      const py = event.clientY - rect.top
      setView(previous => {
        const nextZoom = Math.min(2.2, Math.max(0.16, previous.zoom * Math.exp(-event.deltaY * 0.0014)))
        const wx = (px - previous.x) / previous.zoom
        const wy = (py - previous.y) / previous.zoom
        return { zoom: nextZoom, x: px - wx * nextZoom, y: py - wy * nextZoom }
      })
    }
    canvas.addEventListener('wheel', wheel, { passive: false })
    return () => canvas.removeEventListener('wheel', wheel)
  }, [])

  // Escape cancels picker / replacement dialog without touching the graph.
  useEffect(() => {
    if (!active) return
    function key(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing) return
      if (replacePrompt) { event.preventDefault(); setReplacePrompt(null); return }
      if (picker) { event.preventDefault(); setPicker(null); setCandidatesOpen(false); setActionMessage('') }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [active, picker, replacePrompt])

  function zoomBy(factor: number) {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const cx = rect.width / 2, cy = rect.height / 2
    setView(previous => {
      const zoom = Math.min(2.2, Math.max(0.16, previous.zoom * factor))
      const wx = (cx - previous.x) / previous.zoom
      const wy = (cy - previous.y) / previous.zoom
      return { zoom, x: cx - wx * zoom, y: cy - wy * zoom }
    })
  }

  // Pointer dragging updates layout only; calculations are never triggered by view transforms.
  function startNodeDrag(event: ReactPointerEvent<HTMLElement>, node: ProductionNodeState) {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    setSelectedNodeId(node.id)
    setSelectedEdgeId(null)
    const startX = event.clientX, startY = event.clientY
    const originX = node.x, originY = node.y
    let moved = false
    function move(ev: PointerEvent) {
      const dx = (ev.clientX - startX) / viewRef.current.zoom
      const dy = (ev.clientY - startY) / viewRef.current.zoom
      if (Math.abs(dx) + Math.abs(dy) > 1) moved = true
      if (!moved) return
      setGraph(previous => ({ ...previous, nodes: previous.nodes.map(item => item.id === node.id ? { ...item, x: originX + dx, y: originY + dy } : item) }))
    }
    function up() {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  function startPan(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    const target = event.target as Element
    if (target.closest('.prod-node, .prod-edge, button, input, select, a')) return
    setSelectedNodeId(null)
    setSelectedEdgeId(null)
    const startX = event.clientX, startY = event.clientY
    const originX = viewRef.current.x, originY = viewRef.current.y
    function move(ev: PointerEvent) {
      setView(previous => ({ ...previous, x: originX + ev.clientX - startX, y: originY + ev.clientY - startY }))
    }
    function up() {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  function placeNear(desiredX: number, desiredY: number, nodes: ProductionNodeState[], nodeId?: string): { x: number; y: number } {
    const x = Math.round(desiredX)
    let y = Math.round(desiredY)
    const neighbors = nodes.filter(n => n.id !== nodeId && Math.abs(n.x - x) < 370)
      .sort((a,b) => a.y - b.y)
    for (const neighbor of neighbors) {
      const bottom = neighbor.y + (sizesRef.current[neighbor.id]?.h ?? 280) + 36
      if (y + 330 <= neighbor.y) break
      y = Math.max(y, bottom)
    }
    return { x, y }
  }

  // ----- candidate derivation ------------------------------------------------
  let candidateTitle = ''
  let candidateSubtitle = ''
  let candidateError = ''
  let candidates: Candidate[] = []
  let showExternalSupplement: { nodeId: string; portId: string; amount: number } | null = null
  let returnTargets: { node: ProductionNodeState; recipe: RecipeDef; port: PortDef; expectedArrival: number; beforeExternal: number; afterExternal: number }[] = []

  try {
    if (picker?.kind === 'source' || picker?.kind === 'shortage') {
      const consumer = graph.nodes.find(node => node.id === picker.nodeId)
      const consumerResult = evaluation.nodes[picker.nodeId]
      const recipe = consumer ? catalog.recipe(consumer.recipeId) : undefined
      const port = recipe?.inputs.find(item => item.id === picker.portId)
      if (consumer && consumerResult && recipe && port) {
        const item = resource(port.resourceId)
        candidateTitle = picker.kind === 'shortage' ? `补给缺口 · ${recipe.producerName}` : `为 ${recipe.producerName} 选来源`
        const need = consumerResult.evaluation.plan.inputs[port.id]?.kg ?? 0
        const external = Math.max(0, consumer.feeds?.[port.id] ?? 0)
        const requestAmount = picker.kind === 'shortage' ? Math.max(0, picker.amount) : Math.max(0, need - external)
        const incomingUsage = graph.edges.some(edge => edge.kind === 'usage' && edge.toNode === consumer.id && edge.toPort === port.id)
        candidateSubtitle = `${item.name}（${STATE_LABELS[item.state]}） · ${incomingUsage ? '已由上游用途供给' : `待补需求 ${formatNumber(requestAmount)} kg/周期`}`
        if (picker.kind === 'shortage') showExternalSupplement = { nodeId: consumer.id, portId: port.id, amount: Math.max(0, picker.amount) }
        if (incomingUsage) {
          candidateSubtitle = `${item.name} 输入已连接上游用途；请更换连接或直接调整外部供应。`
        } else {
          const all = catalog.sourcesOf(item.id)
          for (const sourceRecipe of all) {
            const outPort = sourceRecipe.outputs.find(output => output.resourceId === item.id) ?? sourceRecipe.outputs[0]
            const availability = catalog.isAvailable(sourceRecipe, catalogSelection)
            const preview = evaluateRecipe(sourceRecipe, {
              target: { portId: outPort.id, resourceId: outPort.resourceId, amountKgPerCycle: requestAmount },
              mode: sourceRecipe.defaultMode ?? 'onDemand',
            }, lookup)
            candidates.push({ recipe: sourceRecipe, outputPortId: outPort.id, requestAmount, preview,
              unavailable: availability.available ? undefined : `需要${availability.missingDlcs.map(id => catalog.dlc(id)?.name ?? id).join('、')}` })
          }
        }
      }
    } else if (picker?.kind === 'usage') {
      const upstream = graph.nodes.find(node => node.id === picker.nodeId)
      const upstreamResult = evaluation.nodes[picker.nodeId]
      const recipe = upstream ? catalog.recipe(upstream.recipeId) : undefined
      const port = recipe?.outputs.find(item => item.id === picker.portId)
      if (upstream && upstreamResult && recipe && port) {
        const item = resource(port.resourceId)
        candidateTitle = `为 ${recipe.producerName} 的${item.name}选用途`
        const account = upstreamResult.outputs.find(output => output.portId === port.id)
        const available = account?.remainderKg ?? 0
        candidateSubtitle = upstreamResult.evaluation.support.allocatable
          ? `${item.name} 当前可分配 ${formatNumber(available)} kg/周期（已扣目标交付与其他分支）`
          : '上游当前为理论预览，不占用库存，不能分配到下游。'
        if (available > 1e-7 && upstreamResult.evaluation.support.allocatable) {
          for (const useRecipe of catalog.usesOf(item.id)) {
            const inPort = useRecipe.inputs.find(input => input.resourceId === item.id) ?? useRecipe.inputs[0]
            const availability = catalog.isAvailable(useRecipe, catalogSelection)
            const preview = evaluateRecipe(useRecipe, { supply: { portId: inPort.id, resourceId: inPort.resourceId, amountKgPerCycle: available }, feeds: { [inPort.id]: available }, mode: 'onDemand' }, lookup)
            candidates.push({ recipe: useRecipe, inputPortId: inPort.id, requestAmount: available, preview,
              unavailable: availability.available ? undefined : `需要${availability.missingDlcs.map(id => catalog.dlc(id)?.name ?? id).join('、')}` })
          }
        }
      }
    } else if (picker?.kind === 'return') {
      const upstream = graph.nodes.find(node => node.id === picker.nodeId)
      const upstreamResult = evaluation.nodes[picker.nodeId]
      const recipe = upstream ? catalog.recipe(upstream.recipeId) : undefined
      const port = recipe?.outputs.find(item => item.id === picker.portId)
      if (upstream && upstreamResult && recipe && port) {
        const item = resource(port.resourceId)
        candidateTitle = '连接已有节点'
        candidateSubtitle = `选择同物态、同资源的输入端口，把 ${recipe.producerName} 的${item.name}送回上游`
        const upstreamAvailable = upstreamResult.outputs.find(output => output.portId === port.id)?.remainderKg ?? 0
        for (const target of graph.nodes) {
          const targetRecipe = catalog.recipe(target.recipeId)
          if (!targetRecipe) continue
          const targetResult = evaluation.nodes[target.id]
          for (const inputPort of targetRecipe.inputs.filter(input => input.resourceId === item.id)) {
            const need = targetResult?.evaluation.plan.inputs[inputPort.id]?.kg ?? 0
            const ext = Math.max(0, target.feeds?.[inputPort.id] ?? 0)
            const expectedArrival = Math.min(Math.max(0, need - ext), upstreamAvailable)
            returnTargets.push({ node: target, recipe: targetRecipe, port: inputPort, expectedArrival, beforeExternal: Math.max(0, need - ext), afterExternal: Math.max(0, need - ext - expectedArrival) })
          }
        }
      }
    } else {
      const categoryLabel = ADD_CATEGORY_LABELS[addCategory]
      candidateTitle = `添加${categoryLabel}`
      candidateSubtitle = addCategory === 'animal'
        ? '选择小动物、复制人与相关配方；计算只使用画布上的节点和连线。'
        : addCategory === 'plant'
          ? '选择人工种植或野生植物；计算只使用画布上的节点和连线。'
          : addCategory === 'material'
            ? '选择材料作为外部来源；填写实际平均供应速率后参与计算。'
            : '选择建筑、配方、自然来源或元素变化；计算只使用画布上的节点和连线。'
      const needle = candidateQuery.trim().toLocaleLowerCase()
      for (const recipe of catalog.recipes) {
        if (addCategoryOf(recipe) !== addCategory) continue
        if (needle) {
          const haystack = [
            recipe.producerName, recipe.variant ?? '', recipe.name, recipe.producerId, CATEGORY_LABELS[recipe.category],
            ...recipe.inputs.map(port => resource(port.resourceId).name),
            ...recipe.outputs.map(port => resource(port.resourceId).name),
          ].join(' ').toLocaleLowerCase()
          if (!haystack.includes(needle)) continue
        }
        const availability = catalog.isAvailable(recipe, catalogSelection)
        const preview = evaluateRecipe(recipe, { fixedCount: manualNodeFixedCount(recipe), mode: recipe.defaultMode ?? 'onDemand' }, lookup)
        candidates.push({ recipe, preview,
          unavailable: availability.available ? undefined : `需要${availability.missingDlcs.map(id => catalog.dlc(id)?.name ?? id).join('、')}` })
      }
    }
  } catch (error) {
    candidateError = error instanceof Error ? error.message : '生产目录读取失败'
  }

  // Keep only stable ordering; selected DLC unavailable entries remain visible as disabled cards for explanation.
  const categoryOrder: Record<RecipeDef['category'], number> = { continuous: 0, batch: 1, cooling: 2, plant: 3, critter: 4, duplicant: 5, natural: 6, geyser: 7, transition: 8, material: 9 }
  candidates.sort((a, b) => Number(Boolean(a.unavailable)) - Number(Boolean(b.unavailable))
    || categoryOrder[a.recipe.category] - categoryOrder[b.recipe.category]
    || directInputRank(a.recipe) - directInputRank(b.recipe)
    || a.recipe.name.localeCompare(b.recipe.name, 'zh-CN') || (a.recipe.variant ?? '').localeCompare(b.recipe.variant ?? '', 'zh-CN'))
  const availableCount = candidates.filter(item => !item.unavailable).length

  function createNode(recipe: RecipeDef, x: number, y: number, partial: Partial<ProductionNodeState>): ProductionNodeState {
    const mode: LoadMode = recipe.runBehavior === 'controllable' ? (recipe.defaultMode === 'natural' ? 'onDemand' : recipe.defaultMode ?? 'onDemand') : (recipe.defaultMode ?? 'natural')
    return { id: newId('node'), recipeId: recipe.id, origin: partial.origin ?? 'demand', x, y, mode, ...partial }
  }

  function appendNode(node: ProductionNodeState, extraEdges: ProductionEdgeState[] = [], autoFit = true) {
    mutateGraph(previous => ({
      ...previous,
      nodes: [...previous.nodes, node],
      edges: [...previous.edges, ...extraEdges],
    }))
    setCandidatesOpen(false)
    setSelectedNodeId(node.id)
    setSelectedEdgeId(null)
    setPicker(null)
    bumpVersion()
    if (autoFit) setTimeout(fitView, 0)
  }

  function addManualNode(candidate: Candidate, drop?: { x: number; y: number }) {
    const recipe = candidate.recipe
    const canvas = canvasRef.current
    const rect = canvas?.getBoundingClientRect()
    const zoom = viewRef.current.zoom
    const desiredX = rect?.width ? (rect.width / 2 - viewRef.current.x) / zoom - 168 : 120
    const desiredY = rect?.height ? (rect.height / 2 - viewRef.current.y) / zoom - 130 : 140
    const position = drop ?? placeNear(desiredX, desiredY, graph.nodes)
    const node = createNode(recipe, position.x, position.y, { origin: recipe.category === 'material' ? 'material' : 'manual', fixedCount: manualNodeFixedCount(recipe), feeds: {} })
    if (drop) pendingDrop.current = { id: node.id, x: viewRef.current.x + (drop.x + 168) * zoom, y: viewRef.current.y + (drop.y + 24) * zoom }
    appendNode(node, [], !drop)
    completeSelectionNotice(`已添加 ${recipe.producerName}${recipe.variant ? ` · ${recipe.variant}` : ''}。可在右侧设置目标、台数或外部供应，或直接连接端口。`)
  }
  function dropRecipe(event: React.DragEvent<HTMLDivElement>) {
    const id = draggedRecipe.current
    if (!id || picker || event.dataTransfer.getData(RECIPE_DRAG) !== id) return
    event.preventDefault()
    draggedRecipe.current = null
    const candidate = candidates.find(item => item.recipe.id === id)
    if (!candidate || candidate.unavailable) return
    const rect = event.currentTarget.getBoundingClientRect()
    const { x, y, zoom } = viewRef.current
    // Anchor the new node by its header so the grab point remains visible.
    addManualNode(candidate, {
      x: Math.round((event.clientX - rect.left - x) / zoom - 168),
      y: Math.round((event.clientY - rect.top - y) / zoom - 24),
    })
  }
  function addSourceForPicker(candidate: Candidate, context: PickerContext) {
    if (context.kind !== 'source' && context.kind !== 'shortage') return
    const consumer = graph.nodes.find(node => node.id === context.nodeId)
    const consumerRecipe = consumer ? catalog.recipe(consumer.recipeId) : null
    const inPort = consumerRecipe?.inputs.find(port => port.id === context.portId)
    if (!consumer || !consumerRecipe || !inPort) return
    const recipe = candidate.recipe
    const outPort = recipe.outputs.find(port => port.id === candidate.outputPortId) ?? recipe.outputs.find(port => port.resourceId === inPort.resourceId) ?? recipe.outputs[0]
    const newSupplier = createNode(recipe, 0, 0, { origin: 'demand', target: null, feeds: {} })
    const position = placeNear(consumer.x - 460, consumer.y + 10, graph.nodes, newSupplier.id)
    newSupplier.x = position.x; newSupplier.y = position.y
    const newEdge: ProductionEdgeState = { id: newId('edge'), kind: 'source', fromNode: newSupplier.id, fromPort: outPort.id, toNode: consumer.id, toPort: inPort.id, loss: 0, delaySeconds: 0 }
    const existingIncoming = graph.edges.filter(edge => edge.kind === 'source' && edge.toNode === consumer.id && edge.toPort === inPort.id)
    const applyAdd = () => {
      appendNode(newSupplier, [newEdge])
      completeSelectionNotice(`已为 ${consumerRecipe.producerName} 的${resource(inPort.resourceId).name}选择来源：${recipe.producerName}。`)
    }
    if (existingIncoming.length && existingIncoming.some(edge => edge.fromNode !== newSupplier.id)) {
      const oldSuppliers = existingIncoming.map(edge => graph.nodes.find(node => node.id === edge.fromNode)).filter((node): node is ProductionNodeState => Boolean(node))
      const removedEdgeIds = new Set(existingIncoming.map(edge => edge.id))
      const remainingEdges = graph.edges.filter(edge => !removedEdgeIds.has(edge.id))
      const oldSuppliersKept = oldSuppliers.filter(node => remainingEdges.some(edge => edge.fromNode === node.id))
      const prunePreview = pruneOrphans({ ...graph, edges: remainingEdges })
      const removedNodeIds = new Set(graph.nodes.filter(node => !prunePreview.nodes.some(item => item.id === node.id)).map(node => node.id))
      setReplacePrompt({
        title: '更换来源？',
        message: `将把 ${consumerRecipe.producerName} 的「${resource(inPort.resourceId).name}」输入改由「${recipe.producerName}${recipe.variant ? ` · ${recipe.variant}` : ''}」供给。旧来源若仅服务这一条已被替换的连接会被移除；其他共享分支保留。取消将恢复原图，不删除任何节点。`,
        removed: [...existingIncoming.map(edge => `旧来源连线 ${graph.nodes.find(node => node.id === edge.fromNode)?.recipeId ?? edge.fromNode} → ${consumerRecipe.producerName}·${resource(inPort.resourceId).name}`), ...oldSuppliers.filter(node => removedNodeIds.has(node.id)).map(node => `旧独有来源分支 ${describeNodeSource(evaluation, node)}`)],
        preserved: oldSuppliersKept.map(node => `${describeNodeSource(evaluation, node)} 的其他分支与连接`).concat(graph.nodes.filter(node => node.id !== consumer.id && !removedNodeIds.has(node.id) && !oldSuppliers.some(old => old.id === node.id)).map(node => describeNodeSource(evaluation, node))),
        apply: () => {
          mutateGraph(previous => {
            let next: ProductionGraphState = { ...previous, edges: previous.edges.filter(edge => !removedEdgeIds.has(edge.id)) }
            next = pruneOrphans(next)
            return { ...next, nodes: [...next.nodes, newSupplier], edges: [...next.edges, newEdge] }
          })
          setReplacePrompt(null); setPicker(null); setCandidatesOpen(false); setSelectedNodeId(newSupplier.id); setSelectedEdgeId(null); bumpVersion(); setTimeout(fitView, 0)
        },
      })
    } else applyAdd()
  }
  function addUsageForPicker(candidate: Candidate, context: PickerContext) {
    if (context.kind !== 'usage') return
    const upstream = graph.nodes.find(node => node.id === context.nodeId)
    const upstreamRecipe = upstream ? catalog.recipe(upstream.recipeId) : null
    const outPort = upstreamRecipe?.outputs.find(port => port.id === context.portId)
    if (!upstream || !upstreamRecipe || !outPort) return
    const recipe = candidate.recipe
    const inPort = recipe.inputs.find(port => port.id === candidate.inputPortId) ?? recipe.inputs.find(port => port.resourceId === outPort.resourceId) ?? recipe.inputs[0]
    const newConsumer = createNode(recipe, 0, 0, { origin: 'usage', target: null, feeds: {} })
    const position = placeNear(upstream.x + 460, upstream.y + 24, graph.nodes, newConsumer.id)
    newConsumer.x = position.x; newConsumer.y = position.y
    const newEdge: ProductionEdgeState = { id: newId('edge'), kind: 'usage', fromNode: upstream.id, fromPort: outPort.id, toNode: newConsumer.id, toPort: inPort.id, loss: 0, delaySeconds: 0 }
    appendNode(newConsumer, [newEdge])
    completeSelectionNotice(`已把 ${upstreamRecipe.producerName} 的${resource(outPort.resourceId).name}交给 ${recipe.producerName} 使用。`)
  }
  function addReturnEdge(target: { node: ProductionNodeState; recipe: RecipeDef; port: PortDef }, context: PickerContext) {
    if (context.kind !== 'return') return
    const upstream = graph.nodes.find(node => node.id === context.nodeId)
    const upstreamRecipe = upstream ? catalog.recipe(upstream.recipeId) : null
    const outPort = upstreamRecipe?.outputs.find(port => port.id === context.portId)
    if (!upstream || !upstreamRecipe || !outPort) return
    const duplicate = graph.edges.some(edge => edge.kind === 'return' && edge.fromNode === upstream.id && edge.fromPort === outPort.id && edge.toNode === target.node.id && edge.toPort === target.port.id)
    if (duplicate) { completeSelectionNotice('这条回流线已经存在，未重复添加。'); return }
    const edge: ProductionEdgeState = { id: newId('edge'), kind: 'return', fromNode: upstream.id, fromPort: outPort.id, toNode: target.node.id, toPort: target.port.id, loss: 0, delaySeconds: 0 }
    mutateGraph(previous => ({ ...previous, edges: [...previous.edges, edge] }))
    setPicker(null); setCandidatesOpen(false); setSelectedEdgeId(edge.id); setSelectedNodeId(null); bumpVersion()
    requestAnimationFrame(fitView)
    completeSelectionNotice(`已增加回流线：${resource(outPort.resourceId).name}回用至 ${target.recipe.producerName}。可在右侧调整损失与查看循环详情。`)
  }
  function removeEdge(edgeId: string) {
    mutateGraph(previous => pruneOrphans({ ...previous, edges: previous.edges.filter(edge => edge.id !== edgeId) }))
    setSelectedEdgeId(null); bumpVersion()
    completeSelectionNotice('已断开连接，保留节点与其余分支。')
  }
  function deleteNode(nodeId: string) {
    mutateGraph(previous => pruneOrphans({ ...previous, nodes: previous.nodes.filter(item => item.id !== nodeId), edges: previous.edges.filter(edge => edge.fromNode !== nodeId && edge.toNode !== nodeId) }))
    setSelectedNodeId(null); setSelectedEdgeId(null)
    bumpVersion()
    completeSelectionNotice('已从画布移除该节点。')
  }
  function handleCandidateClick(candidate: Candidate) {
    if (candidate.unavailable || actionLock.current) return
    actionLock.current = true
    setTimeout(() => { actionLock.current = false }, 0)
    if (picker?.kind === 'source' || picker?.kind === 'shortage') addSourceForPicker(candidate, picker)
    else if (picker?.kind === 'usage') addUsageForPicker(candidate, picker)
    else addManualNode(candidate)
  }
  function addExternalSupplement() {
    if (!showExternalSupplement) return
    const { nodeId, portId, amount } = showExternalSupplement
    updateNode(nodeId, node => ({ ...node, feeds: { ...node.feeds, [portId]: cleanAdd(node.feeds?.[portId], amount) } }))
    setPicker(null); setCandidatesOpen(false); bumpVersion()
    completeSelectionNotice(`已增加外部供应 ${formatNumber(amount)} kg/周期；超过缺口的余量保留在来源端可用。`)
  }
  function cleanAdd(existing: number | null | undefined, amount: number): number {
    return Math.max(0, (existing ?? 0) + amount)
  }
  function openPicker(next: PickerContext) { setPicker(next); setCandidatesOpen(true); setActionMessage('') }
  function onNodePickSource(node: ProductionNodeState, portId: string) { openPicker({ kind: 'source', nodeId: node.id, portId }) }
  function onNodePickUsage(node: ProductionNodeState, portId: string) { openPicker({ kind: 'usage', nodeId: node.id, portId }) }
  function onNodePickReturn(node: ProductionNodeState, portId: string) { openPicker({ kind: 'return', nodeId: node.id, portId }) }
  function onNodeGapClick(node: ProductionNodeState, portId: string, amount?: number) {
    const result = evaluation.nodes[node.id]
    const recipe = catalog.recipe(node.recipeId)
    if (!result || !recipe) return
    if (portId && recipe.inputs.some(port => port.id === portId)) {
      const gap = result.evaluation.gaps.find(item => item.kind === 'material' && item.portId === portId)
      openPicker({ kind: 'shortage', nodeId: node.id, portId, amount: gap?.amount ?? amount ?? 0 })
    } else {
      setSelectedNodeId(node.id); setSelectedEdgeId(null)
      if (!inspectorOpen) setInspectorOpen(true)
    }
  }

  // ----- derived UI helpers ---------------------------------------------------
  function incomingMapFor(node: ProductionNodeState): Map<string, { label: string; kind: EdgeKind; flow?: ReturnFlowSummary; suppliers?: string[] }> {
    const map = new Map<string, { label: string; kind: EdgeKind; flow?: ReturnFlowSummary; suppliers?: string[] }>()
    for (const edge of graph.edges) {
      if (edge.toNode !== node.id) continue
      const upstream = graph.nodes.find(item => item.id === edge.fromNode)
      const upstreamRecipe = upstream ? catalog.recipe(upstream.recipeId) : null
      if (edge.kind === 'return') {
        const flow = cycles.returnFlowsByEdge[edge.id]
        map.set(edge.toPort, { label: `回用 ${formatNumber(flow?.reusedKgPerCycle ?? 0)} kg/周期 · ${upstreamRecipe?.producerName ?? '回流'}`, kind: 'return', flow })
      } else if (edge.kind === 'usage') {
        map.set(edge.toPort, { label: `上游供给 · ${upstreamRecipe?.producerName ?? '生产者'}`, kind: 'usage' })
      } else {
        const existing = map.get(edge.toPort)
        const names = [...(existing?.suppliers ?? []), upstreamRecipe?.producerName ?? edge.fromNode]
        map.set(edge.toPort, { label: `${names.join(' + ')} 供给`, kind: 'source', suppliers: names })
      }
    }
    return map
  }
  function nodeLabel(node: ProductionNodeState): string {
    const recipe = catalog.recipe(node.recipeId)
    return recipe ? `${recipe.producerName}${recipe.variant ? `（${recipe.variant}）` : ''}` : node.id
  }

  function candidateSummary(candidate: Candidate): { metrics: string; flows: string; details: string[] } {
    const preview = candidate.preview
    const plan = preview.plan
    const details: string[] = []
    if (candidate.recipe.category === 'critter' && candidate.recipe.outputs.length === 0) {
      return { metrics: '非产出型动物', flows: '主要提供光照、装饰或环境效果', details: ['无固定物质产出'] }
    }
    if (candidate.recipe.category === 'material') {
      const outputs = candidate.recipe.outputs.map(port => resource(port.resourceId).name).join(' + ')
      return { metrics: '填写材料平均供应速率', flows: `产出 ${outputs}`, details: ['在节点详情填写 kg/s 后换算为 kg/周期', '材料来源不绑定具体生产配方'] }
    }
    if (preview.status === 'missing-parameter') details.push(preview.reasons[0] ?? '参数不足')
    if (preview.reasons.length && preview.status !== 'missing-parameter') details.push(...preview.reasons.slice(0, 2))
    if (preview.status === 'constrained') {
      for (const gap of preview.gaps.slice(0, 2)) details.push(gap.label)
    }
    if (candidate.recipe.powerW) details.push(`运行 ${formatPower(candidate.recipe.powerW)}`)
    if (candidate.recipe.labor) details.push(`需 ${candidate.recipe.labor.role}全程值守`)
    if (candidate.recipe.conditions?.length) details.push(`条件：${candidate.recipe.conditions.map(item => item.label).slice(0, 2).join('、')}`)
    const theoretical = plan.theoretical || preview.status === 'theoretical'
    const metrics = plan.seconds == null ? '待补参数' : `${plan.count} ${candidate.recipe.unit} · ${theoretical ? `满负荷理论 ${formatNumber(plan.seconds)} 秒` : `运行 ${formatNumber(plan.seconds)} 秒`}${plan.averageLoad != null && !theoretical ? ` · 负荷 ${formatPercent(plan.averageLoad)}` : ''}${plan.batches != null ? ` · ${formatNumber(plan.batches)} 批` : ''}`
    const inputText = Object.values(plan.inputs).filter(flow => flow.kg > 1e-9).map(flow => `${resource(flow.resourceId).name} ${formatNumber(flow.kg)}`).join(' + ') || '无投入'
    const outputText = Object.values(plan.outputs).filter(flow => flow.kg > 1e-9).map(flow => `${resource(flow.resourceId).name} ${formatNumber(flow.kg)}`).join(' + ') || '无产出'
    if (preview.status === 'missing-parameter' && Object.values(plan.outputs).every(flow => flow.kg <= 1e-9)) return { metrics, flows: `投入 ${inputText} → ${outputText}`, details }
    return { metrics, flows: `投入 ${inputText} → 产出 ${outputText}`, details }
  }

  const pickerTitleForNode = picker && 'nodeId' in picker ? graph.nodes.find(node => node.id === picker.nodeId) : null
  const CategoryIcon = ADD_ICONS[addCategory]
  const panelVisible = candidatesOpen || (inspectorOpen && graph.nodes.length > 0)

  return <div className={`production-workspace${active ? ' active' : ''}`} hidden={!active} aria-label="生产链计算">
    <div className="prod-toolbar">
      <div className="prod-toolbar-main">
        <div className="prod-title-block">
          <div><b>生产计算</b><small>U60 · {catalog.meta.periodSeconds} 秒/周期</small></div>
        </div>
        <div className="prod-toolbar-legend" aria-label="连线图例">
          <span><span className="prod-legend-dot target"/>目标/用途</span>
          <span><span className="prod-legend-dot source"/>来源/投入</span>
          <span><span className="prod-legend-dot return"/>回流</span>
        </div>
        <div className="prod-toolbar-right">
          <div className="prod-view-tools" role="group" aria-label="画布工具">
            <button type="button" className="prod-icon-button" aria-label="缩小" title="缩小画布" onClick={() => zoomBy(0.86)}><Minus size={15}/></button>
            <span className="prod-zoom-readout" aria-label="当前缩放比例">{Math.round(view.zoom * 100)}%</span>
            <button type="button" className="prod-icon-button" aria-label="放大" title="放大画布" onClick={() => zoomBy(1.16)}><Plus size={15}/></button>
            <button type="button" className="prod-tool-button" onClick={arrangeGraph} disabled={!graph.nodes.length}>整理布局</button>
            <button type="button" className="prod-tool-button" onClick={() => {
              const focus = panelVisible
              setCandidatesOpen(!focus)
              setInspectorOpen(!focus)
              requestAnimationFrame(() => fitView())
            }}>{panelVisible ? '专注画布' : '展开面板'}</button>
            <button type="button" className="prod-tool-button" onClick={fitView}><Scan size={14}/>适配画布</button>
            <button type="button" className="prod-icon-button" aria-label={candidatesOpen ? '隐藏节点目录' : '显示节点目录'} title={candidatesOpen ? '收起节点目录' : '展开节点目录'} onClick={() => setCandidatesOpen(value => !value)}>{candidatesOpen ? <PanelLeftClose size={15}/> : <PanelLeftOpen size={15}/>}</button>
            <button type="button" className="prod-icon-button" aria-label={inspectorOpen ? '隐藏详情' : '显示详情'} title={inspectorOpen ? '收起节点详情' : '展开节点详情'} onClick={() => setInspectorOpen(value => !value)}>{inspectorOpen ? <PanelRightClose size={15}/> : <PanelRightOpen size={15}/>}</button>
          </div>
        </div>
      </div>
    </div>

    <div className={`prod-body${candidatesOpen ? '' : ' candidates-closed'}${inspectorOpen ? '' : ' inspector-closed'}`}>
      <div className="prod-stage">
      {candidatesOpen && <div ref={directoryRef} key={picker ? picker.kind : addCategory} className={picker ? 'prod-candidates' : 'prod-candidates directory'} data-category={addCategory} aria-label="候选方案">
        <div className="prod-candidates-head">
          <div className="prod-candidates-title-row">
            {!picker && <CategoryIcon size={20} aria-hidden/>}
            <div><h2>{candidateTitle || '节点目录'}</h2>{picker ? <p>{candidateSubtitle}</p> : <span className="prod-candidate-count">{availableCount} 个可用方案{addCategory === 'material' && ' · 外部来源'}</span>}</div>
            <div className="prod-candidates-actions">
              {!picker && <div className="prod-view-switch" role="group" aria-label="目录视图">
                {(['grid', 'list'] as const).map(mode => {
                  const label = mode === 'grid' ? '图标网格' : '配方列表'
                  return <button type="button" key={mode} className="prod-detail-toggle" title={label} aria-label={label}
                    aria-pressed={mode === 'grid' ? gridView : showDetails}
                    onClick={() => setDirectoryView(mode)}>{mode === 'grid' ? <LayoutGrid size={15}/> : <List size={16}/>}</button>
                })}
              </div>}
              <button type="button" className="prod-icon-button" aria-label="收起候选浮窗" title="收起到画布（保留当前选择）" onClick={() => setCandidatesOpen(false)}><ChevronLeft size={15}/></button>
              {picker && <button type="button" className="prod-icon-button" aria-label="取消选择" title="取消并保留原图（Esc）" onClick={() => { setPicker(null); setCandidatesOpen(false); setActionMessage('') }}><X size={15}/></button>}
            </div>
          </div>
          {!picker && <div className="prod-candidate-search" role="search">
            <Search size={14} aria-hidden/>
            <input aria-label="搜索要添加的节点" type="search" placeholder={addCategory === 'animal' ? '搜索动物或产物' : addCategory === 'plant' ? '搜索植物或产物' : addCategory === 'material' ? '搜索材料名称、ID 或物态' : '搜索建筑、配方或产物'} value={candidateQuery} onChange={event => { setCandidateQuery(event.target.value); setVisibleLimit(72) }} autoComplete="off" spellCheck={false}/>
            {candidateQuery && <button type="button" aria-label="清空节点搜索" title="清空搜索" onClick={() => setCandidateQuery('')}><X size={13}/></button>}
          </div>}
          {!picker && <small className="prod-directory-units">{gridView ? '点击添加，或拖到画布指定位置' : addCategory === 'material' ? '添加后填写平均供应速率（kg/s）' : '理论投入与产出（kg/周期）'}</small>}
        </div>
        {candidateError && <div className="prod-candidate-state error"><AlertTriangle size={15}/><span>{candidateError}</span></div>}
        {picker && <div className="prod-picker-banner"><ListFilter size={13}/><span>{picker.kind === 'shortage' ? '点击缺口补给：只计算剩余缺口，不改动其他节点模式。' : picker.kind === 'usage' ? '只加入一个下游用途；保留其他分支。' : picker.kind === 'return' ? '只对同资源、同物态、可接收的输入连线。' : '只增加当前选中方案的一层生产者。'}</span></div>}
        {showExternalSupplement && <button type="button" className="prod-external-add" onClick={addExternalSupplement}>
          <span className="prod-external-icon"><Plus size={16}/></span>
          <span><b>直接增加外部供应 {formatNumber(showExternalSupplement.amount)} kg/周期</b><small>保留已有节点与连接；补给超出缺口时多出的量留在来源端</small></span>
          <ArrowRight size={15}/>
        </button>}
        {picker?.kind === 'return' && <div className="prod-return-targets">
          <h3><Repeat2 size={14}/>连接已有节点</h3>
          {returnTargets.length === 0 && <p className="prod-muted">当前没有能接收「{pickerTitleForNode ? resource(graph.nodes.find(node => node.id === picker.nodeId) ? catalog.recipe(graph.nodes.find(node => node.id === picker.nodeId)!.recipeId)?.outputs.find(port => port.id === picker.portId)?.resourceId ?? '' : '').name : ''}」的同资源输入端口。可先添加一个消耗该物质的节点。</p>}
          {returnTargets.map(target => <button type="button" key={`${target.node.id}-${target.port.id}`} className="prod-return-target"
            onClick={() => addReturnEdge(target, picker)}>
            <span className="prod-return-target-icon"><RecipeGlyph recipe={target.recipe} size={28}/></span>
            <span><b>连接到 {target.recipe.producerName} · {resource(target.port.resourceId).name}输入</b>
              <small>预计回用 {formatNumber(target.expectedArrival)} kg/周期 · 外部补给 {formatNumber(target.beforeExternal)} → {formatNumber(target.afterExternal)} kg/周期</small></span>
            <ArrowRight size={15}/>
          </button>)}
        </div>}
        {!candidateError && picker?.kind !== 'return' && <>
          {picker && candidates.length > 0 && <div className="prod-candidate-count"><span>{availableCount} 个可用方案</span></div>}
          {candidates.length === 0 && <div className="prod-candidate-state">
            <CircleHelp size={17}/>
            <div><b>{picker ? '没有匹配方案' : candidateQuery.trim() ? '没有匹配的节点' : '目录中没有可添加的节点'}</b>
              <small>{picker?.kind === 'usage' && candidateSubtitle.includes('理论预览') ? '理论预览不占用库存，也不能向下游分配。' : candidateQuery.trim() ? '换个建筑名、产物名或关键词试试；目录中的配方都可加入画布。' : '目录中没有可添加的配方，请稍后重试。'}</small></div>
          </div>}
          <div className={gridView ? 'prod-recipe-grid' : 'prod-recipe-list'}>
          {candidates.slice(0, picker ? 70 : visibleLimit).map((candidate, index) => {
            const recipe = candidate.recipe
            const summary = candidateSummary(candidate)
            const disabled = Boolean(candidate.unavailable)
            return <button type="button" key={`${recipe.id}-${index}`} className={`prod-candidate${disabled ? ' unavailable' : ''}`} disabled={disabled}
              aria-label={`${disabled ? '不可用：' : '加入画布：'}${recipe.producerName}${recipe.variant ? ` · ${recipe.variant}` : ''}`}
              title={gridView ? [recipe.producerName, recipe.variant, summary.metrics, summary.flows, candidate.unavailable].filter(Boolean).join('\n') : undefined}
              draggable={!picker && !disabled}
              onDragStart={event => {
                if (picker || disabled) { event.preventDefault(); return }
                draggedRecipe.current = recipe.id
                event.dataTransfer.effectAllowed = 'copy'
                event.dataTransfer.setData(RECIPE_DRAG, recipe.id)
              }}
              onDragEnd={() => { draggedRecipe.current = null }}
              onClick={() => handleCandidateClick(candidate)}>
              <span className="prod-candidate-icon"><RecipeGlyph recipe={recipe} size={picker ? 34 : gridView ? 60 : 44}/></span>
              <span className="prod-candidate-copy">
                <span className="prod-candidate-name"><b>{recipe.producerName}</b>{recipe.variant && (!gridView || addCategory === 'building' || addCategory === 'plant') && <em>{recipe.variant}</em>}{(picker || showDetails) && <i className={`prod-kind-tag ${recipe.category}`}>{CATEGORY_LABELS[recipe.category]}</i>}</span>
                <small className="prod-candidate-dlc">{recipe.requiredDlc?.length ? recipe.requiredDlc.map(id => catalog.dlc(id)?.name ?? id).join(' + ') : '本体'}{recipe.conditions?.some(item => item.kind === 'pressure') ? ' · 需人工/环境' : ''}</small>
                {!gridView && <>
                <span className="prod-candidate-metrics">{summary.metrics}</span>
                <span className="prod-candidate-flows">{summary.flows.replace(/^投入 无投入 → /, '')}</span>
                {summary.details.slice(0, 2).map((line, i) => <small className="prod-candidate-detail" key={i}>{line}</small>)}
                </>}
                {disabled && <small className="prod-candidate-unavailable">{candidate.unavailable}</small>}
              </span>
              {!disabled && !gridView && <span className="prod-candidate-add"><Plus size={15}/></span>}
            </button>
          })}
          </div>
          {!picker && candidates.length > visibleLimit && <button type="button" className="prod-more" onClick={() => setVisibleLimit(limit => limit + 72)}>显示更多（剩余 {candidates.length - visibleLimit} 项）</button>}
          {picker && candidates.length > 70 && <p className="prod-muted center">仅显示前 70 项，请输入更精确的关键词。</p>}
        </>}
      </div>}
        <div className={`prod-canvas${picker?.kind === 'return' ? ' connecting' : ''}`} ref={canvasRef} onPointerDown={startPan}
          onDragOver={event => {
            if (draggedRecipe.current && event.dataTransfer.types.includes(RECIPE_DRAG)) {
              event.preventDefault()
              event.dataTransfer.dropEffect = 'copy'
            }
          }} onDrop={dropRecipe} aria-label="生产链画布">
          {graph.nodes.length === 0 && <div className="prod-empty-canvas">
            <h1>自由搭建生产链</h1>
            <p>从左下角「动物」「植物」「建筑」「材料」菜单选择节点，再按需要连接上下游。计算只使用画布上的节点、台数、目标、外部供应与连线。</p>

          </div>}
          <div className="prod-world" data-overview={view.zoom < 0.7} onDoubleClick={event => {
            const target = event.target as HTMLElement
            const id = target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
            if (id && !target.closest('button, input, select')) locateNode(id)
          }} ref={worldRef} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>

            {graph.nodes.map(node => {
              const result = evaluation.nodes[node.id]
              const recipe = catalog.recipe(node.recipeId)
              if (!result || !recipe) return null
              return <NodeCard key={node.id} node={node} result={result} selected={selectedNodeId === node.id}
                connectingResource={picker?.kind === 'return' ? (() => { const sourceNode = graph.nodes.find(item => item.id === picker.nodeId); const sourceRecipe = sourceNode ? catalog.recipe(sourceNode.recipeId) : null; return sourceRecipe?.outputs.find(port => port.id === picker.portId)?.resourceId ?? null })() : null}
                incomingById={incomingMapFor(node)}
                canReturn={resourceId => graph.nodes.some(other => other.id !== node.id &&
                  catalog.recipe(other.recipeId)?.inputs.some(input => input.resourceId === resourceId))}
                onSelect={() => { setSelectedNodeId(node.id); setSelectedEdgeId(null); if (!inspectorOpen) { /* keep user preference */ } }}
                onDragStart={event => startNodeDrag(event, node)}
                onMode={mode => { updateNode(node.id, { mode }); bumpVersion() }}
                onPickSource={portId => onNodePickSource(node, portId)}
                onPickUsage={portId => onNodePickUsage(node, portId)}
                onPickReturn={portId => onNodePickReturn(node, portId)}
                onPortClick={portId => { if (picker?.kind === 'return') { const sourceNode = graph.nodes.find(item => item.id === picker.nodeId); const sourceRecipe = sourceNode ? catalog.recipe(sourceNode.recipeId) : null; const outPort = sourceRecipe?.outputs.find(port => port.id === picker.portId); if (outPort) addReturnEdge({ node, recipe, port: recipe.inputs.find(port => port.id === portId) ?? recipe.inputs[0] }, picker) } }}
                onGapClick={(portId, amount) => onNodeGapClick(node, portId, amount)}/>
            })}
          </div>
          {graph.nodes.length > 0 && <EdgeLayer graph={graph} evaluation={evaluation} cycles={cycles} anchors={anchors} view={view}
            selectedEdgeId={selectedEdgeId} onSelectEdge={id => { setSelectedEdgeId(id); setSelectedNodeId(null) }} bottom={view.y + Math.max(...graph.nodes.map(n => n.y + (sizesRef.current[n.id]?.h ?? 280))) * view.zoom}/>}
          {graph.nodes.length > 0 && <div className="prod-canvas-overlay top-left" aria-live="polite">
            {evaluation.totals.target ? <button type="button" className={`prod-target-chip ${evaluation.totals.target.satisfied ? 'ok' : 'bad'}`} onClick={() => locateProblem()}>
              {evaluation.totals.target.satisfied ? <CircleCheck size={14}/> : <AlertTriangle size={14}/>}
              <span>{evaluation.totals.target.satisfied ? '目标已满足' : '目标尚有缺口'} {formatNumber(evaluation.totals.target.deliveredKgPerCycle)} / {formatNumber(evaluation.totals.target.requestedKgPerCycle)} kg/周期</span>
            </button> : <span className="prod-neutral-chip"><Info size={14}/>{graph.nodes.length} 个节点 · 点击节点查看详情</span>}
            {evaluation.totals.disabledNodeIds.length > 0 && <span className="prod-target-chip bad"><AlertTriangle size={14}/><span>{evaluation.totals.disabledNodeIds.length} 个节点缺少内容包</span></span>}
            {evaluation.totals.gaps.length > 0 && <button type="button" className="prod-locate-button" onClick={locateProblem}><Crosshair size={13}/>定位问题</button>}
          </div>}
          {graph.nodes.length > 0 && <div className="prod-canvas-overlay bottom-left">
            {cycles.cycles.length > 0 && <button type="button" className="prod-cycle-chip" onClick={() => { setSelectedEdgeId(cycles.cycles[0].returnEdgeIds[0]); setSelectedNodeId(null); if (!inspectorOpen) setInspectorOpen(true) }}><Repeat2 size={13}/>{cycles.cycles[0].water ? `水循环 · 回用 ${formatNumber(cycles.cycles[0].water.steady.reusedKg)} kg` : `${cycles.cycles.length} 个回路`} · 查看循环详情</button>}
            {cycles.cycles[0]?.water && <span className={`prod-cycle-status ${cycles.cycles[0].water.startup.canStart ? cycles.cycles[0].water.startup.sustainable ? 'ok' : 'warn' : 'bad'}`}>{cycles.cycles[0].water.startup.status}</span>}
            {summary.remaining.length > 0 && <span className="prod-remaining-chip">余量 {summary.remaining.slice(0, 2).map(item => `${resource(item.resourceId).name} ${formatNumber(item.kgPerCycle)}kg`).join(' · ')}{summary.remaining.length > 2 ? ' …' : ''}</span>}
          </div>}
          {actionMessage && <div className="prod-toast" role="status"><Info size={14}/>{actionMessage}</div>}
        </div>
        <div className="prod-add-menus" role="group" aria-label="添加节点菜单">
          {ADD_CATEGORIES.map(category => {
            const label = ADD_CATEGORY_LABELS[category]
            const Icon = ADD_ICONS[category]
            const art = categoryRecipes.get(category)
            const active = candidatesOpen && !picker && addCategory === category
            return <button type="button" key={category} data-category={category} className={`prod-add-menu-button${active ? ' active' : ''}`}
              aria-pressed={active} title={`${label}（${ADD_CATEGORY_COUNTS[category]} 项）`} onClick={() => openAddCategory(category)}>
              <span aria-hidden>{art ? <RecipeGlyph recipe={art} size={40}/> : <Icon size={30}/>}</span>{label}
            </button>
          })}
        </div>
      </div>

      {inspectorOpen && graph.nodes.length > 0 && <div className="prod-inspector" aria-label="选中项详情">
        {selectedEdge ? <EdgeInspector edge={selectedEdge} evaluation={evaluation} cycles={cycles} graph={graph} onEdit={patch => { updateEdge(selectedEdge.id, patch); bumpVersion() }} onRemove={() => removeEdge(selectedEdge.id)} onClose={() => { setSelectedEdgeId(null); bumpVersion() }} resourceLookup={resource}/> : selectedNode && selectedNodeResult ? <NodeEditor node={selectedNode} result={selectedNodeResult} updateNode={patch => updateNode(selectedNode.id, patch)} updateTarget={target => updateNodeTarget(selectedNode.id, target)} onDelete={() => deleteNode(selectedNode.id)} onClose={() => setSelectedNodeId(null)} onMode={mode => { updateNode(selectedNode.id, { mode }); bumpVersion() }} /> : <OverviewPanel evaluation={evaluation} formulas={summary} cycles={cycles} onLocateNode={locateNode}/>}
        {cycles.cycles.length > 0 && <CycleSection cycles={cycles} inputs={cycleInputs} setInputs={setCycleInputs} selectedEdgeId={selectedEdgeId} onEditReturn={(edgeId, patch) => { updateEdge(edgeId, patch); bumpVersion() }}/>} 
      </div>}
    </div>

    {replacePrompt && <div className="prod-modal-backdrop" role="presentation" onClick={() => setReplacePrompt(null)}>
      <div className="prod-modal" role="dialog" aria-modal="true" aria-labelledby="prod-replace-title" onClick={event => event.stopPropagation()}>
        <div className="prod-modal-head"><h2 id="prod-replace-title">{replacePrompt.title}</h2><button type="button" className="prod-icon-button" aria-label="取消更换" onClick={() => setReplacePrompt(null)}><X size={16}/></button></div>
        <p>{replacePrompt.message}</p>
        <div className="prod-modal-columns">
          <div><h3><AlertTriangle size={13}/>将移除的不兼容连接</h3><ul>{replacePrompt.removed.map(item => <li key={item}>{item}</li>)}</ul></div>
          <div><h3><CircleCheck size={13}/>将保留的分支</h3>{replacePrompt.preserved.length ? <ul>{replacePrompt.preserved.slice(0, 8).map(item => <li key={item}>{item}</li>)}</ul> : <span className="prod-muted">没有其他分支</span>}</div>
        </div>
        <div className="prod-modal-actions"><button type="button" className="prod-secondary-button" onClick={() => setReplacePrompt(null)}>取消，恢复原图</button><button type="button" className="prod-accent-button" onClick={replacePrompt.apply}>确认更换并重算</button></div>
      </div>
    </div>}
  </div>
}

/** Inspector for one node: mode, counts, feeds, target, conditions and energy/heat/causes. */
function NodeEditor({ node, result, updateNode, updateTarget, onDelete, onClose, onMode }: {
  node: ProductionNodeState
  result: NodeResult
  updateNode: (patch: Partial<ProductionNodeState>) => void
  updateTarget: (target: ProductionNodeState['target']) => void
  onDelete: () => void
  onClose: () => void
  onMode: (mode: LoadMode) => void
}) {
  const recipe = catalog.recipe(node.recipeId)
  if (!recipe) return null
  const evaluation = result.evaluation
  const plan = evaluation.plan
  const support = evaluation.support
  const switchable = recipe.switchable !== false && (recipe.runBehavior ?? 'controllable') === 'controllable'
  const theoretical = plan.theoretical || evaluation.status === 'theoretical'
  const disabled = !result.availability.available
  return <div className="prod-node-editor">
    <div className="prod-inspector-node-head">
      <RecipeGlyph recipe={recipe} size={40}/>
      <div><h2>{recipe.producerName}{recipe.variant && <em>{recipe.variant}</em>}</h2><span>{CATEGORY_LABELS[recipe.category]} · {recipe.requiredDlc?.length ? recipe.requiredDlc.map(id => catalog.dlc(id)?.name ?? id).join(' + ') : '本体'} · {recipe.producerId}</span></div>
      <button type="button" className="prod-icon-button" aria-label="清除选中节点" title="取消选中" onClick={onClose}><X size={15}/></button>
    </div>
    {disabled && <div className="prod-inspector-alert error"><AlertTriangle size={14}/><span>{result.disabledReason}。节点保留位置与计划，启用所需内容包后自动恢复。</span></div>}
    <div className="prod-node-editor-top">
      {switchable ? <div className="prod-mode-toggle large" role="group" aria-label="节点负荷模式">
        <button type="button" aria-pressed={evaluation.mode === 'onDemand'} onClick={() => onMode('onDemand')}>按需运行</button>
        <button type="button" aria-pressed={evaluation.mode === 'fullLoad'} onClick={() => onMode('fullLoad')}>整台满负荷</button>
  </div> : <span className="prod-natural-note"><Info size={13}/>{recipe.category === 'natural' ? '自然来源 · 需按实际地块填写平均采集速率' : recipe.category === 'material' ? '材料来源 · 需填写实际平均供应速率' : recipe.category === 'critter' ? (recipe.outputs.length ? '按成体数量自动换算' : '非产出型动物 · 无固定物质产出') : recipe.runBehavior === 'continuous' ? '连续运行' : recipe.producerKind === 'geyser' ? '自然喷发' : '自然过程，由环境条件决定'}</span>}
      <div className="prod-editor-count">
        <label className="prod-field compact"><span>{recipe.producerKind === 'building' || recipe.producerKind === 'process' ? '固定台数' : recipe.producerKind === 'critter' ? '成体数量' : '起始数量'}</span>
          <span className="prod-input-wrap"><input aria-label="节点数量" type="text" inputMode="numeric" value={node.fixedCount ?? ''} placeholder={String(plan.count || '按需')}
            onChange={event => {
              const text = event.target.value.trim()
              if (!text) { updateNode({ fixedCount: null }); return }
              const parsed = parsePositiveInteger(text)
              if (parsed.ok) updateNode({ fixedCount: parsed.value })
            }}/><em>{recipe.unit}</em></span></label>
      </div>
    </div>
  {(recipe.category === 'geyser' || recipe.category === 'natural' || recipe.category === 'material' || (recipe.category === 'critter' && recipe.runBehavior === 'natural' && recipe.outputs.length > 0)) && <div className="prod-inspector-section">
    <h3>{recipe.category === 'geyser' ? <><Waves size={14}/>喷口实例参数</> : recipe.category === 'critter' ? <><Gauge size={14}/>养殖平均获取速率</> : recipe.category === 'material' ? <><Gauge size={14}/>材料平均供应速率</> : <><Gauge size={14}/>自然来源平均速率</>}</h3>
    <CommitNumberField label={recipe.category === 'critter' ? '养殖平均获取速率 kg/s' : recipe.category === 'material' ? '材料平均供应速率 kg/s' : '长期平均速率 kg/s'} value={node.averageRate ?? recipe.defaultAverageRate ?? null} onCommit={value => updateNode({ averageRate: value })} placeholder="例如 0.1" suffix="kg/s"/>
    <p className="prod-hint">{recipe.category === 'geyser' ? '示例默认 0.1 kg/s 只用于核对 60 kg/周期；请按实际喷口改写。该平均值已折减休眠/活跃，不再重复折减。' : recipe.category === 'critter' ? '请填写实际养殖规模下该产物的长期平均获取量（kg/s），例如按周期均摊的排泄、剪毛或出栏收集量；未填写保持待补参数。' : recipe.category === 'material' ? '请填写该材料的实际长期平均供应量（kg/s），例如外部输入、库存均摊或采集量；未填写保持待补参数。' : '该资源没有固定产率的制造配方；请填写实际地块/采集的平均 kg/s。总数有限或生态再生时请按可持续采集量填写，未填写保持待补参数。'}</p>
    </div>}
    <details className="prod-inspector-details" key={node.id} open={node.origin === 'manual' || node.origin === 'building'}>
      <summary><Target size={14}/>调整生产目标</summary>
      <TargetEditor node={node} recipe={recipe} onSet={updateTarget} onClear={() => updateTarget(null)}/>
    </details>
    {recipe.inputs.length > 0 && <div className="prod-inspector-section">
      <h3><Box size={14}/>输入与外部供应 <small>留空表示待提供</small></h3>
      <div className="prod-feed-list">{recipe.inputs.map(port => {
        const feed = node.feeds?.[port.id]
        const incoming = result.incoming[port.id] ?? 0
        const actualFeed = result.feeds[port.id]
        return <div className="prod-feed-row" key={port.id}>
          <span className="prod-feed-name"><ResourceGlyph resourceId={port.resourceId}/><span><b>{resource(port.resourceId).name}</b><small>{port.label || `${STATE_LABELS[resource(port.resourceId).state]} · ${formatNumber(port.rate ?? port.amount ?? 0)} ${port.rate != null ? 'kg/s' : 'kg/批'}`}{incoming > 1e-9 ? ` · 上游到达 ${formatNumber(incoming)} kg/周期` : ''}</small></span></span>
          <label className="prod-feed-input"><input aria-label={`${recipe.producerName} ${resource(port.resourceId).name} 外部供应量 kg/周期`} type="text" inputMode="decimal"
            value={feed == null ? '' : String(feed)} placeholder="待提供"
            onChange={event => {
              const text = event.target.value.trim()
              const nextFeeds = { ...node.feeds }
              if (text === '') delete nextFeeds[port.id]
              else { const value = Number(text); if (!Number.isFinite(value) || value < 0) return; nextFeeds[port.id] = value }
              updateNode({ feeds: nextFeeds })
            }}/><em>kg/周期</em></label>
          {actualFeed != null && incoming > 1e-9 && <small className="prod-feed-total">合计可用 {formatNumber(actualFeed)} kg/周期</small>}
        </div>
      })}</div>
      {node.target == null && node.origin === 'manual' && <p className="prod-hint">默认先按 1 台/株显示满负荷理论值；填写生产目标或外部供应、或连接上下游后会按实际驱动计算。清空「固定台数/起始数量」可让目标或供给自动决定数量。</p>}
    </div>}
    {theoretical && <div className="prod-inspector-alert info"><Info size={14}/><span>当前为满负荷理论预览：不占用库存，也不向下游分配。清除驱动后可回到此状态。</span></div>}
    <div className="prod-inspector-section prod-metrics-section">
      <h3><Gauge size={14}/>产能对比</h3>
      <div className="prod-metrics-cards">
        <div><span>计划运行</span><b>{formatDuration(plan.seconds)}</b><small>{plan.count} {recipe.unit} · 平均负荷 {formatPercent(plan.averageLoad)}</small></div>
        <div><span>可支持运行</span><b>{theoretical ? '不分配' : formatDuration(support.seconds)}</b><small>{theoretical ? '理论预览' : `实际平均负荷 ${formatPercent(support.averageLoad)}`}</small></div>
      </div>
      {plan.batches != null && <div className="prod-kv-grid">
        <span>当期整批 / 平均批次</span><b>{formatNumber(plan.batches)} 批 / {plan.averageBatchesPerCycle == null ? '—' : `${formatNumber(plan.averageBatchesPerCycle)} 批/周期`}</b>
        <span>可完成整批</span><b>{support.batches == null ? '—' : `${formatNumber(support.batches)} 批`}</b>
        <span>计划单批工时</span><b>{formatSeconds(recipe.batch?.workSeconds ?? null)}</b>
      </div>}
      <div className="prod-kv-grid">
        {(plan.energy.runningConsumedW > 0 || plan.energy.runningGeneratedW > 0) && <>
        <span>计划耗电 / 发电</span><b>{formatEnergy(plan.energy.consumedKJ)} / {formatEnergy(plan.energy.generatedKJ)}</b>
        <span>可支持耗电 / 发电</span><b>{formatEnergy(support.energy.consumedKJ)} / {formatEnergy(support.energy.generatedKJ)}</b>
        <span>周期平均耗电 / 发电</span><b>{formatPower(plan.energy.averageConsumedW)} / {formatPower(plan.energy.averageGeneratedW)}</b>
        <span>额定功率（运行中）</span><b>耗 {formatPower(plan.energy.runningConsumedW)} · 发 {formatPower(plan.energy.runningGeneratedW)}</b>
        <span>净电量（计划 → 可支持）</span><b>{formatEnergy(plan.energy.netKJ)} → {formatEnergy(support.energy.netKJ)}</b>
        </>}
        {plan.laborPersonSeconds > 0 && <><span>人工（计划 / 可支持）</span><b>{formatPersonSeconds(plan.laborPersonSeconds)} / {formatPersonSeconds(support.laborPersonSeconds)}</b></>}
        {(plan.heat.selfHeatKdtu || plan.heat.exhaustKdtu) ? <><span>自热 / 排热（计划）</span><b>{formatQuantity(plan.heat.selfHeatKdtu, 'kDTU')} / {formatQuantity(plan.heat.exhaustKdtu, 'kDTU')}</b></> : null}
        {plan.heat.transferDirection && <><span>热量转移</span><b>{ `${plan.heat.transferDirection === 'cooling' ? '冷却侧移出' : '加热侧输入'} ${formatQuantity(plan.heat.transferKdtu, 'kDTU')}（${formatQuantity(plan.heat.transferRateKdtuPerSec, 'kDTU/s')}）`}</b></>}
      </div>
      <PortFlowTable result={result}/>
    </div>
    <details className="prod-inspector-details">
      <summary><Gauge size={14}/>运行约束与条件</summary>
      <ConstraintEditor node={node} updateNode={updateNode}/>
    </details>
    {result.outputs.length > 0 && <details className="prod-inspector-details"><summary><Link2 size={14}/>产出分配</summary><div className="prod-inspector-section">
      {result.outputs.map(account => <div className="prod-account" key={account.portId}>
        <div><ResourceGlyph resourceId={account.resourceId}/><b>{resource(account.resourceId).name}</b><span>{formatNumber(account.producedKg)} kg/周期</span></div>
        <small>目标 {formatNumber(account.targetKg)} · 下游分配 {formatNumber(account.downstreamKg)} · 余量 {formatNumber(account.remainderKg)} kg</small>
      </div>)}
    </div></details>}
    {evaluation.gaps.length > 0 && <div className="prod-inspector-section"><h3><AlertTriangle size={14}/>缺口与原因</h3>
      {evaluation.gaps.map((gap, index) => <div className="prod-cause" key={`${gap.label}-${index}`}><b>{gap.label}</b>{gap.cause && <small>{gap.cause}</small>}</div>)}
    </div>}
    <details className="prod-inspector-details"><summary><Info size={14}/>计算依据与排放去向</summary><div className="prod-inspector-section">
      <p className="prod-basis">{recipe.basis}</p>
      <p className="prod-source">来源：{recipe.source} · {recipe.version}</p>
      {recipe.notes?.map(note => <p className="prod-note-line" key={note}>{note}</p>)}
      {evaluation.reasons.map((reason, index) => <p className="prod-reason-line" key={`r-${index}`}><AlertTriangle size={12}/>{reason}</p>)}
      {evaluation.assumptions.map((assumption, index) => <p className="prod-assumption-line" key={`a-${index}`}><Info size={12}/>{assumption}</p>)}
    </div></details>
    <div className="prod-inspector-actions"><button type="button" className="prod-danger-button" onClick={onDelete}><Trash2 size={14}/>移除该节点</button></div>
  </div>
}

function EdgeInspector({ edge, evaluation, cycles, graph, onEdit, onRemove, onClose, resourceLookup }: {
  edge: ProductionEdgeState
  evaluation: GraphEvaluation
  cycles: CycleAnalysis
  graph: ProductionGraphState
  onEdit: (patch: Partial<ProductionEdgeState>) => void
  onRemove: () => void
  onClose: () => void
  resourceLookup: (id: string) => ResourceDef
}) {
  const upstreamNode = graph.nodes.find(node => node.id === edge.fromNode)
  const downstreamNode = graph.nodes.find(node => node.id === edge.toNode)
  const upstreamRecipe = upstreamNode ? catalog.recipe(upstreamNode.recipeId) : null
  const downstreamRecipe = downstreamNode ? catalog.recipe(downstreamNode.recipeId) : null
  const outPort = upstreamRecipe?.outputs.find(port => port.id === edge.fromPort)
  const edgeResult = evaluation.edges[edge.id]
  const returnFlow = cycles.returnFlowsByEdge[edge.id]
  const resourceId = outPort?.resourceId ?? returnFlow?.resourceId ?? ''
  const item = resourceLookup(resourceId)
  const kindLabel = edge.kind === 'return' ? '回流连接' : edge.kind === 'source' ? '来源连接' : '用途连接'
  return <div className="prod-edge-editor">
    <div className="prod-inspector-node-head">
      <span className="prod-edge-icon"><Repeat2 size={20}/></span>
      <div><h2>{kindLabel}</h2><span>{item.name} · {STATE_LABELS[item.state]}</span></div>
      <button type="button" className="prod-icon-button" aria-label="清除选中连线" title="返回概览" onClick={onClose}><X size={15}/></button>
    </div>
    <p className="prod-edge-route"><b>{upstreamRecipe?.producerName ?? edge.fromNode}</b><ArrowRight size={13}/><b>{downstreamRecipe?.producerName ?? edge.toNode}</b></p>
    <div className="prod-inspector-section">
      <h3><Gauge size={14}/>流量与分配</h3>
      <div className="prod-kv-grid">
        <span>{edge.kind === 'return' ? '发回量（可支持）' : '分配量（可支持）'}</span><b>{formatNumber(edge.kind === 'return' ? returnFlow?.sentKgPerCycle ?? 0 : edgeResult?.allocatedKgPerCycle ?? 0)} kg/周期</b>
        {edge.kind === 'source' && <><span>下游剩余需求请求</span><b>{edgeResult?.requestedKgPerCycle == null ? '—' : `${formatNumber(edgeResult.requestedKgPerCycle)} kg/周期`}</b></>}
        {returnFlow && <><span>长期回用率</span><b>{returnFlow.reuseRate == null ? '不适用' : formatPercent(returnFlow.reuseRate, 2)}</b>
          <span>发回 / 到达 / 损失</span><b>{formatNumber(returnFlow.sentKgPerCycle)} / {formatNumber(returnFlow.arrivedKgPerCycle)} / {formatNumber(returnFlow.lossKgPerCycle)} kg/周期</b>
          <span>下游仍需外部补给</span><b>{formatNumber(returnFlow.externalMakeupKgPerCycle)} kg/周期（原外部 {formatNumber(returnFlow.otherExternalSupplyKgPerCycle)}）</b></>}
      </div>
      {edge.kind === 'return' && <div className="prod-form-grid">
        <CommitNumberField label="回流损失 %" value={Number(((edge.loss ?? 0) * 100).toFixed(4))} onCommit={value => onEdit({ loss: Math.min(0.999999, Math.max(0, (value ?? 0) / 100)) })} suffix="%"/>
        <CommitNumberField label="输送延迟" value={edge.delaySeconds ?? 0} onCommit={value => onEdit({ delaySeconds: value ?? 0 })} suffix="秒"/>
        <CommitNumberField label="输送容量上限" value={edge.capacityKgPerSec} onCommit={value => onEdit({ capacityKgPerSec: value })} suffix="kg/s" placeholder="未限制"/>
      </div>}
      {edge.kind === 'return' && <p className="prod-hint">回流只改变循环内的回用与外部补给需求；选中回流线不会删除任何设备。断开回流线会恢复下游外部需求和上游可分配产出。</p>}
      {returnFlow?.notes.map(note => <p key={note} className="prod-note-line">{note}</p>)}
    </div>
    <div className="prod-inspector-section">
      <h3><Info size={14}/>说明</h3>
      <p className="prod-basis">{edge.kind === 'return' ? '回流线是玩家手动添加的循环闭环。当前只对同资源 ID、同物态、可接收的输入端口开放；同一出口的分配量不超过实际可用量，不能重复抵扣。' : edge.kind === 'source' ? '来源连接由下游计划需求反推上游运行时间；更换来源仅影响相关端口与失去唯一下游的旧分支。' : '用途连接由上游实际可支持产量驱动下游运行时间；上游余量变化会自动传递到下游。'}</p>
    </div>
    <div className="prod-inspector-actions"><button type="button" className="prod-danger-button" onClick={onRemove}><Unplug size={14}/>{edge.kind === 'return' ? '断开回流线' : '断开此连接'}</button></div>
  </div>
}
