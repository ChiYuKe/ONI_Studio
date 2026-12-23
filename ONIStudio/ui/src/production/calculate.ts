import {
  CYCLE_SECONDS,
  type EnergyAccounting,
  type GapItem,
  type HeatAccounting,
  type LoadMode,
  type PlanValues,
  type PortDef,
  type PortFlow,
  type RecipeDef,
  type RecipeEvaluation,
  type ResourceDef,
  type SupportValues,
  type SurplusItem,
} from './model.ts'
import { ceilWithTolerance, cleanZero, formatNumber } from './units.ts'
import { energyFor } from './power.ts'
import { evaluateSchedule, type ScheduleResult } from './schedule.ts'
import { evaluateConditions } from './conditions.ts'
import { heatForRecipe } from './thermal.ts'
import { productionCatalog } from './catalog.ts'

export interface TargetRequest {
  portId?: string
  resourceId?: string
  amountKgPerCycle: number
}

export interface SupplyRequest {
  portId?: string
  resourceId?: string
  amountKgPerCycle: number
}

/** Everything the pure calculator needs for one producer instance. */
export interface RecipeDrive {
  mode?: LoadMode
  fixedCount?: number | null
  target?: TargetRequest | null
  supply?: SupplyRequest | null
  /** External/upstream known availability by input port id. undefined/null = not specified. */
  feeds?: Record<string, number | null | undefined>
  averageRate?: number | null
  constraints?: import('./model.ts').NodeConstraints | null
}

type ResourceLookup = (id: string) => ResourceDef

function zeroEnergy(): EnergyAccounting {
  return { consumedKJ: 0, generatedKJ: 0, netKJ: 0, averageConsumedW: 0, averageGeneratedW: 0, runningConsumedW: 0, runningGeneratedW: 0 }
}

function zeroHeat(): HeatAccounting {
  return { exhaustKdtu: 0, selfHeatKdtu: 0, transferKdtu: 0, transferRateKdtuPerSec: 0, transferDirection: null }
}

function emptyPlan(theoretical = false): PlanValues {
  return {
    seconds: 0, count: 0, averageLoad: 0, fullLoadSeconds: 0, inputs: {}, outputs: {},
    energy: zeroEnergy(), heat: zeroHeat(), laborPersonSeconds: 0, theoretical, targetDeliveredKg: null,
  }
}

function emptySupport(): SupportValues {
  return {
    seconds: 0, activeCount: 0, averageLoad: 0, targetDeliveredKg: null, inputs: {}, outputs: {},
    energy: zeroEnergy(), heat: zeroHeat(), laborPersonSeconds: 0, allocatable: false,
    usedInputsPerCycle: {}, remainingInputsPerCycle: {},
  }
}

function makeResult(recipe: RecipeDef, mode: LoadMode, status: RecipeEvaluation['status'], patch: Partial<RecipeEvaluation> = {}): RecipeEvaluation {
  return {
    recipeId: recipe.id, mode, status, plan: emptyPlan(), support: emptySupport(), gaps: [], surplus: [],
    assumptions: [], reasons: [], precision: 10, ...patch,
  }
}

function normalizeMode(recipe: RecipeDef, requested: LoadMode | undefined): LoadMode {
  if (recipe.runBehavior === 'continuous' || recipe.runBehavior === 'natural' || recipe.runBehavior === 'cyclic') return recipe.defaultMode ?? 'natural'
  if (recipe.runBehavior === 'instant') return 'onDemand'
  if (recipe.defaultMode === 'natural') return 'natural'
  return requested === 'fullLoad' ? 'fullLoad' : 'onDemand'
}

function resolvePort(ports: PortDef[], request: TargetRequest | SupplyRequest | null | undefined, role: string): PortDef | null {
  if (!request) return null
  if (request.portId) {
    const exact = ports.find(port => port.id === request.portId)
    if (exact) return exact
  }
  if (request.resourceId) {
    const byResource = ports.find(port => port.resourceId === request.resourceId)
    if (byResource) return byResource
  }
  void role
  return null
}

function flow(port: PortDef, kg: number, supportedKg: number): PortFlow {
  return {
    portId: port.id, resourceId: port.resourceId, kg: cleanZero(kg), supportedKg: cleanZero(supportedKg),
    perCycle: cleanZero(kg), supportedPerCycle: cleanZero(supportedKg), allocatedKg: 0,
    remainderKg: cleanZero(supportedKg),
  }
}

function buildRateFlows(recipe: RecipeDef, planSeconds: number, supportSeconds: number): {
  planInputs: Record<string, PortFlow>; planOutputs: Record<string, PortFlow>
  supportInputs: Record<string, PortFlow>; supportOutputs: Record<string, PortFlow>
} {
  const planInputs: Record<string, PortFlow> = {}
  const planOutputs: Record<string, PortFlow> = {}
  const supportInputs: Record<string, PortFlow> = {}
  const supportOutputs: Record<string, PortFlow> = {}
  for (const port of recipe.inputs) {
    const rate = port.rate ?? 0
    planInputs[port.id] = flow(port, rate * planSeconds, 0)
    supportInputs[port.id] = flow(port, 0, rate * supportSeconds)
  }
  for (const port of recipe.outputs) {
    const rate = port.rate ?? 0
    planOutputs[port.id] = flow(port, rate * planSeconds, 0)
    supportOutputs[port.id] = flow(port, 0, rate * supportSeconds)
  }
  return { planInputs, planOutputs, supportInputs, supportOutputs }
}

function computeSurplus(recipe: RecipeDef, resource: ResourceLookup, targetPort: PortDef | null, targetAmount: number | null,
  supportOutputs: Record<string, PortFlow>, planOutputs: Record<string, PortFlow>, usePlan: boolean): SurplusItem[] {
  const result: SurplusItem[] = []
  for (const port of recipe.outputs) {
    const flowValue = usePlan ? planOutputs[port.id] : supportOutputs[port.id]
    const actual = flowValue ? flowValue.supportedKg || flowValue.kg : 0
    if (port.id === targetPort?.id && targetAmount != null) {
      const extra = cleanZero(actual - targetAmount)
      if (extra > 1e-9) result.push({ portId: port.id, resourceId: port.resourceId, label: `${resource(port.resourceId).name}富余`, kgPerCycle: extra, kg: extra, unit: 'kg' })
    } else if (actual > 1e-9) {
      result.push({ portId: port.id, resourceId: port.resourceId, label: `${resource(port.resourceId).name}（未分配产出）`, kgPerCycle: actual, kg: actual, unit: 'kg' })
    }
  }
  return result
}

function scheduleEnergy(recipe: Pick<RecipeDef, 'powerW' | 'generatedW'>, seconds: number | null): EnergyAccounting {
  return energyFor(recipe, seconds)
}

function scheduleHeat(recipe: RecipeDef, seconds: number | null, resource: ResourceLookup): HeatAccounting {
  const { exhaustKdtu, selfHeatKdtu, transferKdtu, transferRateKdtuPerSec, transferDirection } = heatForRecipe(recipe, seconds, resource)
  return { exhaustKdtu, selfHeatKdtu, transferKdtu, transferRateKdtuPerSec, transferDirection }
}

function collectFeeds(recipe: RecipeDef, drive: RecipeDrive): Record<string, number> {
  const known: Record<string, number> = {}
  const merge = (portId: string, value: number | null | undefined) => {
    if (value == null || !Number.isFinite(value)) return
    const clean = Math.max(0, value)
    known[portId] = portId in known ? Math.min(known[portId], clean) : clean
  }
  for (const [portId, value] of Object.entries(drive.feeds ?? {})) merge(portId, value)
  if (drive.supply) {
    const supplyPort = resolvePort(recipe.inputs, drive.supply, 'input')
    if (supplyPort) merge(supplyPort.id, drive.supply.amountKgPerCycle)
  }
  return known
}

function laborFor(recipe: RecipeDef, seconds: number): number {
  if (!recipe.labor) return 0
  return cleanZero(recipe.labor.workers * seconds)
}

function constraintsOrNull(drive: RecipeDrive) {
  return drive.constraints ?? null
}

function applySharedDetail(recipe: RecipeDef, result: RecipeEvaluation, drive: RecipeDrive, resource: ResourceLookup, planSeconds: number | null,
  schedule: ScheduleResult | null) {
  result.assumptions.push(...evaluateConditions(recipe, drive.constraints?.environment).assumptions)
  const thermal = heatForRecipe(recipe, planSeconds, resource)
  result.assumptions.push(...thermal.assumptions)
  result.reasons.push(...thermal.reasons)
  if (schedule) {
    result.assumptions.push(...schedule.assumptions)
    result.reasons.push(...schedule.reasons)
    result.gaps.push(...schedule.gaps)
  }
}

// ---------- continuous controllable producers --------------------------------

function evaluateControllable(recipe: RecipeDef, drive: RecipeDrive, resource: ResourceLookup): RecipeEvaluation {
  const mode = normalizeMode(recipe, drive.mode)
  const targetPort = drive.target ? resolvePort(recipe.outputs, drive.target, 'output') : null
  const supplyPort = drive.supply ? resolvePort(recipe.inputs, drive.supply, 'input') : null
  if (drive.target && !targetPort) return makeResult(recipe, mode, 'pending', { reasons: ['未找到目标产物端口，请重新选择产物。'] })
  if (drive.supply && !supplyPort) return makeResult(recipe, mode, 'pending', { reasons: ['未找到原料输入端口，请重新选择原料。'] })
  const targetAmount = drive.target?.amountKgPerCycle ?? null
  if (targetAmount != null && (!Number.isFinite(targetAmount) || targetAmount < 0)) return makeResult(recipe, mode, 'pending', { reasons: ['目标数量必须是非负有限数值。'] })
  if (drive.supply && (!Number.isFinite(drive.supply.amountKgPerCycle) || drive.supply.amountKgPerCycle < 0)) return makeResult(recipe, mode, 'pending', { reasons: ['原料供应量必须是非负有限数值。'] })

  const fixed = drive.fixedCount != null && Number.isFinite(drive.fixedCount) && drive.fixedCount > 0 ? Math.floor(drive.fixedCount) : null
  let N = 0
  let planSeconds: number | null = null
  let theoretical = false
  let driver: 'target' | 'supply' | 'capacity' | null = null
  let targetRate = 0
  let supplyRate = 0

  if (targetPort) {
    targetRate = targetPort.rate ?? 0
    if (!(targetRate > 0)) return makeResult(recipe, mode, 'pending', { reasons: ['目标端口额定速率无效，无法反推。'] })
    const requiredSeconds = (targetAmount ?? 0) / targetRate
    driver = 'target'
    if (fixed != null) {
      N = fixed
      planSeconds = mode === 'fullLoad' ? N * CYCLE_SECONDS : Math.min(requiredSeconds, N * CYCLE_SECONDS)
    } else {
      N = Math.max(1, ceilWithTolerance(requiredSeconds / CYCLE_SECONDS))
      planSeconds = mode === 'fullLoad' ? N * CYCLE_SECONDS : requiredSeconds
    }
  } else if (supplyPort) {
    supplyRate = supplyPort.rate ?? 0
    if (!(supplyRate > 0)) return makeResult(recipe, mode, 'pending', { reasons: ['原料消耗速率无效，无法正推。'] })
    const available = drive.supply?.amountKgPerCycle ?? 0
    const possibleSeconds = available / supplyRate
    driver = 'supply'
    if (fixed != null) {
      N = fixed
      planSeconds = mode === 'fullLoad' ? N * CYCLE_SECONDS : Math.min(possibleSeconds, N * CYCLE_SECONDS)
    } else {
      N = Math.max(1, ceilWithTolerance(possibleSeconds / CYCLE_SECONDS))
      planSeconds = mode === 'fullLoad' ? N * CYCLE_SECONDS : possibleSeconds
    }
  } else if (fixed != null) {
    N = fixed
    planSeconds = N * CYCLE_SECONDS
    theoretical = true
    driver = 'capacity'
  } else {
    return makeResult(recipe, mode, 'pending', { assumptions: [], reasons: ['请填写生产目标、可用原料或固定台数，再按画布上的驱动计算。'] })
  }

  planSeconds = Math.max(0, planSeconds ?? 0)
  const knownFeeds = collectFeeds(recipe, drive)
  let capSeconds = planSeconds
  for (const port of recipe.inputs) {
    const feed = knownFeeds[port.id]
    const rate = port.rate ?? 0
    if (feed != null && rate > 0) capSeconds = Math.min(capSeconds, feed / rate)
  }
  capSeconds = Math.max(0, capSeconds)

  const conditions = evaluateConditions(recipe, drive.constraints?.environment)
  const schedule = theoretical ? null : evaluateSchedule(recipe, planSeconds, constraintsOrNull(drive))
  let supportSeconds = theoretical ? 0 : Math.min(capSeconds, schedule?.seconds ?? planSeconds)
  if (conditions.blocked) supportSeconds = 0
  if (mode === 'fullLoad' && !theoretical) supportSeconds = Math.min(N * CYCLE_SECONDS, supportSeconds)

  const flows = buildRateFlows(recipe, planSeconds, supportSeconds)
  const planEnergy = energyFor(recipe, planSeconds)
  const supportEnergy = energyFor(recipe, theoretical ? 0 : supportSeconds)
  const planHeatFull = heatForRecipe(recipe, planSeconds, resource)
  const supportHeat = heatForRecipe(recipe, theoretical ? 0 : supportSeconds, resource)
  const planHeat: HeatAccounting = {
    exhaustKdtu: planHeatFull.exhaustKdtu, selfHeatKdtu: planHeatFull.selfHeatKdtu,
    transferKdtu: planHeatFull.transferKdtu, transferRateKdtuPerSec: planHeatFull.transferRateKdtuPerSec,
    transferDirection: planHeatFull.transferDirection,
  }
  const supportHeatOut: HeatAccounting = {
    exhaustKdtu: supportHeat.exhaustKdtu, selfHeatKdtu: supportHeat.selfHeatKdtu,
    transferKdtu: supportHeat.transferKdtu, transferRateKdtuPerSec: supportHeat.transferRateKdtuPerSec,
    transferDirection: supportHeat.transferDirection,
  }
  const targetDeliveredPlan = targetPort && !theoretical ? Math.min(flows.planOutputs[targetPort.id].kg, targetAmount ?? 0) : null
  const plan: PlanValues = {
    seconds: planSeconds, count: N, averageLoad: N > 0 ? cleanZero(planSeconds / (N * CYCLE_SECONDS)) : null,
    fullLoadSeconds: N * CYCLE_SECONDS, inputs: flows.planInputs, outputs: flows.planOutputs,
    energy: planEnergy, heat: planHeat, laborPersonSeconds: laborFor(recipe, planSeconds),
    theoretical, targetDeliveredKg: targetDeliveredPlan,
  }
  const supportTargetKg = targetPort && !theoretical ? flows.supportOutputs[targetPort.id].supportedKg : 0
  const targetDeliveredSupport = targetPort && !theoretical ? Math.min(supportTargetKg, targetAmount ?? 0) : null
  const support: SupportValues = {
    seconds: theoretical ? null : supportSeconds, activeCount: theoretical ? 0 : N,
    averageLoad: theoretical ? null : (N > 0 ? cleanZero(supportSeconds / (N * CYCLE_SECONDS)) : null),
    targetDeliveredKg: targetDeliveredSupport, inputs: flows.supportInputs, outputs: flows.supportOutputs,
    energy: supportEnergy, heat: supportHeatOut, laborPersonSeconds: theoretical ? 0 : laborFor(recipe, supportSeconds),
    allocatable: !theoretical, usedInputsPerCycle: {}, remainingInputsPerCycle: {},
  }
  for (const port of recipe.inputs) {
    const supported = flows.supportInputs[port.id].supportedKg
    support.usedInputsPerCycle[port.id] = supported
    const feed = knownFeeds[port.id]
    support.remainingInputsPerCycle[port.id] = feed != null ? Math.max(0, cleanZero(feed - supported)) : 0
  }

  const result = makeResult(recipe, mode, theoretical ? 'theoretical' : 'planned', { plan, support })
  applySharedDetail(recipe, result, drive, resource, planSeconds, schedule)
  result.assumptions.push(...conditions.assumptions)
  result.reasons.push(...conditions.reasons)
  result.gaps.push(...conditions.gaps)
  if (recipe.category === 'cooling') {
    result.assumptions.push('假定介质流动、出口温度与设备过热条件满足；缺少设备侧散热条件时保留热量去向提示。')
  }
  if (theoretical) {
    result.reasons.push('仅填写建筑台数：当前为满负荷理论预览，不占用库存，也不向下游分配；指定目标或原料后转为实际负荷。')
    result.surplus = computeSurplus(recipe, resource, targetPort, targetAmount, flows.supportOutputs, flows.planOutputs, true)
    return result
  }

  for (const port of recipe.inputs) {
    const need = flows.planInputs[port.id].kg
    const feed = knownFeeds[port.id]
    if (feed != null) {
      const shortage = cleanZero(need - feed)
      if (shortage > 1e-9) result.gaps.push({
        kind: 'material', portId: port.id, resourceId: port.resourceId,
        label: `缺少 ${formatNumber(shortage)} kg/周期 ${resource(port.resourceId).name}`,
        amount: shortage, unit: 'kg/周期', cause: `计划消耗 ${formatNumber(need)} kg，当前可用 ${formatNumber(feed)} kg。`,
      })
    } else {
      result.assumptions.push(`未指定「${resource(port.resourceId).name}」的供应量，按可按需补给 ${formatNumber(need)} kg/周期估算（待提供）。`)
    }
  }
  if (targetPort && targetAmount != null && targetDeliveredSupport != null) {
    const missing = cleanZero(targetAmount - targetDeliveredSupport)
    if (missing > 1e-9) result.gaps.push({
      kind: 'target', portId: targetPort.id, resourceId: targetPort.resourceId,
      label: `目标${resource(targetPort.resourceId).name}尚缺 ${formatNumber(missing)} kg/周期`,
      amount: missing, unit: 'kg/周期', cause: supportSeconds < planSeconds ? '受供给、功率、工时或运行条件限制，可支持运行时间不足。' : '设备能力不足以达到目标。',
    })
  }
  result.surplus = computeSurplus(recipe, resource, targetPort, targetAmount, flows.supportOutputs, flows.planOutputs, false)
  const hasGap = result.gaps.some(gap => gap.kind !== 'power' || gap.amount > 1e-9)
  if (supportSeconds + 1e-9 < planSeconds || (targetPort && targetDeliveredSupport != null && targetDeliveredSupport + 1e-9 < (targetAmount ?? 0)) || hasGap) {
    result.status = 'constrained'
  }
  return result
}

// ---------- whole-unit continuous (duplicants / continuous entities) ----------

function evaluateWholeUnit(recipe: RecipeDef, drive: RecipeDrive, resource: ResourceLookup): RecipeEvaluation {
  if (recipe.category === 'geyser' || recipe.category === 'natural') return evaluateGeyser(recipe, drive, resource)
  const targetPort = drive.target ? resolvePort(recipe.outputs, drive.target, 'output') : null
  const supplyPort = drive.supply ? resolvePort(recipe.inputs, drive.supply, 'input') : null
  if (drive.target && !targetPort) return makeResult(recipe, 'natural', 'pending', { reasons: ['未找到目标产物端口。'] })
  if (drive.supply && !supplyPort) return makeResult(recipe, 'natural', 'pending', { reasons: ['未找到原料输入端口。'] })
  const fixed = drive.fixedCount != null && drive.fixedCount > 0 ? Math.floor(drive.fixedCount) : null
  let N = 0
  let theoretical = false
  let driver: 'target' | 'supply' | 'capacity' | null = null
  if (targetPort) {
    const rate = targetPort.rate ?? 0
    if (!(rate > 0)) return makeResult(recipe, 'natural', 'pending', { reasons: ['目标端口额定速率无效。'] })
    const T = (drive.target?.amountKgPerCycle ?? 0) / rate
    N = fixed ?? Math.max(1, ceilWithTolerance(T / CYCLE_SECONDS))
    driver = 'target'
  } else if (supplyPort) {
    const rate = supplyPort.rate ?? 0
    if (!(rate > 0)) return makeResult(recipe, 'natural', 'pending', { reasons: ['原料消耗速率无效。'] })
    const T = (drive.supply?.amountKgPerCycle ?? 0) / rate
    N = fixed ?? Math.max(1, ceilWithTolerance(T / CYCLE_SECONDS))
    driver = 'supply'
  } else if (fixed != null) {
    N = fixed
    theoretical = true
    driver = 'capacity'
  } else {
    return makeResult(recipe, 'natural', 'pending', { reasons: ['请填写目标或可用原料。'] })
  }
  void driver
  const planSeconds = N * CYCLE_SECONDS
  const knownFeeds = collectFeeds(recipe, drive)
  let capSeconds = planSeconds
  for (const port of recipe.inputs) {
    const feed = knownFeeds[port.id]
    const rate = port.rate ?? 0
    if (feed != null && rate > 0) capSeconds = Math.min(capSeconds, feed / rate)
  }
  const conditions = evaluateConditions(recipe, drive.constraints?.environment)
  const schedule = theoretical ? null : evaluateSchedule(recipe, planSeconds, constraintsOrNull(drive))
  let supportSeconds = theoretical ? 0 : Math.min(capSeconds, schedule?.seconds ?? planSeconds)
  if (conditions.blocked) supportSeconds = 0
  const flows = buildRateFlows(recipe, planSeconds, supportSeconds)
  const plan: PlanValues = {
    seconds: planSeconds, count: N, averageLoad: 1, fullLoadSeconds: planSeconds,
    inputs: flows.planInputs, outputs: flows.planOutputs, energy: energyFor(recipe, planSeconds), heat: scheduleHeat(recipe, planSeconds, resource),
    laborPersonSeconds: laborFor(recipe, planSeconds), theoretical, targetDeliveredKg: targetPort && !theoretical ? Math.min(flows.planOutputs[targetPort.id].kg, drive.target?.amountKgPerCycle ?? 0) : null,
  }
  const targetAmount = drive.target?.amountKgPerCycle ?? 0
  const supportDelivered = targetPort && !theoretical ? Math.min(flows.supportOutputs[targetPort.id].supportedKg, targetAmount) : null
  const support: SupportValues = {
    seconds: theoretical ? null : supportSeconds, activeCount: theoretical ? 0 : N,
    averageLoad: theoretical ? null : (N > 0 ? cleanZero(supportSeconds / (N * CYCLE_SECONDS)) : null),
    targetDeliveredKg: supportDelivered, inputs: flows.supportInputs, outputs: flows.supportOutputs,
    energy: energyFor(recipe, theoretical ? 0 : supportSeconds), heat: scheduleHeat(recipe, theoretical ? 0 : supportSeconds, resource),
    laborPersonSeconds: theoretical ? 0 : laborFor(recipe, supportSeconds), allocatable: !theoretical,
    usedInputsPerCycle: {}, remainingInputsPerCycle: {},
  }
  for (const port of recipe.inputs) {
    support.usedInputsPerCycle[port.id] = flows.supportInputs[port.id].supportedKg
    const feed = knownFeeds[port.id]
    support.remainingInputsPerCycle[port.id] = feed != null ? Math.max(0, cleanZero(feed - flows.supportInputs[port.id].supportedKg)) : 0
  }
  const result = makeResult(recipe, normalizeMode(recipe, drive.mode), theoretical ? 'theoretical' : 'planned', { plan, support })
  applySharedDetail(recipe, result, drive, resource, planSeconds, schedule)
  result.assumptions.push(...conditions.assumptions)
  result.reasons.push(...conditions.reasons)
  result.gaps.push(...conditions.gaps)
  if (theoretical) {
    result.reasons.push('整单位基础产能预览，不分配实际流量。')
    result.surplus = computeSurplus(recipe, resource, targetPort, targetAmount, flows.supportOutputs, flows.planOutputs, true)
    return result
  }
  for (const port of recipe.inputs) {
    const need = flows.planInputs[port.id].kg
    const feed = knownFeeds[port.id]
    if (feed != null) {
      const shortage = cleanZero(need - feed)
      if (shortage > 1e-9) result.gaps.push({
        kind: 'material', portId: port.id, resourceId: port.resourceId,
        label: `缺少 ${formatNumber(shortage)} kg/周期 ${resource(port.resourceId).name}`, amount: shortage, unit: 'kg/周期',
      })
    } else {
      result.assumptions.push(`未指定「${resource(port.resourceId).name}」的供应量，按可按需补给 ${formatNumber(need)} kg/周期估算（待提供）。`)
    }
  }
  if (targetPort && supportDelivered != null) {
    const missing = cleanZero(targetAmount - supportDelivered)
    if (missing > 1e-9) result.gaps.push({ kind: 'target', portId: targetPort.id, resourceId: targetPort.resourceId, label: `目标${resource(targetPort.resourceId).name}尚缺 ${formatNumber(missing)} kg/周期`, amount: missing, unit: 'kg/周期' })
  }
  result.surplus = computeSurplus(recipe, resource, targetPort, targetAmount, flows.supportOutputs, flows.planOutputs, false)
  if (supportSeconds + 1e-9 < planSeconds || result.gaps.some(gap => gap.kind === 'material' || gap.kind === 'target' || gap.kind === 'condition')) result.status = 'constrained'
  return result
}

// ---------- geysers -----------------------------------------------------------

function evaluateGeyser(recipe: RecipeDef, drive: RecipeDrive, resource: ResourceLookup): RecipeEvaluation {
  const mode: LoadMode = 'natural'
  const explicit = drive.averageRate
  const averageRate = explicit === undefined ? (recipe.defaultAverageRate ?? null) : explicit
  if (averageRate == null || !Number.isFinite(averageRate) || averageRate < 0) {
    return makeResult(recipe, mode, 'missing-parameter', {
      assumptions: [], reasons: ['缺少该间歇泉实例的长期平均速率（kg/s）。'],
      gaps: [{ kind: 'parameter', label: '请填写间歇泉平均速率（kg/s）', amount: 0, unit: 'kg/s', cause: '长期平均值包含活跃和休眠时间，不能由喷发量直接推定。' }],
    })
  }
  if (averageRate === 0) {
    const result = makeResult(recipe, mode, 'planned')
    result.reasons.push('该喷口长期平均速率为 0，不分配任何产物。')
    result.plan = emptyPlan(false)
    result.support = { ...emptySupport(), allocatable: true }
    return result
  }
  const targetPort = drive.target ? resolvePort(recipe.outputs, drive.target, 'output') : null
  const targetAmount = drive.target?.amountKgPerCycle ?? null
  const outputsPlan: Record<string, PortFlow> = {}
  const outputsSupport: Record<string, PortFlow> = {}
  for (const port of recipe.outputs) {
    outputsPlan[port.id] = flow(port, averageRate * CYCLE_SECONDS, 0)
    outputsSupport[port.id] = flow(port, 0, averageRate * CYCLE_SECONDS)
  }
  const availablePerCycle = averageRate * CYCLE_SECONDS
  const delivered = targetPort && targetAmount != null ? Math.min(availablePerCycle, targetAmount) : null
  const zeroEnergyValue = energyFor(recipe, CYCLE_SECONDS)
  const plan: PlanValues = {
    seconds: CYCLE_SECONDS, count: 1, averageLoad: null, fullLoadSeconds: null, inputs: {}, outputs: outputsPlan,
    energy: zeroEnergyValue, heat: zeroHeat(), laborPersonSeconds: 0, theoretical: false, targetDeliveredKg: delivered,
  }
  const support: SupportValues = {
    seconds: CYCLE_SECONDS, activeCount: 1, averageLoad: null, targetDeliveredKg: delivered, inputs: {}, outputs: outputsSupport,
    energy: zeroEnergyValue, heat: zeroHeat(), laborPersonSeconds: 0, allocatable: true, usedInputsPerCycle: {}, remainingInputsPerCycle: {},
  }
  const result = makeResult(recipe, mode, 'planned', { plan, support })
  if (explicit === undefined || explicit == null) {
    result.assumptions.push(`尚未填写实例平均速率，暂用示例值 ${averageRate} kg/s（${formatNumber(availablePerCycle)} kg/周期）估算；请按实际喷口改写。`)
  }
  result.assumptions.push('长期平均产量 = 平均速率 × 600 秒；已包含活跃和休眠时间，不再重复折减。')
  result.assumptions.push('平均值只描述长期总量，不保证休眠期间有连续供给。')
  if (targetPort && targetAmount != null && delivered != null && delivered + 1e-9 < targetAmount) {
    const missing = cleanZero(targetAmount - delivered)
    result.gaps.push({ kind: 'target', portId: targetPort.id, resourceId: targetPort.resourceId, label: `目标${resource(targetPort.resourceId).name}尚缺 ${formatNumber(missing)} kg/周期`, amount: missing, unit: 'kg/周期', cause: '现有长期平均速率不足。' })
    result.status = 'constrained'
  }
  result.surplus = computeSurplus(recipe, resource, targetPort, targetAmount, outputsSupport, outputsPlan, false)
  return result
}

// ---------- parameterized husbandry sources ---------------------------------

function evaluateParameterizedSource(recipe: RecipeDef, drive: RecipeDrive, resource: ResourceLookup): RecipeEvaluation {
  const mode: LoadMode = 'natural'
  const isAnimal = recipe.category === 'critter'
  const parameterLabel = isAnimal ? '养殖平均获取速率' : '材料平均供应速率'
  if (recipe.outputs.length === 0) {
    const result = makeResult(recipe, mode, 'planned')
    result.plan = emptyPlan(false)
    result.support = { ...emptySupport(), allocatable: true }
    result.assumptions.push('该动物主要提供光照、装饰或环境效果，没有可计量的固定物质产出。')
    return result
  }
  const explicit = drive.averageRate
  const averageRate = explicit === undefined ? (recipe.defaultAverageRate ?? null) : explicit
  if (averageRate == null || !Number.isFinite(averageRate) || averageRate < 0) {
    return makeResult(recipe, mode, 'missing-parameter', {
      assumptions: [], reasons: [`请填写该${isAnimal ? '动物' : '材料'}的${parameterLabel}（kg/s）。`],
      gaps: [{ kind: 'parameter', label: `待填：${parameterLabel}（kg/s）`, amount: 0, unit: 'kg/s', cause: isAnimal ? '繁殖、饲喂、剪毛与收集周期未在目录中强行模拟，请按实际长期平均获取量填写。' : '请按外部供应、库存均摊或采集量填写实际长期平均供应量。' }],
    })
  }
  if (averageRate === 0) {
    const result = makeResult(recipe, mode, 'planned')
    result.reasons.push('该养殖来源的平均获取速率为 0，不分配任何产物。')
    result.plan = emptyPlan(false)
    result.support = { ...emptySupport(), allocatable: true }
    return result
  }
  const targetPort = drive.target ? resolvePort(recipe.outputs, drive.target, 'output') : null
  const targetAmount = drive.target?.amountKgPerCycle ?? null
  const outputsPlan: Record<string, PortFlow> = {}
  const outputsSupport: Record<string, PortFlow> = {}
  for (const port of recipe.outputs) {
    outputsPlan[port.id] = flow(port, averageRate * CYCLE_SECONDS, 0)
    outputsSupport[port.id] = flow(port, 0, averageRate * CYCLE_SECONDS)
  }
  const availablePerCycle = averageRate * CYCLE_SECONDS
  const delivered = targetPort && targetAmount != null ? Math.min(availablePerCycle, targetAmount) : null
  const zeroEnergyValue = energyFor(recipe, CYCLE_SECONDS)
  const plan: PlanValues = {
    seconds: CYCLE_SECONDS, count: 1, averageLoad: null, fullLoadSeconds: null, inputs: {}, outputs: outputsPlan,
    energy: zeroEnergyValue, heat: zeroHeat(), laborPersonSeconds: 0, theoretical: false, targetDeliveredKg: delivered,
  }
  const support: SupportValues = {
    seconds: CYCLE_SECONDS, activeCount: 1, averageLoad: null, targetDeliveredKg: delivered, inputs: {}, outputs: outputsSupport,
    energy: zeroEnergyValue, heat: zeroHeat(), laborPersonSeconds: 0, allocatable: true, usedInputsPerCycle: {}, remainingInputsPerCycle: {},
  }
  const result = makeResult(recipe, mode, 'planned', { plan, support })
  result.assumptions.push(isAnimal ? '长期平均产量 = 养殖平均获取速率 × 600 秒；按实际养殖规模与收集周期填写，不重复折减繁殖或幼体成长。' : '长期平均产量 = 材料平均供应速率 × 600 秒；材料来源不绑定具体生产设备或配方。')
  if (targetPort && targetAmount != null && delivered != null && delivered + 1e-9 < targetAmount) {
    const missing = cleanZero(targetAmount - delivered)
    result.gaps.push({ kind: 'target', portId: targetPort.id, resourceId: targetPort.resourceId, label: `目标${resource(targetPort.resourceId).name}尚缺 ${formatNumber(missing)} kg/周期`, amount: missing, unit: 'kg/周期', cause: isAnimal ? '现有养殖平均获取速率不足。' : '现有材料平均供应速率不足。' })
    result.status = 'constrained'
  }
  result.surplus = computeSurplus(recipe, resource, targetPort, targetAmount, outputsSupport, outputsPlan, false)
  return result
}

// ---------- batch recipes ----------------------------------------------------

function evaluateBatch(recipe: RecipeDef, drive: RecipeDrive, resource: ResourceLookup): RecipeEvaluation {
  const mode = normalizeMode(recipe, drive.mode)
  const workSeconds = recipe.batch?.workSeconds ?? recipe.workSeconds ?? null
  if (!workSeconds || workSeconds <= 0) return makeResult(recipe, mode, 'missing-parameter', { reasons: ['未配置有效批次工时，无法计算批量规则。'] })
  const targetPort = drive.target ? resolvePort(recipe.outputs, drive.target, 'output') : null
  const supplyPort = drive.supply ? resolvePort(recipe.inputs, drive.supply, 'input') : null
  if (drive.target && !targetPort) return makeResult(recipe, mode, 'pending', { reasons: ['未找到目标产物端口。'] })
  if (drive.supply && !supplyPort) return makeResult(recipe, mode, 'pending', { reasons: ['未找到原料输入端口。'] })
  if (targetPort && !((targetPort.amount ?? 0) > 0)) return makeResult(recipe, mode, 'pending', { reasons: ['目标每批产量无效。'] })
  if (supplyPort && !((supplyPort.amount ?? 0) > 0)) return makeResult(recipe, mode, 'pending', { reasons: ['原料每批投入无效。'] })
  const fixed = drive.fixedCount != null && drive.fixedCount > 0 ? Math.floor(drive.fixedCount) : null
  const batchesPerMachine = Math.floor(CYCLE_SECONDS / workSeconds + 1e-9)
  const targetAmount = drive.target?.amountKgPerCycle ?? null
  let N = 0
  let theoretical = false
  let batches = 0
  let averageBatchesPerCycle: number | null = null

  if (targetPort && targetAmount != null) {
    const perBatch = targetPort.amount ?? 0
    averageBatchesPerCycle = targetAmount / perBatch
    const requiredBatches = ceilWithTolerance(averageBatchesPerCycle)
    if (fixed != null) {
      N = fixed
      const capacity = N * batchesPerMachine
      batches = mode === 'fullLoad' ? capacity : Math.min(requiredBatches, capacity)
    } else {
      N = Math.max(1, Math.ceil(requiredBatches / batchesPerMachine))
      const capacity = N * batchesPerMachine
      batches = mode === 'fullLoad' ? capacity : requiredBatches
    }
  } else if (supplyPort) {
    const perBatch = supplyPort.amount ?? 0
    const complete = Math.floor((drive.supply?.amountKgPerCycle ?? 0) / perBatch + 1e-9)
    averageBatchesPerCycle = (drive.supply?.amountKgPerCycle ?? 0) / perBatch
    if (fixed != null) {
      N = fixed
      const capacity = N * batchesPerMachine
      batches = mode === 'fullLoad' ? capacity : Math.min(complete, capacity)
    } else {
      N = Math.max(1, Math.ceil(complete / batchesPerMachine))
      const capacity = N * batchesPerMachine
      batches = mode === 'fullLoad' ? capacity : Math.min(complete, capacity)
    }
  } else if (fixed != null) {
    N = fixed
    batches = N * batchesPerMachine
    theoretical = true
  } else {
    return makeResult(recipe, mode, 'pending', { reasons: ['请填写目标或可用原料以计算批次数。'] })
  }
  const planSeconds = batches * workSeconds
  const capacityBatches = N * batchesPerMachine
  const fullLoadSeconds = N * CYCLE_SECONDS
  const knownFeeds = collectFeeds(recipe, drive)
  let supportedBatches = batches
  for (const port of recipe.inputs) {
    const feed = knownFeeds[port.id]
    const perBatch = port.amount ?? 0
    if (feed != null && perBatch > 0) supportedBatches = Math.min(supportedBatches, Math.floor(feed / perBatch + 1e-9))
  }
  const schedule = theoretical ? null : evaluateSchedule(recipe, planSeconds, constraintsOrNull(drive))
  let supportedSeconds = Math.min(supportedBatches * workSeconds, schedule?.seconds ?? planSeconds)
  const conditions = evaluateConditions(recipe, drive.constraints?.environment)
  if (conditions.blocked) supportedSeconds = 0
  supportedBatches = Math.floor(supportedSeconds / workSeconds + 1e-9)
  supportedSeconds = supportedBatches * workSeconds

  const planInputs: Record<string, PortFlow> = {}
  const planOutputs: Record<string, PortFlow> = {}
  const supportInputs: Record<string, PortFlow> = {}
  const supportOutputs: Record<string, PortFlow> = {}
  for (const port of recipe.inputs) {
    const amount = port.amount ?? 0
    planInputs[port.id] = flow(port, batches * amount, 0)
    supportInputs[port.id] = flow(port, 0, supportedBatches * amount)
  }
  for (const port of recipe.outputs) {
    const amount = port.amount ?? 0
    planOutputs[port.id] = flow(port, batches * amount, 0)
    supportOutputs[port.id] = flow(port, 0, supportedBatches * amount)
  }
  const planDelivered = targetPort && !theoretical ? Math.min(planOutputs[targetPort.id].kg, targetAmount ?? 0) : null
  const supportDelivered = targetPort && !theoretical ? Math.min(supportOutputs[targetPort.id].supportedKg, targetAmount ?? 0) : null
  const plan: PlanValues = {
    seconds: planSeconds, count: N, averageLoad: N > 0 ? cleanZero(planSeconds / (N * CYCLE_SECONDS)) : null,
    fullLoadSeconds, batches, averageBatchesPerCycle, inputs: planInputs, outputs: planOutputs,
    energy: energyFor(recipe, planSeconds), heat: scheduleHeat(recipe, planSeconds, resource),
    laborPersonSeconds: laborFor(recipe, planSeconds), theoretical, targetDeliveredKg: planDelivered,
  }
  const support: SupportValues = {
    seconds: theoretical ? null : supportedSeconds, activeCount: theoretical ? 0 : N,
    averageLoad: theoretical ? null : (N > 0 ? cleanZero(supportedSeconds / (N * CYCLE_SECONDS)) : null),
    batches: theoretical ? null : supportedBatches, targetDeliveredKg: supportDelivered,
    inputs: supportInputs, outputs: supportOutputs, energy: energyFor(recipe, theoretical ? 0 : supportedSeconds),
    heat: scheduleHeat(recipe, theoretical ? 0 : supportedSeconds, resource), laborPersonSeconds: theoretical ? 0 : laborFor(recipe, supportedSeconds),
    allocatable: !theoretical, usedInputsPerCycle: {}, remainingInputsPerCycle: {},
  }
  for (const port of recipe.inputs) {
    const used = supportInputs[port.id].supportedKg
    support.usedInputsPerCycle[port.id] = used
    const feed = knownFeeds[port.id]
    support.remainingInputsPerCycle[port.id] = feed != null ? Math.max(0, cleanZero(feed - used)) : 0
  }
  const result = makeResult(recipe, mode, theoretical ? 'theoretical' : 'planned', { plan, support })
  applySharedDetail(recipe, result, drive, resource, planSeconds, schedule)
  result.assumptions.push(...conditions.assumptions)
  result.reasons.push(...conditions.reasons)
  result.gaps.push(...conditions.gaps)
  if (theoretical) {
    result.reasons.push(`仅填建筑台数：${N} 台 × 每周期最多 ${batchesPerMachine} 批 = ${batches} 批满负荷理论值，不占用库存、不向下游分配。`)
    result.surplus = computeSurplus(recipe, resource, targetPort, targetAmount, supportOutputs, planOutputs, true)
    return result
  }
  for (const port of recipe.inputs) {
    const need = planInputs[port.id].kg
    const feed = knownFeeds[port.id]
    if (feed != null) {
      const shortage = cleanZero(need - feed)
      if (shortage > 1e-9) result.gaps.push({
        kind: 'material', portId: port.id, resourceId: port.resourceId,
        label: `缺少 ${formatNumber(shortage)} kg/周期 ${resource(port.resourceId).name}`, amount: shortage, unit: 'kg/周期',
        cause: `计划 ${batches} 批需 ${formatNumber(need)} kg，可用 ${formatNumber(feed)} kg；只能完成 ${supportedBatches} 个整批。`,
      })
    } else {
      result.assumptions.push(`未指定「${resource(port.resourceId).name}」的供应量，按可按需补给 ${formatNumber(need)} kg/周期估算（待提供）。`)
    }
  }
  if (targetPort && targetAmount != null && supportDelivered != null) {
    const missing = cleanZero(targetAmount - supportDelivered)
    if (missing > 1e-9) result.gaps.push({
      kind: 'target', portId: targetPort.id, resourceId: targetPort.resourceId,
      label: `目标${resource(targetPort.resourceId).name}尚缺 ${formatNumber(missing)} kg/周期`, amount: missing, unit: 'kg/周期',
      cause: `当期整批交付只能完成 ${supportedBatches}/${batches} 批；未完工的批次不计入当期可用产物。`,
    })
  }
  result.surplus = computeSurplus(recipe, resource, targetPort, targetAmount, supportOutputs, planOutputs, false)
  if (supportedSeconds + 1e-9 < planSeconds || result.gaps.some(gap => gap.kind !== 'power' || gap.amount > 1e-9)) result.status = 'constrained'
  result.assumptions.push('批量配方同时列出当期整批交付与长期平均批次；目标需求按整批向上取整，已有原料只能完成整批向下取整。跨周期未完工批次不计入本期产量。')
  return result
}

// ---------- element phase changes --------------------------------------------

function evaluateTransition(recipe: RecipeDef, drive: RecipeDrive, resource: ResourceLookup): RecipeEvaluation {
  const mode: LoadMode = 'onDemand'
  const inputPort = recipe.inputs[0]
  const targetPort = drive.target ? resolvePort(recipe.outputs, drive.target, 'output') : null
  const supplyPort = drive.supply ? resolvePort(recipe.inputs, drive.supply, 'input') : null
  if (drive.target && !targetPort) return makeResult(recipe, mode, 'pending', { reasons: ['相变产物端口不存在。'] })
  const unitInput = inputPort.amount ?? 1
  let inputPerCycle: number | null = null
  let theoretical = false
  const targetAmount = drive.target?.amountKgPerCycle ?? null
  if (targetPort && targetAmount != null) {
    const perUnit = targetPort.amount ?? 0
    if (!(perUnit > 0)) return makeResult(recipe, mode, 'pending', { reasons: ['相变目标产物比例无效。'] })
    inputPerCycle = targetAmount / perUnit * unitInput
  } else if (drive.supply && supplyPort) {
    inputPerCycle = drive.supply.amountKgPerCycle
  } else if (drive.feeds) {
    const known = Object.values(drive.feeds).find(value => value != null && Number.isFinite(value))
    if (known != null) inputPerCycle = known as number
  }
  if (inputPerCycle == null || !Number.isFinite(inputPerCycle) || inputPerCycle < 0) {
    return makeResult(recipe, mode, 'missing-parameter', {
      reasons: ['仅给定相变温度阈值，没有固定吞吐量。请指定输入流量或目标数量，或选择热源/冷源方案。'],
      gaps: [{ kind: 'parameter', label: '待填：相变原料流量或目标产物数量', amount: 0, unit: 'kg/周期', cause: '元素相变规则只给出温度阈值与产物比例，不虚构每秒吞吐量。' }],
    })
  }
  const units = inputPerCycle / unitInput
  const knownFeeds = collectFeeds(recipe, drive)
  const conditions = evaluateConditions(recipe, drive.constraints?.environment)
  const targetPortForPlan = targetPort
  const planInputs: Record<string, PortFlow> = { [inputPort.id]: flow(inputPort, inputPerCycle, 0) }
  const planOutputs: Record<string, PortFlow> = {}
  const supportInputs: Record<string, PortFlow> = { [inputPort.id]: flow(inputPort, 0, inputPerCycle) }
  const supportOutputs: Record<string, PortFlow> = {}
  for (const port of recipe.outputs) {
    const out = units * (port.amount ?? 1)
    planOutputs[port.id] = flow(port, out, 0)
    supportOutputs[port.id] = flow(port, 0, out)
  }
  let supportedInput = inputPerCycle
  const feed = knownFeeds[inputPort.id]
  if (feed != null) supportedInput = Math.min(supportedInput, feed)
  if (conditions.blocked) supportedInput = 0
  const ratio = inputPerCycle > 0 ? supportedInput / inputPerCycle : 0
  for (const port of recipe.outputs) {
    const supportPort = supportOutputs[port.id]
    supportPort.supportedKg = cleanZero(supportPort.supportedKg * ratio)
    supportPort.supportedPerCycle = supportPort.supportedKg
    supportPort.remainderKg = supportPort.supportedKg
  }
  const supportInputPort = supportInputs[inputPort.id]
  supportInputPort.supportedKg = cleanZero(supportedInput)
  supportInputPort.supportedPerCycle = supportInputPort.supportedKg
  supportInputPort.remainderKg = 0
  const delivered = targetPort ? Math.min(supportOutputs[targetPort.id].supportedKg, targetAmount ?? 0) : null
  const plan: PlanValues = {
    seconds: CYCLE_SECONDS, count: 1, averageLoad: null, fullLoadSeconds: null, inputs: planInputs, outputs: planOutputs,
    energy: energyFor(recipe, CYCLE_SECONDS), heat: scheduleHeat(recipe, CYCLE_SECONDS, resource),
    laborPersonSeconds: 0, theoretical, targetDeliveredKg: targetPortForPlan ? Math.min(planOutputs[targetPortForPlan.id].kg, targetAmount ?? 0) : null,
  }
  const support: SupportValues = {
    seconds: CYCLE_SECONDS, activeCount: 1, averageLoad: null, targetDeliveredKg: delivered, inputs: supportInputs, outputs: supportOutputs,
    energy: energyFor(recipe, CYCLE_SECONDS), heat: scheduleHeat(recipe, CYCLE_SECONDS, resource), laborPersonSeconds: 0, allocatable: true,
    usedInputsPerCycle: { [inputPort.id]: cleanZero(supportedInput) },
    remainingInputsPerCycle: { [inputPort.id]: feed != null ? Math.max(0, cleanZero(feed - supportedInput)) : 0 },
  }
  const result = makeResult(recipe, mode, 'planned', { plan, support })
  result.assumptions.push(...conditions.assumptions)
  result.reasons.push(...conditions.reasons)
  result.gaps.push(...conditions.gaps)
  result.assumptions.push('相变按物态/温度阈值与质量比例计算；未指定热源、冷源、热流或换热速率时，热工条件待补，不把理论可转化量当作已核实产量。')
  if (recipe.conditions?.some(condition => condition.kind === 'temperature')) {
    result.assumptions.push('温度条件未给出时按达到相变阈值估算；若实际温度未达到阈值，输出按受阻计。')
  }
  if (feed != null) {
    const shortage = cleanZero(inputPerCycle - feed)
    if (shortage > 1e-9) result.gaps.push({
      kind: 'material', portId: inputPort.id, resourceId: inputPort.resourceId,
      label: `缺少 ${formatNumber(shortage)} kg/周期 ${resource(inputPort.resourceId).name}`, amount: shortage, unit: 'kg/周期',
      cause: `相变计划需 ${formatNumber(inputPerCycle)} kg，当前可用 ${formatNumber(feed)} kg。`,
    })
  }
  if (targetPort && targetAmount != null && delivered != null) {
    const missing = cleanZero(targetAmount - delivered)
    if (missing > 1e-9) result.gaps.push({ kind: 'target', portId: targetPort.id, resourceId: targetPort.resourceId, label: `目标${resource(targetPort.resourceId).name}尚缺 ${formatNumber(missing)} kg/周期`, amount: missing, unit: 'kg/周期' })
  }
  result.surplus = computeSurplus(recipe, resource, targetPort, targetAmount, supportOutputs, planOutputs, false)
  if (result.gaps.some(gap => gap.kind === 'material' || gap.kind === 'target' || gap.kind === 'condition')) result.status = 'constrained'
  return result
}

/**
 * Evaluate one recipe instance from normalized inputs. No rounding is performed before
 * downstream use; formatting is the UI's job.
 */
export function evaluateRecipe(recipe: RecipeDef, drive: RecipeDrive = {}, resourceLookup?: ResourceLookup): RecipeEvaluation {
  const resource: ResourceLookup = resourceLookup ?? (id => productionCatalog.resource(id))
  if (recipe.category === 'geyser' || recipe.category === 'natural') return evaluateGeyser(recipe, drive, resource)
  if ((recipe.category === 'critter' && recipe.runBehavior === 'natural') || recipe.category === 'material') return evaluateParameterizedSource(recipe, drive, resource)
  if (recipe.category === 'transition') return evaluateTransition(recipe, drive, resource)
  if (recipe.category === 'batch') return evaluateBatch(recipe, drive, resource)
  if (recipe.runBehavior === 'continuous' || recipe.runBehavior === 'natural' || recipe.runBehavior === 'cyclic') return evaluateWholeUnit(recipe, drive, resource)
  return evaluateControllable(recipe, drive, resource)
}

/** Convenience wrapper for the three entry examples, using a closed cycle time base. */
export function evaluateByDemand(recipe: RecipeDef, outputPortId: string, amountKgPerCycle: number, mode: LoadMode = 'onDemand', resourceLookup?: ResourceLookup): RecipeEvaluation {
  return evaluateRecipe(recipe, { target: { portId: outputPortId, amountKgPerCycle }, mode }, resourceLookup)
}

export function evaluateByMaterial(recipe: RecipeDef, inputPortId: string, amountKgPerCycle: number, mode: LoadMode = 'onDemand', resourceLookup?: ResourceLookup): RecipeEvaluation {
  return evaluateRecipe(recipe, { supply: { portId: inputPortId, amountKgPerCycle }, mode }, resourceLookup)
}

export function evaluateByBuilding(recipe: RecipeDef, count: number, options: Partial<RecipeDrive> = {}, resourceLookup?: ResourceLookup): RecipeEvaluation {
  return evaluateRecipe(recipe, { ...options, fixedCount: count }, resourceLookup)
}

export { energyFor, formatNumber }
