import { cleanZero } from './units.ts'

export interface WaterLoopFlow {
  /** Per-cycle run time of the carbon scrubber and water purifier under the selected plan. */
  scrubberSeconds: number
  purifierSeconds: number
  /** Steady-cycle mass values in kg. */
  scrubberWaterConsumedKg: number
  scrubberPollutedWaterProducedKg: number
  purifierPollutedWaterConsumedKg: number
  purifierWaterReturnedKg: number
  filterConsumedKg: number
  wasteProducedKg: number
  scrubberPowerW: number
  purifierPowerW: number
  scrubberEnergyKJ: number
  purifierEnergyKJ: number
}

export interface WaterSteadyState {
  waterReturnedKg: number
  returnLossKg: number
  returnArrivalKg: number
  reusedKg: number
  reuseRate: number | null
  externalWaterMakeupKg: number
  netWaterConsumptionKg: number
  pollutedWaterBalanceKg: number
  filterConsumedKg: number
  wasteProducedKg: number
  totalEnergyKJ: number
  averagePowerW: number
  concurrentPowerW: number
  /** Sum of device self-heat over their planned runs (not environmental exhaust). */
  selfHeatKdtu: number
}

export function computeWaterSteadyState(flow: WaterLoopFlow, returnLossFraction = 0, heatKdtu?: { scrubber?: number; purifier?: number }): WaterSteadyState {
  const lossRatio = Math.min(0.999999, Math.max(0, Number.isFinite(returnLossFraction) ? returnLossFraction : 0))
  const returned = Math.max(0, flow.purifierWaterReturnedKg)
  const loss = cleanZero(returned * lossRatio)
  const arrival = cleanZero(returned - loss)
  const need = Math.max(0, flow.scrubberWaterConsumedKg)
  const reused = cleanZero(Math.min(need, arrival))
  const makeup = cleanZero(Math.max(0, need - arrival))
  const totalEnergyKJ = cleanZero(flow.scrubberEnergyKJ + flow.purifierEnergyKJ)
  return {
    waterReturnedKg: cleanZero(returned), returnLossKg: loss, returnArrivalKg: arrival, reusedKg: reused,
    reuseRate: need > 0 ? cleanZero(reused / need) : null, externalWaterMakeupKg: makeup,
    netWaterConsumptionKg: makeup,
    pollutedWaterBalanceKg: cleanZero(flow.scrubberPollutedWaterProducedKg - flow.purifierPollutedWaterConsumedKg),
    filterConsumedKg: cleanZero(flow.filterConsumedKg), wasteProducedKg: cleanZero(flow.wasteProducedKg),
    totalEnergyKJ, averagePowerW: cleanZero(totalEnergyKJ * 1000 / 600),
    concurrentPowerW: cleanZero(flow.scrubberPowerW + flow.purifierPowerW),
    selfHeatKdtu: cleanZero((heatKdtu?.scrubber ?? 0) + (heatKdtu?.purifier ?? 0)),
  }
}

export type StartupStatus = '无法启动' | '可启动但会停机' | '满足指定时段' | '在给定条件下可持续' | '参数不足'

export interface StartupPowerOptions {
  /** Available external constant power, W. undefined/null = 0 when power options are supplied. */
  externalPowerW?: number | null
  /** Stored energy available at t=0, kJ. */
  storedKJ?: number | null
  /** Maximum battery discharge power, W. */
  dischargeW?: number | null
  /** Optional continuous generator output that is available only after startup. */
  selfGeneratedAfterStartW?: number | null
}

export interface WaterStartupOptions {
  returnLossFraction?: number
  /** Order in which the equipment is first started. */
  schedule?: 'scrubber-first' | 'purifier-first' | 'simultaneous'
  /** Accessible starting inventory in kg by resource id (Water, DirtyWater, Sand). */
  inventoryKg?: Record<string, number>
  /** External make-up available each cycle (for example a pump). undefined = none. */
  externalMakeupPerCycleKg?: number
  /** Optional filter inventory. null/undefined = not specified, assumed satisfied with a note. */
  filterAvailableKg?: number | null
  /** Power conditions at t=0. Omit to assume external power is available. */
  power?: StartupPowerOptions | null
  /** A single cycle horizon the player wants to cover; useful for "满足指定时段". */
  targetSeconds?: number | null
  /** Device self-heat recorded per cycle, kDTU. */
  selfHeatKdtu?: { scrubber?: number; purifier?: number }
}

export interface EquipmentGate {
  equipment: string
  resourceId: string
  label: string
  amountKg: number
  availableKg: number | null
  satisfied: boolean | null
  note: string
}

export interface StartupMilestone {
  atSeconds: number
  label: string
  detail: string
}

export interface WaterStartupResult {
  status: StartupStatus
  canStart: boolean
  sustainable: boolean
  schedule: 'scrubber-first' | 'purifier-first' | 'simultaneous'
  steady: WaterSteadyState
  requiredInitialWaterKg: number
  availableWaterKg: number
  missingWaterKg: number
  requiredInitialDirtyWaterKg: number
  missingDirtyWaterKg: number
  firstCycleEndWaterKg: number | null
  firstCycleEndDirtyWaterKg: number | null
  equipmentGates: EquipmentGate[]
  earliestStopSeconds: number | null
  earliestStopReason: string
  milestones: StartupMilestone[]
  assumptions: string[]
  firstCycleSeconds: number | null
}

/**
 * Check startup inventory, equipment thresholds, return delay and energy.
 * Return water is credited only after the purifier actually runs; it is never available
 * before the first scrubber cycle. Stored energy is never counted twice.
 */
export function analyzeWaterStartup(flow: WaterLoopFlow, options: WaterStartupOptions = {}): WaterStartupResult {
  const schedule = options.schedule ?? 'scrubber-first'
  const inventory = options.inventoryKg ?? {}
  const availableWater = Math.max(0, Number.isFinite(inventory.Water ?? 0) ? inventory.Water ?? 0 : 0)
  const availableDirty = Math.max(0, Number.isFinite(inventory.DirtyWater ?? 0) ? inventory.DirtyWater ?? 0 : 0)
  const returnLoss = options.returnLossFraction ?? 0
  const steady = computeWaterSteadyState(flow, returnLoss, options.selfHeatKdtu)
  const assumptions: string[] = []
  const milestones: StartupMilestone[] = []
  const equipmentGates: EquipmentGate[] = []
  const scrubberWaterRate = flow.scrubberSeconds > 0 ? flow.scrubberWaterConsumedKg / flow.scrubberSeconds : 0

  // First-second recipe checks read from WaterPurifierConfig/ElementConverter. They are
  // equipment gates, not automatically the minimum water inventory for the whole loop.
  const purifierStartSeconds = Math.min(1, flow.purifierSeconds)
  const purifierDirtyGate = flow.purifierPollutedWaterConsumedKg * (flow.purifierSeconds > 0 ? purifierStartSeconds / flow.purifierSeconds : 0)
  const filterGate = flow.filterConsumedKg * (flow.purifierSeconds > 0 ? purifierStartSeconds / flow.purifierSeconds : 0)
  const gateDirtyAvailable = schedule === 'scrubber-first' ? availableDirty + flow.scrubberPollutedWaterProducedKg : availableDirty
  equipmentGates.push({
    equipment: '净水器', resourceId: 'DirtyWater', label: '开机首秒污染水', amountKg: cleanZero(purifierDirtyGate),
    availableKg: cleanZero(gateDirtyAvailable), satisfied: gateDirtyAvailable + 1e-9 >= purifierDirtyGate,
    note: '按 1 秒配方检查 5 kg 污染水；整条循环的最低启动水量另由排程决定，且还要核对开机动画/管道容量。',
  })
  const filterAvailable = options.filterAvailableKg ?? (inventory.Sand != null ? inventory.Sand : null)
  if (filterAvailable == null) {
    assumptions.push(`未提供过滤介质启动库存，暂按可满足 ${cleanZero(filterGate)} kg 开机与后续 ${cleanZero(flow.filterConsumedKg)} kg/周期估算。`)
    equipmentGates.push({ equipment: '净水器', resourceId: 'Sand', label: '过滤介质', amountKg: cleanZero(filterGate), availableKg: null, satisfied: null, note: '未指定库存，按可补足估算。' })
  } else {
    equipmentGates.push({
      equipment: '净水器', resourceId: 'Sand', label: '过滤介质', amountKg: cleanZero(filterGate), availableKg: cleanZero(filterAvailable),
      satisfied: filterAvailable + 1e-9 >= filterGate, note: '1 秒配方需 1 kg 过滤介质；未按整周期库存冒充开机门槛。',
    })
  }

  let requiredWater = 0
  let requiredDirty = 0
  if (schedule === 'scrubber-first') {
    requiredWater = flow.scrubberWaterConsumedKg
    requiredDirty = Math.max(0, flow.purifierPollutedWaterConsumedKg - flow.scrubberPollutedWaterProducedKg)
  } else if (schedule === 'purifier-first') {
    requiredDirty = flow.purifierPollutedWaterConsumedKg
    requiredWater = Math.max(0, flow.scrubberWaterConsumedKg - flow.purifierWaterReturnedKg * (1 - Math.max(0, returnLoss)))
  } else {
    // Simultaneous start: wait one equipment start check, not a whole cycle, and never
    // present the lower bound as the proven minimum while animation/pipe delays are missing.
    requiredWater = Math.max(purifierDirtyGate, scrubberWaterRate * 1)
    requiredDirty = purifierDirtyGate
    assumptions.push('同时启动按理想无延迟估算：开机门槛（首秒）作为下界；缺少开机动画、管道输送延迟与缓冲容量，未声称这是精确最低启动量。')
  }
  const missingWater = cleanZero(Math.max(0, requiredWater - availableWater))
  const missingDirty = cleanZero(Math.max(0, requiredDirty - availableDirty))
  let canStart = missingWater <= 1e-9 && missingDirty <= 1e-9
  const gateFailed = equipmentGates.some(gate => gate.satisfied === false)
  if (gateFailed) canStart = false
  let earliestStopSeconds: number | null = null
  let earliestStopReason = ''
  let firstCycleEndWater: number | null = null
  let firstCycleEndDirty: number | null = null
  const firstCycleSeconds = schedule === 'simultaneous' ? Math.max(flow.scrubberSeconds, flow.purifierSeconds) : flow.scrubberSeconds + flow.purifierSeconds

  // Power feasibility and earliest energy exhaustion.
  let storedKJ = options.power?.storedKJ ?? 0
  let powerFailed = false
  const powerEvents: { name: string; start: number; duration: number; powerW: number }[] = schedule === 'scrubber-first'
    ? [
        { name: '碳素脱离器', start: 0, duration: flow.scrubberSeconds, powerW: flow.scrubberPowerW },
        { name: '净水器', start: flow.scrubberSeconds, duration: flow.purifierSeconds, powerW: flow.purifierPowerW },
      ]
    : schedule === 'purifier-first'
      ? [
          { name: '净水器', start: 0, duration: flow.purifierSeconds, powerW: flow.purifierPowerW },
          { name: '碳素脱离器', start: flow.purifierSeconds, duration: flow.scrubberSeconds, powerW: flow.scrubberPowerW },
        ]
      : [{ name: '两台设备同时运行', start: 0, duration: Math.max(flow.scrubberSeconds, flow.purifierSeconds), powerW: flow.scrubberPowerW + flow.purifierPowerW }]

  if (!options.power) {
    assumptions.push('未指定供电与储能条件，按外部供电可启动并持续满足额定功率估算。')
    milestones.push({ atSeconds: 0, label: '启动供电', detail: '未提供功率约束，按外部供电满足估算。' })
  } else {
    const externalW = Math.max(0, options.power.externalPowerW ?? 0)
    const dischargeW = options.power.dischargeW == null ? Infinity : Math.max(0, options.power.dischargeW)
    for (const event of powerEvents) {
      if (event.duration <= 0 || event.powerW <= 0) continue
      const deficitW = event.powerW - externalW
      if (deficitW <= 1e-9) {
        milestones.push({ atSeconds: event.start, label: `${event.name}供电`, detail: `外部电源可提供 ${event.powerW} W，满足并发运行功率。` })
        continue
      }
      if (dischargeW + 1e-9 < deficitW) {
        powerFailed = true
        canStart = false
        earliestStopSeconds = event.start
        earliestStopReason = `${event.name}启动时并发电功率不足：需 ${event.powerW} W，外部 ${externalW} W，储能最多放电 ${Number.isFinite(dischargeW) ? dischargeW : '∞'} W。`
        milestones.push({ atSeconds: event.start, label: `${event.name}功率不足`, detail: earliestStopReason })
        break
      }
      const needKJ = deficitW * event.duration / 1000
      if (storedKJ + 1e-9 < needKJ) {
        powerFailed = true
        canStart = false
        const runnable = deficitW > 0 ? storedKJ * 1000 / deficitW : 0
        earliestStopSeconds = cleanZero(event.start + runnable)
        earliestStopReason = `储能不足：${event.name}启动需补 ${cleanZero(needKJ)} kJ，仅余 ${cleanZero(storedKJ)} kJ，约运行 ${cleanZero(runnable)} 秒后停机。`
        milestones.push({ atSeconds: earliestStopSeconds, label: `${event.name}储能耗尽停机`, detail: earliestStopReason })
        break
      }
      storedKJ = cleanZero(storedKJ - needKJ)
      milestones.push({ atSeconds: event.start, label: `${event.name}使用储能`, detail: `用 ${cleanZero(needKJ)} kJ 补足 ${deficitW} W 功率缺口，完成后余 ${storedKJ} kJ。` })
    }
  }

  if (!canStart && !powerFailed) {
    if (availableWater <= 0 && requiredWater > 0) {
      earliestStopSeconds = 0
      earliestStopReason = `缺少启动水：原排程需先提供 ${cleanZero(requiredWater)} kg 水，当前为 0。`
    } else if (missingWater > 1e-9) {
      const runnable = scrubberWaterRate > 0 ? Math.min(flow.scrubberSeconds, availableWater / scrubberWaterRate) : 0
      earliestStopSeconds = cleanZero(runnable)
      earliestStopReason = `启动水仅 ${cleanZero(availableWater)} kg，按原排程尚缺 ${missingWater} kg；脱离器运行约 ${cleanZero(runnable)} 秒后停机。`
    } else if (missingDirty > 1e-9) {
      earliestStopSeconds = schedule === 'scrubber-first' ? flow.scrubberSeconds : 0
      earliestStopReason = `启动污染水尚缺 ${missingDirty} kg，${schedule === 'scrubber-first' ? '脱离器运行结束准备启动净水器时停机' : '净水器无法启动'}。`
    } else {
      earliestStopSeconds = 0
      earliestStopReason = equipmentGates.find(gate => gate.satisfied === false)?.note ?? '启动设备门槛未满足。'
    }
    milestones.push({ atSeconds: earliestStopSeconds ?? 0, label: '无法按原排程启动', detail: earliestStopReason })
  }

  let sustainable = false
  if (canStart && !powerFailed) {
    const returnedAfterLoss = flow.purifierWaterReturnedKg * (1 - Math.min(0.999999, Math.max(0, returnLoss)))
    firstCycleEndWater = cleanZero(availableWater - flow.scrubberWaterConsumedKg + returnedAfterLoss)
    firstCycleEndDirty = cleanZero(availableDirty + flow.scrubberPollutedWaterProducedKg - flow.purifierPollutedWaterConsumedKg)
    const makeup = Math.max(0, options.externalMakeupPerCycleKg ?? 0)
    const neededNextWater = requiredWater
    const nextStartWater = firstCycleEndWater + makeup
    const nextStartDirty = firstCycleEndDirty + flow.scrubberPollutedWaterProducedKg
    sustainable = nextStartWater + 1e-9 >= neededNextWater && nextStartDirty + 1e-9 >= flow.purifierPollutedWaterConsumedKg
      && (equipmentGates.every(gate => gate.satisfied !== false))
    milestones.push({ atSeconds: 0, label: '脱离器启动', detail: `消耗启动水并产出污染水；运行 ${cleanZero(flow.scrubberSeconds)} 秒。` })
    milestones.push({ atSeconds: flow.scrubberSeconds, label: '净水器启动', detail: `接收污染水，运行 ${cleanZero(flow.purifierSeconds)} 秒；回水在此时段结束后到账。` })
    if (!sustainable) {
      const shortfallForPlan = cleanZero(Math.max(0, neededNextWater - nextStartWater))
      earliestStopSeconds = cleanZero(firstCycleSeconds + Math.max(0, firstCycleEndWater + makeup))
      earliestStopReason = `首周期结束水库存 ${firstCycleEndWater} kg，回水损失 ${steady.returnLossKg} kg/周期，无足够补给（稳定运行需补 ${shortfallForPlan} kg/周期）；下一周期无法按原排程满时运行。`
      milestones.push({ atSeconds: firstCycleSeconds, label: '首周期结束', detail: `水库存 ${firstCycleEndWater} kg；回用 ${steady.reusedKg} kg，回用率 ${steady.reuseRate == null ? '不适用' : `${cleanZero(steady.reuseRate * 100)}%`}。` })
      milestones.push({ atSeconds: earliestStopSeconds, label: '最早停机', detail: earliestStopReason })
    } else {
      milestones.push({ atSeconds: firstCycleSeconds, label: '首周期结束', detail: `水库存恢复到 ${firstCycleEndWater} kg；后续周期在给定条件下可重复。` })
    }
  }

  let status: StartupStatus
  if (!canStart || powerFailed) {
    status = '无法启动'
  } else if (options.targetSeconds != null && options.targetSeconds + 1e-9 < (earliestStopSeconds ?? Infinity)) {
    status = '满足指定时段'
  } else if (!sustainable) {
    status = '可启动但会停机'
  } else {
    status = '在给定条件下可持续'
  }

  return {
    status, canStart, sustainable, schedule, steady,
    requiredInitialWaterKg: cleanZero(requiredWater), availableWaterKg: cleanZero(availableWater), missingWaterKg: missingWater,
    requiredInitialDirtyWaterKg: cleanZero(requiredDirty), missingDirtyWaterKg: missingDirty,
    firstCycleEndWaterKg: firstCycleEndWater, firstCycleEndDirtyWaterKg: firstCycleEndDirty,
    equipmentGates, earliestStopSeconds, earliestStopReason, milestones, assumptions, firstCycleSeconds,
  }
}

export interface SelfPoweredLoopInput {
  /** Net electrical energy per full cycle, kJ (generation minus consumption). */
  netEnergyKJPerCycle: number
  /** Initial stored/buffer energy, kJ. */
  initialStoredKJ: number
  /** External constant power available at t=0, W. */
  externalPowerW: number
  /** Fuel consumed by the power generator per cycle, kg. */
  generatorFuelKgPerCycle: number
  /** Fuel produced inside the loop per cycle, kg. */
  loopFuelProducedKgPerCycle: number
  /** Initial access to generator fuel, kg. */
  initialFuelKg: number
  /** Time before first internal fuel arrives, seconds. null = not reachable without startup. */
  firstFuelArrivalSeconds: number | null
  /** Electrical demand needed to produce the first fuel, W. */
  fuelProductionPowerW: number
}

export interface SelfPoweredLoopResult {
  canStart: boolean
  sustainable: boolean
  reason: string
  netEnergyKJPerCycle: number
  startupEnergyKJ: number
  firstFuelArrivalSeconds: number | null
}

/**
 * A positive steady net energy does not by itself produce the first unit of fuel.
 * Check initial fuel and startup electricity before crediting loop generation.
 */
export function analyzeSelfPoweredLoop(input: SelfPoweredLoopInput): SelfPoweredLoopResult {
  const net = cleanZero(input.netEnergyKJPerCycle)
  if (input.initialFuelKg + 1e-9 >= Math.min(input.generatorFuelKgPerCycle, input.loopFuelProducedKgPerCycle || input.generatorFuelKgPerCycle)) {
    return { canStart: true, sustainable: net >= -1e-9, reason: '有足够初始燃料，可先启动产气/发电设备。', netEnergyKJPerCycle: net, startupEnergyKJ: 0, firstFuelArrivalSeconds: input.firstFuelArrivalSeconds }
  }
  if (input.firstFuelArrivalSeconds == null) {
    return { canStart: false, sustainable: false, reason: '周期净电量为正，但缺少初始燃料，且没有可从外部启动的产气路径。', netEnergyKJPerCycle: net, startupEnergyKJ: Infinity, firstFuelArrivalSeconds: null }
  }
  const startupEnergyKJ = cleanZero(input.fuelProductionPowerW * input.firstFuelArrivalSeconds / 1000)
  const available = cleanZero(input.initialStoredKJ + input.externalPowerW * input.firstFuelArrivalSeconds / 1000)
  if (available + 1e-9 < startupEnergyKJ) {
    return {
      canStart: false, sustainable: false,
      reason: `周期净电量为 ${net} kJ，但缺少初始燃料；首批产气需 ${startupEnergyKJ} kJ 启动电能，可用仅 ${available} kJ。请提供初始燃料或启动电源。`,
      netEnergyKJPerCycle: net, startupEnergyKJ, firstFuelArrivalSeconds: input.firstFuelArrivalSeconds,
    }
  }
  return {
    canStart: true, sustainable: net >= -1e-9,
    reason: `初始燃料不足，但启动电源/储能可覆盖 ${startupEnergyKJ} kJ 直至首批燃料到达；此后按周期净值 ${net} kJ 判断。`,
    netEnergyKJPerCycle: net, startupEnergyKJ, firstFuelArrivalSeconds: input.firstFuelArrivalSeconds,
  }
}
