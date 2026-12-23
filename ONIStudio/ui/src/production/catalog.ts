import type {
  CatalogData, CatalogSelection, DlcDef, DlcId, ElementState, GameMode, RecipeDef, ResourceDef,
} from './model.ts'
import { generatedCatalog } from './catalog.generated.ts'

export const STATE_LABELS: Record<ElementState, string> = {
  Solid: '固态', Liquid: '液态', Gas: '气态', Vacuum: '真空', Special: '特殊',
}

export const CATEGORY_LABELS: Record<RecipeDef['category'], string> = {
  continuous: '连续运行', batch: '按批加工', plant: '植物', critter: '小动物', duplicant: '复制人', geyser: '间歇泉', natural: '自然来源', transition: '元素变化', cooling: '冷却设备', material: '材料',
}

export const GAME_MODE_LABELS: Record<GameMode, string> = {
  survival: '生存', nosweat: '无压力', sandbox: '沙盒',
}

export interface RecipeAvailability {
  available: boolean
  missingDlcs: DlcId[]
  gameModeMismatch: boolean
}

export class ProductionCatalog {
  readonly data: CatalogData
  readonly meta: CatalogData['meta']
  readonly dlcs: DlcDef[]
  readonly resources: ResourceDef[]
  readonly recipes: RecipeDef[]
  readonly resourceById: Map<string, ResourceDef>
  readonly recipeById: Map<string, RecipeDef>
  private readonly byOutput = new Map<string, RecipeDef[]>()
  private readonly byInput = new Map<string, RecipeDef[]>()
  private readonly byProducer = new Map<string, RecipeDef[]>()

  constructor(data: CatalogData = generatedCatalog) {
    this.data = data
    this.meta = data.meta
    this.dlcs = data.dlcs
    this.resources = data.resources
    this.recipes = data.recipes
    this.resourceById = new Map(data.resources.map(resource => [resource.id, resource]))
    this.recipeById = new Map(data.recipes.map(recipe => [recipe.id, recipe]))
    for (const recipe of data.recipes) {
      for (const port of recipe.outputs) {
        const list = this.byOutput.get(port.resourceId) ?? []
        list.push(recipe)
        this.byOutput.set(port.resourceId, list)
      }
      for (const port of recipe.inputs) {
        const list = this.byInput.get(port.resourceId) ?? []
        list.push(recipe)
        this.byInput.set(port.resourceId, list)
      }
      const list = this.byProducer.get(recipe.producerId) ?? []
      list.push(recipe)
      this.byProducer.set(recipe.producerId, list)
    }
  }

  resource(id: string): ResourceDef {
    return this.resourceById.get(id) ?? {
      id, name: id, state: 'Special', hash: 0, color: '#888888', altNames: [],
    }
  }

  recipe(id: string): RecipeDef | undefined {
    return this.recipeById.get(id)
  }

  requireRecipe(id: string): RecipeDef {
    const recipe = this.recipeById.get(id)
    if (!recipe) throw new Error(`未找到配方：${id}`)
    return recipe
  }

  dlc(id: DlcId): DlcDef | undefined {
    return this.dlcs.find(item => item.id === id)
  }

  isAvailable(recipe: RecipeDef, selection: CatalogSelection): RecipeAvailability {
    const enabled = new Set<DlcId>(selection.dlcs)
    const missingDlcs = (recipe.requiredDlc ?? []).filter(id => !enabled.has(id))
    const forbidden = (recipe.forbiddenDlc ?? []).some(id => enabled.has(id))
    const gameModeMismatch = Boolean(recipe.gameModes?.length && !recipe.gameModes.includes(selection.gameMode))
    return { available: missingDlcs.length === 0 && !forbidden && !gameModeMismatch, missingDlcs, gameModeMismatch }
  }

  /** All recipes that can emit a resource, including by-products. State is intentionally NOT relaxed. */
  sourcesOf(resourceId: string, selection?: CatalogSelection): RecipeDef[] {
    const list = this.byOutput.get(resourceId) ?? []
    return selection ? list.filter(recipe => this.isAvailable(recipe, selection).available) : [...list]
  }

  /** All recipes that can consume a resource. A resource may fill more than one input port. */
  usesOf(resourceId: string, selection?: CatalogSelection): RecipeDef[] {
    const list = this.byInput.get(resourceId) ?? []
    return selection ? list.filter(recipe => this.isAvailable(recipe, selection).available) : [...list]
  }

  /** Search producers by localized building/entity name or id. Returns one entry per recipe variant. */
  recipesForProducer(query: string, selection?: CatalogSelection): RecipeDef[] {
    const needle = query.trim().toLocaleLowerCase()
    const seen = new Set<string>()
    const out: RecipeDef[] = []
    for (const recipe of this.recipes) {
      if (recipe.producerKind === 'element' || recipe.producerKind === 'geyser') continue
      const haystack = [recipe.producerName, recipe.name, recipe.producerId, recipe.variant ?? ''].join(' ').toLocaleLowerCase()
      if (needle && !haystack.includes(needle)) continue
      if (selection && !this.isAvailable(recipe, selection).available) continue
      const key = recipe.id
      if (seen.has(key)) continue
      seen.add(key)
      out.push(recipe)
    }
    return out
  }

  /** Distinct producer groups for building-oriented pickers. */
  producerNames(selection?: CatalogSelection): { producerId: string; name: string; recipes: RecipeDef[] }[] {
    const groups = new Map<string, { producerId: string; name: string; recipes: RecipeDef[] }>()
    for (const recipe of this.recipes) {
      if (recipe.producerKind === 'element' || recipe.producerKind === 'geyser') continue
      if (selection && !this.isAvailable(recipe, selection).available) continue
      const group = groups.get(recipe.producerId) ?? { producerId: recipe.producerId, name: recipe.producerName, recipes: [] }
      group.recipes.push(recipe)
      groups.set(recipe.producerId, group)
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }

  /** Search resources by Chinese name, English id or aliases. State remains part of the result. */
  searchResources(query: string, filter?: { state?: ElementState | null; dlc?: CatalogSelection }): ResourceDef[] {
    const needle = query.trim().toLocaleLowerCase()
    const list = this.resources.filter(resource => {
      if (filter?.state && resource.state !== filter.state) return false
      if (!needle) return true
      return [resource.name, resource.id, ...(resource.altNames ?? [])].some(text => text.toLocaleLowerCase().includes(needle))
    })
    return list.sort((a, b) => resourceRank(a, needle) - resourceRank(b, needle) || a.name.localeCompare(b.name, 'zh-CN'))
  }

  /** Inputs in the catalog by resource id (used by diagnostics and tests). */
  allInputsOf(resourceId: string): { recipe: RecipeDef; portId: string }[] {
    return (this.byInput.get(resourceId) ?? []).flatMap(recipe => recipe.inputs.filter(port => port.resourceId === resourceId).map(port => ({ recipe, portId: port.id })))
  }

  allOutputsOf(resourceId: string): { recipe: RecipeDef; portId: string }[] {
    return (this.byOutput.get(resourceId) ?? []).flatMap(recipe => recipe.outputs.filter(port => port.resourceId === resourceId).map(port => ({ recipe, portId: port.id })))
  }
}

function resourceRank(resource: ResourceDef, needle: string): number {
  if (!needle) return 0
  if (resource.name.toLocaleLowerCase() === needle) return 0
  if (resource.id.toLocaleLowerCase() === needle) return 1
  if (resource.name.toLocaleLowerCase().startsWith(needle)) return 2
  if ((resource.altNames ?? []).some(name => name.toLocaleLowerCase() === needle)) return 3
  return 4
}

/** Singleton used by the UI and calculators. Tests may construct isolated catalogs. */
export const productionCatalog = new ProductionCatalog(generatedCatalog)

export function describeDlcRequirement(recipe: RecipeDef, selection?: CatalogSelection): string {
  const required = recipe.requiredDlc ?? []
  if (!required.length) return '本体'
  const missing = selection ? required.filter(id => !selection.dlcs.includes(id)) : []
  if (!missing.length) return productionCatalog.dlc(required[0])?.short ?? required.join(' + ')
  return `需要${missing.map(id => productionCatalog.dlc(id)?.name ?? id).join('、')}`
}
