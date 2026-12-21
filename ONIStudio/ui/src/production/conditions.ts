import type { ConditionDef, EnvironmentState, GapItem, RecipeDef } from './model.ts'

export type PressureState = 'running' | 'stopped'

export interface PressureThresholds {
  /** At or above this average mass/cell the device trips to overpressure. */
  stop: number
  /** It resumes only strictly below this mass/cell (hysteresis). */
  resume: number
}

export const DEFAULT_PRESSURE: PressureThresholds = { stop: 5, resume: 4.5 }

/** Advance the OilRefinery-like overpressure latch. The previous state is required for hysteresis. */
export function advancePressureState(previous: PressureState | null, pressureKgPerCell: number, thresholds: PressureThresholds = DEFAULT_PRESSURE): PressureState {
  if (previous == null) return pressureKgPerCell >= thresholds.stop ? 'stopped' : 'running'
  if (previous === 'running') return pressureKgPerCell >= thresholds.stop ? 'stopped' : 'running'
  return pressureKgPerCell < thresholds.resume ? 'running' : 'stopped'
}

/** Run a pressure sequence and return the state after each sample. Keeps prior state between 4.8 samples. */
export function runPressureSequence(samples: number[], thresholds: PressureThresholds = DEFAULT_PRESSURE): PressureState[] {
  let state: PressureState | null = null
  const states: PressureState[] = []
  for (const pressure of samples) {
    state = advancePressureState(state, pressure, thresholds)
    states.push(state)
  }
  return states
}

export type ConditionStatus = 'satisfied' | 'unknown' | 'violated'

export interface ConditionResult {
  id: string
  label: string
  status: ConditionStatus
  observed: string
  required: string
  note?: string
}

export interface ConditionEvaluation {
  results: ConditionResult[]
  blocked: boolean
  factor: number
  assumptions: string[]
  reasons: string[]
  gaps: GapItem[]
}

function condRequirement(condition: ConditionDef): string {
  if (condition.min != null && condition.max != null) return `${condition.min}–${condition.max} ${condition.unit ?? ''}`.trim()
  if (condition.min != null) return `≥ ${condition.min} ${condition.unit ?? ''}`.trim()
  if (condition.max != null) return `≤ ${condition.max} ${condition.unit ?? ''}`.trim()
  return condition.required ?? condition.note ?? '需要满足'
}

/**
 * Evaluate applicable conditions against user-provided environment values.
 * Missing values remain explicitly "unknown" (估算前提), never "verified as satisfied".
 */
export function evaluateConditions(recipe: Pick<RecipeDef, 'name' | 'conditions'>, environment: EnvironmentState | null | undefined): ConditionEvaluation {
  const results: ConditionResult[] = []
  const assumptions: string[] = []
  const reasons: string[] = []
  const gaps: GapItem[] = []
  let blocked = false
  for (const condition of recipe.conditions ?? []) {
    const required = condRequirement(condition)
    let observed = '未提供'
    let status: ConditionStatus = 'unknown'
    if (condition.kind === 'temperature') {
      const value = environment?.temperatureK
      if (value != null && Number.isFinite(value)) {
        observed = `${value} K`
        if (condition.min != null && value < condition.min) status = 'violated'
        else if (condition.max != null && value > condition.max) status = 'violated'
        else status = 'satisfied'
      }
    } else if (condition.kind === 'pressure') {
      const value = environment?.pressureKgPerCell
      if (value != null && Number.isFinite(value)) {
        observed = `${value} kg/格`
        if (condition.max != null && value >= condition.max) status = 'violated'
        else if (condition.min != null && value < condition.min) status = 'violated'
        else status = 'satisfied'
      }
    } else if (condition.kind === 'atmosphere') {
      const value = environment?.atmosphere
      if (value != null && value !== '') {
        observed = value
        status = required.includes(value) || value.includes(required) ? 'satisfied' : 'violated'
      }
    } else if (condition.kind === 'irrigation') {
      if (environment?.irrigated != null) {
        observed = environment.irrigated ? '已灌溉' : '未灌溉'
        status = environment.irrigated ? 'satisfied' : 'violated'
      }
    } else if (condition.kind === 'fertilizer') {
      if (environment?.fertilized != null) {
        observed = environment.fertilized ? '已施肥' : '未施肥'
        status = environment.fertilized ? 'satisfied' : 'violated'
      }
    } else if (condition.kind === 'light') {
      const value = environment?.lightLux
      if (value != null && Number.isFinite(value)) {
        observed = `${value} lux`
        if (condition.min != null && value < condition.min) status = 'violated'
        else if (condition.max != null && value > condition.max) status = 'violated'
        else status = 'satisfied'
      }
    } else if (condition.kind === 'space') {
      if (environment?.space != null) {
        observed = environment.space ? '太空暴露' : '有顶棚'
        status = environment.space ? 'satisfied' : 'violated'
      }
    }
    results.push({ id: condition.id, label: condition.label, status, observed, required, note: condition.note })
    if (status === 'violated') {
      blocked = true
      gaps.push({
        kind: 'condition', label: `${condition.label}不满足：当前 ${observed}，要求 ${required}`, amount: 1, unit: '项',
        cause: condition.note ?? `${condition.label}未达到适用条件，计划保留但下游可用产量按 0 计。`,
      })
      reasons.push(`${condition.label}不满足（当前 ${observed}，要求 ${required}）`)
    } else if (status === 'unknown') {
      assumptions.push(`未提供「${condition.label}」的实例参数，暂按满足估算（要求 ${required}）。`)
    }
  }
  return { results, blocked, factor: blocked ? 0 : 1, assumptions, reasons, gaps }
}

export function pressureStateLabel(state: PressureState): string {
  return state === 'running' ? '可运行' : '超压停机'
}
