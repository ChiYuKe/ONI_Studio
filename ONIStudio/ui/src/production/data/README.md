# 生产目录数据包

这里是「生产计算」的**唯一规则数据源**。代码不内嵌动物、植物或建筑数值；更新游戏数据时只修改本目录并运行构建器。

## 目录结构

```text
data/
├── registry.json                 # 当前启用版本与所有可用版本
└── U60-766861/                   # 一个完整、可独立替换的数据版本
    ├── manifest.json             # 数据契约：schemaVersion、模块索引、数量声明
    ├── meta.json                 # 游戏版本、周期、来源与语言
    ├── dlcs.json                 # DLC 定义
    ├── resources.json            # 资源定义
    ├── audit-notes.json          # 审计说明
    ├── recipes/
    │   ├── continuous.json
    │   ├── batch.json
    │   ├── plant.json
    │   ├── critter.json
    │   ├── duplicant.json
    │   ├── geyser.json
    │   ├── natural.json
    │   ├── transition.json
    │   ├── material.json
    │   └── cooling.json
    ├── catalog.json              # 构建器生成：运行时合并数据，不手改
    └── integrity.json            # 构建器生成：模块 SHA-256，不手改
```

## 代码与数据边界

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 数据 | 本目录 | 版本、资源、DLC、规则、来源说明与数量声明 |
| 数据校验/组装 | `ONIStudio/ProductionCatalog/build-production-catalog.mjs` | 读取清单，校验契约与引用完整性，合并生成运行时数据 |
| 类型契约 | `ui/src/production/model.ts` | 资源、端口、配方、目录与图状态的 TypeScript 接口 |
| 运行时索引 | `ui/src/production/catalog.ts` | 把数据装入索引；不包含任何游戏规则 |
| 计算引擎 | `ui/src/production/calculate.ts` 等 | 连续、批次、植物、动物、间歇泉、相变等通用算法 |
| 类型绑定 | `ui/src/production/catalog.generated.ts` | 仅一行导入当前版本 `catalog.json`，不含业务数据 |
| 源码提取工具 | `ONIStudio/ProductionCatalog/tools/extract-u60.mjs` | 从本地只读参考生成候选规则的迁移工具，不是运行时数据源 |

## 更新游戏数据

1. 复制上一版本目录为新的游戏版本目录（例如 `U61-xxxxxx/`），保留稳定 ID。
2. 修改新目录的 `meta.json`、`manifest.json` 与对应规则模块；只改数值时不需要动代码。
3. 在 `registry.json` 中登记新版本，并把 `activeVersion` 切到新版本。
4. 在仓库根目录运行：

   ```powershell
   node ONIStudio/ProductionCatalog/build-production-catalog.mjs --version U61-xxxxxx --check
   node ONIStudio/ProductionCatalog/build-production-catalog.mjs --version U61-xxxxxx
   ```

5. 运行生产计算测试、前端构建与界面回归。构建器会生成 `catalog.json`、`integrity.json`、`catalog.generated.ts`、发布用规范 JSON 与覆盖审计。

## 数据约定

- **稳定 ID**：`recipe.id` 与 `resource.id` 是计算图和用户存档的稳定键；换版本时不要无故改名。
- **来源可追溯**：每条规则必须带 `source` 与 `basis`；自动提取或人工核对都应说明依据。
- **动物数量驱动**：`critter` 规则按成体数量计算，`outputs[].rate` 是每只成体的 kg/s（kg/周期 ÷ 600）；`runBehavior: "controllable"`、`switchable: false`，用户只填成体数量。非产出型动物 `outputs` 为空，不提供虚假的固定速率。
- **显式参数**：没有固定产率的来源不要编造默认值；用 `runBehavior: "natural"`、空 `rate` 与必填 `averageRate` 表示。
- **模块化**：配方按 `category` 分文件；新增类别需同时更新 `manifest.modules.recipes`、构建器枚举与 `model.ts` 类型。
- **材料来源**：`recipes/material.json` 由 `resources.json` 的每个资源生成一条 `material:<resourceId>` 外部来源规则；材料节点不绑定具体生产配方，填写实际平均供应速率后按 600 秒/周期换算。资源或名称更新时需同步该模块与 `manifest.counts`。
- 资源变更后可运行 `node ONIStudio/ProductionCatalog/tools/sync-material-rules.mjs` 重新生成材料模块并刷新清单数量，再执行构建器校验。
- **可校验**：`manifest.json` 中的 `counts` 必须与实际模块一致；构建器还会检查 ID 唯一性、端口资源引用、DLC 引用、枚举合法性与来源闭包。
- **版本隔离**：不要把不同游戏版本的资源或规则混进同一目录。需要兼容层时，优先新增版本目录或迁移工具，而不是在运行时写版本分支。

## 数据契约版本

当前 `schemaVersion` 为 **2**。`1` 是旧版单体 `catalog.U60-766861.json` 的临时 schema；`2` 引入清单、模块化配方与独立类型绑定。未来结构变更时递增 `schemaVersion`，并在 `ProductionCatalog/tools/` 中提供迁移器，不静默改变旧包语义。
