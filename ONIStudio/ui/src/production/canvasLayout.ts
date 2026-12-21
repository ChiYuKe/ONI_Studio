import type { ProductionGraphState } from './model'

type Sizes = Record<string, { w: number; h: number }>

// Return links are routed outside the main left-to-right production chain.
export function arrangeColumns(graph: ProductionGraphState, sizes: Sizes) {
  const { nodes, edges } = graph
  const columns = new Map<string, number>()
  // Longest upstream distance, bounded for cyclic graphs.
  const pending = [...nodes]
  while (pending.length) {
    let i = pending.findIndex(n => edges.every(e =>
      e.kind === 'return' || e.toNode !== n.id || columns.has(e.fromNode)))
    if (i < 0) i = 0
    const [node] = pending.splice(i, 1)
    const parents = edges.filter(e => e.kind !== 'return' && e.toNode === node.id)
    columns.set(node.id, Math.max(0, ...parents.map(e => (columns.get(e.fromNode) ?? -1) + 1)))
  }
  const height = (id: string) => (sizes[id]?.h ?? 280) + 36
  const positions = new Map<string, { x: number; y: number }>()
  for (const col of new Set(columns.values())) {
    const group = nodes.filter(n => columns.get(n.id) === col).sort((a,b) => a.y - b.y)
    let y = -group.reduce((sum,n) => sum + height(n.id), 0) / 2
    for (const n of group) {
      positions.set(n.id, { x: col * 460, y })
      y += height(n.id)
    }
  }
  return positions
}
