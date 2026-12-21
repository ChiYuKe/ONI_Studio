import type { GapItem, RecipeEvaluation, SupportValues } from './model.ts'
import { cleanZero } from './units.ts'

/** Actual kg available at an output port. Theoretical previews allocate nothing. */
export function supportedOutputKg(evaluation: RecipeEvaluation, portId: string): number {
  if (!evaluation.support.allocatable) return 0
  return cleanZero(evaluation.support.outputs[portId]?.supportedKg ?? 0)
}

export function plannedOutputKg(evaluation: RecipeEvaluation, portId: string): number {
  return cleanZero(evaluation.plan.outputs[portId]?.kg ?? 0)
}

export function supportedInputKg(evaluation: RecipeEvaluation, portId: string): number {
  if (!evaluation.support.allocatable) return 0
  return cleanZero(evaluation.support.inputs[portId]?.supportedKg ?? 0)
}

export interface WeightedRequest {
  key: string
  weight?: number
}

export interface WeightedAllocation {
  allocations: Record<string, number>
  allocated: number
  remainder: number
}

/** Split a finite quantity once. Zero/negative weights get nothing; unallocated mass stays remainder. */
export function allocateWeighted(availableKg: number, requests: WeightedRequest[]): WeightedAllocation {
  const available = Math.max(0, Number.isFinite(availableKg) ? availableKg : 0)
  const positive = requests.map(item => ({ key: item.key, weight: Math.max(0, item.weight ?? 1) })).filter(item => item.weight > 0)
  const totalWeight = positive.reduce((sum, item) => sum + item.weight, 0)
  const allocations: Record<string, number> = {}
  let allocated = 0
  if (totalWeight <= 0 || available <= 0) {
    for (const item of requests) allocations[item.key] = 0
    return { allocations, allocated: 0, remainder: available }
  }
  for (const item of positive) {
    const share = cleanZero(available * item.weight / totalWeight)
    allocations[item.key] = share
    allocated += share
  }
  for (const item of requests) if (!(item.key in allocations)) allocations[item.key] = 0
  const remainder = cleanZero(Math.max(0, available - allocated))
  return { allocations, allocated: cleanZero(allocated), remainder }
}

export interface OutputAccount {
  portId: string
  resourceId: string
  producedKg: number
  targetKg: number
  downstreamKg: number
  remainderKg: number
  edgeAllocations: Record<string, number>
}

export interface FlowLedger {
  accounts: Map<string, OutputAccount>
  /** Remaining unallocated mass after target delivery and downstream branches. */
  available(portId: string): number
  allocate(portId: string, edgeId: string, requestedKg: number, weight?: number): number
  account(portId: string): OutputAccount | undefined
  snapshot(): OutputAccount[]
  /** Every account must satisfy produced = target + downstream + remainder. */
  isBalanced(tolerance?: number): boolean
}

export function createFlowLedger(evaluation: Pick<RecipeEvaluation, 'support' | 'recipeId'>, target?: { portId: string; amountKgPerCycle: number } | null): FlowLedger {
  const accounts = new Map<string, OutputAccount>()
  const support: SupportValues = evaluation.support
  for (const [portId, portFlow] of Object.entries(support.outputs)) {
    const producedKg = support.allocatable ? cleanZero(portFlow.supportedKg) : 0
    const targetKg = target && target.portId === portId && support.allocatable
      ? cleanZero(Math.min(producedKg, support.targetDeliveredKg ?? Math.min(producedKg, target.amountKgPerCycle)))
      : 0
    accounts.set(portId, {
      portId, resourceId: portFlow.resourceId, producedKg, targetKg, downstreamKg: 0,
      remainderKg: cleanZero(Math.max(0, producedKg - targetKg)), edgeAllocations: {},
    })
  }
  const available = (portId: string) => accounts.get(portId)?.remainderKg ?? 0
  const allocate = (portId: string, edgeId: string, requestedKg: number, weight = 1) => {
    const account = accounts.get(portId)
    if (!account) return 0
    const requested = Math.max(0, Number.isFinite(requestedKg) ? requestedKg : 0)
    const amount = cleanZero(Math.min(account.remainderKg, requested) * Math.max(0, weight))
    if (amount <= 0) return 0
    account.remainderKg = cleanZero(account.remainderKg - amount)
    account.downstreamKg = cleanZero(account.downstreamKg + amount)
    account.edgeAllocations[edgeId] = cleanZero((account.edgeAllocations[edgeId] ?? 0) + amount)
    return amount
  }
  const snapshot = () => [...accounts.values()].map(account => ({ ...account, edgeAllocations: { ...account.edgeAllocations } }))
  const isBalanced = (tolerance = 1e-7) => [...accounts.values()].every(account => Math.abs(account.producedKg - account.targetKg - account.downstreamKg - account.remainderKg) <= tolerance)
  return { accounts, available, allocate, account: portId => accounts.get(portId), snapshot, isBalanced }
}

/** Produce user-facing shortage rows for a material input given available kg/cycle. */
export function materialGaps(recipeName: string, portId: string, resourceId: string, resourceName: string, plannedKg: number, availableKg: number | null): GapItem[] {
  if (availableKg == null) return []
  const missing = cleanZero(plannedKg - availableKg)
  if (missing <= 1e-9) return []
  return [{
    kind: 'material', portId, resourceId,
    label: `缺少 ${missing} kg/周期 ${resourceName}`,
    amount: missing, unit: 'kg/周期', cause: `${recipeName}计划需 ${plannedKg} kg，仅可用 ${availableKg} kg。`,
  }]
}
