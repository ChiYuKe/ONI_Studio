#!/usr/bin/env node
// Regenerate recipes/material.json from a version's resources.json and refresh
// manifest counts. Run after editing resources; then run the catalog builder.
// Usage: node ONIStudio/ProductionCatalog/tools/sync-material-rules.mjs [version]

import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../../..')
const dataRoot = path.join(repo, 'ONIStudio/ui/src/production/data')
const registry = JSON.parse(readFileSync(path.join(dataRoot, 'registry.json'), 'utf8'))
const version = process.argv[2] ?? registry.activeVersion
const dir = path.join(dataRoot, version)
const resources = JSON.parse(readFileSync(path.join(dir, 'resources.json'), 'utf8'))
const stateLabels = { Solid: '固态', Liquid: '液态', Gas: '气态', Vacuum: '真空', Special: '特殊' }
const nameCounts = new Map()
for (const resource of resources) nameCounts.set(resource.name, (nameCounts.get(resource.name) ?? 0) + 1)

const recipes = resources.map(resource => {
  const stateLabel = stateLabels[resource.state] ?? resource.state
  return {
    id: `material:${resource.id}`,
    name: resource.name,
    variant: `材料来源 · ${stateLabel}${nameCounts.get(resource.name) > 1 ? ` · ${resource.id}` : ''}`,
    category: 'material',
    producerId: `material:${resource.id}`,
    producerName: resource.name,
    producerKind: 'process',
    unit: '份',
    iconKey: resource.id,
    ...(resource.dlc ? { requiredDlc: [resource.dlc] } : {}),
    inputs: [],
    outputs: [{ id: `out:${resource.id}`, resourceId: resource.id, rate: null, label: resource.name }],
    runBehavior: 'natural',
    switchable: false,
    defaultMode: 'natural',
    throughputFixed: false,
    source: `${version} 资源定义（材料外部来源，非游戏固定配方）`,
    version,
    basis: '材料来源用于填写用户实际可提供的长期平均供应量（kg/s），按 600 秒/周期换算；不宣称游戏内存在固定产率配方。',
    notes: ['材料来源不绑定具体生产设备或配方；需要计算上游生产链时，请使用对应建筑、植物、动物、间歇泉或元素变化来源。'],
    tags: ['材料', stateLabel, resource.name],
  }
}).sort((a, b) => a.id.localeCompare(b.id))

const manifestFile = path.join(dir, 'manifest.json')
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
manifest.modules.recipes.material = 'recipes/material.json'
manifest.counts.byCategory.material = recipes.length
manifest.counts.recipes = Object.values(manifest.counts.byCategory).reduce((sum, count) => sum + count, 0)
writeFileSync(path.join(dir, 'recipes/material.json'), JSON.stringify(recipes, null, 2) + '\n')
writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
console.log(`Synced ${recipes.length} material source rules for ${version}`)
