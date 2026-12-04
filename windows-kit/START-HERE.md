# 在当前 Windows DSH 工作区安装或升级问道

推荐在 Windows x64 上使用最新版 DSH Desktop。新套件的 kit.json 用 required_dsh 声明兼容下限，等于或高于该版本即可安装。

把下载的问道 ZIP 放在任选的下载目录。在平时使用的 Desktop 工作区主会话告诉 Agent：

> 帮我安装或升级问道，新版在 D:\下载\问道。请读取新版套件 ZIP 根目录的 UPGRADE.md，在当前工作区完成，并安装或复用有界面浏览器，在当前主会话实际打开网页并读取页面内容。

也可以直接提供单个 ZIP 的绝对路径。首次安装请提供 Windows 套件；如需离线游戏问答，再提供游戏资料 ZIP。alpha.11 起，已安装的插件支持直接说“帮我升级问道，新版在 D:\下载\问道”，仅更新资料时可只提供资料 ZIP。游戏资料来源说明见源码仓库的 DATA-DOWNLOADS.md。

全新安装会使用当前工作区的 .wendao/data/。请先在目标目录打开 DSH 工作区，用工作区实际路径和 ID 执行同目录 UPGRADE.md 的首次安装步骤。验收时核对当前插件、引擎、资料快照和提示词来源，然后可用 db_query 查询普通 Lightning Arrow 20 级魔力消耗。离线资料按各数据集的版本解释。更新本地资料 ZIP 请使用 wendao_upgrade。

给安装 Agent：首次安装或升级 Windows 套件时，执行 UPGRADE.md 的“安装并验收 DSH 浏览器工具”。缺少提供方就按 prepare 返回的 browser_setup.if_missing，用当前 Desktop 的插件管理器安装并启用浏览器 bundle，按宿主提示授权，用有界面模式打开 poe.ninja Builds。复用已有提供方时也要核对窗口可见，读到筛选项后报告验收结果。仅导入游戏资料 ZIP 时跳过此步骤。

安装永恒珠宝种子数据时，按 UPGRADE.md 的「安装 Timeless 数据」挂载游戏资料 ZIP，并报告 wendao_status 的 timeless 字段。
