import {
  CYCLE_SECONDS, type CatalogSelection, type GapItem, type LoadMode, type NodeConstraints, type PortDef,
  type ProductionEdgeState, type ProductionGraphState, type ProductionNodeState, type RecipeDef,
  type RecipeEvaluation, type SupportValues,
} from './model.ts'
import type { ProductionCatalog } from './catalog.ts'
import { evaluateRecipe, type RecipeDrive } from './calculate.ts'
import { allocateWeighted, createFlowLedger, type OutputAccount } from './flow.ts'
import { cleanZero } from './units.ts'

export interface NodeResult {
  nodeId: string
  recipeId: string
  /** Final evaluation after upstream actual allocations. */
  evaluation: RecipeEvaluation
  /** Planned evaluation before actual allocation; identical for root nodes. */
  planned: RecipeEvaluation
  availability: { available: boolean; missingDlcs: string[]; gameModeMismatch: boolean }
  disabledReason?: string
  /** Actual kg/cycle received from upstream edges, by input port. */
  incoming: Record<string, number>
  /** Known external supply + incoming actual, by input port. */
  feeds: Record<string, number | undefined>
  /** Output ledger after target delivery and edge allocations. */
  outputs: OutputAccount[]
  /** Edge allocations made from this node, by edge id. */
  edgeAllocations: Record<string, number>
  /** Dynamic demand received from downstream consumer plans. */
  demand?: { portId: string; resourceId: string; amountKgPerCycle: number } | null
}

export interface GraphEnergyTotals {
  plannedConsumedKJ: number
  plannedGeneratedKJ: number
  plannedNetKJ: number
  supportedConsumedKJ: number
  supportedGeneratedKJ: number
  supportedNetKJ: number
  averageSupportedNetW: number
}

export interface GraphTotals {
  energy: GraphEnergyTotals
  plannedLaborPersonSeconds: number
  supportedLaborPersonSeconds: number
  plannedHeatKdtu: { exhaust: number; self: number; transfer: number }
  supportedHeatKdtu: { exhaust: number; self: number; transfer: number }
  remainingByResource: Record<string, { resourceId: string; kgPerCycle: number; kg: number }>
  gaps: (GapItem & { nodeId: string })[]
  target: { resourceId: string; requestedKgPerCycle: number; deliveredKgPerCycle: number; gapKgPerCycle: number; satisfied: boolean } | null
  disabledNodeIds: string[]
  unbalancedLedgers: string[]
}

export interface GraphEvaluation {
  inputVersion: number
  selection: CatalogSelection
  nodes: Record<string, NodeResult>
  edges: Record<string, { edgeId: string; allocatedKgPerCycle: number; requestedKgPerCycle: number | null; kind: ProductionEdgeState['kind'] }>
  totals: GraphTotals
}

interface IncomingAggregate {
  byPort: Record<string, number>
  hasAny: Record<string, boolean>
}

interface Work {
  node: ProductionNodeState
  recipe: RecipeDef
  availability: { available: boolean; missingDlcs: string[]; gameModeMismatch: boolean }
  disabledReason?: string
  planEval?: RecipeEvaluation
  finalEval?: RecipeEvaluation
  planState: 'new' | 'visiting' | 'done'
  actualState: 'new' | 'visiting' | 'done'
  dynamicTarget: { portId: string; resourceId: string; amountKgPerCycle: number } | null
  planFeeds: Record<string, number>
  sourceRequests: Record<string, number>
  primaryUsagePort: string | null
  finalFeeds: Record<string, number | undefined>
  incoming: Record<string, number>
  edgeAllocations: Record<string, number>
  outputs: OutputAccount[]
  returnedByCycle: boolean
}

function externalFeeds(node: ProductionNodeState, recipe: RecipeDef): Record<string, number> {
  const feeds: Record<string, number> = {}
  for (const port of recipe.inputs) {
    const value = node.feeds?.[port.id]
    if (value != null && Number.isFinite(value)) feeds[port.id] = Math.max(0, value)
  }
  return feeds
}

function resolveNodeTarget(node: ProductionNodeState, recipe: RecipeDef): { portId: string; resourceId: string; amountKgPerCycle: number } | null {
  const target = node.target
  if (!target) return null
  const port = recipe.outputs.find(item => item.id === target.portId)
    ?? recipe.outputs.find(item => item.resourceId === target.resourceId)
  if (!port) return null
  return { portId: port.id, resourceId: port.resourceId, amountKgPerCycle: target.amountKgPerCycle }
}

function normalizeNodeMode(node: ProductionNodeState, recipe: RecipeDef): LoadMode {
  if (recipe.runBehavior === 'continuous' || recipe.runBehavior === 'natural' || recipe.runBehavior === 'cyclic') return recipe.defaultMode ?? 'natural'
  if (recipe.runBehavior === 'instant') return node.mode === 'fullLoad' ? 'fullLoad' : 'onDemand'
  if (node.mode === 'fullLoad') return 'fullLoad'
  if (node.mode === 'natural') return recipe.defaultMode === 'natural' ? 'natural' : 'onDemand'
  return 'onDemand'
}

function zeroSupport(recipe: RecipeDef, evaluation: RecipeEvaluation): SupportValues {
  const outputs: SupportValues['outputs'] = {}
  const inputs: SupportValues['inputs'] = {}
  for (const port of recipe.inputs) inputs[port.id] = { portId: port.id, resourceId: port.resourceId, kg: 0, supportedKg: 0, perCycle: 0, supportedPerCycle: 0, allocatedKg: 0, remainderKg: 0 }
  for (const port of recipe.outputs) outputs[port.id] = { portId: port.id, resourceId: port.resourceId, kg: 0, supportedKg: 0, perCycle: 0, supportedPerCycle: 0, allocatedKg: 0, remainderKg: 0 }
  return {
    ...evaluation.support, seconds: 0, activeCount: 0, averageLoad: 0, batches: evaluation.support.batches == null ? null : 0,
    targetDeliveredKg: evaluation.support.targetDeliveredKg == null ? null : 0, inputs, outputs,
    energy: { ...evaluation.support.energy, consumedKJ: 0, generatedKJ: 0, netKJ: 0, averageConsumedW: 0, averageGeneratedW: 0 },
    heat: { ...evaluation.support.heat, exhaustKdtu: 0, selfHeatKdtu: 0, transferKdtu: 0, transferRateKdtuPerSec: 0 },
    laborPersonSeconds: 0, allocatable: false, usedInputsPerCycle: {}, remainingInputsPerCycle: {},
  }
}

function disableEvaluation(work: Work, evaluation: RecipeEvaluation, catalog: ProductionCatalog): RecipeEvaluation {
  if (work.availability.available) return evaluation
  const names = work.availability.missingDlcs.map(id => catalog.dlc(id as import('./model.ts').DlcId)?.name ?? id)
  const reason = work.availability.gameModeMismatch
    ? `当前游戏模式不支持「${work.recipe.name}」`
    : `缺少内容包：${names.join('、') || '受限内容'}`
  const gaps: GapItem[] = [{
    kind: 'condition', label: reason, amount: 1, unit: '项',
    cause: '节点保留位置与视图；暂停向本节点和下游供给，启用所需内容包后自动恢复。',
  }]
  return {
    ...evaluation, support: zeroSupport(work.recipe, evaluation), gaps: [...evaluation.gaps, ...gaps],
    reasons: [...evaluation.reasons, reason], status: evaluation.status === 'theoretical' ? 'theoretical' : 'constrained',
  }
}

/**
 * Evaluate a production graph deterministically. Plans flow from consumers to suppliers;
 * actual supported mass flows from suppliers to consumers. Return edges are excluded here
 * and solved separately by cycles.ts. Every output uses an explicit conservation ledger.
 */
export function evaluateGraph(graph: ProductionGraphState, catalog: ProductionCatalog, selection: CatalogSelection, inputVersion = 0): GraphEvaluation {
  const works = new Map<string, Work>()
  for (const node of graph.nodes) {
    const recipe = catalog.recipe(node.recipeId)
    if (!recipe) continue
    const availability = catalog.isAvailable(recipe, selection)
    const missingDlcs = [...availability.missingDlcs]
    const disabledReason = !availability.available
      ? (availability.gameModeMismatch ? `当前游戏模式不支持「${recipe.name}」` : `缺少内容包：${missingDlcs.map(id => catalog.dlc(id)?.name ?? id).join('、') || '受限内容'}`)
      : undefined
    works.set(node.id, {
      node, recipe, availability, disabledReason, planState: 'new', actualState: 'new', dynamicTarget: null,
      planFeeds: {}, sourceRequests: {}, primaryUsagePort: null, finalFeeds: {}, incoming: {}, edgeAllocations: {}, outputs: [], returnedByCycle: false,
    })
  }
  const outgoing = new Map<string, ProductionEdgeState[]>()
  const incoming = new Map<string, ProductionEdgeState[]>()
  for (const edge of graph.edges) {
    if (!works.has(edge.fromNode) || !works.has(edge.toNode)) continue
    const a = outgoing.get(edge.fromNode) ?? []
    a.push(edge)
    outgoing.set(edge.fromNode, a)
    const b = incoming.get(edge.toNode) ?? []
    b.push(edge)
    incoming.set(edge.toNode, b)
  }
  const edgeAllocations: Record<string, number> = {}
  const sourceRequestCache = new Map<string, Map<string, number>>()
  const resource = (id: string) => catalog.resource(id)
  const resolvePortId = (ports: PortDef[], request: { portId?: string; resourceId?: string }) => ports.find(port => port.id === request.portId)?.id ?? ports.find(port => port.resourceId === request.resourceId)?.id ?? null

  function baseDrive(work: Work): RecipeDrive {
    const node = work.node
    return {
      mode: normalizeNodeMode(node, work.recipe), fixedCount: node.fixedCount ?? null,
      feeds: { ...work.planFeeds }, averageRate: node.averageRate, constraints: node.constraints ?? null,
    }
  }

  function incomingForUsage(work: Work): { primaryPort: string | null; byPort: Record<string, number> } {
    const byPort: Record<string, number> = {}
    let primaryPort: string | null = null
    for (const edge of incoming.get(work.node.id) ?? []) {
      if (edge.kind !== 'usage') continue
      if (!primaryPort) primaryPort = edge.toPort
      byPort[edge.toPort] = cleanZero((byPort[edge.toPort] ?? 0) + (edgeAllocations[edge.id] ?? 0))
    }
    return { primaryPort, byPort }
  }

  function usageIncomingExists(work: Work, portId: string): boolean {
    return (incoming.get(work.node.id) ?? []).some(edge => edge.kind === 'usage' && edge.toPort === portId)
  }

  /** Compute the residual demand that each source edge places on its supplier. */
  function ensureSourceRequests(consumerEdge: ProductionEdgeState): Map<string, number> {
    const cacheKey = `${consumerEdge.toNode}|${consumerEdge.toPort}`
    const cached = sourceRequestCache.get(cacheKey)
    if (cached) return cached
    const empty = new Map<string, number>()
    sourceRequestCache.set(cacheKey, empty)
    const consumer = works.get(consumerEdge.toNode)
    if (!consumer) return empty
    const consumerPlan = ensurePlan(consumer.node.id)
    if (!consumerPlan) return empty
    if (consumer.availability && !consumer.availability.available) return empty
    const need = cleanZero(consumerPlan.plan.inputs[consumerEdge.toPort]?.kg ?? 0)
    const ext = externalFeeds(consumer.node, consumer.recipe)[consumerEdge.toPort] ?? 0
    // A usage edge already drives/supplies that exact port; do not demand it again from a source.
    const usageCovered = usageIncomingExists(consumer, consumerEdge.toPort)
    const residual = usageCovered ? 0 : Math.max(0, cleanZero(need - ext))
    const edges = (incoming.get(consumer.node.id) ?? []).filter(edge => edge.kind === 'source' && edge.toPort === consumerEdge.toPort)
    if (!edges.length || residual <= 0) return empty
    const weighted = allocateWeighted(residual, edges.map(edge => ({ key: edge.id, weight: edge.share == null ? 1 : Math.max(0, edge.share) })))
    for (const edge of edges) empty.set(edge.id, cleanZero(weighted.allocations[edge.id] ?? 0))
    sourceRequestCache.set(cacheKey, empty)
    return empty
  }

  function pendingEvaluation(work: Work): RecipeEvaluation {
    return evaluateRecipe(work.recipe, baseDrive(work), resource)
  }

  function ensurePlan(nodeId: string): RecipeEvaluation | null {
    const work = works.get(nodeId)
    if (!work) return null
    if (work.planState === 'done' && work.planEval) return work.planEval
    if (work.planState === 'visiting') {
      work.returnedByCycle = true
      return null
    }
    work.planState = 'visiting'
    const node = work.node
    const recipe = work.recipe
    const ext = externalFeeds(node, recipe)
    work.planFeeds = { ...ext }
    let drive: RecipeDrive = baseDrive(work)
    const explicitTarget = resolveNodeTarget(node, recipe)
    const sourceEdges = (outgoing.get(nodeId) ?? []).filter(edge => edge.kind === 'source')

    if (explicitTarget) {
      drive.target = explicitTarget
      work.planEval = evaluateRecipe(recipe, drive, resource)
    } else if (recipe.category !== 'geyser' && sourceEdges.length) {
      const demand: Record<string, number> = {}
      for (const edge of sourceEdges) {
        const requests = ensureSourceRequests(edge)
        for (const [edgeId, amount] of requests) {
          void edgeId
          void amount
        }
        const requested = requests.get(edge.id) ?? 0
        demand[edge.fromPort] = cleanZero((demand[edge.fromPort] ?? 0) + requested)
      }
      const entries = Object.entries(demand).filter(([, amount]) => amount > 1e-9).sort((a, b) => b[1] - a[1])
      if (entries.length) {
        const [portId, amountKgPerCycle] = entries[0]
        const port = recipe.outputs.find(item => item.id === portId)
        if (port) {
          work.dynamicTarget = { portId, resourceId: port.resourceId, amountKgPerCycle }
          drive.target = work.dynamicTarget
          work.planEval = evaluateRecipe(recipe, drive, resource)
        }
      }
      if (!work.planEval) {
        // No residual demand: leave the node idle but retain its capacity calculation if fixed.
        if ((node.origin === 'usage') && (incoming.get(nodeId) ?? []).some(edge => edge.kind === 'usage')) {
          work.planEval = planUsageDriven(work)
        } else {
          if (node.fixedCount != null) drive.fixedCount = node.fixedCount
          work.planEval = evaluateRecipe(recipe, drive, resource)
        }
      }
    } else if (recipe.category !== 'geyser' && node.origin === 'usage' && (incoming.get(nodeId) ?? []).some(edge => edge.kind === 'usage')) {
      work.planEval = planUsageDriven(work)
    } else if (recipe.category === 'geyser') {
      drive.averageRate = node.averageRate
      drive.target = explicitTarget ?? undefined
      work.planEval = evaluateRecipe(recipe, drive, resource)
    } else {
      if (node.origin !== 'usage') {
        const supplyPort = recipe.inputs.find(port => ext[port.id] != null)
        if (supplyPort && !explicitTarget) drive.supply = { portId: supplyPort.id, resourceId: supplyPort.resourceId, amountKgPerCycle: ext[supplyPort.id] }
      }
      work.planEval = evaluateRecipe(recipe, drive, resource)
    }
    work.planEval = disableEvaluation(work, work.planEval, catalog)
    work.planState = 'done'
    return work.planEval
  }

  function planUsageDriven(work: Work): RecipeEvaluation {
    const usageEdges = (incoming.get(work.node.id) ?? []).filter(edge => edge.kind === 'usage')
    for (const edge of usageEdges) ensureActual(edge.fromNode)
    const { primaryPort, byPort } = incomingForUsage(work)
    const combined: Record<string, number> = { ...externalFeeds(work.node, work.recipe) }
    for (const [portId, amount] of Object.entries(byPort)) combined[portId] = cleanZero((combined[portId] ?? 0) + amount)
    work.primaryUsagePort = primaryPort
    const port = work.recipe.inputs.find(item => item.id === primaryPort)
    const drive = baseDrive(work)
    drive.feeds = combined
    if (port) drive.supply = { portId: port.id, resourceId: port.resourceId, amountKgPerCycle: combined[port.id] ?? 0 }
    return evaluateRecipe(work.recipe, drive, resource)
  }

  function ensureActual(nodeId: string): RecipeEvaluation | null {
    const work = works.get(nodeId)
    if (!work) return null
    if (work.actualState === 'done' && work.finalEval) return work.finalEval
    if (work.actualState === 'visiting') {
      work.returnedByCycle = true
      return work.planEval ?? null
    }
    work.actualState = 'visiting'
    const planned = ensurePlan(nodeId)
    if (!planned) {
      work.actualState = 'done'
      return null
    }
    const node = work.node
    const recipe = work.recipe
    // Actual supply from upstream producers is computed first.
    for (const edge of incoming.get(nodeId) ?? []) {
      if (edge.kind === 'return') continue
      ensureActual(edge.fromNode)
    }
    const incomingByPort: Record<string, number> = {}
    const hasIncoming: Record<string, boolean> = {}
    for (const edge of incoming.get(nodeId) ?? []) {
      if (edge.kind === 'return') continue
      hasIncoming[edge.toPort] = true
      incomingByPort[edge.toPort] = cleanZero((incomingByPort[edge.toPort] ?? 0) + (edgeAllocations[edge.id] ?? 0))
    }
    work.incoming = incomingByPort
    const ext = externalFeeds(node, recipe)
    const combined: Record<string, number> = {}
    const finalFeeds: Record<string, number | undefined> = {}
    for (const port of recipe.inputs) {
      const external = ext[port.id]
      const incomingValue = hasIncoming[port.id] ? incomingByPort[port.id] : undefined
      if (external !== undefined || incomingValue !== undefined) {
        const total = cleanZero((external ?? 0) + (incomingValue ?? 0))
        combined[port.id] = total
        finalFeeds[port.id] = total
      } else {
        finalFeeds[port.id] = undefined
      }
    }
    work.finalFeeds = finalFeeds

    const drive: RecipeDrive = {
      mode: normalizeNodeMode(node, recipe), fixedCount: node.fixedCount ?? null, feeds: combined,
      averageRate: node.averageRate, constraints: node.constraints ?? null,
    }
    const explicitTarget = resolveNodeTarget(node, recipe)
    if (explicitTarget) drive.target = explicitTarget
    else if (work.dynamicTarget) drive.target = work.dynamicTarget
    else if (recipe.category !== 'geyser' && node.origin === 'usage' && (incoming.get(nodeId) ?? []).some(edge => edge.kind === 'usage')) {
      const { primaryPort } = incomingForUsage(work)
      const port = recipe.inputs.find(item => item.id === primaryPort)
      if (port) drive.supply = { portId: port.id, resourceId: port.resourceId, amountKgPerCycle: combined[port.id] ?? 0 }
    } else if (recipe.category !== 'geyser') {
      const supplyPort = recipe.inputs.find(port => combined[port.id] !== undefined)
      if (supplyPort) drive.supply = { portId: supplyPort.id, resourceId: supplyPort.resourceId, amountKgPerCycle: combined[supplyPort.id] }
    }
    let evaluated = evaluateRecipe(recipe, drive, resource)
    evaluated = disableEvaluation(work, evaluated, catalog)
    work.finalEval = evaluated

    // Allocate actual output: explicit target first, then source supplies, then downstream usage branches.
    const ledger = createFlowLedger(evaluated, explicitTarget)
    if (!work.availability.available) {
      work.outputs = ledger.snapshot()
      work.actualState = 'done'
      return evaluated
    }
    const outgoingEdges = outgoing.get(nodeId) ?? []
    for (const edge of outgoingEdges) {
      if (edge.kind !== 'source') continue
      const requests = ensureSourceRequests(edge)
      let requested = requests.get(edge.id) ?? 0
      if (edge.capacityKgPerSec != null) requested = Math.min(requested, Math.max(0, edge.capacityKgPerSec) * CYCLE_SECONDS)
      const allocated = ledger.allocate(edge.fromPort, edge.id, requested)
      edgeAllocations[edge.id] = cleanZero(allocated)
      work.edgeAllocations[edge.id] = cleanZero(allocated)
    }
    const usageByPort = new Map<string, ProductionEdgeState[]>()
    for (const edge of outgoingEdges) {
      if (edge.kind !== 'usage') continue
      const list = usageByPort.get(edge.fromPort) ?? []
      list.push(edge)
      usageByPort.set(edge.fromPort, list)
    }
    for (const [portId, list] of usageByPort) {
      const available = ledger.available(portId)
      const capped = (edge: ProductionEdgeState, amount: number) => edge.capacityKgPerSec != null ? Math.min(amount, Math.max(0, edge.capacityKgPerSec) * CYCLE_SECONDS) : amount
      if (list.length === 1) {
        const edge = list[0]
        const allocated = ledger.allocate(portId, edge.id, capped(edge, available))
        edgeAllocations[edge.id] = cleanZero(allocated)
        work.edgeAllocations[edge.id] = cleanZero(allocated)
      } else {
        const weighted = allocateWeighted(available, list.map(edge => ({ key: edge.id, weight: edge.share == null ? 1 : Math.max(0, edge.share) })))
        for (const edge of list) {
          const allocated = ledger.allocate(portId, edge.id, capped(edge, weighted.allocations[edge.id] ?? 0))
          edgeAllocations[edge.id] = cleanZero(allocated)
          work.edgeAllocations[edge.id] = cleanZero(allocated)
        }
      }
    }
    work.outputs = ledger.snapshot()
    work.actualState = 'done'
    return evaluated
  }

  // Evaluate every node; plan-only nodes still get final results.
  for (const id of works.keys()) ensurePlan(id)
  for (const id of works.keys()) ensureActual(id)

  const nodes: Record<string, NodeResult> = {}
  const edgeResults: GraphEvaluation['edges'] = {}
  const totals: GraphTotals = {
    energy: {
      plannedConsumedKJ: 0, plannedGeneratedKJ: 0, plannedNetKJ: 0,
      supportedConsumedKJ: 0, supportedGeneratedKJ: 0, supportedNetKJ: 0, averageSupportedNetW: 0,
    },
    plannedLaborPersonSeconds: 0, supportedLaborPersonSeconds: 0,
    plannedHeatKdtu: { exhaust: 0, self: 0, transfer: 0 }, supportedHeatKdtu: { exhaust: 0, self: 0, transfer: 0 },
    remainingByResource: {}, gaps: [], target: null, disabledNodeIds: [], unbalancedLedgers: [],
  }
  for (const [id, work] of works) {
    const planned = work.planEval
    const finalEval = work.finalEval ?? work.planEval
    if (!planned || !finalEval) continue
    nodes[id] = {
      nodeId: id, recipeId: work.recipe.id, evaluation: finalEval, planned,
      availability: work.availability, disabledReason: work.disabledReason,
      incoming: work.incoming, feeds: work.finalFeeds, outputs: work.outputs,
      edgeAllocations: work.edgeAllocations,
      demand: work.dynamicTarget ? { ...work.dynamicTarget } : null,
    }
    if (!work.availability.available) totals.disabledNodeIds.push(id)
    totals.energy.plannedConsumedKJ += planned.plan.energy.consumedKJ
    totals.energy.plannedGeneratedKJ += planned.plan.energy.generatedKJ
    totals.energy.supportedConsumedKJ += finalEval.support.energy.consumedKJ
    totals.energy.supportedGeneratedKJ += finalEval.support.energy.generatedKJ
    totals.plannedLaborPersonSeconds += planned.plan.laborPersonSeconds
    totals.supportedLaborPersonSeconds += finalEval.support.laborPersonSeconds
    totals.plannedHeatKdtu.exhaust += planned.plan.heat.exhaustKdtu
    totals.plannedHeatKdtu.self += planned.plan.heat.selfHeatKdtu
    totals.plannedHeatKdtu.transfer += planned.plan.heat.transferKdtu
    totals.supportedHeatKdtu.exhaust += finalEval.support.heat.exhaustKdtu
    totals.supportedHeatKdtu.self += finalEval.support.heat.selfHeatKdtu
    totals.supportedHeatKdtu.transfer += finalEval.support.heat.transferKdtu
    for (const gap of finalEval.gaps) if (gap.amount > 1e-9 || gap.kind === 'condition' || gap.kind === 'parameter') totals.gaps.push({ ...gap, nodeId: id })
    for (const account of work.outputs) {
      const entry = totals.remainingByResource[account.resourceId] ?? { resourceId: account.resourceId, kgPerCycle: 0, kg: 0 }
      entry.kgPerCycle += account.remainderKg
      entry.kg += account.remainderKg
      totals.remainingByResource[account.resourceId] = entry
    }
    const integerSum = work.outputs.every(account => Number.isFinite(account.producedKg) && Number.isFinite(account.remainderKg) && account.remainderKg >= -1e-9)
    const balanced = work.outputs.every(account => Math.abs(account.producedKg - account.targetKg - account.downstreamKg - account.remainderKg) <= 1e-6)
    if (!integerSum || !balanced) totals.unbalancedLedgers.push(id)
  }
  totals.energy.plannedNetKJ = cleanZero(totals.energy.plannedGeneratedKJ - totals.energy.plannedConsumedKJ)
  totals.energy.supportedNetKJ = cleanZero(totals.energy.supportedGeneratedKJ - totals.energy.supportedConsumedKJ)
  totals.energy.averageSupportedNetW = cleanZero(totals.energy.supportedNetKJ * 1000 / CYCLE_SECONDS)
  for (const [key, value] of Object.entries(totals.energy)) totals.energy[key as keyof GraphEnergyTotals] = cleanZero(value)
  for (const entry of Object.values(totals.remainingByResource)) {
    entry.kgPerCycle = cleanZero(entry.kgPerCycle)
    entry.kg = cleanZero(entry.kg)
  }
  totals.gaps = [...new Map(totals.gaps.map(gap => [`${gap.nodeId}|${gap.kind}|${gap.portId ?? ''}|${gap.label}`, gap])).values()]
  if (graph.entryTarget) {
    const resId = graph.entryTarget.resourceId
    let delivered = 0
    for (const [id, work] of works) {
      const explicit = resolveNodeTarget(work.node, work.recipe)
      if (!explicit || explicit.resourceId !== resId) continue
      const result = nodes[id]?.evaluation
      if (result?.support.allocatable) delivered += result.support.targetDeliveredKg ?? 0
    }
    delivered = cleanZero(delivered)
    const gap = Math.max(0, cleanZero(graph.entryTarget.amountKgPerCycle - delivered))
    totals.target = {
      resourceId: resId, requestedKgPerCycle: graph.entryTarget.amountKgPerCycle, deliveredKgPerCycle: delivered,
      gapKgPerCycle: gap, satisfied: gap <= 1e-7,
    }
  }
  for (const edge of graph.edges) {
    if (!works.has(edge.fromNode) || !works.has(edge.toNode)) continue
    const requested = edge.kind === 'source' ? sourceRequestCache.get(`${edge.toNode}|${edge.toPort}`)?.get(edge.id) ?? null : null
    edgeResults[edge.id] = { edgeId: edge.id, allocatedKgPerCycle: cleanZero(edgeAllocations[edge.id] ?? 0), requestedKgPerCycle: requested, kind: edge.kind }
  }
  return { inputVersion, selection, nodes, edges: edgeResults, totals }
}

/** Test helper: verify the conservation invariant for every node. */
export function verifyFlowLedgers(evaluation: GraphEvaluation): boolean {
  return evaluation.totals.unbalancedLedgers.length === 0
}
