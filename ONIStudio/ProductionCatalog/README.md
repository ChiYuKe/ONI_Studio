# ProductionCatalog · 《缺氧》生产链目录（U60-766861）

本目录维护「生产计算」页面使用的版本化规则数据。运行时由前端引用 [`../ui/src/production/catalog.generated.ts`](../ui/src/production/catalog.generated.ts)，**不会读取本机游戏源码、安装目录或 Steam 资源**。

## 文件

| 文件 | 用途 |
| --- | --- |
| `build-production-catalog.mjs` | 生成器：读取仓库内 `SeedCatalog` / `SeedData` 快照与可选的 U60 反编译参考，输出目录、原始清点和覆盖审计。 |
| `catalog.U60-766861.json` | 规范 JSON，包含元数据、8 个 DLC 条目、333 个资源定义与 606 条规则（其中 36 种建筑/对象带有以 `source:` 开头的源码自动提取规则，共 93 条；另有手工核对的树木、核心建筑、服装制造机/纺织机、食物脱水机/充水机、淋浴间转换、食物压制器/配药桌/工作台/焊接台补漏与高级制造规则、30 种作物的 61 条收获规则、63 条自然/生态来源关系）。 |
| `raw-inventory.U60-766861.json` | 对 U60 `Assembly-CSharp/*Config.cs` 的原始清点（仅文件名、类名、DLC 标识与组件信号，不含游戏源码）。 |
| 覆盖审计 | 生成器输出的按包/规则覆盖报告保存在本地 `docs/PRODUCTION_CATALOG_AUDIT.md`，不随公开仓库发布。 |

## 重建

> 公开仓库不包含 `ONIStudio/SeedCatalog`、`ONIStudio/SeedData` 快照与 U60 反编译参考，这些输入只在本地维护；运行时只读取已生成的 `../ui/src/production/catalog.generated.ts`，无需这些输入。重建目录需在本地补齐上述输入。

在仓库根目录运行：

```powershell
node ONIStudio/ProductionCatalog/build-production-catalog.mjs --source "<U60反编译根目录，包含 Assembly-CSharp 与 Assembly-CSharp-firstpass>"
```

例如本机 U60 只读参考的根目录传给 `--source` 即可。传入后会重新扫描 `Assembly-CSharp` 的建筑配置，提取 `ElementConverter`、`EnergyGenerator` 与固定常量 `ComplexRecipe`，并与人工核对条目合并。省略 `--source` 只重建人工核对条目和内置喷口映射，不含源码自动提取的转换器/发电/制造建筑，不应把它当作完整目录发布。生成器只读取参考文件；不会运行《缺氧》进程、不会下载资源，也不会把参考目录写入生成产物。

脚本执行以下校验与操作：

1. 从 `ONIStudio/SeedCatalog/seed-elements.json` 建立元素资源 ID、中文名、英文名、物态与 SimHash；从 `ui/src/oniPalette.json` 取颜色。未出现在元素快照里的蛋壳、蟹壳、数据磁盘、堆肥原料、研究数据、织物、自充电电池显式登记；其他物品 prefab 从本地化 `.po` 的 `.NAME` 项补中文名，并保留稳定 ID。`BuildingWood` 是 U60 材料标签而非物品，不能伪造同名资源；它对应的真实元素是 `WoodLog`（木材），并兼容同样带标签的 `FabricatedWood` 与 `PalmWood`。
2. 从 `ONIStudio/SeedData/elements/*.yaml` 读取比热、低/高温相变阈值与次生产物比例，生成玩家手动选择的相变步骤。相变只给出阈值与比例，没有固定吞吐量。
3. 核心连续建筑、植物、小动物、复制人由生成器中的可追溯条目定义；另对 U60 建筑源码自动提取三类规则：单设备 `ElementConverter` 的额定输入/输出与耗电，`EnergyGenerator` 的燃料/排气/额定发电与排热，`ComplexRecipe` 固定常量批次配方的每批投入/产出/基础工时与设备功率。自动提取条目的 ID 以 `source:` 开头，保留来源配置文件名，无法可靠解析的动态循环或含运行时常量的配方不会被猜测。金属精炼器、玻璃熔炉、窑炉、分子熔炉、化学精炼器、碎石机动态分支按源码逐项转写并记录精确 `source`/`basis`。
4. 从 `SeedCatalog/seed-geysers.json` 与 U60 `GeyserGenericConfig.cs` 的类型到 `SimHashes` 映射生成喷口规则。液态 CO₂ 只产 `LiquidCarbonDioxide`，不会进入气态 CO₂ 的来源索引。
5. 写出 `ui/src/production/catalog.generated.ts`、规范 JSON、原始清点与覆盖审计。生成前会检查每条规则引用的资源 ID 都存在，缺失时直接失败，不用零值填充。

植物由 `ForestTreeConfig.cs` / `ForestTreeBranchConfig.cs`（乔木树，人工种植消耗污染水 70 kg/周期与泥土 10 kg/周期）、`SpaceTreeConfig.cs` / `SpaceTreeBranchConfig.cs`（DLC2 糖心树）等源码中的收获质量、2700 秒枝周期、最大枝数和灌溉/施肥速率计算。木材燃烧器、乙醇蒸馏器和营火按 U60 `BuildingWood` 标签生成 `WoodLog` 标准路线，并为 `FabricatedWood`、`PalmWood` 生成相同数值的燃料替代变体。
普通作物从 U60 配置中的 `Crop.CropVal`（产物、生长秒数、每次收获质量）及 `ExtendPlantToIrrigated` / `ExtendPlantToFertilizable` 的 `ConsumeInfo` 自动生成人工与野生（四分之一速率、无灌溉/施肥）规则，涵盖冰霜小麦、水草、毛刺花、夜幕菇、小吃芽等；数组变量形式的 `ConsumeInfo[]` 亦可解析。分支 prefab（如 ForestTreeBranch、SpaceTreeBranch）不当作独立种植作物；没有固定 `CropVal` 的植物不计入自动结果。哈奇规则将 `Hatch` 100 周期寿命与掉落 `Meat` 2 kg 均摊成 0.02 kg/周期旁产物，不宣称已模拟繁殖或全部肉类来源。

生成结束前会做来源闭包检查：被任何配方消耗的资源必须至少有一条产出规则。对没有固定产率配方的世界元素（44 条 `natural:*`）和生态/动物/废弃物产物（19 条 `ecological:*`，含磨损服装、磨损氧气面罩与蛋类等，全部为显式说明、无通用兜底）保留 `category: natural` 的来源关系；它们与间歇泉共用“必须填写实例长期平均 kg/s”的参数行为，不注入虚构产率，不按需无限供给。`BasicRefinedMetals`、`BuildingWood` 这类 U60 标签不是独立物品：前者解析为 Iron，后者解析为 WoodLog（并为另两个标签成员生成燃料替代）。`WormSuperFruit` 由虫果芽照料变体固定生产 1 kg/周期，不再列为生态占位。服装制造机 6 条配方的基础工时均 40 秒、480 W、需操作员，输出气压服/喷气服/铅服及其磨损修补路线。当前 333 个资源全部有中文显示名；`GarbageElectrobank` 移动电源废料、`GoldBellyCrown` 皇犸兔头冠与 `MissileLongRange` 宇宙内爆破弹保留英文原名作搜索别名。

## 版本更新原则

- 当前锁定 **U60-766861**，周期固定 600 秒。DLC 顺序和标识来自 U60 `DlcManager.cs`（本体 + `EXPANSION1_ID` + `DLC2_ID`–`DLC5_ID` + `COSMETIC1_ID`/`COSMETIC2_ID`），不要假定 DLC5 永远是最后一个包。
- 若换用更新的游戏版本，先更新 `ONIStudio/SeedCatalog` / `SeedData` 快照，再传入同版本反编译参考重建并对比新旧原始清点；不要把不同版本的数据混用后宣称已全量覆盖。
- 外观内容包 `COSMETIC1_ID`、`COSMETIC2_ID` 在 U60 没有独立生产规则，审计中明确登记为 0，而不是编造配方。
- 覆盖报告只把已收录且可计算的规则计为已实现。自动提取对多选一材料/燃料取首个候选（窑炉等另有代表性的煤炭/泥炭条目），动态材料列表、复制人/动物专属制造、自动化/火箭/太空设施与全量模组仍不完整；这些保留原始清点，不冒充全量覆盖。

## 运行时模块

| 模块 | 职责 |
| --- | --- |
| `production/model.ts` | 资源、配方、图节点、连线、视图与计算结果的数据契约；不依赖 React/DOM。 |
| `production/units.ts` | 质量流量单位统一、合法性校验、无舍入数值与显示格式化。 |
| `production/catalog.ts` | 加载生成目录，提供来源/用途/建筑三套索引、DLC 过滤与搜索。 |
| `production/calculate.ts` | 连续、批次、植物、小动物、复制人、喷口、相变与冷却的独立复算。 |
| `production/flow.ts` | 输出账本与按权重分配；始终满足 `产量 = 目标交付 + 下游分配 + 余量`。 |
| `production/graph.ts` | 从用户原始输入重算整图，处理需求反推、用途正推、补给、停供与按节点负荷。 |
| `production/startup.ts`、`production/cycles.ts` | SCC 循环识别、稳定回流收支、启动库存/设备门槛/供电检查与断线恢复。 |
| `production/power.ts`、`production/thermal.ts`、`production/schedule.ts`、`production/conditions.ts` | 并发电功率与储能、热转移与冷却去向、时段交集与工时、气压滞回/环境条件。 |
| `production/ProductionWorkspace.tsx`、`production.css` | 画布界面，接入 Studio 的侧栏、导航历史、主题、标题栏和状态栏。 |

## 验证入口

- 目录与计算单测：`node --experimental-strip-types --test ONIStudio/ui/production.test.mjs`
- 全套前端单测：`npm.cmd --prefix ONIStudio/ui test`
- 无头界面：`node ONIStudio/ui/browser/productionPage.test.mjs`
- 交付记录与命令结果保存在本地 `docs/PRODUCTION_CANVAS.md`，不随公开仓库发布。
