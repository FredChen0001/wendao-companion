# Wendao Companion · Path of Exile lookup and PoB build planning

> **Try PoeAgent for free.** Have a Path of Exile mechanics or build question? Ask it directly at [www.poeagent.com](https://www.poeagent.com/).

[简体中文](README.zh-CN.md) · [License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

**Wendao Companion** helps Path of Exile 1 (PoE1) players look up game mechanics and plan a build around the character they actually play. It runs in **DeepSeek Harness (DSH)**, DeepSeek’s open-source AI assistant platform. Choose a local folder in the desktop app and ask questions in Chinese or English. The agent can find a source, inspect your character or check an upgrade with **Path of Building (PoB)**. [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) · [Path of Building](https://github.com/PathOfBuildingCommunity/PathOfBuilding)

### Start with a question from your game

**“What changes between a Lesser and a Greater Warden’s Arm on my Wickerman?”** With the data pack mounted, Wendao can find the relevant local Wiki entry or league guide and check the numbers in the game database. Ask about gem levels, item modifiers or patch changes, and follow the answer back to its source. If you only know a Chinese nickname, ask Wendao to match it to the English term.

**“Here’s my PoB. Heavy physical hits from bosses keep killing me. Which item should I replace first?”** Import your share code so the agent can review your life pool, maximum physical hit taken, main skill links and passives, then suggest an upgrade order. Keep your original build in one slot and try a gear change in another. The local PoB engine recalculates both builds so you can compare maximum physical hit taken and DPS before deciding whether the upgrade is worthwhile. Each of the five slots lets you inspect gear, passives and skills and export a share code.

**“Find me a rare ring with at least 30% total cold resistance.”** Once you know what the character needs, ask for a trade search using your realm, league and modifiers, or check poe.ninja prices first. When there is a useful follow-up, a suggestion above the composer fills in an editable question.

**Supported platform: DSH Desktop for Windows x64 only.** Local lookup covers the datasets mounted in your workspace. Live prices and community build browsing require internet access.

## Use in DSH

1. **Install DSH Desktop.** Download and run the [latest official Windows x64 installer (.exe)](https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe). We recommend the latest release; the kit accepts DSH versions at or above its minimum. Open DSH Desktop after installation.
2. **Set up your API key and select a model.** Open **Settings → Models**, enter your API key in the DeepSeek section and save it. We recommend selecting `deepseek-flash` from the model list. You can create a key on the [DeepSeek Platform](https://platform.deepseek.com/).
3. **Add your Wendao workspace.** In the sidebar, go to **Workspaces → Add Workspace** and select a local folder you plan to keep. Wendao will store your builds, character records and imported game data in `.wendao/data/` under that folder. Choose it carefully and avoid temporary folders or download directories that are regularly cleared.
4. **Download both ZIPs and install the plugin first.** Leave both files zipped.

   1. [Download the Windows x64 plugin kit (v0.1.0-alpha.38)](https://github.com/FredChen0001/wendao-companion/releases/download/v0.1.0-alpha.38/wendao-windows-kit-v0.1.0-alpha.38.zip)
   2. [Download the offline game data pack (2026-12-03)](https://github.com/FredChen0001/wendao-companion/releases/download/data-2026-12-03/wendao-data-20261203T062055Z-eea827f0.zip)

   Both ZIPs are also available from the [Baidu Netdisk mirror for users in China](https://pan.baidu.com/s/1qkXVoQH7nyeFF8ED_XaPIw?pwd=1234) (access code `1234`).

   In Windows File Explorer, right-click the **plugin kit** and select **Copy as path**. In the main chat of your Wendao workspace, type “Follow UPGRADE.md in this kit to install Wendao, install or enable a visible browser, and verify it by opening and reading a page.” Paste the kit path on the next line and send the message. The first installation sets up Python, the PoB engine and the browser tools. Allow the permissions DSH requests for installation. Use the same steps for plugin upgrades.

5. **Install the data pack.** Once the plugin is installed:

   1. Right-click the **game data pack** (`wendao-data-*.zip`) and select **Copy as path**.
   2. In the same chat, type the message below, paste the data pack path on the next line and send it.

      > Install the data pack.

   3. Allow any permissions DSH requests for installation and wait for it to report the result.

Wendao stores builds, character records, the knowledge library and UI preferences under `.wendao/data/` in the selected workspace. Sessions in the same workspace share these files. DSH manages conversation history. The installer keeps versioned programs and PoB runtimes in the Windows application-data directory.

## Build from a clean clone

These steps were verified on Linux and produce a kit for DSH Desktop on Windows x64. Install Git, Node.js **24.18.0** with npm, and Python **3.11+** available as `python3`. On Windows, you can build in WSL2. Run the following commands from the root of the cloned repository.

```sh
npm install -g pnpm@11.28.5
pnpm install --frozen-lockfile
pnpm trade:refresh
pnpm kit:windows
```

The refresh command downloads six official CN and international trade responses, validates their structure, checks record counts and hashes, and updates the local manifest. To reproduce the tracked manifest, use `pnpm trade:restore` instead. If the endpoints have changed, place your saved matching snapshot under `trade-data/snapshots/<snapshot ID>/` and run `node trade-data/refresh.mjs --verify`. If an endpoint is unavailable or rate-limited, retry later or supply the matching local snapshot. [Catalog maintenance](trade-data/UPDATE.md)

The kit builder fetches the pinned public PoB commit into `.cache/pob.git`. To use an existing Git repository containing that commit, set `WENDAO_POB_SOURCE` to its path. Once npm dependencies, trade data and the PoB commit are local, packaging works offline. No API key or private release-signing key is required.

| Output | Purpose |
|---|---|
| `dist/wendao-windows-kit-v<version>.zip` | Full DSH install kit including the plugin, PoB engine, optional browser bundle and setup instructions. |
| `dist/dsh-plugin-wendao-<version>.tgz` | Plugin bundle for installations with a prepared engine. Build it alone using `pnpm build && pnpm pack:plugin`. |

After building, follow step 4 under “Use in DSH” with the Windows kit ZIP from `dist/`. To prepare a release, run `pnpm check:public` to inspect the source, then `python3 scripts/release-assets.py` to verify the kit contents and generate `dist/release/SHA256SUMS`. If your modified plugin differs from an installed build, set a distinct development version in `packages/wendao/package.json` before building to avoid a checksum conflict.

## Contributing and licensing

Original project code and documentation use MIT. Upstream software, native libraries, market data and other game material retain their respective terms. [Release guide](RELEASING.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

Explore related GitHub topics · [pathofexile](https://github.com/topics/pathofexile) · [pob](https://github.com/topics/pob) · [pathofbuilding](https://github.com/topics/pathofbuilding) · [dsh](https://github.com/topics/dsh) · [deepseekharness](https://github.com/topics/deepseekharness)
