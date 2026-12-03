# 交易数据更新与验收

适用于问道 PoE1 国服和国际服市集数据。维护者在仓库根目录运行以下命令。刷新脚本使用 Node.js 18+ 的内置模块，构建插件时使用仓库指定的 Node.js 与 pnpm 版本。

首次从源码构建可先运行 `pnpm trade:refresh` 生成本地目录。要复现已记录的版本，可用 `pnpm trade:restore` 获取并校验固定快照。

## 1. 确认当前快照

```sh
node trade-data/refresh.mjs --verify
```

记下打印的旧快照 ID，供回滚使用。校验会读取六份原始文件，核对结构、条目数、字节数、SHA-256 和两级清单的一致性。快照 ID 由 UTC 时间和六个文件摘要派生。原始文件按接口响应字节保存。

## 2. 下载候选快照

```sh
node trade-data/refresh.mjs --stage
```

脚本按顺序匿名请求两个官方域名的 `/api/trade/data/items`、`stats`、`filters`。六个响应全部通过校验后，才把候选写入 `trade-data/snapshots/<新 ID>/`。`--stage` 保留当前生效版本。HTTP 429 会按 `Retry-After` 等待，最多重试两次；超时、非 JSON、缺字段或摘要异常时，先处理报错再重新抓取。维护过程不需要玩家 Cookie。

| 文件 | 发布前核对项 |
|---|---|
| `items_cn.json`、`items_intl.json` | 国服物品名和底材、国际服 `Goldrim` 和 `Leather Cap` 能精确对应。保留同名不同底材和带 `disc` 的变体。 |
| `stats_cn.json`、`stats_intl.json` | 核对常用 stat ID、目标服文案、选项和译文。同一 ID 的另一服文案仅用来辅助检索。 |
| `filters_cn.json`、`filters_intl.json` | 核对 `status_filters.status`、`type_filters.category`、`type_filters.rarity` 和 `misc_filters.foil_variation` 的 ID、显示名及空选项。保留字符串 `"0"`。 |

比较新旧快照清单中的 `counts` 和 `raw`。脚本会提示下降超过 5% 的类别，需结合源响应判定是官方删项还是格式变化。若官方移除了现行默认 status，校验会停止；应核对官方选项，更新代码里的默认状态及对应验收用例，再重新生成快照。出现未知字段形态时，应先补充其查询体映射。

离线查阅示例（将 shell 变量换成脚本打印的快照 ID）：

```sh
SNAPSHOT_ID='填写候选快照 ID'
node -e 'const fs=require("node:fs");const data=JSON.parse(fs.readFileSync(process.argv[1]));console.log(data.result.find(g=>g.id==="type_filters").filters.find(f=>f.id==="rarity").option.options)' "trade-data/snapshots/$SNAPSHOT_ID/filters_cn.json"
```

## 3. 激活、构建与分发

```sh
node trade-data/refresh.mjs --activate "$SNAPSHOT_ID"
node trade-data/refresh.mjs --verify
```

激活前再次校验整份候选快照，再原子替换根目录清单。保留旧快照目录供回滚。维护者确认更新后提交根清单。原始响应留在本机已忽略的 snapshots 目录。明确需要出包时沿用项目构建与打包流程：构建脚本会离线验证活动快照，把六份原始 JSON 与清单复制到插件的 `dist/trade-data/`；已经安装的插件在更新到含新数据的版本后生效。插件按 `generated_at` 判断新鲜度，超过 30 天会提示维护者刷新。

如需沿用原先的一步更新命令，运行 `node trade-data/refresh.mjs` 即可下载、校验并激活。指定末尾的目录参数（如 `node trade-data/refresh.mjs --stage /tmp/wendao-trade-review`）可在独立目录建立快照。

## 4. 交易工具验收

1. 用 `leagues` 获取当前赛季。国服用 `lookup` 查询 `field="type_filters.rarity"`，应能看到烫金传奇的 ID `uniquefoil`。国际服独立查询 `status_filters.status` 并核对选项差异。
2. 按 [国服烫金弓示例](README.md) 生成链接，查看 `query.status.option`、类别 `weapon.bow`、稀有度 `uniquefoil` 和 `sort.price`。用玩家浏览器打开链接，核对页面选中的条件。用当前只支持 `securable` 的国服快照显式传 `online`，应得到可选值错误。
3. 尝试配色 `misc_filters.foil_variation` 的 `"0"`、价格上下限及无效枚举。有效值应如实写入查询体，无效值应在生成链接前报错。
4. 国际服 `Standard` 用 `item="Goldrim"` 生成链接，核对 `query.name="Goldrim"`、`query.type="Leather Cap"`。只传底材时应只生成 `type`。有歧义的物品应返回候选。
5. 用自然语言描述烫金弓或带最低抗性的物品，核对候选中的字段 ID 和词缀 ID 是否各归其位。显式条件与解析结果冲突时应提示澄清。2026-12-01 调研报告中的 12 条商品和首条价格是当时观测值，验收依据是链接中的条件与页面显示。

## 5. 回滚

```sh
node trade-data/refresh.mjs --activate '<旧快照 ID>'
node trade-data/refresh.mjs --verify
```

仓库中的下一次构建会使用恢复的快照。对于已经分发的错误数据，应在新的插件版本中发布修正；历史研究索引不参与构建。
