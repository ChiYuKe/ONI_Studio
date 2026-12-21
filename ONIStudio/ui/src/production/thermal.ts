import type { HeatAccounting, RecipeDef, ResourceDef } from './model.ts'
import { cleanZero } from './units.ts'

/** Sensible heat in kDTU (same numeric unit used by ONI's kDTU accounting). */
export function sensibleHeatKdtu(massKg: number, specificHeatKdtuPerKgK: number, deltaK: number): number {
  return cleanZero(massKg * specificHeatKdtuPerKgK * deltaK)
}

/** Heat-transfer rate in kDTU/s for a steady mass flow. */
export function heatTransferRateKdtuPerSec(massFlowKgPerSec: number, specificHeatKdtuPerKgK: number, deltaK: number): number {
  return cleanZero(massFlowKgPerSec * specificHeatKdtuPerKgK * Math.abs(deltaK))
}

export function massForHeatKj(heatKdtu: number, specificHeatKdtuPerKgK: number, deltaK: number): number | null {
  if (!Number.isFinite(heatKdtu) || !Number.isFinite(specificHeatKdtuPerKgK) || specificHeatKdtuPerKgK <= 0 || Math.abs(deltaK) < 1e-12) return null
  return heatKdtu / (specificHeatKdtuPerKgK * Math.abs(deltaK))
}

export interface ThermalSummary extends HeatAccounting {
  /** False when no heat-rejection path was specified for a cooling device. */
  destinationResolved: boolean
  assumptions: string[]
  reasons: string[]
}

/**
 * Account exhaust/self heat and explicit medium heat transfer separately.
 * A cooling device removes heat from one side and adds the same amount to the device side;
 * it never disappears just because no radiator was selected.
 */
export function heatForRecipe(
  recipe: Pick<RecipeDef, 'exhaustKdtu' | 'selfHeatKdtu' | 'thermalTransfer' | 'inputs' | 'category'>,
  seconds: number | null,
  resource: (id: string) => ResourceDef,
): ThermalSummary {
  const duration = seconds ?? 0
  const exhaustKdtu = cleanZero((recipe.exhaustKdtu ?? 0) * duration)
  const selfHeatKdtu = cleanZero((recipe.selfHeatKdtu ?? 0) * duration)
  let transferRate = 0
  let transferKdtu = 0
  let direction: 'cooling' | 'heating' | null = null
  const assumptions: string[] = []
  const reasons: string[] = []
  if (recipe.thermalTransfer) {
    const { direction: transferDirection, deltaK, mediumPortId } = recipe.thermalTransfer
    const port = recipe.inputs.find(item => item.id === mediumPortId) ?? recipe.inputs[0]
    const medium = port ? resource(port.resourceId) : null
    direction = transferDirection
    if (port?.rate != null && medium?.specificHeat != null) {
      transferRate = heatTransferRateKdtuPerSec(port.rate, medium.specificHeat, deltaK)
      transferKdtu = cleanZero(transferRate * duration)
      assumptions.push(`潜热/相变未计入：按 ${medium.name} 比热 ${medium.specificHeat} kDTU/(kg·K)、温差 ${Math.abs(deltaK)} K 的显热计算。`)
    } else {
      assumptions.push('缺少介质流量、比热或温差，热转移量待补参数。')
      reasons.push('热转移条件不足，不能给出已核实的换热量。')
    }
  }
  const destinationResolved = !recipe.thermalTransfer || recipe.thermalTransfer.direction === 'heating'
  if (recipe.thermalTransfer?.direction === 'cooling') {
    reasons.push(`冷却侧减少 ${transferKdtu} kDTU（${transferRate} kDTU/s）；同量热量转移至设备侧，需另选散热或转移热量的方案。`)
  }
  return {
    exhaustKdtu, selfHeatKdtu, transferKdtu, transferRateKdtuPerSec: transferRate,
    transferDirection: direction, destinationResolved, assumptions, reasons,
  }
}
