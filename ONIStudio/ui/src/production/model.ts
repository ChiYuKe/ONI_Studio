// Pure production-chain model. No React, DOM, filesystem or window imports.
// Display text is Chinese; identifiers and numeric values are stable across UI versions.

export const CYCLE_SECONDS = 600
export const VERSION = 'U60-766861'

export type ElementState = 'Solid' | 'Liquid' | 'Gas' | 'Vacuum' | 'Special'
export type LoadMode = 'onDemand' | 'fullLoad' | 'natural'
export type GameMode = 'survival' | 'nosweat' | 'sandbox'
export type DlcId = '' | 'EXPANSION1_ID' | 'DLC2_ID' | 'DLC3_ID' | 'DLC4_ID' | 'DLC5_ID' | 'COSMETIC1_ID' | 'COSMETIC2_ID'
export type RecipeCategory =
  | 'continuous' | 'batch' | 'plant' | 'critter' | 'duplicant' | 'geyser' | 'natural' | 'transition' | 'cooling' | 'material'
export type ProducerKind = 'building' | 'plant' | 'critter' | 'duplicant' | 'geyser' | 'element' | 'process'
export type NodeOrigin = 'demand' | 'material' | 'building' | 'usage' | 'manual'
export type EdgeKind = 'source' | 'usage' | 'return'

export interface TimeInterval {
  start: number
  end: number
}

export interface ResourceDef {
  id: string
  name: string
  altNames?: string[]
  state: ElementState
  hash: number
  color: string
  icon?: string
  dlc?: DlcId
  specificHeat?: number | null
  lowTempK?: number | null
  highTempK?: number | null
  lowTempTarget?: string | null
  highTempTarget?: string | null
  highTempOre?: string | null
  highTempOreRatio?: number | null
  tags?: string[]
}

export interface PortDef {
  /** Port identifier, unique within its recipe. */
  id: string
  resourceId: string
  /** Steady-state kg/s for continuous recipes. */
  rate: number | null
  /** kg per whole batch for batch recipes; for transitions, kg per normalized unit. */
  amount?: number | null
  temperatureK?: number | null
  state?: ElementState
  label?: string
}

export interface LaborDef {
  role: string
  /** Concurrent workers per running machine. */
  workers: number
  /** Whether a worker must remain present for the entire run. */
  continuous: boolean
  note?: string
}

export interface ConditionDef {
  id: string
  label: string
  kind: 'temperature' | 'pressure' | 'atmosphere' | 'light' | 'irrigation' | 'fertilizer' | 'space' | 'diet' | 'power' | 'other'
  unit?: string
  min?: number | null
  max?: number | null
  required?: string
  note?: string
}

export interface RecipeDef {
  id: string
  name: string
  variant?: string
  category: RecipeCategory
  producerId: string
  producerName: string
  producerKind: ProducerKind
  unit: '台' | '株' | '棵' | '只' | '名' | '口' | '份' | '处'
  iconKey?: string
  requiredDlc?: DlcId[]
  forbiddenDlc?: DlcId[]
  gameModes?: GameMode[]
  inputs: PortDef[]
  outputs: PortDef[]
  workSeconds?: number | null
  batch?: { workSeconds: number | null; timeBasis?: string } | null
  powerW?: number
  generatedW?: number
  /** kDTU/s emitted to the surroundings while active. */
  exhaustKdtu?: number
  /** kDTU/s added to the building itself while active. */
  selfHeatKdtu?: number
  labor?: LaborDef | null
  /** controllable: player can switch on-demand / full load. continuous/natural/cyclic use whole units. */
  runBehavior?: 'controllable' | 'continuous' | 'natural' | 'cyclic' | 'instant'
  switchable?: boolean
  defaultMode?: LoadMode
  /** Geysers: long-term average kg/s is a required instance parameter. */
  defaultAverageRate?: number | null
  /** Cooling / heating recipe temperature change in kelvin. */
  temperatureDeltaK?: number | null
  thermalTransfer?: {
    direction: 'cooling' | 'heating'
    deltaK: number
    mediumPortId: string
  } | null
  /** Phase changes have no fixed throughput until a flow or thermal condition is supplied. */
  throughputFixed?: boolean
  source: string
  version: string
  basis?: string
  conditions?: ConditionDef[]
  notes?: string[]
  tags?: string[]
}

export interface DlcDef {
  id: DlcId
  name: string
  short: string
  cosmetic?: boolean
  note?: string
}

export interface CatalogAudit {
  version: string
  generatedAt: string
  sourceSnapshot: string
  ruleCounts: Record<string, number>
  dlcCounts: Record<string, number>
  sourceConfigCount?: number
  notes?: string[]
}

export interface CatalogData {
  meta: { version: string; gameVersion?: string; schema: number; generatedAt: string; source: string; periodSeconds: number; locale?: string }
  dlcs: DlcDef[]
  resources: ResourceDef[]
  recipes: RecipeDef[]
  audit: CatalogAudit
}

/** Versioned data package contract (schemaVersion 2). */
export interface CatalogManifest {
  schemaVersion: 2
  dataVersion: string
  gameVersion: string
  periodSeconds: number
  locale: string
  generatedAt: string
  modules: {
    meta: string
    dlcs: string
    resources: string
    auditNotes: string
    recipes: Record<RecipeCategory, string>
  }
  counts: { resources: number; recipes: number; byCategory: Record<string, number> }
  sourceInventory?: { configFileCount?: number; productionCandidateCount?: number }
}

export interface CatalogRegistryVersion {
  id: string
  path: string
  gameVersion: string
  schemaVersion: number
  label?: string
}

export interface CatalogRegistry {
  activeVersion: string
  versions: CatalogRegistryVersion[]
}

// ---- User-facing graph state -------------------------------------------------

export interface RawQuantity {
  value: number
  unit: string
}

export interface GoalDrive {
  portId: string
  resourceId: string
  amountKgPerCycle: number
  raw?: RawQuantity
}

export interface InventorySupply {
  portId: string
  resourceId: string
  amountKgPerCycle: number
  raw?: RawQuantity
}

export interface PowerConstraint {
  /** Nameplate/constant supply power available concurrently, W. */
  supplyW?: number | null
  /** Ideal stored energy available to this node, kJ. */
  storageKJ?: number | null
  /** Maximum battery discharge power, W. */
  dischargeW?: number | null
  /** Time intervals in which the power source is live. */
  intervals?: TimeInterval[]
  networkId?: string
  note?: string
}

export interface LaborConstraint {
  /** Total available person-seconds for this node in the cycle. */
  availablePersonSeconds?: number | null
  /** Concurrent qualified workers available. */
  workers?: number | null
  /** Time intervals in which workers are present. */
  intervals?: TimeInterval[]
  networkId?: string
  note?: string
}

export interface EnvironmentState {
  /** Average mass per cell around a manually operated device (kg/cell). */
  pressureKgPerCell?: number | null
  /** Temperature of the environment or material, kelvin. */
  temperatureK?: number | null
  atmosphere?: string | null
  lightLux?: number | null
  irrigated?: boolean | null
  fertilized?: boolean | null
  space?: boolean | null
  note?: string
}

export interface NodeConstraints {
  power?: PowerConstraint | null
  labor?: LaborConstraint | null
  environment?: EnvironmentState | null
}

export interface ProductionNodeState {
  id: string
  recipeId: string
  origin: NodeOrigin
  x: number
  y: number
  mode: LoadMode
  /** Building entry keeps a positive integer machine count; other entries derive it. */
  fixedCount?: number | null
  target?: GoalDrive | null
  /** Known external supply kg/cycle per input port. null = unspecified. */
  feeds?: Record<string, number | null>
  /** Geyser long-term average kg/s from an instance. */
  averageRate?: number | null
  constraints?: NodeConstraints
  /** Optional initial startup inventory for this node, kg by resource id. */
  startupStock?: Record<string, number>
  /** Stable UI label override; names still come from catalog. */
  label?: string
}

export interface ProductionEdgeState {
  id: string
  /** source: expanded upstream supplier, usage: added downstream consumer, return: manual loop closure. */
  kind: EdgeKind
  fromNode: string
  fromPort: string
  toNode: string
  toPort: string
  /** Optional player allocation in kg/cycle or share weight when several branches compete. */
  share?: number | null
  loss?: number
  delaySeconds?: number
  capacityKgPerSec?: number | null
}

export interface ProductionGraphState {
  nodes: ProductionNodeState[]
  edges: ProductionEdgeState[]
  /** Current canvas target summary, derived from a node's explicit production target. */
  entryTarget?: GoalDrive | null
}

export interface CatalogSelection {
  dlcs: DlcId[]
  gameMode: GameMode
}

// ---- Calculation result ------------------------------------------------------

export interface PortFlow {
  portId: string
  resourceId: string
  /** Planned kg over the evaluated run. */
  kg: number
  /** Supported kg over the evaluated run. */
  supportedKg: number
  /** Planned kg/cycle rate at the cycle average. */
  perCycle: number
  supportedPerCycle: number
  /** Unallocated remainder after physical downstream allocations (supported). */
  remainderKg?: number
  allocatedKg?: number
}

export interface HeatAccounting {
  exhaustKdtu: number
  selfHeatKdtu: number
  transferKdtu: number
  transferRateKdtuPerSec: number
  transferDirection?: 'cooling' | 'heating' | null
}

export interface EnergyAccounting {
  /** Energy consumed by the device over the run, kJ. */
  consumedKJ: number
  /** Energy generated over the run, kJ. */
  generatedKJ: number
  netKJ: number
  /** Cycle-average consumed/generated power, W. */
  averageConsumedW: number
  averageGeneratedW: number
  /** Concurrent rated power while running, W. */
  runningConsumedW: number
  runningGeneratedW: number
}

export interface GapItem {
  kind: 'material' | 'target' | 'power' | 'labor' | 'heat' | 'condition' | 'parameter'
  portId?: string
  resourceId?: string
  label: string
  /** kg/cycle for material, kg for target, W or kJ for power, person-seconds for labor, kDTU for heat. */
  amount: number
  unit: string
  cause?: string
  nodeId?: string
}

export interface SurplusItem {
  portId?: string
  resourceId?: string
  label: string
  kgPerCycle: number
  kg: number
  unit: 'kg'
}

export interface PlanValues {
  /** Planned running seconds per cycle. Null when a parameter is missing. */
  seconds: number | null
  /** Minimum or fixed count of producers. */
  count: number
  /** Fraction of nameplate capacity (0..1), or null when not defined. */
  averageLoad: number | null
  fullLoadSeconds: number | null
  /** Whole batches for batch recipes (planned current-cycle batches, or theoretical capacity). */
  batches?: number | null
  averageBatchesPerCycle?: number | null
  targetDeliveredKg?: number | null
  inputs: Record<string, PortFlow>
  outputs: Record<string, PortFlow>
  energy: EnergyAccounting
  heat: HeatAccounting
  laborPersonSeconds: number
  /** True for a fixed building with no drive: nameplate preview only. */
  theoretical: boolean
}

export interface SupportValues {
  seconds: number | null
  /** Actual machine count represented by the supported output. */
  activeCount: number
  averageLoad: number | null
  batches?: number | null
  targetDeliveredKg: number | null
  inputs: Record<string, PortFlow>
  outputs: Record<string, PortFlow>
  energy: EnergyAccounting
  heat: HeatAccounting
  laborPersonSeconds: number
  /** False when the result is a theoretical preview and must not allocate inventory. */
  allocatable: boolean
  /** Amount of each input used, kg per cycle. */
  usedInputsPerCycle: Record<string, number>
  remainingInputsPerCycle: Record<string, number>
}

export interface RecipeEvaluation {
  recipeId: string
  mode: LoadMode
  /** draft: insufficient input; planned: full plan; constrained: supported < plan; preview. */
  status: 'empty' | 'pending' | 'theoretical' | 'planned' | 'constrained' | 'missing-parameter'
  plan: PlanValues
  support: SupportValues
  gaps: GapItem[]
  surplus: SurplusItem[]
  assumptions: string[]
  reasons: string[]
  /** Unrounded values stay in the result; formatting belongs to the UI. */
  precision: number
}
