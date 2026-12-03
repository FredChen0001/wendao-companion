-- Portions adapted from Path of Building. Copyright (c) 2016 David Gowor.
-- See ../licenses/PathOfBuilding.md for the upstream license.
-- HeadlessWorker.lua — Path of Building (PoB1) headless calc worker.
--
-- Standalone script run directly by LuaJIT (`luajit HeadlessWorker.lua`), NOT by
-- PoB's own GUI launcher. It pulls the PoB engine up read-only via
-- dofile("Launch.lua") and then serves JSON-RPC 2.0 requests over stdio
-- (newline-delimited). ZERO changes to any PoB file — uninstall = delete this
-- folder.
--
-- Baseline: src/HeadlessWrapper.lua (stub list + loadBuildFromXML pattern).
-- Differences from HeadlessWrapper:
--   1. ConPrintf / global print -> io.stderr (keep stdout clean for JSON).
--   2. Inflate/Deflate stay as empty stubs (Python decodes share codes).
--   3. continuousIntegrationMode forced true via env CI=true (no ModCache disk writes; read-only service).
--   4. Startup failure (promptMsg) is reported as a JSON-RPC error + exit(1)
--      instead of blocking on io.read, so the Python supervisor can detect it.
--   5. After init, enters a resident stdio main loop (no event loop in PoB).

-- Keep a handle to the real stdout before anything might redirect it. All JSON
-- goes out through this; everything else (PoB's ConPrintf/print) goes to stderr.
local realStdout = io.stdout

-------------------------------------------------------------------------------
-- Callbacks (copied verbatim from HeadlessWrapper.lua:7-25)
-------------------------------------------------------------------------------
local callbackTable = { }
local mainObject
function runCallback(name, ...)
	if callbackTable[name] then
		return callbackTable[name](...)
	elseif mainObject and mainObject[name] then
		return mainObject[name](mainObject, ...)
	end
end
function SetCallback(name, func)
	callbackTable[name] = func
end
function GetCallback(name)
	return callbackTable[name]
end
function SetMainObject(obj)
	mainObject = obj
end

-------------------------------------------------------------------------------
-- Image Handles (HeadlessWrapper.lua:27-45)
-------------------------------------------------------------------------------
local imageHandleClass = { }
imageHandleClass.__index = imageHandleClass
function NewImageHandle()
	return setmetatable({ }, imageHandleClass)
end
function imageHandleClass:Load(fileName, ...)
	self.valid = true
end
function imageHandleClass:Unload()
	self.valid = false
end
function imageHandleClass:IsValid()
	return self.valid
end
function imageHandleClass:SetLoadingPriority(pri) end
function imageHandleClass:ImageSize()
	return 1, 1
end

-------------------------------------------------------------------------------
-- Rendering (HeadlessWrapper.lua:47-80)
-------------------------------------------------------------------------------
function RenderInit(flag, ...) end
function GetScreenSize()
	return 1920, 1080
end
function GetScreenScale()
	return 1
end
function GetVirtualScreenSize()
	return GetScreenSize()
end
function GetDPIScaleOverridePercent()
	return 1
end
function SetDPIScaleOverridePercent(scale) end
function SetClearColor(r, g, b, a) end
function SetDrawLayer(layer, subLayer) end
function SetViewport(x, y, width, height) end
function SetDrawColor(r, g, b, a) end
function DrawImage(imgHandle, left, top, width, height, tcLeft, tcTop, tcRight, tcBottom) end
function DrawImageQuad(imageHandle, x1, y1, x2, y2, x3, y3, x4, y4, s1, t1, s2, t2, s3, t3, s4, t4) end
function DrawString(left, top, align, height, font, text) end
function DrawStringWidth(height, font, text)
	return 1
end
function DrawStringCursorIndex(height, font, text, cursorX, cursorY)
	return 0
end
function StripEscapes(text)
	return text:gsub("%^%d",""):gsub("%^x%x%x%x%x%x%x","")
end
function GetAsyncCount()
	return 0
end

-------------------------------------------------------------------------------
-- Search Handles (HeadlessWrapper.lua:82-83)
-------------------------------------------------------------------------------
function NewFileSearch() end

-------------------------------------------------------------------------------
-- General Functions (HeadlessWrapper.lua:85-167)
--   Deflate/Inflate kept as empty stubs: PoB share-code decode happens on the
--   Python side; the worker only ever receives already-decoded XML.
--   ConPrintf/ConPrintTable/print redirected to stderr so stdout stays a clean
--   newline-delimited JSON stream (P0-0f).
-------------------------------------------------------------------------------
function SetWindowTitle(title) end
function GetCursorPos()
	return 0, 0
end
function SetCursorPos(x, y) end
function ShowCursor(doShow) end
function IsKeyDown(keyName) end
function Copy(text) end
function Paste() end
function Deflate(data)
	return ""
end
function Inflate(data)
	return ""
end
function GetTime()
	return 0
end
function GetScriptPath()
	return ""
end
function GetRuntimePath()
	return ""
end
function GetUserPath()
	return ""
end
function MakeDir(path) end
function RemoveDir(path) end
function SetWorkDir(path) end
function GetWorkDir()
	return ""
end
function LaunchSubScript(scriptText, funcList, subList, ...) end
function AbortSubScript(ssID) end
function IsSubScriptRunning(ssID) end
local jewelLoadError
local invalidJewelSeed
local function readJewelTable(name)
	local function fail(reason)
		jewelLoadError = name .. ": " .. tostring(reason)
		error(jewelLoadError)
	end
	if not name:match("^[A-Za-z0-9]+$") or #name > 80 then fail("Invalid seed table name") end
	-- _popen uses cmd.exe on Windows. Only the validated PoB table identifier
	-- enters the command; the trusted executable and script paths are quoted.
	local command = '""%WENDAO_JEWEL_PYTHON%" -I -B "%WENDAO_JEWEL_SCRIPT%" --jewel ' .. name .. '"'
	ConPrintf("Reading Timeless Jewel table %s", name)
	local pipe, reason = io.popen(command, "rb")
	if not pipe then fail(reason) end
	local header = pipe:read("*l")
	local size = header and header:match("^(%d+)$") and tonumber(header)
	if not size or size < 1 or size > 128 * 1024 * 1024 then
		pipe:close()
		fail(header or "Seed table reader exited without a header")
	end
	local data = pipe:read(size)
	local closed = pipe:close()
	if not data or #data ~= size or not closed then fail("Incomplete seed table transfer") end
	ConPrintf("Received Timeless Jewel table %s (%d bytes)", name, size)
	return data
end

-- PoB's Legion and Abyss helpers require this module at startup, then call
-- the returned reader lazily when a socketed seed affects the passive tree.
package.preload["Modules.DataJewelFileLoader"] = function() return readJewelTable end
function LoadModule(fileName, ...)
	-- Older compact kits omitted PoB's optional precomputed parser results.
	-- An empty initial cache lets parseMod fill entries in memory as needed.
	if fileName == "Data/ModCache" then
		local file = io.open("Data/ModCache.lua", "rb")
		if not file then return {} end
		file:close()
	end
	if fileName == "Modules/DataJewelFileLoader" then
		return readJewelTable
	end
	if not fileName:match("%.lua") then
		fileName = fileName .. ".lua"
	end
	local func, err = loadfile(fileName)
	if func then
		return func(...)
	else
		error("LoadModule() error loading '"..fileName.."': "..err)
	end
end
function PLoadModule(fileName, ...)
	if not fileName:match("%.lua") then
		fileName = fileName .. ".lua"
	end
	local func, err = loadfile(fileName)
	if func then
		return PCall(func, ...)
	else
		error("PLoadModule() error loading '"..fileName.."': "..err)
	end
end
function PCall(func, ...)
	local ret = { pcall(func, ...) }
	if ret[1] then
		table.remove(ret, 1)
		return nil, unpack(ret)
	else
		return ret[2]
	end
end
-- ConPrintf -> stderr. Guard against fmt with no args / stray % to avoid
-- string.format errors flooding the log.
function ConPrintf(fmt, ...)
	local s
	if select("#", ...) > 0 then
		local ok, formatted = pcall(string.format, tostring(fmt), ...)
		s = ok and formatted or tostring(fmt)
	else
		s = tostring(fmt)
	end
	if s:match("^ERROR: Seed .+ is outside of valid range") then invalidJewelSeed = s end
	io.stderr:write(s, "\n")
end
function ConPrintTable(tbl, noRecurse) end
function ConExecute(cmd) end
function ConClear() end
function SpawnProcess(cmdName, args) end
function OpenURL(url) end
function SetProfiling(isEnabled) end
function Restart() end
function Exit() end
function TakeScreenshot() end

function GetCloudProvider(fullPath)
	return nil, nil, nil
end

-------------------------------------------------------------------------------
-- Redirect global print -> stderr BEFORE loading the engine, so any print()
-- the engine emits during init never contaminates the stdout JSON stream.
-------------------------------------------------------------------------------
local realPrint = print
print = function(...)
	local n = select("#", ...)
	if n == 0 then
		io.stderr:write("\n")
		return
	end
	local parts = {}
	for i = 1, n do parts[i] = tostring(select(i, ...)) end
	io.stderr:write(table.concat(parts, "\t"), "\n")
end

-------------------------------------------------------------------------------
-- require shim (HeadlessWrapper.lua:177-184): PoB probes for lcurl.safe which
-- we don't have; swallow it.
-------------------------------------------------------------------------------
local l_require = require
function require(name)
	if name == "lcurl.safe" then
		return
	end
	return l_require(name)
end

-------------------------------------------------------------------------------
-- Bring the PoB engine up (read-only). CWD must be <PoB>/src so dofile finds
-- Launch.lua; LUA_PATH/LUA_CPATH/PATH are injected by the Python supervisor.
-------------------------------------------------------------------------------
-- Embedded LuaJIT has no command-line interpreter to populate arg.
arg = arg or {}
dofile("Launch.lua")

-- Use the headless CI behaviour even when the worker is launched manually.
mainObject.continuousIntegrationMode = true

runCallback("OnInit")
runCallback("OnFrame") -- one frame so everything initialises

-------------------------------------------------------------------------------
-- Startup failure handling. HeadlessWrapper blocks on io.read here; we instead
-- surface it as a JSON-RPC fatal error on stdout and exit non-zero so the
-- supervisor sees a dead worker + the reason (P0-0c liveness fix).
-------------------------------------------------------------------------------
local dkjson = require "dkjson"

local function send(obj)
	local json, err = dkjson.encode(obj)
	if json then
		realStdout:write(json, "\n")
		realStdout:flush()
	else
		io.stderr:write("HeadlessWorker: failed to encode message: ", tostring(err), "\n")
	end
end

if mainObject.promptMsg then
	send({ jsonrpc = "2.0", id = 0, error = { code = -32000, message = "PoB init failed: " .. tostring(mainObject.promptMsg) } })
	io.stderr:write("HeadlessWorker: exiting after init failure\n")
	os.exit(1)
end

-- The BUILD mode object (where calcsTab.mainOutput lives once a build is loaded).
local function getBuild()
	if mainObject and mainObject.main and mainObject.main.modes then
		return mainObject.main.modes["BUILD"]
	end
	return nil
end

-- Load a build from XML and run one frame so BuildOutput populates mainOutput.
-- Mirrors HeadlessWrapper.loadBuildFromXML (official pattern, spec/GenerateBuilds.lua).
local function loadBuild(xmlText, name)
	mainObject.main:SetMode("BUILD", false, name or "", xmlText)
	runCallback("OnFrame")
	return getBuild()
end

-- A worker is shared by many application sessions.  PoB's Build:Init can
-- return early (for example while opening the version-conversion popup) after
-- changing buildName but before replacing the old tabs.  Always start an
-- import from a fully initialised blank build so an early return can never
-- expose data left by the previous request.
local buildGeneration = 0

local function popupOpen()
	local main = mainObject and mainObject.main
	return main and main.popups and main.popups[1] ~= nil
end

local function blockingMessage()
	if mainObject.promptMsg then return tostring(mainObject.promptMsg) end
	local popup = mainObject.main.popups and mainObject.main.popups[1]
	if popup then
		local lines = { type(popup.title) == "string" and popup.title or "PoB dialog" }
		for _, control in ipairs(popup.controls or {}) do
			if type(control.label) == "string" then table.insert(lines, control.label) end
		end
		return table.concat(lines, "\n")
	end
end

local function clearBlockingUI()
	mainObject.promptMsg = nil
	local main = mainObject and mainObject.main
	if main and main.popups then
		while main.popups[1] do
			main:ClosePopup()
		end
	end
end

local function resetBuild()
	clearBlockingUI()
	buildGeneration = buildGeneration + 1
	mainObject.main:SetMode("BUILD", false, "__bridge_reset_" .. tostring(buildGeneration))
	runCallback("OnFrame")
	-- A blank build can itself emit a harmless no-skill warning.  Dismiss any
	-- UI created by that frame, then validate the actual Build object below.
	clearBlockingUI()
	local b = getBuild()
	if mainObject.promptMsg or popupOpen() then
		return nil, "worker reset was blocked by a prompt or popup"
	end
	if mainObject.main.mode ~= "BUILD" or not b or type(b.savers) ~= "table"
		or not b.skillsTab or not b.itemsTab or not b.spec or not b.calcsTab then
		return nil, "worker reset did not create a complete blank build"
	end
	return b
end

local function getCompleteBuild()
	local b = getBuild()
	if mainObject.main.mode ~= "BUILD" or mainObject.promptMsg or popupOpen()
		or not b or type(b.savers) ~= "table" then
		return nil
	end
	return b
end

-------------------------------------------------------------------------------
-- jsonSafe — make a PoB output table encodable by dkjson: keep scalars + nested
-- tables, drop functions/userdata/threads, treat non-finite numbers (NaN/Inf) and
-- cycles as nil, depth-limit. Adapted from poe2-mcp commands.lua with the
-- NaN/Inf guard added (dkjson throws on those).
-------------------------------------------------------------------------------
local function jsonSafe(v, depth, seen)
	local t = type(v)
	if t == "number" then
		if v ~= v or v == math.huge or v == -math.huge then return nil end
		return v
	elseif t == "string" or t == "boolean" then
		return v
	elseif t == "table" then
		if depth > 8 then return nil end
		if seen[v] then return nil end
		seen[v] = true
		local out = {}
		for k, val in pairs(v) do
			local kt = type(k)
			if kt == "string" or kt == "number" then
				local sv = jsonSafe(val, depth + 1, seen)
				if sv ~= nil then out[k] = sv end
			end
		end
		seen[v] = nil
		return out
	end
	return nil
end

local function activeSkillChoices(group)
    local choices = {}
    for i, skill in ipairs(group.displaySkillList or {}) do
        local effect = skill.activeEffect or (skill.effectList and skill.effectList[1])
        local ge = effect and effect.grantedEffect
        choices[i] = { index = i, name = ge and ge.name or ("Skill " .. i) }
    end
    return choices
end

local function mainSkillName(b)
	local st = b.skillsTab
	local list = st and st.socketGroupList
	if not list or #list == 0 then return nil end
	local grp = list[b.mainSocketGroup] or list[1]
	if not grp then return nil end
	local chosen = activeSkillChoices(grp)[grp.mainActiveSkill or 1]
	if chosen then return chosen.name end
	if type(grp.label) == "string" and #grp.label > 0 then
		return grp.label
	end
	for _, gem in ipairs(grp.gemList or {}) do
		local gd = gem.gemData
		local ge = gd and gd.grantedEffect
		if gem.enabled ~= false and not (ge and ge.support == true)
			and type(gem.nameSpec) == "string" and #gem.nameSpec > 0 then
			return gem.nameSpec
		end
	end
	return nil
end

-------------------------------------------------------------------------------
-- JSON-RPC handlers. Each returns (resultTable) or (nil, errorMessage).
-------------------------------------------------------------------------------
local Handlers = {}

function Handlers.ping(p)
	local b = getBuild()
	return {
		status = "ok",
		build_loaded = b ~= nil and b.calcsTab ~= nil,
		pob_version = (launch and launch.versionNumber) or nil,
	}
end

function Handlers.capabilities(p)
	return {
		protocol_version = 2,
		pob_version = (launch and launch.versionNumber) or nil,
		live_target_version = liveTargetVersion,
		latest_tree_version = latestTreeVersion,
		generation = buildGeneration,
	}
end

function Handlers.reset(p)
	local b, err = resetBuild()
	if not b then return nil, err end
	return { ok = true, generation = buildGeneration }
end

-- Load a build (XML already decoded by the caller) and return its full calc
-- output. mainSocketGroup guard: if the build stored an invalid main group
-- (0/out-of-range), fall back to 1 so DPS isn't silently 0. Caller may override.
function Handlers.load_and_calc(p)
	if not p.xml then
		return nil, "missing 'xml' parameter"
	end
	if p.target_version and p.target_version ~= liveTargetVersion then
		return nil, "unsupported targetVersion '" .. tostring(p.target_version)
			.. "' (worker requires '" .. tostring(liveTargetVersion) .. "')"
	end
	local xmlTarget = p.xml:match("<Build[^>]-targetVersion%s*=%s*[\"']([^\"']+)")
	if xmlTarget and xmlTarget ~= liveTargetVersion then
		return nil, "unsupported targetVersion '" .. tostring(xmlTarget)
			.. "' (worker requires '" .. tostring(liveTargetVersion) .. "')"
	end
	local _, resetErr = resetBuild()
	if resetErr then return nil, resetErr end
	invalidJewelSeed = nil
	local b = loadBuild(p.xml, p.name or "headless")
	local message = blockingMessage()
	if message then return nil, "PoB import: " .. message end
	if not b or not b.calcsTab then
		return nil, "build failed to load (no calcsTab)"
	end

	-- CloseBuild 后 modes["BUILD"] 残留：buildName 可能已是本次 name（Init 先设名后加载），
	-- 但 mode 已被切走 / 技能组被清空 —— 这是「加载失败返回旧 meta + 空详情」的准确信号，
	-- 必须显式报错而不是静默返回上一个 build 的数据
	if mainObject.main.mode ~= "BUILD" then
		return nil, "build failed to load (closed; mode=" .. tostring(mainObject.main.mode) .. ")"
	end
	if type(b.savers) ~= "table" or not b.itemsTab or not b.spec or not b.skillsTab then
		return nil, "build failed to load (initialisation incomplete)"
	end
	if b.targetVersion ~= liveTargetVersion then
		return nil, "build failed to load (targetVersion=" .. tostring(b.targetVersion) .. ")"
	end
	local grpList = b.skillsTab and b.skillsTab.socketGroupList
	if not grpList or #grpList == 0 then
		return nil, "build failed to load (no socket groups)"
	end

	if b.skillsTab and b.skillsTab.socketGroupList and #b.skillsTab.socketGroupList > 0 then
		local g = b.mainSocketGroup
		if (not g) or g < 1 or g > #b.skillsTab.socketGroupList then
			b.mainSocketGroup = 1
			b.buildFlag = true
			runCallback("OnFrame")
		end
	end

	if p.main_socket_group then
		local g = p.main_socket_group
		if g >= 1 and (not b.skillsTab or not b.skillsTab.socketGroupList or g <= #b.skillsTab.socketGroupList) then
			b.mainSocketGroup = g
			b.buildFlag = true
			runCallback("OnFrame")
		end
	end

	-- 输出自愈+校验：promptMsg（警告弹窗）会拦住 OnFrame 的计算推进——build 已加载、
	-- 详情正常，但 mainOutput 为空（前端表现：装备/技能有数据，DPS/防御全空且秒回）。
	-- 清掉弹窗、标记重算、再跑一帧；仍无输出则显式报错，绝不返回空数值。
	local function outputEmpty()
		local mo = b.calcsTab and b.calcsTab.mainOutput
		return mo == nil or next(mo) == nil
	end
	if outputEmpty() then
		local prompt = mainObject.promptMsg
		if prompt then
			mainObject.promptMsg = nil
			b.buildFlag = true
			runCallback("OnFrame")
		end
		if outputEmpty() then
			return nil, "build calc produced no output (prompt=" .. tostring(prompt) .. ")"
		end
	end
	message = blockingMessage()
	if message then return nil, "PoB calculation: " .. message end
	if p.check_jewel_seed and invalidJewelSeed then return nil, invalidJewelSeed end

	local out = b.calcsTab.mainOutput or {}
	local spec = b.spec
	local calcOutput
	if p.metric_keys then
		local selected = {}
		for _, key in ipairs(p.metric_keys) do selected[key] = out[key] end
		out = selected
	else
		calcOutput = jsonSafe(b.calcsTab.calcsOutput or {}, 0, {})
	end
	return {
		mainOutput = jsonSafe(out, 0, {}),
		calcsOutput = calcOutput,
		loaded_name = b.buildName,   -- 身份标记：加载成功时 == 调用方传入的 name（防静默失败返回上一个 build）
		generation = buildGeneration,
		meta = {
			level = b.characterLevel,
			class = spec and spec.curClassName or nil,
			ascendancy = spec and spec.curAscendClassName or nil,
			main_socket_group = b.mainSocketGroup,
			main_skill_name = mainSkillName(b),
			pob_version = (launch and launch.versionNumber) or nil,
		},
	}
end

-- 返回已加载 build 的详细信息：技能宝石 / 装备 / 已分配天赋点（只读，供查询）。
-- 所有字段都投影为纯标量/标量数组，dkjson 可直接编码。
local function itemStatLines(item, slot)
    local lines = {}
    local function add(label, value, suffix)
        if type(value) == "number" and value > 0 then
            lines[#lines + 1] = label .. ": " .. string.format("%.4g", value) .. (suffix or "")
        end
    end
    local defence = item.armourData or {}
    add("Quality", item.quality, "%")
    add("Armour", defence.Armour)
    add("Evasion Rating", defence.Evasion)
    add("Energy Shield", defence.EnergyShield)
    add("Ward", defence.Ward)
    add("Chance to Block", defence.BlockChance, "%")
    local weapon = item.weaponData and item.weaponData[slot and slot:match("^Weapon 2") and 2 or 1] or {}
    for _, kind in ipairs({"Physical", "Fire", "Cold", "Lightning", "Chaos"}) do
        local low, high = weapon[kind .. "Min"], weapon[kind .. "Max"]
        if low and high and high > 0 then
            lines[#lines + 1] = kind .. " Damage: " .. low .. "–" .. high
        end
    end
    add("Weapon DPS", weapon.TotalDPS)
    add("Attacks per Second", weapon.AttackRate)
    add("Critical Strike Chance", weapon.CritChance, "%")
    local flask = item.flaskData or {}
    add("Life Recovered", flask.lifeTotal)
    add("Mana Recovered", flask.manaTotal)
    add("Duration", flask.duration, " s")
    add("Charges per Use", flask.chargesUsed)
    add("Maximum Charges", flask.chargesMax)
    local tincture = item.tinctureData or {}
    add("Mana Burn Interval", tincture.manaBurn, " s")
    add("Cooldown", tincture.cooldown, " s")
    if item.jewelRadiusLabel then lines[#lines + 1] = "Radius: " .. item.jewelRadiusLabel end
    if item.limit then lines[#lines + 1] = "Limited to: " .. item.limit end
    for _, key in ipairs({"enchantModLines", "scourgeModLines", "implicitModLines", "explicitModLines", "crucibleModLines", "buffModLines"}) do
        for _, mod in ipairs(item[key] or {}) do
            if not mod.disabled and item:CheckModLineVariant(mod) then
                local line = itemLib.formatModLine(mod)
                if line then lines[#lines + 1] = StripEscapes(line) end
            end
        end
    end
    return lines
end

local function projectItems(b, canonical)
	-- 装备：active item set 中每个已绑定物品的槽位
	local items = {}
	local it = b.itemsTab
	if it and it.activeItemSet and it.items then
		for slotName, slot in pairs(it.activeItemSet) do
			if type(slot) == "table" and slot.selItemId and slot.selItemId ~= 0 then
				local item = it.items[slot.selItemId]
				if item then
					items[#items + 1] = {
						slot = slotName,
						statLines = itemStatLines(item, slotName),
						name = item.name,
						title = item.title,
						baseName = item.baseName,
						rarity = item.rarity,
						type = item.type,
						itemLevel = item.itemLevel,
						raw = canonical and item:BuildRaw() or item.raw,  -- 原始文本（含 PoB {..} 标记）
					}
				end
			end
		end
		-- 树节点插槽物品（spec.jewels = {[nodeId]=itemId}）：珠宝槽的珠宝（望异之瞳/禁断
		-- 宝石/星团等）+ 守藏者等升华的「展示柜」激活的圣物——都不在装备槽里，缺了模型
		-- 就看不到升华激活的具体物品
		local spec = b.spec
		if spec and spec.jewels then
			for nodeId, itemId in pairs(spec.jewels) do
				if itemId and itemId > 0 then
					local item = it.items[itemId]
					local node = spec.nodes and spec.nodes[nodeId]
					if item then
						local nodeName = (node and type(node.dn) == "string" and node.dn ~= "") and node.dn
							or ((node and node.ascendancyName) and "升华插槽" or "Jewel Socket")
						items[#items + 1] = {
							slot = "Tree:" .. nodeName,
							socket_node_id = nodeId,
							statLines = itemStatLines(item),
							name = item.name,
							title = item.title,
							baseName = item.baseName,
							rarity = item.rarity,
							type = item.type,
							itemLevel = item.itemLevel,
							raw = canonical and item:BuildRaw() or item.raw,
						}
					end
				end
			end
		end
	end

	return items
end

local function gemStatLines(b, gem, effect)
    local inst = gem.displayEffect or gem
    if not effect or not effect.statDescriptionScope or not effect.stats or not inst.quality
        or not effect.levels or not effect.levels[inst.level] then return {} end
    local stats = calcLib.buildSkillInstanceStats(inst, effect)
    local lines = b.data.describeStats(stats, effect.statDescriptionScope)
    return lines
end

local function projectSkills(b)
    local skills = {}
    local st = b.skillsTab
    if st and st.socketGroupList then
        for i, grp in ipairs(st.socketGroupList) do
            local gems = {}
            for _, g in ipairs(grp.gemList or {}) do
                local gd = g.gemData
                local ge = gd and gd.grantedEffect or g.grantedEffect
                gems[#gems + 1] = {
                    statLines = gemStatLines(b, g, ge),
                    nameSpec = g.nameSpec,
                    gemName = gd and gd.name or nil,
                    level = g.level,
                    quality = g.quality,
                    enabled = g.enabled,
                    count = g.count,
                    isSupport = (ge and ge.support == true) or false,
                    grantedEffectName = ge and ge.name or nil,
                }
            end
            skills[#skills + 1] = {
                label = grp.label,
                slot = grp.slot,
                enabled = grp.enabled,
                index = i,
                isMain = (i == b.mainSocketGroup),
                mainActiveSkill = grp.mainActiveSkill or 1,
                activeChoices = activeSkillChoices(grp),
                gems = gems,
            }
        end
    end
    return skills
end


function Handlers.get_build_details(p)
	local b = getCompleteBuild()
	if not b or not b.calcsTab then
		return nil, "no build loaded"
	end

	local skills = projectSkills(b)
	local items = projectItems(b, p.canonical_items)
	local wickerman
	if b.spec and b.spec.treeVersion and b.spec.treeVersion:find("3_30", 1, true) then
		local bySlot = {}
		for _, item in ipairs(items) do bySlot[item.slot] = item end
		wickerman = {}
		for _, slot in ipairs({"Head", "Body", "Arm", "Leg"}) do
			wickerman[#wickerman + 1] = bySlot[slot] or {slot = slot, unrecorded = true}
		end
	end

	-- 已分配天赋点（跳过职业起点）
	local passives = {}
	if b.spec and b.spec.allocNodes then
		for id, node in pairs(b.spec.allocNodes) do
			if node.type ~= "ClassStart" and node.type ~= "AscendClassStart" then
				local sdCopy = {}
				for _, line in ipairs(node.sd or {}) do sdCopy[#sdCopy + 1] = line end
				passives[#passives + 1] = {
					id = node.id,
					mastery_effect = b.spec.masterySelections[node.id],
					name = node.dn or node.name,
					type = node.type,
					ascendancyName = node.ascendancyName,
					stats = sdCopy,
				}
			end
		end
	end

	return {
		skills = skills,
		items = items,
		wickerman = wickerman,
		passives = passives,
		passive_counts = {
			keystone = b.spec and b.spec.allocatedKeystoneCount or nil,
			notable = b.spec and b.spec.allocatedNotableCount or nil,
			mastery = b.spec and b.spec.allocatedMasteryCount or nil,
		},
	}
end

-- 返回整棵天赋树的渲染数据（几何 + 已分配）。几何静态、按 tree 版本；数据来自 PoB
-- 运行时 b.spec.nodes（PoB 自己的可渲染集合）。全部投影成纯标量，避免序列化有环的 node 表。
function Handlers.get_passive_tree(p)
	local b = getCompleteBuild()
	if not b or not b.spec then
		return nil, "no build loaded"
	end
	local spec = b.spec
	local tree = spec.tree

	-- 节点几何（短键压缩体积）
	local nodes = {}
	for id, node in pairs(spec.nodes) do
		if node.x and node.y and (not node.ascendancyName or node.ascendancyName == spec.curAscendClassName
				or node.ascendancyName == spec.curSecondaryAscendClassName or node.alloc) then
			local options
			if node.type == "Mastery" then
				options = {}
				for _, entry in ipairs(node.masteryEffects or {}) do
					local effect = tree.masteryEffects[entry.effect]
					if effect then options[#options + 1] = { id = entry.effect, stats = effect.sd } end
				end
			end
			nodes[#nodes + 1] = { id = node.id, x = node.x, y = node.y, t = node.type,
				n = node.dn or node.name, stats = node.sd, a = node.ascendancyName, options = options }
		end
	end

	-- 连线：由 linkedId 生成，只保留两端都在可渲染集合里（过滤 proxy/template id），
	-- 并隐藏「升华天赋区 ↔ 主天赋盘」之间的跨区连线（两端 ascendancyName 不同），避免天赋盘杂乱。
	local ids = {}
	for _, node in ipairs(nodes) do ids[node.id] = true end
	local links = {}
	local seen = {}
	for id, node in pairs(spec.nodes) do
		local zoneA = node.ascendancyName or ""
		for _, otherId in ipairs(node.linkedId or {}) do
			if ids[id] and ids[otherId] then
				local other = spec.nodes[otherId]
				local zoneB = other and (other.ascendancyName or "") or ""
				if zoneA == zoneB then  -- 同区才连线（都是主树，或同升华）
					local lo, hi = id, otherId
					if lo > hi then lo, hi = otherId, id end
					local key = lo .. "-" .. hi
					if not seen[key] then
						seen[key] = true
						links[#links + 1] = { a = lo, b = hi }
					end
				end
			end
		end
	end

	-- 已分配 id 集合
	local allocated = {}
	for id, _ in pairs(spec.allocNodes) do
		allocated[#allocated + 1] = id
	end

	return {
		version = spec.treeVersion,
		bounds = {
			min_x = tree and tree.min_x,
			min_y = tree and tree.min_y,
			max_x = tree and tree.max_x,
			max_y = tree and tree.max_y,
			size = tree and tree.size,
		},
		nodes = nodes,
		links = links,
		allocated = allocated,
		counts = {
			keystone = spec.allocatedKeystoneCount,
			notable = spec.allocatedNotableCount,
			mastery = spec.allocatedMasteryCount,
		},
	}
end

-- ---------- 天赋修改辅助 ----------
local function allocIds(b)
    local ids = {}
    if b.spec and b.spec.allocNodes then
        for id, _ in pairs(b.spec.allocNodes) do ids[#ids + 1] = id end
    end
    return ids
end
local function countsOf(b)
    return {
        keystone = b.spec and b.spec.allocatedKeystoneCount or 0,
        notable = b.spec and b.spec.allocatedNotableCount or 0,
        mastery = b.spec and b.spec.allocatedMasteryCount or 0,
    }
end
local function projectPassives(b)
    local out = {}
    if b.spec and b.spec.allocNodes then
        for id, node in pairs(b.spec.allocNodes) do
            if node.type ~= "ClassStart" and node.type ~= "AscendClassStart" then
                local sdCopy = {}
                for _, line in ipairs(node.sd or {}) do sdCopy[#sdCopy + 1] = line end
                out[#out + 1] = {
                    id = node.id,
                    name = node.dn or node.name,
                    type = node.type,
                    ascendancyName = node.ascendancyName,
                    orbit = node.o,
                    stats = sdCopy,
                }
            end
        end
    end
    return out
end
local function pick(t, keys)
    local o = {}
    for _, k in ipairs(keys) do o[k] = t and t[k] or nil end
    return o
end
local OFFS_KEYS = {"TotalDPS", "CombinedDPS", "FullDPS", "AverageDamage", "Speed", "CritChance", "HitChance"}
local DEFS_KEYS = {"TotalEHP", "Life", "EnergyShield", "Mana", "Armour", "Evasion", "AverageEvadeChance", "BlockChance", "SpellSuppressionChance"}
local RES_KEYS = {"FireResist", "ColdResist", "LightningResist", "ChaosResist"}
local MH_KEYS = {"PhysicalMaximumHitTaken", "FireMaximumHitTaken", "ColdMaximumHitTaken", "LightningMaximumHitTaken", "ChaosMaximumHitTaken"}
-- 精选字段（与 Python _build_stats 对齐），避免每次修改回传 ~250KB 完整输出
local function curatedStats(b)
    local mo = b.calcsTab.mainOutput or {}
    local co = b.calcsTab.calcsOutput or {}
    local spec = b.spec
    return {
        meta = {
            class = spec and spec.curClassName or nil,
            ascendancy = spec and spec.curAscendClassName or nil,
            level = b.characterLevel,
            main_socket_group = b.mainSocketGroup,
            main_skill_name = mainSkillName(b),
            pob_version = (launch and launch.versionNumber) or nil,
        },
        offense = pick(mo, OFFS_KEYS),
        defense = pick(mo, DEFS_KEYS),
        resist = pick(mo, RES_KEYS),
        max_hit = pick(co, MH_KEYS),
    }
end

-- 分配一个天赋节点（含最短路径；精通节点分配第一个 effect）。操作与 PoB 相同。
function Handlers.alloc_node(p)
    local b = getCompleteBuild()
    if not b or not b.spec then return nil, "no build loaded" end
    local node = b.spec.nodes[p.id]
    if not node then return nil, "unknown node id " .. tostring(p.id) end
    if node.alloc or node.type == "ClassStart" or node.type == "AscendClassStart" then return nil, "Node is already allocated or is a class start" end
    if not node.path then
        return { ok = false, reason = "unreachable", allocated = allocIds(b), counts = countsOf(b) }
    end
    if node.type == "Mastery" then
        local chosen
        for _, entry in ipairs(node.masteryEffects or {}) do
            if entry.effect == p.effect_id then chosen = entry.effect; break end
        end
        if not chosen then return nil, "Select a mastery effect for this node" end
        for _, selected in pairs(b.spec.masterySelections) do
            if selected == chosen then return nil, "Mastery effect already selected" end
        end
        local effect = b.spec.tree.masteryEffects[chosen]
        if not effect then return nil, "Unknown mastery effect" end
        node.sd = effect.sd
        node.allMasteryOptions = false
        b.spec.tree:ProcessStats(node)
        b.spec.masterySelections[node.id] = chosen
    end
    b.spec:AllocNode(node)
    b.buildFlag = true
    runCallback("OnFrame")
    return { ok = true, allocated = allocIds(b), counts = countsOf(b),
             stats = curatedStats(b), passives = projectPassives(b) }
end

-- 取消一个已分配节点（连同依赖它的分支）。操作与 PoB 相同。
function Handlers.dealloc_node(p)
    local b = getCompleteBuild()
    if not b or not b.spec then return nil, "no build loaded" end
    local node = b.spec.nodes[p.id]
    if not node then return nil, "unknown node id " .. tostring(p.id) end
    if not b.spec.allocNodes[p.id] then
        return { ok = false, reason = "not allocated", allocated = allocIds(b), counts = countsOf(b) }
    end
    if node.type == "ClassStart" or node.type == "AscendClassStart" then return nil, "Cannot refund a class start" end
    b.spec:DeallocNode(node)
    b.buildFlag = true
    runCallback("OnFrame")
    return { ok = true, allocated = allocIds(b), counts = countsOf(b),
             stats = curatedStats(b), passives = projectPassives(b) }
end

-- 导出当前 build 的 XML（SaveDB 序列化），供持久化修改后的 build（后续修改在此基础上叠加）
function Handlers.get_build_xml(p)
    local b = getCompleteBuild()
    if not b or type(b.savers) ~= "table" then return nil, "no complete build loaded" end
    return { xml = b:SaveDB(nil) }
end

-- Keep the edit and its persisted-XML readback in one engine process.
function Handlers.mutate_and_verify(p)
    local before, err = Handlers.load_and_calc({xml = p.xml, name = "wendao", metric_keys = p.metric_keys})
    if not before then return nil, err end
    local change, changeErr = Handlers[p.method](p.params)
    if not change then return nil, changeErr end
    if not change.ok then return change end
    local saved, saveErr = Handlers.get_build_xml({})
    if not saved then return nil, saveErr end
    local final, loadErr = Handlers.load_and_calc({xml = saved.xml, name = "verify", metric_keys = p.metric_keys})
    if not final then return nil, loadErr end
    local details, detailErr = Handlers.get_build_details({canonical_items = p.method == "equip_item"})
    if not details then return nil, detailErr end
    return {before = before, change = change, xml = saved.xml, final = final, details = details}
end

-- 换装备：把物品文本装备到指定槽位（操作与 PoB 相同）。必须用 slot 控件 SetSelItemId，
-- 否则 calc 读到的是旧装备（calc 从 slot 控件读 selItemId）。
function Handlers.equip_item(p)
    local b = getCompleteBuild()
    if not b or not b.itemsTab then return nil, "no build loaded" end
    local slotName = p.slot
    if not b.itemsTab.slots[slotName] then
        return { ok = false, reason = "无效槽位: " .. tostring(slotName) }
    end
    local raw = p.item_text
    if p.unique_name then
        -- Use the catalog that ships with this engine, including its variants and roll ranges.
        local title = p.unique_name:lower()
        for _, list in pairs(data.uniques) do
            for _, entry in pairs(list) do
                local first = entry:match("^%s*([^\r\n]+)")
                if first and first:lower() == title then
                    if raw and raw ~= entry then return nil, "物品名不唯一，请提供完整物品文本" end
                    raw = entry
                end
            end
        end
        if not raw then return nil, "PoB 暗金库中没有精确匹配：" .. p.unique_name end
    end
    local item = new("Item"):Item(raw, p.unique_name and "UNIQUE" or nil, p.unique_name ~= nil)
    if not item.base then
        return { ok = false, reason = "无法解析物品文本（请粘贴游戏内的完整物品文本）" }
    end
    if not b.itemsTab:IsItemValidForSlot(item, slotName) then
        return { ok = false, reason = "Item cannot be equipped in the requested slot" }
    end
    b.itemsTab:AddItem(item, true)              -- noAutoEquip
    b.itemsTab.slots[slotName]:SetSelItemId(item.id)
    b.itemsTab:PopulateSlots()
    b.buildFlag = true
    runCallback("OnFrame")
    if b.itemsTab.slots[slotName].selItemId ~= item.id then
        return nil, "目标装备栏未选中指定物品"
    end
    return { ok = true, skills = projectSkills(b), items = projectItems(b, true),
             equipped_name = item.name, equipped_slot = slotName }
end

-- 设主技能组：把第 N 组设为 mainSocketGroup 并重算（前端「我的build」点击技能组用）。
function Handlers.set_main_socket_group(p)
    local b = getCompleteBuild()
    if not b or not b.skillsTab then return nil, "no build loaded" end
    local list = b.skillsTab.socketGroupList or {}
    local g = p.group
    if not g or g < 1 or g > #list then
        return { ok = false, reason = "无效技能组 " .. tostring(g) }
    end
    local choices = activeSkillChoices(list[g])
    if not choices[p.active_skill] then return nil, "该主动技能不可用，请刷新构筑" end
    list[g].mainActiveSkill = p.active_skill
    list[g].mainActiveSkillCalcs = p.active_skill
    b.mainSocketGroup = g
    b.buildFlag = true
    runCallback("OnFrame")
    return { ok = true, stats = curatedStats(b), passives = projectPassives(b),
             skills = projectSkills(b), items = projectItems(b) }
end

-- 换技能石：替换某技能组里的一个宝石（主动或辅助，操作与 PoB 相同）。
-- 必须 ProcessSocketGroup 把 nameSpec 解析成 gemData（UpdateSocketGroups 不解析）。
function Handlers.change_gem(p)
    local b = getCompleteBuild()
    if not b or not b.skillsTab then return nil, "no build loaded" end
    local group = b.skillsTab.socketGroupList[p.group]
    if not group then
        return { ok = false, reason = "无效技能组 " .. tostring(p.group) }
    end
    local pos = p.position
    if not pos or pos < 1 or pos > #(group.gemList or {}) then
        return { ok = false, reason = "无效宝石位置 " .. tostring(pos) }
    end
    local newGem = {
        nameSpec = p.gem_name,
        level = p.level or 20,
        quality = p.quality or 0,
        enabled = true, enableGlobal1 = true, enableGlobal2 = true, count = 1,
    }
    table.remove(group.gemList, pos)
    table.insert(group.gemList, pos, newGem)
    b.skillsTab:ProcessSocketGroup(group)
    if not newGem.gemData then
        return { ok = false, reason = "无法识别宝石名: " .. tostring(p.gem_name) }
    end
    b.skillsTab:UpdateSocketGroups()
    b.buildFlag = true
    runCallback("OnFrame")
    return { ok = true, stats = curatedStats(b), passives = projectPassives(b),
             skills = projectSkills(b), items = projectItems(b) }
end

-- 移除辅助技能石：只允许移除 support 宝石（不能动主技能），操作与 PoB 相同。
function Handlers.remove_gem(p)
    local b = getCompleteBuild()
    if not b or not b.skillsTab then return nil, "no build loaded" end
    local group = b.skillsTab.socketGroupList[p.group]
    if not group then
        return { ok = false, reason = "无效技能组 " .. tostring(p.group) }
    end
    local gl = group.gemList or {}
    local pos = p.position
    if not pos or pos < 1 or pos > #gl then
        return { ok = false, reason = "无效宝石位置 " .. tostring(pos) }
    end
    local g = gl[pos]
    local gd = g.gemData
    local ge = gd and gd.grantedEffect
    if not (ge and ge.support == true) then
        return { ok = false, reason = "只能移除辅助技能石（第 " .. tostring(pos) .. " 位不是辅助石）" }
    end
    table.remove(gl, pos)
    if #gl == 0 then
        return { ok = false, reason = "该组移除后没有宝石了，不能移除最后一个辅助石" }
    end
    b.skillsTab:ProcessSocketGroup(group)
    b.skillsTab:UpdateSocketGroups()
    b.buildFlag = true
    runCallback("OnFrame")
    return { ok = true, stats = curatedStats(b), passives = projectPassives(b),
             skills = projectSkills(b), items = projectItems(b) }
end

-- 单独添加辅助技能石：把新宝石追加到技能组末尾（必须是 support），操作与 PoB 相同。
function Handlers.add_support_gem(p)
    local b = getCompleteBuild()
    if not b or not b.skillsTab then return nil, "no build loaded" end
    local group = b.skillsTab.socketGroupList[p.group]
    if not group then
        return { ok = false, reason = "无效技能组 " .. tostring(p.group) }
    end
    local gl = group.gemList or {}
    if #gl == 0 then
        return { ok = false, reason = "该技能组没有宝石，请先有主技能再添加辅助石" }
    end
    local gem_name = p.gem_name
    -- 不加同名检查：PoB 允许同组（尤其是空标签的「闲置辅助石仓库组」）存在多份同名辅助石。
    local newGem = {
        nameSpec = gem_name,
        level = p.level or 20,
        quality = p.quality or 0,
        enabled = true, enableGlobal1 = true, enableGlobal2 = true, count = 1,
    }
    table.insert(gl, newGem)   -- 追加到组尾
    b.skillsTab:ProcessSocketGroup(group)
    if not newGem.gemData then
        return { ok = false, reason = "无法识别宝石名: " .. tostring(gem_name) }
    end
    local ge = newGem.gemData.grantedEffect
    if not (ge and ge.support == true) then
        return { ok = false, reason = "「" .. tostring(gem_name) .. "」不是辅助技能石" }
    end
    b.skillsTab:UpdateSocketGroups()
    b.buildFlag = true
    runCallback("OnFrame")
    return { ok = true, stats = curatedStats(b), passives = projectPassives(b),
             skills = projectSkills(b), items = projectItems(b) }
end

-------------------------------------------------------------------------------
-- Ready handshake, then resident stdio loop.
-------------------------------------------------------------------------------
send({ jsonrpc = "2.0", id = 0, result = {
	ready = true,
	protocol_version = 2,
	pob_version = (launch and launch.versionNumber) or nil,
	live_target_version = liveTargetVersion,
	latest_tree_version = latestTreeVersion,
} })

while true do
	local line = io.read("*l")   -- strips trailing \n and \r\n
	if not line then
		break                      -- EOF: supervisor closed stdin / killed us
	end
	if line ~= "" then
		local msg = dkjson.decode(line)
		if type(msg) ~= "table" then
			io.stderr:write("HeadlessWorker: ignoring non-JSON line: ", line, "\n")
		else
			local id = msg.id
			local method = msg.method
			local handler = Handlers[method]

			if not handler then
				if id ~= nil then
					send({ jsonrpc = "2.0", id = id, error = { code = -32601, message = "method not found: " .. tostring(method) } })
				end
			elseif id == nil then
				-- Notification (no id): best-effort, no response.
				pcall(handler, msg.params or {})
			else
				local ok, r1, r2 = pcall(handler, msg.params or {})
				-- PoB can catch errors internally while rebuilding its passive tree.
				if jewelLoadError then
					send({ jsonrpc = "2.0", id = id, error = { code = -32000, message = jewelLoadError } })
				elseif not ok then
					send({ jsonrpc = "2.0", id = id, error = { code = -32603, message = tostring(r1) } })
				elseif r1 == nil then
					send({ jsonrpc = "2.0", id = id, error = { code = -32000, message = tostring(r2) } })
				else
					send({ jsonrpc = "2.0", id = id, result = r1 })
				end
			end
		end
	end
	collectgarbage("step")
end

io.stderr:write("HeadlessWorker: stdin EOF, exiting\n")
