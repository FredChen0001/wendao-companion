# 在原 DSH Desktop 工作区升级问道

用户指定的下载目录是安装来源。保留当前 Desktop profile、工作区和会话。套件名为 wendao-windows-kit-*.zip，资料名为 wendao-data-*.zip。用户指定一个文件时把该文件的绝对路径作为 source。主会话处理升级，使用 Desktop 自身的 plugin_manager。

**安装 Agent 的完成条件**：首次安装或升级 Windows 套件时，主插件核对完成后，接着执行本文末尾“安装并验收 DSH 浏览器工具”。即使主插件已是同版，也检查并补齐缺失的浏览器能力。仅处理游戏资料 ZIP 时只验收资料。

新套件的 `required_dsh` 形如 `>=0.2.2-rc.3`，按 SemVer 比较，包括预发布版本；`recommended_dsh` 记录构建基线。旧套件中未带比较符的版本号沿用精确匹配。

## 已有 wendao_upgrade 工具

1. 用 wendao_status 记录插件版本、updates.workspace、updates.snapshot、PoB 引擎与提示词来源；用 Desktop「关于」或宿主信息读取实际 DSH 版本。调用 wendao_upgrade 的 status 检查有无 prepared 的事务，有则直接接续。
2. 调用 plan，传 source、dsh_version。阅读返回的 upgrade_guide，按所选新版的迁移说明处理。工具读取各 ZIP 清单并按版本选择兼容套件，资料优先取最新导出。choose_data 表示需要指定 data 文件名；removed_datasets 和 removed_timeless_tables 分别表示会失去的数据集和珠宝种子表，向玩家展示差异，得到明确选择后才传 accept_partial。提示 incompatible_kits 时告知哪些包被跳过。用户提供资料 SHA-256 时传 sha256。
3. 调用 prepare，固定 plan 中的套件及资料文件名。首次安装在暂存主插件的同时返回 browser_setup；仅导入资料 ZIP 时没有此项。保存 plugin、browser_setup、data、target_version、target_snapshot。phase=prepared 时继续安装主插件；current/verified 只表示主插件和数据的状态。收到 browser_setup_required 或 browser_setup 时，在同一次安装内执行下方浏览器步骤，即使主插件已经是目标版本。出现 requires_choice 时回到选择步骤。
4. 若 plugin 有值且目标版本尚未加载，用当前 profile 的 plugin_manager 安装该绝对 TGZ 路径。先 list_bundles；若宿主明确返回 already-installed，按管理器提示只移除问道 bundle 条目并安装 staged TGZ，保留用户配置并恢复原启用状态或按用户要求启用。遵循宿主确认。如果要求重启，请用户重开原工作区说“继续升级问道”。即使两次操作间插件暂不可用，也可以用下述稳定脚本 status 取回路径后继续。
5. 在原工作区调用 wendao_upgrade complete。它核对当前加载的版本，挂载准备好的资料，校验工作区快照和引擎。最后用 wendao_status 报告插件版本、引擎提交、活动资料和 system_prompt_source。verified 或重新核实过的 current 表示主插件和资料核对完成。若显示 kit，正文来自套件；若显示 signed，正文来自先前验证过的签名发布。
6. 如果安装失败或用户要求退回，先用 status 查看 previous、previous_runtime。调用 recover 还原本次变更的工作区绑定，依照返回的 previous_runtime.plugin 用 plugin_manager 恢复旧插件并核对旧引擎及快照。旧插件无 recover 时，用稳定脚本 cancel 记录**已经验收的恢复**。首次安装前没有旧插件时，如用户要求撤销，恢复无绑定状态并移除本次 bundle。若当前工作区已经另行切换快照，先报告冲突。

## 首次安装或旧安装器升级

alpha.37 及以前的安装器只比较版本字符串。如果其 plan 将满足下限的新套件列为不兼容、报告找不到套件，或旧插件在新版 DSH 上未加载，请使用下面的流程，从用户指定的新版 ZIP 提取 setup.py 执行 plan 和 prepare。传入实际 DSH 版本，保留已有安装版本及工作区绑定。

在当前会话用 load_workspace_dependencies 获取 Windows x64 Python 3.11+。从用户选择的新版套件 ZIP 中只读取根目录 UPGRADE.md 并将 setup.py 提取到临时目录；保持原工作区。多版套件按 kit.json 的 required_dsh 与实际 Desktop 匹配，再按 SemVer 选最高版本。以下用参数数组调用 Python，路径含空格时整体作为一个参数。

1. 已装旧版时调用 wendao_status，取 updates.workspace 作为 W，version 作为 V。若 updates.snapshot 有值，以该 ID 调用 wendao_data_schema 得到该绑定的 root。用 workspace_path 或 Desktop 工作区信息取得工作区实际绝对路径 P。首次安装可从 Desktop 工作区信息取得工作区 ID 和绝对路径 P；若看不到 ID，使用下文的首次安装入口。
2. 执行 `python -I -B <脚本绝对路径> plan --workspace W --workspace-dir P --source <用户给出的绝对路径> --dsh <宿主版本>`。已装插件追加 `--installed-version V`；已有绑定追加 `--snapshot <ID> --root <解压目录>`。明确选择时用 `--kit <套件文件名>`、`--data <资料文件名>`；减少数据集必须说明差异并取得选择后加 `--accept-partial`。可选 `--sha256 <资料包摘要>`。
3. 将 plan 换成 prepare，用相同参数暂存目标。根据返回值执行上一节的安装和 complete。alpha.10 的旧 TGZ 若已随原下载目录移走，可将 alpha.10 原始套件也放入下载目录，工具从中保留回退 TGZ。
4. 首次安装若 W 未知，先只给套件 ZIP 的完整路径，以当前工作区绝对路径作为临时 W，prepare 后安装插件。加载后用 wendao_status 获取真实 workspace ID；用稳定脚本 finish 完成临时记录（用实际插件版本、引擎路径、事务 ID，无资料快照），再用 wendao_upgrade 在真实工作区处理资料 ZIP。
5. 稳定脚本在 `%LOCALAPPDATA%\WendaoCompanion\installers\v1\setup.py`。接续时执行 `python -I -B <稳定脚本> status --workspace W --workspace-dir P`。CLI 的 finish / cancel 均需 `--transaction <记录的 transaction> --installed-version <实际版本>`，有绑定再加 `--snapshot <实际快照> --prompt-source <实际来源>`，finish 另加 `--engine <实际引擎路径>`。首次安装撤回后省略插件版本。数据单独更新、旧插件无 complete 时，用旧插件的 wendao_data_packs mount 切换目录，核实后用稳定脚本 finish；已绑定签名提示词且需要保留时，先升级插件到 alpha.11。

## 保留和清理

插件升级作用于当前 Desktop profile。问道数据存放在发起请求的工作区目录下的 `.wendao/data/`。已绑定同一工作区的主会话共享角色历史、构筑、资料与升级记录。新版工作区从本地目录开始使用。需要资料时可在当前工作区重新导入选定的资料 ZIP。用 `wendao_status` 的 `workspace_path` 和 `data_directory` 核对归属。插件、引擎和资料按版本或摘要分别存放，旧版本保留供回退。旧版全局资料和 .wendao/builds 中的构筑留在原处，新版首次使用 .wendao/data/builds 时为空槽位。DSH 继续维护会话与附件；原套件目录如果已是工作区，要继续保留。prepare 的临时目录自动清理。不得删除用户下载、旧工作区、其他工作区的绑定或仍可用于回退的资料。本版没有自动删除历史资料或引擎的操作。

## 安装并验收 DSH 浏览器工具

1. 在用户当前 Desktop profile 调用 `plugin_manager` 的 `list_bundles`、`list_plugins`，并检查主会话工具清单。已有可用的浏览器提供方就复用；已安装但关闭时，用管理器返回的标识启用它。共享注册服务 `@deepseek-ai/dsh-browser-use` 本身还需要配合一个浏览器提供方。
2. 缺少可用提供方时，直接执行 prepare 返回的 browser_setup.if_missing（当前 profile 的 plugin_manager，action=install_bundle，target 为已校验的 TGZ 绝对路径，enabled=true）。首次安装依赖需要联网；按宿主提示授权或重启。如果记录来自旧安装器、没有 browser_setup，使用新版套件内 setup.py 的 browser 操作准备浏览器 TGZ；仅处理旧版精确匹配套件时，直接提取 kit.json.browser_bundle.file 并校验其 sha256 后安装。已有浏览器 bundle 但被禁用时，先启用并复用。
3. Builds 查询使用有界面浏览器。已有提供方附加到可见窗口时直接复用。使用 Playwright MCP 启动浏览器时，核对实际生效的配置为 `mode: launch`、`headless: false`。若原配置为无头模式或沿用默认值，在当前 Desktop profile 的用户级 `cordis.patch.yml` 按实际提供方条目 ID 覆盖这两项，保留其余设置。条目 ID 以 `list_plugins` 返回为准；套件自带条目为 `wendao-build-browser`。修改用户级配置可跨插件重装保留。
4. 配置生效后在原工作区开一个新主会话，再调用网页导航和页面快照工具。旧会话若提示 `browser tool belongs to another Session`，在新会话接续原查询。若报告找不到浏览器程序，在实际提供方条目的配置中将 `executablePath` 指向本机已安装的 Chromium 浏览器。
5. 调用 wendao_status，查看 browser.provider 及 browser.session_tools；缺少会话工具时检查提供方配置和新主会话。使用实际的导航与页面快照读取 https://poe.ninja/poe1/builds ，确认桌面出现该浏览器窗口，并读取渲染后的赛季选择器和至少一个角色筛选项。若网页要求验证，让用户在可见浏览器中完成后继续。分别报告提供方名称、实际工具名和读到的页面内容。玩家要查国服在售时，在同一可见窗口打开 trade_search_tool 返回的市集链接；停在登录或验证页时，请玩家在该窗口完成后再读取商品、标价和通货。登录页本身不能说明提供方缺失。Playwright 的 launch 模式使用隔离会话，新会话可能需要重新登录。

## 安装 Timeless 数据

本包的 pob.passives 数据集附带 PoB 永恒珠宝和深渊种子表。原始 ZIP 放在下载目录即可。用户可在原工作区告诉 DSH：“用 wendao_upgrade 安装这个游戏资料 ZIP，核对 Timeless 数据和引擎版本。”

1. 在原工作区主会话用 wendao_upgrade 的 plan 比较数据集；若有减少，请用户确认后再 prepare、complete。首次安装或从旧版过渡按 Windows 套件的 UPGRADE.md 操作。手动解压的完整资料包，也可用 wendao_data_packs mount 挂载包含 catalog.json 的目录。
2. 调用 wendao_status，核对资料发布 ID、timeless.status、timeless.data_commit、timeless.tables 和 pob_engine.commit。ready 表示此工作区挂载了与引擎提交匹配的表。engine_mismatch 时应使用匹配的数据与引擎；missing 时检查当前挂载及导出选项。没有 timeless 状态字段说明客户端需要升级到支持此格式的版本（Windows alpha.14 尚未支持）。
3. .xz 文件保留在该资料版本目录中，工具会按需解压到内存。换装、读取或导入含珠宝的 PoB 构筑时都使用同一份工作区资料。旧资料可以重新挂载。无需手工拼分卷、复制进引擎目录或创建 .bin。
