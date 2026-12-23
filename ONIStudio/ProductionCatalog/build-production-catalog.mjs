#!/usr/bin/env node
// Production catalog builder: versioned data package -> validated runtime catalog.
// Usage:
//   node ONIStudio/ProductionCatalog/build-production-catalog.mjs [--version <id>] [--check]
// Data lives under ONIStudio/ui/src/production/data/<version>/ and is the single
// source of truth. This script contains no game rules; it validates the package,
// assembles the runtime bundle and writes a thin typed binding for the UI.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../..')
const ui = path.join(repo, 'ONIStudio/ui')
const dataRoot = path.join(ui, 'src/production/data')
const docs = path.join(repo, 'docs')

const CATEGORIES = ['batch', 'continuous', 'cooling', 'critter', 'duplicant', 'geyser', 'natural', 'plant', 'transition', 'material']
const PRODUCER_KINDS = ['building', 'plant', 'critter', 'duplicant', 'geyser', 'element', 'process']
const UNITS = ['台', '株', '棵', '只', '名', '口', '份', '处']
const STATES = ['Solid', 'Liquid', 'Gas', 'Vacuum', 'Special']
const RUN_BEHAVIORS = ['controllable', 'continuous', 'natural', 'cyclic', 'instant']
const MODES = ['onDemand', 'fullLoad', 'natural']

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: node ONIStudio/ProductionCatalog/build-production-catalog.mjs [--version <id>] [--check]')
  process.exit(0)
}
const checkOnly = args.includes('--check')
const versionArgIndex = args.indexOf('--version')
const requestedVersion = versionArgIndex >= 0 ? args[versionArgIndex + 1] : null

const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const writeJson = (file, value) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}
const fail = message => { throw new Error(message) }
const assert = (condition, message) => { if (!condition) fail(message) }
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const nonEmptyString = value => typeof value === 'string' && value.trim().length > 0
const finiteNonNegative = value => value == null || (typeof value === 'number' && Number.isFinite(value) && value >= 0)
const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex')

function loadRegistry() {
  const file = path.join(dataRoot, 'registry.json')
  assert(existsSync(file), `缺少数据注册表：${path.relative(repo, file)}`)
  const registry = readJson(file)
  assert(isObject(registry) && nonEmptyString(registry.activeVersion), '数据注册表必须包含 activeVersion')
  assert(Array.isArray(registry.versions) && registry.versions.length > 0, '数据注册表必须包含 versions 数组')
  for (const entry of registry.versions) {
    assert(nonEmptyString(entry.id) && nonEmptyString(entry.path), '数据注册表版本条目必须包含 id 与 path')
    assert(Number.isInteger(entry.schemaVersion) && entry.schemaVersion > 0, `版本 ${entry.id} 缺少有效 schemaVersion`)
  }
  assert(registry.versions.some(entry => entry.id === registry.activeVersion), 'activeVersion 不在 versions 中')
  return registry
}

function validatePort(port, context, resourceIds, role) {
  assert(isObject(port), `${context} 的 ${role} 端口必须是对象`)
  assert(nonEmptyString(port.id), `${context} 存在缺少 id 的 ${role} 端口`)
  assert(nonEmptyString(port.resourceId), `${context}.${port.id} 缺少 resourceId`)
  assert(resourceIds.has(port.resourceId), `${context}.${port.id} 引用了未知资源 ${port.resourceId}`)
  assert(finiteNonNegative(port.rate), `${context}.${port.id} 的 rate 必须是非负有限数值或 null`)
  assert(finiteNonNegative(port.amount), `${context}.${port.id} 的 amount 必须是非负有限数值或 null`)
}

function validateRecipe(recipe, category, context, dlcIds, resourceIds) {
  assert(isObject(recipe), `${context} 必须是对象`)
  assert(nonEmptyString(recipe.id), `${context} 缺少 id`)
  assert(nonEmptyString(recipe.name), `${recipe.id} 缺少 name`)
  assert(recipe.category === category, `${recipe.id} 的 category=${recipe.category} 与所在模块 ${category} 不一致`)
  assert(CATEGORIES.includes(recipe.category), `${recipe.id} 使用了未知 category`)
  assert(nonEmptyString(recipe.producerId) && nonEmptyString(recipe.producerName), `${recipe.id} 缺少 producerId/producerName`)
  assert(PRODUCER_KINDS.includes(recipe.producerKind), `${recipe.id} 使用了未知 producerKind=${recipe.producerKind}`)
  assert(UNITS.includes(recipe.unit), `${recipe.id} 使用了未知单位=${recipe.unit}`)
  assert(nonEmptyString(recipe.source), `${recipe.id} 缺少 source 来源追溯`)
  assert(nonEmptyString(recipe.basis), `${recipe.id} 缺少 basis 计算依据`)
  assert(recipe.version === undefined || nonEmptyString(recipe.version), `${recipe.id} 的 version 无效`)
  assert(Array.isArray(recipe.inputs) && Array.isArray(recipe.outputs), `${recipe.id} 的 inputs/outputs 必须是数组`)
  for (const port of recipe.inputs) validatePort(port, recipe.id, resourceIds, 'input')
  for (const port of recipe.outputs) validatePort(port, recipe.id, resourceIds, 'output')
  const portIds = [...recipe.inputs, ...recipe.outputs].map(port => port.id)
  assert(new Set(portIds).size === portIds.length, `${recipe.id} 的端口 id 重复`)
  for (const field of ['requiredDlc', 'forbiddenDlc']) {
    if (recipe[field] !== undefined) {
      assert(Array.isArray(recipe[field]), `${recipe.id}.${field} 必须是数组`)
      for (const id of recipe[field]) assert(dlcIds.has(id), `${recipe.id}.${field} 引用了未知 DLC ${id}`)
    }
  }
  if (recipe.runBehavior !== undefined) assert(RUN_BEHAVIORS.includes(recipe.runBehavior), `${recipe.id} 使用了未知 runBehavior`)
  if (recipe.defaultMode !== undefined) assert(MODES.includes(recipe.defaultMode), `${recipe.id} 使用了未知 defaultMode`)
  for (const field of ['powerW', 'generatedW', 'exhaustKdtu', 'selfHeatKdtu', 'workSeconds', 'defaultAverageRate']) {
    if (recipe[field] !== undefined) assert(finiteNonNegative(recipe[field]), `${recipe.id}.${field} 必须是非负有限数值或 null`)
  }
  if (recipe.temperatureDeltaK !== undefined && recipe.temperatureDeltaK !== null) {
    assert(typeof recipe.temperatureDeltaK === 'number' && Number.isFinite(recipe.temperatureDeltaK), `${recipe.id}.temperatureDeltaK 必须是有限数值或 null`)
  }
  if (recipe.conditions !== undefined) {
    assert(Array.isArray(recipe.conditions), `${recipe.id}.conditions 必须是数组`)
    for (const condition of recipe.conditions) {
      assert(isObject(condition) && nonEmptyString(condition.id) && nonEmptyString(condition.label) && nonEmptyString(condition.kind), `${recipe.id} 存在无效 condition`)
    }
  }
  for (const field of ['notes', 'tags']) {
    if (recipe[field] !== undefined) assert(Array.isArray(recipe[field]) && recipe[field].every(nonEmptyString), `${recipe.id}.${field} 必须是字符串数组`)
  }
}

function validatePackage(versionEntry) {
  const dir = path.join(dataRoot, versionEntry.path)
  const manifestFile = path.join(dir, 'manifest.json')
  assert(existsSync(manifestFile), `缺少数据包清单：${path.relative(repo, manifestFile)}`)
  const manifest = readJson(manifestFile)
  assert(isObject(manifest), `${versionEntry.id} manifest 必须是对象`)
  assert(manifest.schemaVersion === versionEntry.schemaVersion, `${versionEntry.id} manifest.schemaVersion 与注册表不一致`)
  assert(manifest.schemaVersion === 2, `${versionEntry.id} 需要 schemaVersion 2`)
  assert(manifest.dataVersion === versionEntry.id, `${versionEntry.id} manifest.dataVersion 与注册表不一致`)
  assert(nonEmptyString(manifest.gameVersion), `${versionEntry.id} manifest 缺少 gameVersion`)
  assert(Number.isFinite(manifest.periodSeconds) && manifest.periodSeconds > 0, `${versionEntry.id} periodSeconds 无效`)
  assert(isObject(manifest.modules), `${versionEntry.id} manifest 缺少 modules`)
  for (const key of ['meta', 'dlcs', 'resources', 'recipes', 'auditNotes']) assert(manifest.modules[key], `${versionEntry.id} manifest 缺少 modules.${key}`)
  assert(isObject(manifest.modules.recipes) && Object.keys(manifest.modules.recipes).length > 0, `${versionEntry.id} manifest 缺少 recipes 模块映射`)

  const readModule = relative => {
    const file = path.join(dir, relative)
    assert(existsSync(file), `${versionEntry.id} 缺少模块文件 ${relative}`)
    return readJson(file)
  }
  const meta = readModule(manifest.modules.meta)
  const dlcs = readModule(manifest.modules.dlcs)
  const resources = readModule(manifest.modules.resources)
  const auditNotes = readModule(manifest.modules.auditNotes)
  assert(isObject(meta) && meta.version === manifest.dataVersion && meta.gameVersion === manifest.gameVersion, `${versionEntry.id} meta 与 manifest 不一致`)
  assert(Array.isArray(dlcs) && dlcs.length > 0, `${versionEntry.id} dlcs 必须是非空数组`)
  assert(Array.isArray(resources) && resources.length > 0, `${versionEntry.id} resources 必须是非空数组`)
  assert(Array.isArray(auditNotes) && auditNotes.every(nonEmptyString), `${versionEntry.id} auditNotes 必须是字符串数组`)

  const dlcIds = new Set()
  for (const dlc of dlcs) {
    assert(isObject(dlc) && typeof dlc.id === 'string' && nonEmptyString(dlc.name) && nonEmptyString(dlc.short), `${versionEntry.id} 存在无效 DLC 定义`)
    assert(!dlcIds.has(dlc.id), `重复 DLC id：${dlc.id}`)
    dlcIds.add(dlc.id)
  }
  const resourceIds = new Set()
  for (const resource of resources) {
    assert(isObject(resource) && nonEmptyString(resource.id) && nonEmptyString(resource.name), `${versionEntry.id} 存在无效资源定义`)
    assert(!resourceIds.has(resource.id), `重复资源 id：${resource.id}`)
    assert(STATES.includes(resource.state), `资源 ${resource.id} 使用了未知 state=${resource.state}`)
    assert(Number.isFinite(resource.hash), `资源 ${resource.id} 缺少有效 hash`)
    assert(nonEmptyString(resource.color), `资源 ${resource.id} 缺少颜色`)
    resourceIds.add(resource.id)
  }

  const recipes = []
  const recipeIds = new Set()
  const categoryCounts = {}
  const moduleCategories = Object.keys(manifest.modules.recipes).sort()
  assert(moduleCategories.every(category => CATEGORIES.includes(category)), `${versionEntry.id} recipes 模块包含未知分类`)
  for (const category of moduleCategories) {
    const list = readModule(manifest.modules.recipes[category])
    assert(Array.isArray(list), `${versionEntry.id} ${category} 配方模块必须是数组`)
    categoryCounts[category] = list.length
    for (const recipe of list) {
      validateRecipe(recipe, category, `${versionEntry.id}/${category}/${recipe?.id ?? '?'}`, dlcIds, resourceIds)
      assert(!recipeIds.has(recipe.id), `重复配方 id：${recipe.id}`)
      recipeIds.add(recipe.id)
      recipes.push(recipe)
    }
  }
  const declaredCounts = manifest.counts ?? {}
  assert(declaredCounts.resources === resources.length, `${versionEntry.id} 资源数量与 manifest.counts 不一致`)
  assert(declaredCounts.recipes === recipes.length, `${versionEntry.id} 配方数量与 manifest.counts 不一致`)
  for (const [category, count] of Object.entries(categoryCounts)) {
    assert(declaredCounts.byCategory?.[category] === count, `${versionEntry.id} ${category} 数量与 manifest.counts 不一致`)
  }
  assert(Object.keys(declaredCounts.byCategory ?? {}).length === moduleCategories.length, `${versionEntry.id} manifest.counts.byCategory 与模块不一致`)

  const produced = new Set(recipes.flatMap(recipe => recipe.outputs.map(port => port.resourceId)))
  const missingSources = [...new Set(recipes.flatMap(recipe => recipe.inputs.map(port => port.resourceId)))].filter(id => !produced.has(id)).sort()
  assert(missingSources.length === 0, `${versionEntry.id} 存在没有来源规则的被消耗资源：${missingSources.join(', ')}`)

  recipes.sort((a, b) => a.id.localeCompare(b.id))
  const ruleCounts = Object.fromEntries(CATEGORIES.map(category => [category, categoryCounts[category] ?? 0]))
  const dlcCounts = {}
  for (const dlc of dlcs) dlcCounts[dlc.id || 'base'] = recipes.filter(recipe => dlc.id === '' ? !(recipe.requiredDlc?.length) : recipe.requiredDlc?.includes(dlc.id)).length
  const sourceInventory = manifest.sourceInventory ?? {}
  const audit = {
    version: manifest.dataVersion,
    generatedAt: manifest.generatedAt,
    sourceSnapshot: manifest.gameVersion,
    ruleCounts,
    dlcCounts,
    ...(Number.isFinite(sourceInventory.configFileCount) ? { sourceConfigCount: sourceInventory.configFileCount } : {}),
    ...(Number.isFinite(sourceInventory.productionCandidateCount) ? { productionCandidateCount: sourceInventory.productionCandidateCount } : {}),
    notes: auditNotes,
  }
  const catalog = {
    meta: {
      version: manifest.dataVersion,
      gameVersion: manifest.gameVersion,
      schema: manifest.schemaVersion,
      generatedAt: manifest.generatedAt,
      source: meta.source,
      periodSeconds: manifest.periodSeconds,
      locale: manifest.locale ?? meta.locale ?? 'zh-CN',
    },
    dlcs,
    resources,
    recipes: recipes.map(recipe => ({ ...recipe, version: recipe.version ?? manifest.gameVersion })),
    audit,
  }
  const moduleFiles = [manifest.modules.meta, manifest.modules.dlcs, manifest.modules.resources, ...Object.values(manifest.modules.recipes), manifest.modules.auditNotes]
  const integrity = {
    algorithm: 'sha256',
    files: Object.fromEntries(moduleFiles.map(relative => [relative, sha256(path.join(dir, relative))])),
  }
  return { dir, manifest, meta, dlcs, resources, recipes, auditNotes, catalog, integrity, ruleCounts, dlcCounts }
}

function renderAuditDoc(pkg) {
  const { manifest, catalog, ruleCounts, dlcCounts, integrity } = pkg
  const categoryTable = CATEGORIES.map(category => `| ${category} | ${ruleCounts[category] ?? 0} |`).join('\n')
  const dlcTable = catalog.dlcs.map(dlc => `| ${dlc.id || 'base'} | ${dlc.name} | ${dlc.cosmetic ? '外观包（无独立规则）' : dlcCounts[dlc.id || 'base']} |`).join('\n')
  return [
    `# 生产链目录与 ${manifest.gameVersion} 覆盖审计`,
    '',
    `- 数据版本：\`${manifest.dataVersion}\`；游戏版本：\`${manifest.gameVersion}\`；周期：${manifest.periodSeconds} 秒。`,
    `- 规范数据包：\`ONIStudio/ui/src/production/data/${manifest.dataVersion}/\`；运行时产物：\`ONIStudio/ui/src/production/data/${manifest.dataVersion}/catalog.json\`；类型绑定：\`ONIStudio/ui/src/production/catalog.generated.ts\`。`,
    `- 资源 ${catalog.resources.length} 个，规则 ${catalog.recipes.length} 条，DLC ${catalog.dlcs.length} 个。`,
    '',
    '## 规则统计',
    '',
    '| 类别 | 数量 |',
    '| --- | ---: |',
    categoryTable,
    '',
    '## 内容包分项',
    '',
    '| 包 ID | 名称 | 已收录规则数 |',
    '| --- | --- | ---: |',
    dlcTable,
    '',
    '## 数据包模块',
    '',
    `- meta: \`${manifest.modules.meta}\``,
    `- dlcs: \`${manifest.modules.dlcs}\``,
    `- resources: \`${manifest.modules.resources}\``,
    ...Object.entries(manifest.modules.recipes).map(([category, file]) => `- recipes/${category}: \`${file}\``),
    `- auditNotes: \`${manifest.modules.auditNotes}\``,
    '',
    '## 审计说明',
    '',
    ...catalog.audit.notes.map(note => `- ${note}`),
    '',
    '## 完整性',
    '',
    `- 模块文件 SHA-256 记录在 \`ONIStudio/ui/src/production/data/${manifest.dataVersion}/integrity.json\`（${Object.keys(integrity.files).length} 个模块）。`,
    '- 构建器在组装前校验清单、引用完整性、资源/配方 ID 唯一性、端口引用、DLC 引用、数量声明与来源闭包。',
    '',
  ].join('\n')
}

const registry = loadRegistry()
const versionId = requestedVersion ?? registry.activeVersion
const versionEntry = registry.versions.find(entry => entry.id === versionId)
assert(versionEntry, `数据注册表中没有版本 ${versionId}`)
const pkg = validatePackage(versionEntry)
console.log(`Validated ${versionId}: ${pkg.catalog.recipes.length} recipes, ${pkg.catalog.resources.length} resources, ${pkg.catalog.dlcs.length} DLCs`)
if (checkOnly) process.exit(0)

const catalogDir = pkg.dir
const catalogFile = path.join(catalogDir, 'catalog.json')
const generatedFile = path.join(ui, 'src/production/catalog.generated.ts')
const publishedFile = path.join(here, `catalog.${versionId}.json`)
writeJson(catalogFile, pkg.catalog)
writeJson(publishedFile, pkg.catalog)
writeJson(path.join(catalogDir, 'integrity.json'), pkg.integrity)
writeFileSync(generatedFile,
  `// Generated by ONIStudio/ProductionCatalog/build-production-catalog.mjs. Do not edit by hand.\n` +
  `import type { CatalogData } from './model.ts'\n` +
  `import catalogData from './data/${versionId}/catalog.json' with { type: 'json' }\n\n` +
  `export const generatedCatalog = catalogData as unknown as CatalogData\n`)
mkdirSync(docs, { recursive: true })
writeFileSync(path.join(docs, 'PRODUCTION_CATALOG_AUDIT.md'), renderAuditDoc(pkg))
console.log(`Active version: ${registry.activeVersion}; built ${path.relative(repo, catalogFile)} and ${path.relative(repo, generatedFile)}`)
