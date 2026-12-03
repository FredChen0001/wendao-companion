# Runtime source provenance

HeadlessWorker.lua adapts Wendao's Windows PoB bridge and includes code from the Community Fork's src/HeadlessWrapper.lua. The applicable upstream copyright and license text is in [PathOfBuilding.md](../licenses/PathOfBuilding.md), also shipped with the standalone plugin.

The economy and translation readers are derived from Wendao's data-platform project. The runtime reads local workspace files and queries poe.ninja for market prices. The compiled plugin includes the selected CN and international trade catalogs. The Windows kit separately carries a pinned PoB engine with its upstream LICENSE.md and per-DLL hashes in engine.json.
