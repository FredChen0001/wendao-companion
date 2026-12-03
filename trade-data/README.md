# PoE1 trade catalog / 交易目录

The tracked manifest records the approved snapshot ID, source URLs, byte counts and SHA-256 values for six public catalog responses (items, stats, filters for each realm). The raw responses live in the ignored local snapshots directory. The package build verifies the active snapshot, then copies those six files and its manifest into the plugin.

从仓库根目录运行 `pnpm trade:refresh` 可下载并激活当前官方目录。需要复现固定版本时运行 `pnpm trade:restore`；接口字节发生变化时使用已保存的精确快照，或为自己的构建刷新目录。维护步骤见[更新说明](UPDATE.md)。
