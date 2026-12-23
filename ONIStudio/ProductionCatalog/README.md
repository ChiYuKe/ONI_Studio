# ProductionCatalog · 《缺氧》生产链目录

本目录负责**版本化生产数据的校验、组装与发布**；游戏规则本身位于 [`../ui/src/production/data`](../ui/src/production/data)，计算代码位于 [`../ui/src/production`](../ui/src/production)。运行时只加载已组装的数据包，不读取本机游戏源码、安装目录或 Steam 资源。

## 架构

```text
ui/src/production/data/
├── registry.json                 当前启用版本
└── U60-766861/
    ├── manifest.json             数据契约与模块索引
    ├── meta.json / dlcs.json / resources.json / audit-notes.json
    ├── recipes/<category>.json   按类别拆分的规则数据
    ├── catalog.json              构建器生成：运行时合并数据
    └── integrity.json            构建器生成：模块 SHA-256
            │
            ▼  build-production-catalog.mjs（只校验、组装、写绑定，不含规则）
ui/src/production/catalog.generated.ts  →  仅导入当前版本的 catalog.json
ui/src/production/catalog.ts            →  通用索引
ui/src/production/calculate.ts 等       →  通用计算引擎
```

### 文件

| 文件 | 用途 |
| --- | --- |
| `build-production-catalog.mjs` | 通用构建器：读取 `registry.json` 指定版本，校验数据契约、ID 唯一性、资源/DLC 引用、数量声明与来源闭包，再生成运行时目录、类型绑定、发布用 JSON 与覆盖审计。 |
| `schema/catalog-package.schema.json` | 数据包清单 JSON Schema（schemaVersion 2）。 |
| `schema/catalog.schema.json` | 组装后目录 JSON Schema，供 IDE、外部工具或未来校验器使用。 |
| `catalog.U60-766861.json` | 当前版本的组装后目录快照（生成物），与运行时 `catalog.json` 相同，便于工具和审计读取。 |
| `raw-inventory.U60-766861.json` | 对 U60 `Assembly-CSharp/*Config.cs` 的原始清点（仅文件名、类名、DLC 标识与组件信号，不含游戏源码）。 |
| `tools/extract-u60.mjs` | 旧 U60 源码提取/迁移工具。只在准备新版本数据包时参考，需要本地 `SeedCatalog`/`SeedData` 快照与反编译参考（不随公开仓库发布）；其内置条目**不是**运行时数据源，不要在提取器里直接改规则。 |
| 覆盖审计 | 构建器输出的按包/规则报告保存在本地 `docs/PRODUCTION_CATALOG_AUDIT.md`，不随公开仓库发布。 |

## 构建

在仓库根目录运行：

```powershell
# 只校验当前 activeVersion
node ONIStudio/ProductionCatalog/build-production-catalog.mjs --check

# 校验并生成
node ONIStudio/ProductionCatalog/build-production-catalog.mjs

# 指定版本
node ONIStudio/ProductionCatalog/build-production-catalog.mjs --version U60-766861
```

构建器不读取游戏源码，也不需要 `--source`。完整数据位于 `ui/src/production/data/U60-766861/`，包含 333 个资源、985 条规则、8 个 DLC 定义：

- 连续建筑 39、批次 153、冷却 1、植物 67、小动物 60、复制人 1、间歇泉 29、自然来源 50、元素相变 252、材料外部来源 333。
- 材料菜单为每个资源提供一个 `material:<resourceId>` 外部来源节点；它只表示用户可自行提供的材料，不绑定具体设备或配方，填写实际平均供应速率 kg/s 后参与计算。
- 全部 60 种 U60 成体动物及变种；哈奇保留固定岩石食谱、排泄与出肉均摊；其余 59 种按成体数量自动换算每只动物的长期平均产出，12 种非产出型动物明确标记无固定物质产出。
- 被任何规则消耗的资源必须至少有一条产出规则；构建器会直接拒绝不满足来源闭包的包。
- 生成物：`ui/src/production/data/<version>/catalog.json`、`integrity.json`、`ui/src/production/catalog.generated.ts`、`catalog.<version>.json` 与覆盖审计。`catalog.json`、`integrity.json`、`catalog.generated.ts` 不应手改。

## 数据更新流程

1. 复制上一版本数据目录到新版本目录，保留稳定 ID；修改新版本的 `meta.json`、`manifest.json` 和对应 `recipes/*.json`。
2. 在 `ui/src/production/data/registry.json` 登记新版本并切换 `activeVersion`。
3. 运行 `--check` 与构建，修复所有校验错误后再提交。
4. 运行 `node --experimental-strip-types --test ONIStudio/ui/production.test.mjs`、`npm.cmd --prefix ONIStudio/ui test`、`node --experimental-strip-types --test ONIStudio/ui/browser/productionPage.test.mjs`，并按需重新部署界面。
5. 若 schema 结构需要变化，递增 `schemaVersion` 并提供迁移器；不要把新版本字段静默塞进旧包。

详细数据约定见 [`ui/src/production/data/README.md`](../ui/src/production/data/README.md)。

## 数据来源与范围说明

- 资源与规则依据 U60-766861 的 `SeedCatalog`、`SeedData` 和本地只读反编译参考整理；这些快照与参考只在本地维护，不随公开仓库发布，构建器本身只读取仓库内的 `ui/src/production/data/`。旧提取器保留了源码提取流程：从 `Assembly-CSharp` 建筑配置提取 `ElementConverter`、`EnergyGenerator` 与固定常量 `ComplexRecipe`；源码提取仅用于准备候选数据，不参与运行时。
- 自动提取对多选一材料/燃料取首个候选；动态材料列表、自动化/火箭/太空设施与全量模组仍不完整，不冒充全量覆盖。原始清点保存在 `raw-inventory.U60-766861.json`。
- 植物规则来自 U60 `Crop.CropVal`、生长秒数、收获质量与灌溉/施肥速率；分支 prefab 不当作独立作物。人工种植与野生（四分之一速率、无灌溉/施肥）分别生成。
- 动物规则按主要产物建模：排泄、剪毛、乳汁、出栏等；用户只需填写成体数量，程序按 U60 常量换算成 kg/周期；不模拟繁殖、幼体成长、饲喂与剪毛状态机。非产出型动物不虚构物质产出。
- 自然来源（无固定产率的世界元素）与生态/废弃物来源与间歇泉共用“必须填写实例长期平均 kg/s”的参数行为，不注入虚构产率。当前 333 个资源全部有中文显示名。
- 外观内容包 `COSMETIC1_ID`、`COSMETIC2_ID` 在 U60 没有独立生产规则，审计中登记为 0。

## 运行时模块

| 模块 | 职责 |
| --- | --- |
| `production/model.ts` | 资源、配方、清单、注册表、图节点、连线与结果的数据契约；不依赖 React/DOM。 |
| `production/units.ts` | 质量流量单位统一、合法性校验与显示格式化。 |
| `production/catalog.ts` | 加载生成目录，提供来源/用途/建筑索引、DLC 过滤与搜索。 |
| `production/calculate.ts` | 连续、批次、植物、小动物、复制人、喷口、相变与冷却的通用复算。 |
| `production/flow.ts`、`graph.ts` | 流量分配、需求反推、用途正推、补给与整图重算。 |
| `production/startup.ts`、`cycles.ts` | SCC 循环识别、稳定回流收支、启动库存/设备门槛/供电检查。 |
| `production/power.ts`、`thermal.ts`、`schedule.ts`、`conditions.ts` | 并发电功率与储能、热转移、时段交集、环境条件。 |
| `production/ProductionWorkspace.tsx`、`production.css` | 画布界面。 |

## 验证入口

- 数据校验：`node ONIStudio/ProductionCatalog/build-production-catalog.mjs --check`
- 目录与计算单测：`node --experimental-strip-types --test ONIStudio/ui/production.test.mjs`
- 全套前端单测：`npm.cmd --prefix ONIStudio/ui test`
- 无头界面：`node --experimental-strip-types --test ONIStudio/ui/browser/productionPage.test.mjs`
- 交付记录与命令结果保存在本地 `docs/PRODUCTION_CANVAS.md`，不随公开仓库发布。
