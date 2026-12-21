import type { CatalogSelection, ProductionGraphState, ProductionNodeState, RecipeDef } from './model.ts'
import type { ProductionCatalog } from './catalog.ts'
import type { GraphEvaluation, NodeResult } from './graph.ts'
import {
  analyzeWaterStartup, computeWaterSteadyState, type WaterLoopFlow, type WaterStartupOptions, type WaterStartupResult, type WaterSteadyState,
} from './startup.ts'
import { cleanZero } from './units.ts'

export interface ReturnFlowSummary {
  edgeId: string
  resourceId: string
  upstreamNodeId: string
  upstreamPortId: string
  downstreamNodeId: string
  downstreamPortId: string
  /** Supported output remaining at the upstream port before this return. */
  upstreamAvailableKgPerCycle: number
  /** Full planned need at the downstream port (kg/cycle). */
  downstreamNeedKgPerCycle: number
  /** Known non-return external supply to the downstream port (kg/cycle). */
  otherExternalSupplyKgPerCycle: number
  /** Mass sent from the upstream port before transport loss, kg/cycle. */
  sentKgPerCycle: number
  lossFraction: number
  lossKgPerCycle: number
  arrivedKgPerCycle: number
  reusedKgPerCycle: number
  /** External portion still needed for this port after crediting the actual arrival. */
  externalMakeupKgPerCycle: number
  /** reusedKgPerCycle / downstream total consumption of this resource; null when consumption is zero. */
  reuseRate: number | null
  delaySeconds: number
  capacityKgPerSec: number | null
  notes: string[]
}

export interface CycleDetail {
  id: string
  nodeIds: string[]
  returnEdgeIds: string[]
  returnFlows: ReturnFlowSummary[]
  /** Water-cycle specific accounting when a cycle contains the carbon scrubber and purifier. */
  water?: {
    flow: WaterLoopFlow
    steady: WaterSteadyState
    startup: WaterStartupResult
    startupOptions: WaterStartupOptions
  }
  notes: string[]
}

export interface CycleAnalysis {
  cycles: CycleDetail[]
  returnFlowsByEdge: Record<string, ReturnFlowSummary>
  notes: string[]
}

export interface CycleAnalysisOptions {
  waterStartup?: WaterStartupOptions
  /** Override transport loss fraction per return edge. */
  returnLossOverrides?: Record<string, number>
}

/** Tarjan strongly connected components over all material edges, including returns. */
export function stronglyConnectedComponents(nodeIds: string[], edges: { fromNode: string; toNode: string }[]): string[][] {
  const adjacency = new Map<string, string[]>()
  for (const id of nodeIds) adjacency.set(id, [])
  for (const edge of edges) if (adjacency.has(edge.fromNode) && adjacency.has(edge.toNode)) adjacency.get(edge.fromNode)!.push(edge.toNode)
  let index = 0
  const indexes = new Map<string, number>()
  const lows = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const result: string[][] = []
  const visit = (v: string) => {
    indexes.set(v, index)
    lows.set(v, index)
    index++
    stack.push(v)
    onStack.add(v)
    for (const w of adjacency.get(v) ?? []) {
      if (!indexes.has(w)) {
        visit(w)
        lows.set(v, Math.min(lows.get(v)!, lows.get(w)!))
      } else if (onStack.has(w)) {
        lows.set(v, Math.min(lows.get(v)!, indexes.get(w)!))
      }
    }
    if (lows.get(v) === indexes.get(v)) {
      const component: string[] = []
      while (stack.length) {
        const w = stack.pop()!
        onStack.delete(w)
        component.push(w)
        if (w === v) break
      }
      result.push(component.sort())
    }
  }
  for (const id of nodeIds) if (!indexes.has(id)) visit(id)
  return result
}

function planPortKg(node: NodeResult, role: 'inputs' | 'outputs', portId: string): number {
  return cleanZero(node.evaluation.plan[role][portId]?.kg ?? 0)
}

function evaluateReturnFlow(edge: ProductionGraphState['edges'][number], graph: ProductionGraphState, evaluation: GraphEvaluation, catalog: ProductionCatalog, lossOverride?: number): ReturnFlowSummary | null {
  const upstream = evaluation.nodes[edge.fromNode]
  const downstream = evaluation.nodes[edge.toNode]
  if (!upstream || !downstream) return null
  const fromPort = upstream.evaluation.plan.outputs[edge.fromPort] ?? upstream.evaluation.support.outputs[edge.fromPort]
  const toPort = downstream.evaluation.plan.inputs[edge.toPort]
  if (!fromPort || !toPort) return null
  const resourceId = fromPort.resourceId
  const account = upstream.outputs.find(item => item.portId === edge.fromPort)
  const upstreamAvailable = cleanZero(account?.remainderKg ?? upstream.evaluation.support.outputs[edge.fromPort]?.supportedKg ?? 0)
  const need = cleanZero(toPort.kg)
  const downstreamNode = graph.nodes.find(node => node.id === edge.toNode)
  const otherExternal = Math.max(0, downstreamNode?.feeds?.[edge.toPort] ?? 0)
  const residualNeed = cleanZero(Math.max(0, need - otherExternal))
  const loss = Math.min(0.999999, Math.max(0, lossOverride ?? edge.loss ?? 0))
  const maxArrival = upstreamAvailable * (1 - loss)
  const capacityLimit = edge.capacityKgPerSec != null ? Math.max(0, edge.capacityKgPerSec) * 600 * (1 - loss) : Infinity
  const arrived = cleanZero(Math.min(residualNeed, maxArrival, capacityLimit))
  const sent = loss < 1 ? cleanZero(arrived / (1 - loss)) : 0
  const actualSent = Math.min(sent, upstreamAvailable)
  const actualArrived = cleanZero(actualSent * (1 - loss))
  const reused = cleanZero(Math.min(residualNeed, actualArrived))
  const externalMakeup = cleanZero(Math.max(0, residualNeed - reused))
  const lossKg = cleanZero(actualSent - actualArrived)
  const totalConsumption = downstream.evaluation.plan.inputs[edge.toPort]?.kg ?? need
  const notes: string[] = []
  if (!upstream.evaluation.support.allocatable) notes.push('上游当前是理论预览或受限停供，没有可分配的实物产量。')
  if (upstreamAvailable + 1e-9 < residualNeed && upstreamAvailable > 0) notes.push('上游可用产出小于下游需求，回流量受上游实际产出限制。')
  if (otherExternal > 0) notes.push(`下游还有 ${otherExternal} kg/周期外部供应，优先计入后再核对回流。`)
  if (edge.delaySeconds) notes.push(`输送延迟 ${edge.delaySeconds} 秒只影响启动时序；稳定流量不因延迟重复累计。缺少缓冲容量时启动到账时刻按理想延迟估算。`)
  return {
    edgeId: edge.id, resourceId, upstreamNodeId: edge.fromNode, upstreamPortId: edge.fromPort, downstreamNodeId: edge.toNode, downstreamPortId: edge.toPort,
    upstreamAvailableKgPerCycle: upstreamAvailable, downstreamNeedKgPerCycle: need, otherExternalSupplyKgPerCycle: otherExternal,
    sentKgPerCycle: actualSent, lossFraction: loss, lossKgPerCycle: lossKg, arrivedKgPerCycle: actualArrived, reusedKgPerCycle: reused,
    externalMakeupKgPerCycle: externalMakeup, reuseRate: totalConsumption > 0 ? cleanZero(reused / totalConsumption) : null,
    delaySeconds: edge.delaySeconds ?? 0, capacityKgPerSec: edge.capacityKgPerSec ?? null, notes,
  }
}

function findRecipeNode(component: string[], graph: ProductionGraphState, catalog: ProductionCatalog, recipeId: string): { node: ProductionNodeState; recipe: RecipeDef } | null {
  for (const id of component) {
    const node = graph.nodes.find(item => item.id === id)
    if (!node) continue
    const recipe = catalog.recipe(node.recipeId)
    if (recipe?.id === recipeId) return { node, recipe }
  }
  return null
}

/**
 * Solve steady return flows and startup checks. Return edges are analyzed only inside
 * their own SCC, so independent branches using the same element never offset each other.
 */
export function analyzeCycles(graph: ProductionGraphState, catalog: ProductionCatalog, selection: CatalogSelection, evaluation: GraphEvaluation, options: CycleAnalysisOptions = {}): CycleAnalysis {
  void selection
  const returnEdges = graph.edges.filter(edge => edge.kind === 'return')
  if (!returnEdges.length) return { cycles: [], returnFlowsByEdge: {}, notes: [] }
  const comps = stronglyConnectedComponents(graph.nodes.map(node => node.id), graph.edges)
  const compByNode = new Map<string, number>()
  comps.forEach((component, index) => component.forEach(id => compByNode.set(id, index)))
  const groups = new Map<number, string[]>()
  returnEdges.forEach((edge, index) => {
    // Each return edge belongs to its upstream node's component; a self-loop is allowed.
    const cid = compByNode.get(edge.fromNode) ?? -1
    if (cid !== compByNode.get(edge.toNode)) return
    const list = groups.get(cid) ?? []
    list.push(edge.id)
    groups.set(cid, list)
    void index
  })
  const cycles: CycleDetail[] = []
  const returnFlowsByEdge: Record<string, ReturnFlowSummary> = {}
  let cycleNumber = 0
  for (const [componentIndex, list] of groups) {
    const component = comps[componentIndex]
    const cycleEdges = returnEdges.filter(edge => list.includes(edge.id))
    const flows: ReturnFlowSummary[] = []
    for (const edge of cycleEdges) {
      const flow = evaluateReturnFlow(edge, graph, evaluation, catalog, options.returnLossOverrides?.[edge.id])
      if (flow) {
        flows.push(flow)
        returnFlowsByEdge[edge.id] = flow
      }
    }
    cycleNumber++
    const notes: string[] = []
    if (cycleEdges.some(edge => edge.delaySeconds)) notes.push('回流延迟仅在启动时序中检查；稳态收支不重复计延迟。')
    let water: CycleDetail['water']
    const scrubber = findRecipeNode(component, graph, catalog, 'CO2Scrubber.co2')
    const purifier = findRecipeNode(component, graph, catalog, 'WaterPurifier.pollutedWater')
    if (scrubber && purifier) {
      const scrubberResult = evaluation.nodes[scrubber.node.id]
      const purifierResult = evaluation.nodes[purifier.node.id]
      if (scrubberResult && purifierResult) {
        const s = scrubberResult.evaluation
        const p = purifierResult.evaluation
        const flow: WaterLoopFlow = {
          scrubberSeconds: s.plan.seconds ?? 0, purifierSeconds: p.plan.seconds ?? 0,
          scrubberWaterConsumedKg: planPortKg(scrubberResult, 'inputs', 'in:Water'),
          scrubberPollutedWaterProducedKg: planPortKg(scrubberResult, 'outputs', 'out:DirtyWater'),
          purifierPollutedWaterConsumedKg: planPortKg(purifierResult, 'inputs', 'in:DirtyWater'),
          purifierWaterReturnedKg: planPortKg(purifierResult, 'outputs', 'out:Water'),
          filterConsumedKg: planPortKg(purifierResult, 'inputs', 'in:Sand'),
          wasteProducedKg: planPortKg(purifierResult, 'outputs', 'out:ToxicSand'),
          scrubberPowerW: scrubber.recipe.powerW ?? 0, purifierPowerW: purifier.recipe.powerW ?? 0,
          scrubberEnergyKJ: s.plan.energy.consumedKJ, purifierEnergyKJ: p.plan.energy.consumedKJ,
        }
        const waterReturn = flows.find(item => item.resourceId === 'Water')
        const loss = waterReturn?.lossFraction ?? options.waterStartup?.returnLossFraction ?? 0
        const startupOptions: WaterStartupOptions = { ...options.waterStartup, returnLossFraction: loss }
        const steady = computeWaterSteadyState(flow, loss, {
          scrubber: s.plan.heat.selfHeatKdtu, purifier: p.plan.heat.selfHeatKdtu,
        })
        const startup = analyzeWaterStartup(flow, startupOptions)
        water = { flow, steady, startup, startupOptions }
        notes.push('稳定收支按每周期完整重复计算；首次启动回水只在净水器运行结束后到账。')
      }
    }
    cycles.push({
      id: `cycle-${cycleNumber}`, nodeIds: component, returnEdgeIds: cycleEdges.map(edge => edge.id), returnFlows: flows, water, notes,
    })
  }
  return { cycles, returnFlowsByEdge, notes: cycles.flatMap(cycle => cycle.notes) }
}

/**
 * Presentation/calculation gate for a closed loop that cannot start yet.
 * Steady-state projections stay in `cycles`, while allocatable node output becomes zero
 * until startup water, equipment gates and startup power are satisfied.
 */
export function applyCycleStartupGate(evaluation: GraphEvaluation, cycles: CycleAnalysis): GraphEvaluation {
  const blockedCycles = cycles.cycles.filter(cycle => cycle.water && !cycle.water.startup.canStart)
  if (!blockedCycles.length) return evaluation
  const blockedNodes = new Set(blockedCycles.flatMap(cycle => cycle.nodeIds))
  const blockedEdges = new Set(blockedCycles.flatMap(cycle => cycle.returnEdgeIds))
  for (const id of blockedNodes) for (const edgeId of Object.keys(evaluation.nodes[id]?.edgeAllocations ?? {})) blockedEdges.add(edgeId)
  const reasons = blockedCycles.map(cycle => cycle.water?.startup.earliestStopReason || '循环启动条件未满足').filter(Boolean)
  const reason = [...new Set(reasons)].join('；')
  const nodes: GraphEvaluation['nodes'] = { ...evaluation.nodes }
  const zeroFlow = (flow: { portId: string; resourceId: string }) => ({
    portId: flow.portId, resourceId: flow.resourceId, kg: 0, supportedKg: 0, perCycle: 0, supportedPerCycle: 0,
    allocatedKg: 0, remainderKg: 0,
  })
  for (const id of blockedNodes) {
    const original = evaluation.nodes[id]
    if (!original) continue
    const result = original.evaluation
    const support = result.support
    const inputs: typeof support.inputs = {}
    const outputs: typeof support.outputs = {}
    for (const [portId, flow] of Object.entries(support.inputs)) inputs[portId] = zeroFlow(flow)
    for (const [portId, flow] of Object.entries(support.outputs)) outputs[portId] = zeroFlow(flow)
    const gatedSupport = {
      ...support,
      seconds: 0, activeCount: 0, averageLoad: 0, batches: support.batches == null ? null : 0,
      targetDeliveredKg: support.targetDeliveredKg == null ? null : 0,
      inputs, outputs,
      energy: { ...support.energy, consumedKJ: 0, generatedKJ: 0, netKJ: 0, averageConsumedW: 0, averageGeneratedW: 0 },
      heat: { ...support.heat, exhaustKdtu: 0, selfHeatKdtu: 0, transferKdtu: 0, transferRateKdtuPerSec: 0 },
      laborPersonSeconds: 0, allocatable: false, usedInputsPerCycle: {}, remainingInputsPerCycle: {},
    }
    const gatedResult = {
      ...result,
      status: 'constrained' as const,
      support: gatedSupport,
      gaps: [...result.gaps, {
        kind: 'condition' as const, label: '循环启动条件未满足，可分配产量为 0', amount: 1, unit: '项', cause: reason,
      }],
      reasons: [...result.reasons, `循环启动受阻：${reason}`],
    }
    nodes[id] = {
      ...original,
      evaluation: gatedResult,
      outputs: original.outputs.map(account => ({
        ...account, producedKg: 0, targetKg: 0, downstreamKg: 0, remainderKg: 0, edgeAllocations: {},
      })),
      edgeAllocations: {},
    }
  }
  // Zero allocations on edges owned by blocked nodes; return edges still carry steady potential in CycleDetail.
  const edges: GraphEvaluation['edges'] = Object.fromEntries(Object.entries(evaluation.edges).map(([id, edge]) => [
    id, blockedEdges.has(id) ? { ...edge, allocatedKgPerCycle: 0 } : edge,
  ]))
  const totals = { ...evaluation.totals, energy: { ...evaluation.totals.energy }, gaps: [...evaluation.totals.gaps] }
  let consumed = totals.energy.supportedConsumedKJ
  let generated = totals.energy.supportedGeneratedKJ
  for (const id of blockedNodes) {
    const original = evaluation.nodes[id]
    if (!original) continue
    consumed -= original.evaluation.support.energy.consumedKJ
    generated -= original.evaluation.support.energy.generatedKJ
    totals.supportedLaborPersonSeconds -= original.evaluation.support.laborPersonSeconds
    totals.supportedHeatKdtu = {
      exhaust: totals.supportedHeatKdtu.exhaust - original.evaluation.support.heat.exhaustKdtu,
      self: totals.supportedHeatKdtu.self - original.evaluation.support.heat.selfHeatKdtu,
      transfer: totals.supportedHeatKdtu.transfer - original.evaluation.support.heat.transferKdtu,
    }
    totals.gaps.push({ kind: 'condition', label: '循环启动条件未满足，可分配产量为 0', amount: 1, unit: '项', cause: reason, nodeId: id })
  }
  totals.energy.supportedConsumedKJ = cleanZero(consumed)
  totals.energy.supportedGeneratedKJ = cleanZero(generated)
  totals.energy.supportedNetKJ = cleanZero(generated - consumed)
  totals.energy.averageSupportedNetW = cleanZero(totals.energy.supportedNetKJ * 1000 / 600)
  totals.supportedLaborPersonSeconds = cleanZero(totals.supportedLaborPersonSeconds)
  totals.supportedHeatKdtu = {
    exhaust: cleanZero(totals.supportedHeatKdtu.exhaust), self: cleanZero(totals.supportedHeatKdtu.self), transfer: cleanZero(totals.supportedHeatKdtu.transfer),
  }
  const remaining: GraphEvaluation['totals']['remainingByResource'] = {}
  for (const node of Object.values(nodes)) {
    for (const account of node.outputs) {
      if (account.remainderKg <= 1e-9) continue
      const item = remaining[account.resourceId] ?? { resourceId: account.resourceId, kgPerCycle: 0, kg: 0 }
      item.kgPerCycle += account.remainderKg
      item.kg += account.remainderKg
      remaining[account.resourceId] = item
    }
  }
  totals.remainingByResource = remaining
  return { ...evaluation, nodes, edges, totals }
}
