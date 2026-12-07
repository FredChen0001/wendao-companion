# 问道助手 · 流放之路资料查询与 PoB 构筑规划

> **免费使用 PoeAgent**：玩《流放之路》遇到机制或构筑问题？打开 [www.poeagent.com](https://www.poeagent.com/) 直接提问。

[English](README.md) · [许可证](LICENSE) · [第三方来源](THIRD_PARTY_NOTICES.md)

**问道助手**是给《流放之路 1》（Path of Exile / PoE1）玩家用的资料查询与 Build 规划助手。它运行在 **DeepSeek Harness（DSH）** 上，这是 DeepSeek 开发的开源 AI 助手平台。打开桌面应用，选一个本地文件夹作为工作区，就可以用中文提问，让 Agent 帮你翻资料、读自己的角色，再用 **Path of Building（PoB）** 验证改动。[了解 DSH](https://github.com/deepseek-ai/deepseek-harness) · [了解 Path of Building](https://github.com/PathOfBuildingCommunity/PathOfBuilding)

### 从一个游戏问题开始

**“柳条人的典狱长之臂，低阶和高阶究竟差在哪？”** 挂载配套资料后，问道可以从本地 Wiki 和赛季文档找出处，再用游戏数据库核对具体数值。只记得中文俗称时也可以直接问，让助手对照中英文名称。查机制、宝石等级、装备词缀或补丁变化，都可以从这个入口开始。

**“这是我的 PoB。我经常扛不住 Boss 的物理重击，下一件装备该换什么？”** 导入分享码后，Agent 可以结合你的生命、物理最大承受击中、主技能连法和天赋，解释当前短板，帮你安排升级顺序。想验证方案，可以把原构筑和候选方案放在不同槽位，让本地 PoB 引擎重算，对比换装前后的物理最大承受击中和 DPS，再决定值不值得换。五个槽位都能查看装备、天赋和技能，也能导出分享码。

**“给我找一枚补冰抗的稀有戒指，总冰抗至少 30%。”** 确定缺什么后，可以让助手按区服、赛季、物品和词缀生成市集搜索链接，也可以先查 poe.ninja 行情估价。聊天框上方会在合适时给出相关的下一步；点击填入草稿，还能继续加条件。

**运行平台：仅支持 Windows x64 版 DSH Desktop。** 本地查询的资料范围取决于已挂载的数据包，实时行情和社区构筑浏览需要联网。

## 在 DSH 中使用

1. **安装 DSH Desktop。** 下载并运行[最新版本的官方 Windows x64 安装包（.exe）](https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe)，建议使用最新版；问道套件接受达到或高于兼容下限的 DSH。安装完成后打开 DSH Desktop。
2. **配置 API Key 并选择模型。** 打开「设置 → 模型」，在 DeepSeek 栏填入自己的 API Key 并保存。推荐在模型列表中选择 `deepseek-flash`。如果还没有密钥，可以先到 [DeepSeek 开放平台](https://platform.deepseek.com/)创建。
3. **添加问道工作区。** 在侧栏找到「工作区」，点击「添加工作区」，选择一个打算长期保留的本地目录。问道以后会把你的构筑、角色记录和导入的游戏资料保存在这个目录的 `.wendao/data/` 下。请慎重选择，避免使用会被定期清理的下载目录或临时文件夹。
4. **下载两个 ZIP，先安装插件。** 两个文件都无需解压。

   1. [下载 Windows x64 插件套件（v0.1.0-alpha.38）](https://github.com/FredChen0001/wendao-companion/releases/download/v0.1.0-alpha.38/wendao-windows-kit-v0.1.0-alpha.38.zip)
   2. [下载离线游戏资料包（2026-12-03）](https://github.com/FredChen0001/wendao-companion/releases/download/data-2026-12-03/wendao-data-20261203T062055Z-eea827f0.zip)

   国内也可以从[百度网盘镜像](https://pan.baidu.com/s/1qkXVoQH7nyeFF8ED_XaPIw?pwd=1234)下载这两个文件（提取码：`1234`）。

   在 Windows 文件资源管理器中右键点击**插件套件**，选择「复制为路径」。回到问道工作区的主会话，输入“请按套件里的 UPGRADE.md 安装问道，同时安装或启用有界面浏览器，再打开一个页面并读取内容验证”，在下一行粘贴套件路径后发送。首次安装会准备 Python、PoB 引擎和所需浏览器能力。以后升级插件也可以用这个方法。中途需要获得权限的时候选择允许。

5. **安装数据包。** 插件安装完成后，按以下步骤操作：

   1. 右键点击**游戏数据包** `wendao-data-*.zip`，选择「复制为路径」。
   2. 在同一个主会话中输入下面这句话，在下一行粘贴数据包路径后发送：

      > 安装数据包。

   3. 等 DSH 返回安装结果。中途需要获得权限的时候选择允许。

插件将构筑、角色记录、知识库和界面偏好保存在当前工作区的 `.wendao/data/`。同一工作区的会话共享这些资料。DSH 自行管理聊天记录。安装器将版本化的程序和 PoB 引擎放在本机 Windows 应用数据目录。

## 从干净源码构建

以下步骤已在 Linux 上验证，生成的套件供 Windows x64 版 DSH Desktop 使用。先准备 Git、Node.js **24.18.0**（含 npm）和可通过 `python3` 调用的 Python **3.11+**。在 Windows 上构建可使用 WSL2。在克隆后的仓库根目录运行：

```sh
npm install -g pnpm@11.28.5
pnpm install --frozen-lockfile
pnpm trade:refresh
pnpm kit:windows
```

`trade:refresh` 从国服和国际服官方端点下载六份 JSON，校验结构、数量和摘要，并更新本地清单。要复现仓库清单指定的版本，请改用 `pnpm trade:restore`。如果官方响应已变，可将保存的同版本快照目录放在 `trade-data/snapshots/<快照 ID>/`，再执行 `node trade-data/refresh.mjs --verify`。遇到限流或端点不可用，可稍后重试或使用这份本地快照。[数据维护说明](trade-data/UPDATE.md)

套件脚本从 PoB 官方 GitHub 获取固定提交至 `.cache/pob.git`。已有包含该提交的 Git 仓库时，可将 `WENDAO_POB_SOURCE` 指向它。依赖、快照和 PoB 对象就绪后可离线编译打包。普通构建无需 API 密钥或签名私钥。

| 产物 | 用途 |
|---|---|
| `dist/wendao-windows-kit-v<版本>.zip` | 给 DSH 的完整套件，含主插件、PoB 引擎、可选浏览器 bundle 和安装指引。 |
| `dist/dsh-plugin-wendao-<版本>.tgz` | 单独的插件 bundle，适合已有引擎和安装记录的环境。仅生成它可运行 `pnpm build && pnpm pack:plugin`。 |

构建完成后，按上方「在 DSH 中使用」的第 4 步安装 `dist/` 下的 Windows 套件 ZIP。准备发布时，运行 `pnpm check:public` 检查源码，再运行 `python3 scripts/release-assets.py` 校验套件内容并生成 `dist/release/SHA256SUMS`。若修改版和已安装的插件内容不同，请在构建前为 `packages/wendao/package.json` 设置独立的开发版本号，避免同版本摘要冲突。

## 贡献与许可

自有代码和文档采用 MIT。PoB、第三方运行库、市集数据和游戏资料分别按来源处理。[发布指南](RELEASING.md) · [贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md)

在 GitHub 浏览相关项目 · [pathofexile](https://github.com/topics/pathofexile) · [pob](https://github.com/topics/pob) · [pathofbuilding](https://github.com/topics/pathofbuilding) · [dsh](https://github.com/topics/dsh) · [deepseekharness](https://github.com/topics/deepseekharness)
