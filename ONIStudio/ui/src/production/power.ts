import { CYCLE_SECONDS, type EnergyAccounting, type GapItem, type PowerConstraint, type RecipeDef } from './model.ts'
import { cleanZero } from './units.ts'

/** Energy accounting for a running duration. Power is nameplate W; energy is kJ over seconds. */
export function energyFor(recipe: Pick<RecipeDef, 'powerW' | 'generatedW'>, seconds: number | null): EnergyAccounting {
  const powerW = recipe.powerW ?? 0
  const generatedW = recipe.generatedW ?? 0
  if (seconds == null) {
    return {
      consumedKJ: 0, generatedKJ: 0, netKJ: 0,
      averageConsumedW: 0, averageGeneratedW: 0,
      runningConsumedW: powerW, runningGeneratedW: generatedW,
    }
  }
  const consumedKJ = cleanZero(powerW * seconds / 1000)
  const generatedKJ = cleanZero(generatedW * seconds / 1000)
  return {
    consumedKJ,
    generatedKJ,
    netKJ: cleanZero(generatedKJ - consumedKJ),
    averageConsumedW: cleanZero(consumedKJ * 1000 / CYCLE_SECONDS),
    averageGeneratedW: cleanZero(generatedKJ * 1000 / CYCLE_SECONDS),
    runningConsumedW: powerW,
    runningGeneratedW: generatedW,
  }
}

export interface PowerBudget {
  evaluated: boolean
  /** True when no explicit constraint exists and power is assumed sufficient. */
  assumed: boolean
  requiredW: number
  gridW: number
  dischargeW: number
  storageKJ: number
  /** Concurrently deliverable power, W (may be Infinity for unlimited grid). */
  availableW: number
  /** Running seconds allowed by concurrent power, if instantaneous power fails. */
  instantaneousLimit: number | null
  /** Running seconds allowed by the stored-energy budget, null = not limited. */
  energyLimit: number | null
  /** Energy needed over the requested plan, kJ. */
  requiredKJ: number
  /** Ideal grid energy over active windows plus stored energy (upper bound when intervals exist). */
  availableKJ: number | null
  intervals?: { start: number; end: number }[]
  gaps: GapItem[]
  reasons: string[]
}

/**
 * Calculate independent power limits. Time-window intersection is performed by schedule.ts.
 * A battery contributes at most its initial energy and its discharge power limit; the same
 * kilojoule is never counted twice.
 */
export function evaluatePowerBudget(recipe: Pick<RecipeDef, 'powerW'>, plannedSeconds: number | null, constraint: PowerConstraint | null | undefined): PowerBudget {
  const requiredW = recipe.powerW ?? 0
  const empty: PowerBudget = {
    evaluated: false, assumed: false, requiredW, gridW: Infinity, dischargeW: 0, storageKJ: 0,
    availableW: Infinity, instantaneousLimit: null, energyLimit: null, requiredKJ: 0, availableKJ: null,
    gaps: [], reasons: [],
  }
  if (!requiredW) return { ...empty, evaluated: false, assumed: false }
  if (!constraint) return { ...empty, assumed: true }
  const P = plannedSeconds ?? 0
  const explicitlySet = constraint.supplyW !== undefined || constraint.storageKJ !== undefined
  if (!explicitlySet) {
    return { ...empty, evaluated: false, assumed: true, intervals: constraint.intervals, reasons: [] }
  }

  const storageKJ = Math.max(0, Number.isFinite(constraint.storageKJ ?? 0) ? constraint.storageKJ ?? 0 : 0)
  const gridW = constraint.supplyW === undefined
    ? (storageKJ > 0 ? 0 : Infinity)
    : (constraint.supplyW == null ? 0 : Math.max(0, Number.isFinite(constraint.supplyW) ? constraint.supplyW : 0))
  const rawDischarge = constraint.dischargeW == null ? (storageKJ > 0 ? Infinity : 0) : constraint.dischargeW
  const dischargeW = rawDischarge === Infinity ? Infinity : Math.max(0, Number.isFinite(rawDischarge) ? rawDischarge : 0)
  const availableW = gridW === Infinity ? Infinity : gridW + dischargeW
  const requiredKJ = cleanZero(requiredW * P / 1000)
  const gaps: GapItem[] = []
  const reasons: string[] = []
  let instantaneousLimit: number | null = null
  let energyLimit: number | null = null
  let availableKJ: number | null = null

  if (availableW + 1e-9 < requiredW) {
    instantaneousLimit = 0
    const missingW = requiredW - availableW
    gaps.push({
      kind: 'power', label: `运行功率不足：设备需 ${requiredW} W，当前同时可提供 ${Number.isFinite(availableW) ? availableW : '∞'} W`, amount: missingW, unit: 'W',
      cause: '即使全周期电量足够，缺少并发放电功率仍无法启动。',
    })
    reasons.push(`并发电功率 ${requiredW} W > 可提供 ${Number.isFinite(availableW) ? availableW : '∞'} W，无法启动；全周期理论电量不是可运行时间。`)
    if (Number.isFinite(gridW)) availableKJ = gridW * P / 1000 + storageKJ
  } else if (gridW === Infinity || gridW + 1e-9 >= requiredW) {
    availableKJ = gridW === Infinity ? null : gridW * P / 1000
  } else {
    // Grid power is below the running demand; stored energy must cover the deficit.
    const deficitW = requiredW - gridW
    if (storageKJ <= 0 || dischargeW + 1e-9 < deficitW) {
      instantaneousLimit = 0
      gaps.push({
        kind: 'power', label: `缺少 ${deficitW} W 供电功率`, amount: deficitW, unit: 'W',
        cause: '现有电源与电池放电功率之和不足以覆盖设备运行功率。',
      })
      reasons.push(`设备运行需 ${requiredW} W，电源 ${gridW} W 加允许放电 ${Number.isFinite(dischargeW) ? dischargeW : '∞'} W 仍不足。`)
      availableKJ = gridW * P / 1000 + storageKJ
    } else {
      energyLimit = storageKJ * 1000 / deficitW
      availableKJ = gridW * P / 1000 + storageKJ
      if (energyLimit + 1e-9 < P) {
        const missingKJ = Math.max(0, requiredKJ - availableKJ)
        gaps.push({
          kind: 'power', label: `储能不足：计划需 ${formatKj(requiredKJ)}，可用 ${formatKj(availableKJ)}`, amount: missingKJ, unit: 'kJ',
          cause: `储能 ${storageKJ} kJ 只能补足 ${deficitW} W 缺口运行约 ${energyLimit} 秒。`,
        })
        reasons.push(`电量/储能限制：${storageKJ} kJ 储能按 ${deficitW} W 缺口最多支持 ${energyLimit} 秒，尚缺 ${missingKJ} kJ。`)
      }
    }
  }

  if (gridW !== Infinity && gridW > requiredW + 1e-9 && storageKJ > 0) {
    reasons.push('同时存在富余供电与储能时，按先用电源、储能只补缺口的保守估算；不模拟充电损耗与充放电效率。')
  }

  return {
    evaluated: true, assumed: false, requiredW, gridW, dischargeW, storageKJ, availableW,
    instantaneousLimit, energyLimit, requiredKJ, availableKJ, intervals: constraint.intervals, gaps, reasons,
  }
}

function formatKj(value: number): string {
  return `${Number(value.toFixed(3))} kJ`
}

/** Expose a friendly power summary for detail panels and tests. */
export function describePowerBudget(budget: PowerBudget): string {
  if (!budget.evaluated) return budget.assumed ? '未给出供电条件，按供电满足估算' : '无需供电'
  if (budget.instantaneousLimit === 0) return `并发功率不足：需 ${budget.requiredW} W，可提供 ${Number.isFinite(budget.availableW) ? budget.availableW : '∞'} W`
  if (budget.energyLimit != null) return `储能/电量限制：最多约 ${budget.energyLimit} 秒`
  return '供电条件满足'
}
