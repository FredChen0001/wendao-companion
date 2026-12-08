# Build and release / 构建与分发

1. Use a clean source checkout and the DSH and pnpm versions in the manifests. Run `pnpm check:public` before adding local inputs. Give changed builds a unique plugin version.
2. Restore the trade snapshot for a reproducible release. When upstream data has changed, review a freshly generated manifest and update the baseline intentionally. Archive permitted matching inputs outside Git for future rebuilds. See [trade-data/UPDATE.md](trade-data/UPDATE.md).
3. Run `pnpm install --frozen-lockfile`, `pnpm kit:windows` and `python3 scripts/release-assets.py`. Check kit.json and the nested engine.json (upstream, commit and per-DLL hashes), and inspect the licenses in each archive.
4. Verify the ZIP on Windows x64 at the recommended DSH baseline and on a newer version satisfying `required_dsh`. Exercise a fresh install and an upgrade, check workspace selection, import a build and perform a trade lookup.
5. Review redistribution terms for the actual DLLs, bundled trade snapshot and any optional data pack before offering binary downloads. The manual release workflow runs on a selected version tag and creates a draft. Choose pinned to enforce the checked-in catalog hash, or current to fetch today’s catalogs for review. The release notes record the catalog actually bundled. Verify SHA256SUMS before publishing the reviewed files.

首次公开请从已检查的干净源码和新的历史开始。完整 Windows ZIP 是安装入口，TGZ 用于已有运行时的环境。`dist/release/SHA256SUMS` 列出此次构建的文件和摘要。仅挑选核对过的附件；旧版套件、私有游戏资料包、个人工作区和密钥都可能与构建产物共处，不要上传整个 dist 目录。可选游戏数据见 [DATA-DOWNLOADS.md](DATA-DOWNLOADS.md)。

## 更新插件可查询的推荐版本

插件和资料包各自发布。确认对应 ZIP 的 GitHub Release 附件和百度网盘镜像就绪后，更新网站项目 `wendao-dsh/frontend/public/releases/wendao-companion.json`，仅修改本次发布的条目及其下载地址、提取码。插件使用套件的完整 SemVer 版本号。资料包使用导出清单的完整 `release_id`（含 UTC 导出时间及后缀），将旧的官方 ID 保留在 `other_official_releases`，以便区分以前发布的包和用户自行导出的资料。

部署后核对[线上清单](https://www.poeagent.com/releases/wendao-companion.json)，在问道工作区询问“检查问道插件和资料包更新”。`wendao_check_updates` 每次读取线上清单。`wendao_status` 仅从工作区读取上次成功检查时间。

## GitHub 仓库简介与 Topics

创建公开仓库后，在 About 填入以下简介，并在 Topics 中分别添加下列标签。GitHub 仓库主题需要在仓库设置中填写。[GitHub 仓库搜索说明](https://docs.github.com/en/search-github/searching-on-github/searching-for-repositories)

**Description**

流放之路（Path of Exile 1）资料查询与 PoB 构筑规划助手。A DeepSeek Harness (DSH) plugin for Wiki lookup, Path of Building analysis and trade search.

**Topics**

pathofexile, path-of-exile, poe1, pob, pathofbuilding, path-of-building, dsh, deepseekharness, deepseek-harness, build-planner
