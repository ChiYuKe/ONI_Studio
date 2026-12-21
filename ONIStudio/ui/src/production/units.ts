import { CYCLE_SECONDS } from './model.ts'

/** All mass rates are normalized to kg per 600-second ONI cycle. */
export const MASS_RATE_UNITS = [
  { id: 'kg/周期', label: 'kg/周期', factor: 1 },
  { id: 'g/周期', label: 'g/周期', factor: 0.001 },
  { id: 'mg/周期', label: 'mg/周期', factor: 0.000001 },
  { id: 'kg/秒', label: 'kg/秒', factor: CYCLE_SECONDS },
  { id: 'g/秒', label: 'g/秒', factor: 0.6 },
  { id: 'kg/分钟', label: 'kg/分钟', factor: 10 },
  { id: 'g/分钟', label: 'g/分钟', factor: 0.01 },
] as const

export type MassRateUnit = (typeof MASS_RATE_UNITS)[number]['id']

const UNIT_FACTORS = new Map<string, number>(MASS_RATE_UNITS.map(unit => [unit.id, unit.factor]))

export function isMassRateUnit(unit: string): unit is MassRateUnit {
  return UNIT_FACTORS.has(unit)
}

/** Convert a value in the selected display unit into kg/cycle. */
export function toKgPerCycle(value: number, unit: string): number {
  const factor = UNIT_FACTORS.get(unit)
  if (factor == null) throw new Error(`不支持的质量流量单位：${unit}`)
  return value * factor
}

/** Convert kg/cycle back to a display unit without changing the stored input. */
export function fromKgPerCycle(kgPerCycle: number, unit: string): number {
  const factor = UNIT_FACTORS.get(unit)
  if (factor == null) throw new Error(`不支持的质量流量单位：${unit}`)
  return kgPerCycle / factor
}

/** Convert kg/cycle to kg/s. */
export function cycleToSeconds(kgPerCycle: number): number {
  return kgPerCycle / CYCLE_SECONDS
}

export function secondsToCycle(kgPerSecond: number): number {
  return kgPerSecond * CYCLE_SECONDS
}

export type ParsedQuantity =
  | { ok: true; value: number; kgPerCycle: number; unit: string }
  | { ok: false; error: string }

/** Validate a user-entered amount. Blank, negative, non-finite and unknown units are separate errors. */
export function parseQuantity(raw: string | number | null | undefined, unit: string): ParsedQuantity {
  if (!isMassRateUnit(unit)) return { ok: false, error: `不支持的单位：${unit}` }
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) return { ok: false, error: '请填写数量' }
  const text = typeof raw === 'string' ? raw.trim() : String(raw)
  const value = typeof raw === 'number' ? raw : Number(text)
  if (!Number.isFinite(value)) return { ok: false, error: '数量必须是有限数值' }
  if (value < 0) return { ok: false, error: '数量不能为负数' }
  if (Object.is(value, -0)) return { ok: false, error: '数量必须是有限数值' }
  return { ok: true, value, kgPerCycle: toKgPerCycle(value, unit), unit }
}

/** Convert an already normalized value into the same unit as a raw input without losing its draft. */
export function formatInUnit(kgPerCycle: number, unit: string, digits = 3): string {
  return formatNumber(fromKgPerCycle(kgPerCycle, unit), digits)
}

export type ParsedCount = { ok: true; value: number } | { ok: false; error: string }

/** Machine, plant, critter and duplicant counts must be positive integers. */
export function parsePositiveInteger(raw: string | number | null | undefined): ParsedCount {
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) return { ok: false, error: '请填写正整数数量' }
  const text = typeof raw === 'string' ? raw.trim() : String(raw)
  if (!/^[+]?\d+$/.test(text)) {
    const value = Number(text)
    if (Number.isFinite(value) && !Number.isInteger(value)) return { ok: false, error: '台数必须为正整数' }
    return { ok: false, error: '请输入正整数' }
  }
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value <= 0) return { ok: false, error: '台数必须为正整数' }
  return { ok: true, value }
}

/** Tolerance used only to avoid an extra machine from floating point noise. */
export function ceilWithTolerance(value: number, relative = 1e-9): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  const tolerance = Math.max(1, Math.abs(value)) * relative
  return Math.ceil(value - tolerance)
}

/** Remove floating-point tails while preserving the value used by all downstream calculations. */
export function cleanZero(value: number): number {
  return Math.abs(value) < 1e-12 ? 0 : value
}

export function formatNumber(value: number | null | undefined, digits = 3): string {
  if (value == null || !Number.isFinite(value)) return '—'
  const cleaned = cleanZero(value)
  if (cleaned === 0) return '0'
  const absolute = Math.abs(cleaned)
  if (absolute >= 1e12 || absolute < 1e-7) return cleaned.toExponential(3).replace(/\.?0+e/, 'e')
  const fixed = cleaned.toFixed(digits)
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed
}

/** Alias kept explicit for call sites that format raw calculated quantities. */
export function formatQuantity(value: number | null | undefined, unit: string, digits = 3): string {
  const text = formatNumber(value, digits)
  return text === '—' ? text : `${text} ${unit}`
}

export function formatKg(value: number | null | undefined, digits = 3): string {
  return formatQuantity(value, 'kg', digits)
}

export function formatKgPerCycle(value: number | null | undefined, digits = 3): string {
  return formatQuantity(value, 'kg/周期', digits)
}

export function formatSeconds(value: number | null | undefined, digits = 3): string {
  return formatQuantity(value, '秒', digits)
}

export function formatPercent(load: number | null | undefined, digits = 2): string {
  if (load == null || !Number.isFinite(load)) return '—'
  return `${formatNumber(load * 100, digits)}%`
}

export function formatEnergy(value: number | null | undefined, digits = 3): string {
  return formatQuantity(value, 'kJ', digits)
}

export function formatPower(value: number | null | undefined, digits = 3): string {
  return formatQuantity(value, 'W', digits)
}

export function formatKdtu(value: number | null | undefined, digits = 3): string {
  return formatQuantity(value, 'kDTU', digits)
}

export function formatKdtuPerSec(value: number | null | undefined, digits = 3): string {
  return formatQuantity(value, 'kDTU/s', digits)
}

export function formatPersonSeconds(value: number | null | undefined, digits = 3): string {
  return formatQuantity(value, '人秒', digits)
}

/** Convert kelvin to ONI's familiar Celsius display without feeding the result back to calculations. */
export function kelvinToCelsius(kelvin: number): number {
  return kelvin - 273.15
}

export function formatTemperature(kelvin: number | null | undefined, digits = 2): string {
  if (kelvin == null || !Number.isFinite(kelvin)) return '—'
  return `${formatNumber(kelvinToCelsius(kelvin), digits)} ℃`
}
