import type { GapItem, LaborConstraint, NodeConstraints, RecipeDef, TimeInterval } from './model.ts'
import { evaluatePowerBudget, type PowerBudget } from './power.ts'
import { cleanZero } from './units.ts'

export function normalizeIntervals(intervals: TimeInterval[] | null | undefined, horizon: number): TimeInterval[] {
  if (!intervals?.length) return []
  return intervals
    .filter(item => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start)
    .map(item => ({ start: Math.max(0, item.start), end: Math.min(horizon, item.end) }))
    .filter(item => item.end > item.start)
    .sort((a, b) => a.start - b.start)
}

export function intersectIntervals(lists: TimeInterval[][], horizon: number): TimeInterval[] {
  let current: TimeInterval[] = [{ start: 0, end: horizon }]
  for (const list of lists) {
    const next: TimeInterval[] = []
    for (const left of current) for (const right of list) {
      const start = Math.max(left.start, right.start)
      const end = Math.min(left.end, right.end)
      if (end > start) next.push({ start, end })
    }
    current = next.sort((a, b) => a.start - b.start)
    if (!current.length) break
  }
  return mergeIntervals(current)
}

export function mergeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  const out: TimeInterval[] = []
  for (const item of [...intervals].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1)
    if (last && item.start <= last.end + 1e-12) last.end = Math.max(last.end, item.end)
    else out.push({ ...item })
  }
  return out
}

export function measureIntervals(intervals: TimeInterval[]): number {
  return cleanZero(intervals.reduce((sum, item) => sum + Math.max(0, item.end - item.start), 0))
}

export interface LaborBudget {
  evaluated: boolean
  assumed: boolean
  requiredWorkers: number
  requiredPersonSeconds: number
  availablePersonSeconds: number | null
  workers: number
  personSecondsLimit: number | null
  workerCountLimit: number | null
  intervals?: TimeInterval[]
  gaps: GapItem[]
  reasons: string[]
}

export function evaluateLaborBudget(recipe: Pick<RecipeDef, 'labor'>, plannedSeconds: number | null, constraint: LaborConstraint | null | undefined): LaborBudget {
  const requiredWorkers = recipe.labor?.workers ?? 0
  const P = plannedSeconds ?? 0
  const requiredPersonSeconds = cleanZero(requiredWorkers * P)
  const empty: LaborBudget = {
    evaluated: false, assumed: false, requiredWorkers, requiredPersonSeconds, availablePersonSeconds: null, workers: requiredWorkers,
    personSecondsLimit: null, workerCountLimit: null, gaps: [], reasons: [],
  }
  if (!requiredWorkers) return empty
  if (!constraint) return { ...empty, assumed: true }
  const explicitlySet = constraint.availablePersonSeconds !== undefined || constraint.workers !== undefined
  if (!explicitlySet) return { ...empty, assumed: true, intervals: constraint.intervals }
  const availablePersonSeconds = constraint.availablePersonSeconds == null ? null : Math.max(0, constraint.availablePersonSeconds)
  const workers = constraint.workers == null ? Infinity : Math.max(0, constraint.workers)
  const gaps: GapItem[] = []
  const reasons: string[] = []
  let personSecondsLimit: number | null = null
  let workerCountLimit: number | null = null
  if (workers + 1e-9 < requiredWorkers) {
    workerCountLimit = 0
    const missingWorkers = requiredWorkers - workers
    gaps.push({
      kind: 'labor', label: `缺少 ${missingWorkers} 名同时在岗人员`, amount: missingWorkers, unit: '人',
      cause: '该设备需要全程值守，合格人员不足时无法启动。',
    })
    reasons.push(`需要 ${requiredWorkers} 名同时值守人员，仅有 ${Number.isFinite(workers) ? workers : '∞'} 名。`)
  }
  if (availablePersonSeconds != null) {
    personSecondsLimit = requiredWorkers > 0 ? availablePersonSeconds / requiredWorkers : null
    const missing = Math.max(0, requiredPersonSeconds - availablePersonSeconds)
    if (missing > 1e-9) {
      gaps.push({
        kind: 'labor', label: `缺少 ${cleanZero(missing)} 人秒`, amount: cleanZero(missing), unit: '人秒',
        cause: `计划需 ${requiredPersonSeconds} 人秒，可用 ${availablePersonSeconds} 人秒；该设备全程需 ${requiredWorkers} 人值守。`,
      })
      reasons.push(`劳动力不足：计划需 ${requiredPersonSeconds} 人秒，可用 ${availablePersonSeconds} 人秒，缺 ${cleanZero(missing)} 人秒。`)
    }
  }
  return {
    evaluated: true, assumed: false, requiredWorkers, requiredPersonSeconds, availablePersonSeconds, workers,
    personSecondsLimit, workerCountLimit, intervals: constraint.intervals, gaps, reasons,
  }
}

export interface ScheduleResult {
  seconds: number | null
  power: PowerBudget
  labor: LaborBudget
  /** Length of the available-window intersection before budget caps. */
  windowSeconds: number
  allowedIntervals: TimeInterval[]
  limitingFactors: ('power' | 'labor' | 'window')[]
  gaps: GapItem[]
  assumptions: string[]
  reasons: string[]
}

/**
 * Intersect worker-presence and power windows, then cap by concurrent power,
 * stored-energy budget and available person-seconds. Windows need not be contiguous.
 */
export function evaluateSchedule(recipe: Pick<RecipeDef, 'powerW' | 'labor'>, plannedSeconds: number | null, constraints: NodeConstraints | null | undefined): ScheduleResult {
  const power = evaluatePowerBudget(recipe, plannedSeconds, constraints?.power)
  const labor = evaluateLaborBudget(recipe, plannedSeconds, constraints?.labor)
  const assumptions: string[] = []
  const reasons: string[] = []
  const gaps: GapItem[] = [...power.gaps, ...labor.gaps]
  if (plannedSeconds == null) {
    return { seconds: null, power, labor, windowSeconds: 0, allowedIntervals: [], limitingFactors: [], gaps, assumptions, reasons }
  }
  const P = Math.max(0, plannedSeconds)
  if (P === 0) return { seconds: 0, power, labor, windowSeconds: 0, allowedIntervals: [], limitingFactors: [], gaps, assumptions, reasons }

  const lists: TimeInterval[][] = []
  if (power.intervals?.length) lists.push(normalizeIntervals(power.intervals, P))
  if (labor.intervals?.length) lists.push(normalizeIntervals(labor.intervals, P))
  const allowedIntervals = lists.length ? intersectIntervals(lists, P) : [{ start: 0, end: P }]
  const windowSeconds = measureIntervals(allowedIntervals)

  const limits: { factor: 'power' | 'labor' | 'window'; seconds: number }[] = []
  if (power.instantaneousLimit != null) limits.push({ factor: 'power', seconds: power.instantaneousLimit })
  if (power.energyLimit != null) limits.push({ factor: 'power', seconds: power.energyLimit })
  if (labor.workerCountLimit != null) limits.push({ factor: 'labor', seconds: labor.workerCountLimit })
  if (labor.personSecondsLimit != null) limits.push({ factor: 'labor', seconds: labor.personSecondsLimit })
  limits.push({ factor: 'window', seconds: windowSeconds })
  limits.sort((a, b) => a.seconds - b.seconds)
  const second = Math.max(0, Math.min(P, limits[0].seconds))
  const limitingFactors = [...new Set(limits.filter(item => item.seconds + 1e-9 < P && item.seconds <= second + 1e-9).map(item => item.factor))]

  if (windowSeconds + 1e-9 < P && (power.intervals?.length || labor.intervals?.length)) {
    const hasPowerWindow = Boolean(power.intervals?.length)
    const hasLaborWindow = Boolean(labor.intervals?.length)
    if (hasPowerWindow && hasLaborWindow) reasons.push(`供电与人员时段没有完全重叠：计划 ${P} 秒内同时满足的时段共 ${windowSeconds} 秒。`)
    else if (hasPowerWindow) reasons.push(`供电可用时段共 ${windowSeconds} 秒，少于计划 ${P} 秒。`)
    else reasons.push(`人员在岗时段共 ${windowSeconds} 秒，少于计划 ${P} 秒。`)
  }
  if (power.assumed) assumptions.push('未指定供电约束，按额定功率全程可用估算。')
  if (labor.assumed) assumptions.push('未指定工时/人员约束，按合格人员全程在岗估算。')
  if (power.gridW === 0 && power.storageKJ > 0) assumptions.push('储能按理想电池估算：忽略充放电损耗、输送限制和充电来源。')
  if (power.gridW !== Infinity && power.storageKJ > 0 && power.gridW < power.requiredW) assumptions.push('电网与储能并行供电时按保守顺序补足缺口，不把同一份电量重复计入。')
  return {
    seconds: cleanZero(second), power, labor, windowSeconds, allowedIntervals, limitingFactors, gaps, assumptions,
    reasons: [...reasons, ...power.reasons, ...labor.reasons],
  }
}
