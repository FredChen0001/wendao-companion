"""Local desktop tool process. The child interpreter hosts PoB's own x64 LuaJIT DLL."""

import lzma
import math
from functools import partial
import re, base64, ctypes, hashlib, json, os, sqlite3, subprocess, sys, time, uuid, zlib
from pathlib import Path
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))


def local(root, name):
    path = (root / name).resolve()
    if not path.is_relative_to(root) or path == root:
        raise ValueError("路径超出工作目录")
    return path


def read_jewel_table(pack, engine_commit, name):
    if not pack:
        raise ValueError("请在当前工作区安装并挂载含 Timeless 种子表的游戏资料 ZIP")
    if pack["commit"] != engine_commit:
        raise ValueError("Timeless 数据与 PoB 引擎提交不同，请挂载匹配的资料包")
    if not re.fullmatch(r"[A-Za-z0-9]{1,80}", name) or name not in pack["tables"]:
        raise ValueError("资料包缺少珠宝种子表：" + name)
    info = pack["tables"][name]
    size = info["bytes"]
    if not 0 < size <= 128 << 20:
        raise ValueError("无效的珠宝种子表大小")
    file = local(Path(pack["root"]), f"timeless/{engine_commit}/{name}.xz")
    if file.stat().st_size > 128 << 20:
        raise ValueError("压缩种子表过大")
    decoder = lzma.LZMADecompressor(format=lzma.FORMAT_XZ, memlimit=128 << 20)
    data = decoder.decompress(file.read_bytes(), max_length=size + 1)
    if (not decoder.eof or decoder.unused_data or len(data) != size
            or hashlib.sha256(data).hexdigest() != info["sha256"]):
        raise ValueError("珠宝种子表校验失败：" + name)
    return data


def lua(engine, timeless):
    engine_commit = json.loads((engine / "engine.json").read_bytes())["commit"]
    runtime = engine / "runtime"
    dlls = os.add_dll_directory(str(runtime))
    os.environ.update(
        CI="true",
        WENDAO_JEWEL_PYTHON=sys.executable,
        WENDAO_JEWEL_SCRIPT=str(HERE / "runtime.py"),
        WENDAO_JEWEL_PACK=json.dumps(timeless, ensure_ascii=True),
        WENDAO_JEWEL_COMMIT=engine_commit,
        REGENERATE_MOD_CACHE="0",
        LUA_PATH="../runtime/lua/?.lua;../runtime/lua/?/init.lua;./?.lua;./?/init.lua",
        LUA_CPATH="../runtime/?.dll",
        PATH=str(runtime) + os.pathsep + os.environ["PATH"],
    )
    os.chdir(engine / "src")
    lib = ctypes.CDLL(str(runtime / "lua51.dll"))
    P = ctypes.c_void_p
    S = ctypes.c_char_p
    I = ctypes.c_int
    for name, ret, args in [
        ("luaL_newstate", P, []),
        ("luaL_openlibs", None, [P]),
        ("luaL_loadstring", I, [P, S]),
        ("lua_pcall", I, [P, I, I, I]),
        ("lua_tolstring", S, [P, I, P]),
        ("lua_close", None, [P]),
    ]:
        fn = getattr(lib, name)
        fn.restype = ret
        fn.argtypes = args
    state = lib.luaL_newstate()
    lib.luaL_openlibs(state)
    if lib.luaL_loadstring(
        state, (HERE / "HeadlessWorker.lua").read_bytes()
    ) or lib.lua_pcall(state, 0, 0, 0):
        raise ValueError(lib.lua_tolstring(state, -1, None).decode(errors="replace"))
    lib.lua_close(state)


def run(engine, calls, *, timeless):
    lines = [
        json.dumps(dict(jsonrpc="2.0", id=i, method=m, params=p), ensure_ascii=True)
        for i, (m, p) in enumerate(calls, 1)
    ]
    proc = subprocess.run(
        [sys.executable, "-I", "-B", __file__, "--lua", str(engine), json.dumps(timeless, ensure_ascii=True)],
        input=("\n".join(lines) + "\n").encode(),
        capture_output=True,
        timeout=65,
    )
    if proc.returncode:
        # The worker sends the Lua initialization error as JSON-RPC on stdout.
        # stderr often contains only the final exit notice.
        for line in proc.stdout.splitlines():
            try:
                reply = json.loads(line)
            except (ValueError, UnicodeError):
                continue
            if isinstance(reply, dict) and isinstance(reply.get("error"), dict):
                message = reply["error"].get("message")
                if isinstance(message, str) and message.strip():
                    raise ValueError(message)
        raise ValueError(
            proc.stderr.decode(errors="replace")[-1800:] or "PoB worker failed"
        )
    results = {}
    for line in proc.stdout.splitlines():
        msg = json.loads(line)
        if "error" in msg:
            raise ValueError(msg["error"]["message"])
        v = msg["result"]
        if v.get("ok") is False:
            raise ValueError(v.get("reason", "PoB 拒绝修改"))
        results[msg["id"]] = v
    if not results.get(0, {}).get("ready"):
        raise ValueError("PoB handshake failed")
    return [results[i] for i in range(1, len(calls) + 1)]


MAX_BUILD_BYTES = 8 << 20
MAX_CODE_LENGTH = 1_000_000


def decode_share_code(code):
    if not isinstance(code, str) or not code.strip() or len(code) > MAX_CODE_LENGTH:
        raise ValueError("请粘贴完整的 PoB 分享码（最多 100 万字符）")
    text = "".join(code.split())
    try:
        compressed = base64.b64decode(text + "=" * (-len(text) % 4), altchars=b"-_", validate=True)
        decoder = zlib.decompressobj()
        raw = decoder.decompress(compressed, MAX_BUILD_BYTES + 1)
        if not decoder.eof or decoder.unused_data or len(raw) > MAX_BUILD_BYTES:
            raise ValueError("incomplete or oversized build")
        value = raw.decode("utf-8-sig")
    except (ValueError, zlib.error) as exc:
        raise ValueError("无效或不完整的 PoB 分享码，请重新复制完整分享码") from exc
    return validate_build(value)


def validate_build(value):
    if len(value.encode()) > MAX_BUILD_BYTES or "<!DOCTYPE" in value.upper():
        raise ValueError("构筑超过限制或包含不支持的结构")
    doc = ET.fromstring(value)
    if doc.tag != "PathOfBuilding":
        raise ValueError("需要 PoE1 构筑的完整分享码")
    for spec in doc.iter("Spec"):
        version = spec.get("treeVersion")
        if version and not re.fullmatch(r"[0-9]+(?:[_.][0-9]+)*", version):
            raise ValueError("无效的天赋树版本")
    return value


# PoB PR #10455 renamed the four equipment slots introduced in #10419.
# Some exports use the body-part labels from the item text instead.
WICKERMAN_SLOT_ALIASES = {
    "Wickerman Head": "Head", "VisceraHead": "Head",
    "Wickerman Torso": "Body", "VisceraBody": "Body", "Torso": "Body",
    "Wickerman Upper Limb": "Arm", "VisceraArm": "Arm", "Upper Limb": "Arm",
    "Wickerman Lower Limb": "Leg", "VisceraLeg": "Leg", "Lower Limb": "Leg",
}


def engine_build(source):
    if not any(alias in source for alias in WICKERMAN_SLOT_ALIASES):
        return source
    root = ET.fromstring(source)
    changed = False
    for parent in root.findall("Items") + root.findall("Items/ItemSet"):
        slots = parent.findall("Slot")
        renamed = {WICKERMAN_SLOT_ALIASES[s.get("name")] for s in slots if s.get("name") in WICKERMAN_SLOT_ALIASES}
        for name in renamed:
            matches = [s for s in slots if WICKERMAN_SLOT_ALIASES.get(s.get("name"), s.get("name")) == name]
            equipped = [s for s in matches if s.get("itemId") not in (None, "", "0")]
            if len({s.get("itemId") for s in equipped}) > 1:
                raise ValueError("同一柳条人部位绑定了不同的物品：" + name)
            keep = (equipped or matches)[0]
            keep.set("name", name)
            for other in matches:
                if other is not keep:
                    parent.remove(other)
            changed = True
    return ET.tostring(root, encoding="unicode") if changed else source


METRIC_KEYS = (
    "TotalDPS", "FullDPS", "CombinedDPS", "Life", "EnergyShield", "TotalEHP",
    "FireResist", "ColdResist", "LightningResist", "ChaosResist", "PhysicalMaximumHitTaken",
)


def metrics(result):
    data = result["mainOutput"]
    return dict(meta=result["meta"], stats={k: data[k] for k in METRIC_KEYS if k in data})


def save_summary(db, revision, summary):
    # A read may finish after the overview deleted this revision.
    db.execute("""INSERT OR REPLACE INTO cache (k, at, payload)
                  SELECT 'summary/' || id, ?, ? FROM revisions WHERE id=?""",
               (time.time(), json.dumps(summary), revision))


def export_summary(source):
    """Older revisions have XML but no stored calculation."""
    root = ET.fromstring(source)
    build = root.find("Build")
    if build is None:
        return {"meta": {}, "stats": {}}
    stats = {}
    for entry in build.findall("PlayerStat"):
        name = entry.get("stat")
        if name in METRIC_KEYS:
            try:
                value = float(entry.get("value", ""))
            except ValueError:
                continue
            if math.isfinite(value):
                stats[name] = value
    skills = root.find("Skills")
    main_skill = None
    if skills is not None:
        active = skills.get("activeSkillSet", "1")
        skill_set = next((s for s in skills.findall("SkillSet") if s.get("id") == active), skills)
        groups = skill_set.findall("Skill")
        index = build.get("mainSkillIndex") or build.get("mainSocketGroup", "1")
        if re.fullmatch(r"[0-9]{1,4}", index) and 1 <= int(index) <= len(groups):
            group = groups[int(index) - 1]
            main_skill = group.get("label") or next((
                g.get("nameSpec") for g in group.findall("Gem") if g.get("nameSpec")
                and g.get("enabled") != "false" and "/SkillGem" in g.get("gemId", "")
            ), None)
    return {"meta": {"class": build.get("className"), "ascendancy": build.get("ascendClassName"),
                     "level": build.get("level"), "main_skill_name": main_skill}, "stats": stats}


def detail_page(details, category, offset, limit):
    page = {k: v[offset:offset + limit] for k, v in details.items()
            if k in ("items", "skills", "passives") and category in ("all", k) and isinstance(v, list)}
    if category in ("items", "all") and isinstance(details.get("wickerman"), list):
        page["wickerman"] = details["wickerman"]
    return page


def dispatch(req):
    name, a = req["tool"], req["args"]
    work = Path(req["workspace"]).resolve()
    folder = local(work, ".wendao/data/builds")
    folder.mkdir(parents=True, exist_ok=True)
    engine = Path(req["engine"]).resolve()
    calculate = partial(run, engine, timeless=req.get("timeless"))
    db = sqlite3.connect(local(folder, "builds.sqlite"), timeout=3)
    db.executescript(
        "CREATE TABLE IF NOT EXISTS revisions(id TEXT PRIMARY KEY,slot INTEGER, parent TEXT,xml TEXT NOT NULL);CREATE TABLE IF NOT EXISTS slots(slot INTEGER PRIMARY KEY,active TEXT);CREATE TABLE IF NOT EXISTS cache(k TEXT PRIMARY KEY,at REAL,payload TEXT);"
    )

    def cached(key, ttl, fn):
        row = db.execute("select at,payload from cache where k=?", (key,)).fetchone()
        if row and time.time() - row[0] < ttl:
            return json.loads(row[1])
        try:
            v = fn()
        except Exception as exc:
            if row:
                return dict(json.loads(row[1]), stale=True, warning=str(exc))
            raise
        db.execute(
            "insert or replace into cache values(?,?,?)",
            (key, time.time(), json.dumps(v)),
        )
        db.commit()
        return v

    def english(text):
        if not re.search(r"[\u3400-\u9fff]", text):
            return text
        if not req.get("translation"):
            raise ValueError("中文输入需要已挂载的翻译库")
        from translate import TranslationService

        translator = TranslationService(Path(req["translation"]))
        lines = []
        for line in text.splitlines():
            if re.search(r"[\u3400-\u9fff]", line):
                matches = translator.match(line)
                for m in sorted(matches, key=lambda m: -len(m["matched"])):
                    line = line.replace(m["matched"], m["translation"])
                if re.search(r"[\u3400-\u9fff]", line):
                    raise ValueError(
                        "词条无法完整映射，请提供英文游戏复制文本：" + line[:100]
                    )
            lines.append(line)
        return "\n".join(lines)

    if name == "translation_tool":
        from translate import TranslationService

        service = TranslationService(Path(req["translation"]))
        if isinstance(a["text"], list):
            return {"labels": service.display_labels(a["text"], a.get("target", "zh"))}
        return {"terms": service.match(a["text"])}
    if name == "economy_price_tool":
        from economy import PoeNinjaEconomyClient

        c = PoeNinjaEconomyClient()
        catalog = cached("economy-leagues", 300, lambda: {"leagues": c.leagues()})
        available = catalog["leagues"]
        requested = a.get("league")
        if requested:
            matches = [v for v in available if requested.casefold() in
                       (v["id"].casefold(), v["name"].casefold())]
        else:
            if catalog.get("stale"):
                raise ValueError("无法刷新联盟列表以确认当前赛季，请稍后重试或指定联盟")
            # The economy API exposes names and IDs, without a current-season flag.
            candidates = [v for v in available if not
                          {"standard", "hardcore", "hc", "ssf", "ruthless"}.intersection(v["name"].casefold().split())]
            names = {v["name"].casefold() for v in available}
            paired = [v for v in candidates if "hardcore " + v["name"].casefold() in names]
            matches = paired or candidates
        if len(matches) != 1:
            reason = "指定联盟不存在或不唯一" if requested else "无法唯一确定当前普通挑战赛季，请指定联盟"
            raise ValueError(reason + "。可用联盟：" + ", ".join(v["name"] for v in available))
        args = dict(a, league=matches[0]["id"])
        return cached(
            name + json.dumps(args, sort_keys=True),
            300,
            lambda: c.search(league=args["league"], query=english(args["query"]), mode=args.get("mode", "auto")),
        )
    if name == "build_read_tool" and a.get("action") == "list":
        entries = {n: {"slot": n, "revision": None} for n in range(1, 6)}
        rows = db.execute("""
            SELECT s.slot, r.id, c.payload, CASE WHEN c.payload IS NULL THEN r.xml END
            FROM slots s JOIN revisions r ON r.id = s.active
            LEFT JOIN cache c ON c.k = 'summary/' || r.id
            WHERE s.slot BETWEEN 1 AND 5
        """)
        for n, rev, payload, source in rows:
            entries[n] = {"slot": n, "revision": rev,
                          "summary": json.loads(payload) if payload else export_summary(source),
                          "summary_source": "calculation" if payload else "xml"}
        return {"slots": list(entries.values())}
    slot = a.get("slot", 1)
    row = db.execute(
        "select active,xml,parent from slots join revisions on revisions.id=slots.active where slots.slot=?",
        (slot,),
    ).fetchone()
    revision = row[0] if row else None

    def switch(new):
        if (
            db.execute(
                "update slots set active=? where slot=? and active=?",
                (new, slot, revision),
            ).rowcount
            != 1
        ):
            raise ValueError("Build 已改变，请重新读取")

    if a.get("revision") and a["revision"] != revision:
        raise ValueError("Build 版本冲突")
    action = a.get("action", "read")
    if name == "build_read_tool" and action == "delete":
        if not row or not a.get("revision") or a.get("confirm") is not True:
            raise ValueError("删除构筑需要确认槽位和当前版本")
        with db:
            if db.execute("DELETE FROM slots WHERE slot=? AND active=?", (slot, a["revision"])).rowcount != 1:
                raise ValueError("Build 已改变，请重新读取")
            db.execute("DELETE FROM cache WHERE k IN (SELECT 'summary/' || id FROM revisions WHERE slot=?)", (slot,))
            db.execute("DELETE FROM revisions WHERE slot=?", (slot,))
        return {"slot": slot, "deleted": True}
    if action == "import" and a.get("expect_empty") and row:
        raise ValueError("Build 已改变，请重新读取")
    if action == "undo":
        if not row or not row[2]:
            raise ValueError("没有可撤销的修改")
        switch(row[2])
        db.commit()
        return dict(revision=row[2], slot=slot)
    if action in ("export", "export_code"):
        if not row:
            raise ValueError("当前槽位为空")
        code = base64.urlsafe_b64encode(zlib.compress(row[1].encode("utf-8"), level=9))
        if len(code) > MAX_CODE_LENGTH:
            raise ValueError("构筑导出的 PoB 分享码超过 100 万字符")
        if action == "export":
            return dict(code=code.decode("ascii"), revision=revision, slot=slot)
        # Pass data through stdin so long codes never hit command-line length limits.
        try:
            subprocess.run(
                ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                 "$ErrorActionPreference='Stop'; Set-Clipboard -Value ([Console]::In.ReadToEnd())"],
                input=code, capture_output=True, check=True, timeout=15,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            raise ValueError("分享码复制失败") from exc
        return dict(copied=True, revision=revision, slot=slot)
    if action == "import":
        source = decode_share_code(a.get("code"))
    elif row:
        source = row[1]
    else:
        raise ValueError("先使用 build_read_tool 导入完整 PoB 分享码")
    engine_source = engine_build(source)
    loaded = ("load_and_calc", {"xml": engine_source, "name": "wendao", "metric_keys": METRIC_KEYS,
                                "check_jewel_seed": action == "import"})
    methods = {
        "build_set_main_skill_tool": "set_main_socket_group",
        "build_equip_item_tool": "equip_item",
        "build_remove_gem_tool": "remove_gem",
        "build_change_gem_tool": "change_gem",
        "build_add_support_tool": "add_support_gem",
    }
    if name == "build_passive_tree_tool":
        if action == "read":
            _, tree = calculate([loaded, ("get_passive_tree", {})])
            return dict(slot=slot, revision=revision, tree=tree)
        if not a.get("revision") or not a.get("node_id"):
            raise ValueError("修改天赋需要当前版本和节点 ID")
        methods[name] = {"allocate": "alloc_node", "refund": "dealloc_node"}[action]
    if name == "build_details_tool":
        calc, detail = calculate([loaded, ("get_build_details", {})])
        cat = a.get("category", "all")
        summary = metrics(calc)
        save_summary(db, revision, summary)
        db.commit()
        return dict(
            revision=revision,
            slot=slot,
            can_undo=bool(row[2]),
            summary=summary,
            details=detail_page(detail, cat, a.get("offset", 0), a.get("limit", 100)),
        )
    if name in methods:
        params = {k: v for k, v in a.items() if k not in ("slot", "revision", "include_details")}
        if name == "build_passive_tree_tool":
            params = {"id": a["node_id"], "effect_id": a.get("effect_id")}
        if name == "build_equip_item_tool":
            params["slot"] = params.pop("slot_name")
            if params.get("unique_name"):
                title = params["unique_name"].strip()
                params["unique_name"] = "Mageblood" if title in ("法血", "法师之血") else english(title)
            else:
                # Copied game text can contain CRLF or a class header pasted after Rarity.
                lines = params["item_text"].strip().splitlines()
                for index, line in enumerate(lines):
                    if line.startswith("Item Class:"):
                        lines.insert(0, lines.pop(index))
                        break
                params["item_text"] = english("\n".join(lines))
        if "gem_name" in params:
            params["gem_name"] = english(params["gem_name"])
        if name == "build_change_gem_tool":
            _, detail = calculate([loaded, ("get_build_details", {})])
            old = detail["skills"][params["group"] - 1]["gems"][params["position"] - 1]
            for k in ("level", "quality"):
                params.setdefault(k, old[k])
        verified, = calculate([("mutate_and_verify", {
            "xml": engine_source, "method": methods[name], "params": params, "metric_keys": METRIC_KEYS,
        })])
        source = validate_build(verified["xml"])
        change = verified["change"]
        before = metrics(verified["before"])
        final = metrics(verified["final"])
        actual = verified["details"]
        if name == "build_set_main_skill_tool":
            selected = next((g for g in actual["skills"] if g.get("isMain")), {})
            if selected.get("index") != a["group"] or selected.get("mainActiveSkill") != a["active_skill"]:
                raise ValueError("PoB 重载后的主技能与选择不同，已保留旧版本")
        if name == "build_passive_tree_tool":
            expected = {p["id"] for p in change.get("passives", [])}
            restored = {p["id"]: p for p in actual.get("passives", [])}
            if expected != restored.keys() or (a["node_id"] in restored) != (action == "allocate"):
                raise ValueError("天赋重载校验失败，旧版本已保留")
            if action == "allocate" and a.get("effect_id") is not None:
                if restored[a["node_id"]].get("mastery_effect") != a["effect_id"]:
                    raise ValueError("精通效果重载校验失败，旧版本已保留")
        else:
            for field in ("skills", "items"):
                left, right = actual.get(field), change.get(field)
                if field == "items":
                    key = lambda item: (item.get("slot", ""), item.get("socket_node_id", 0))
                    left, right = sorted(left, key=key), sorted(right, key=key)
                if left != right:
                    raise ValueError("PoB 重载后的装备或技能与修改结果不一致，已保留旧版本")
    else:
        before = None
        calls = [loaded]
        if a.get("include_details"):
            calls.append(("get_build_details", {}))
        result = calculate(calls)
        final = metrics(result[0])
        if a.get("include_details"):
            actual = result[1]
    changed = name in methods or action == "import"
    can_undo = bool(row) if changed else bool(row and row[2])
    if changed:
        new = uuid.uuid4().hex
        db.execute(
            "insert into revisions values(?,?,?,?)", (new, slot, revision, source)
        )
        if row:
            switch(new)
        else:
            db.execute("insert into slots values(?,?)", (slot, new))
        revision = new
    save_summary(db, revision, final)
    db.commit()
    return dict(
        slot=slot,
        revision=revision,
        **({"equipped": {"slot": change["equipped_slot"], "name": change["equipped_name"],
                         "source": "pob_unique" if a.get("unique_name") else "item_text"}}
           if name == "build_equip_item_tool" else {}),
        summary=final,
        can_undo=can_undo,
        **({"details": detail_page(actual, "all", 0, 50)}
           if a.get("include_details") else {}),
        before=before,
        delta={
            k: v - before["stats"][k]
            for k, v in final["stats"].items()
            if before
            and isinstance(v, (int, float))
            and isinstance(before["stats"].get(k), (int, float))
        },
        engine=json.loads((engine / "engine.json").read_bytes())["commit"],
    )


if __name__ == "__main__":
    if sys.argv[1:2] == ["--jewel"]:
        # The Lua reader expects a byte count and the verified binary payload.
        output = sys.stdout.buffer
        try:
            table = read_jewel_table(json.loads(os.environ["WENDAO_JEWEL_PACK"]),
                                     os.environ["WENDAO_JEWEL_COMMIT"], sys.argv[2])
        except Exception as exc:
            output.write(("ERROR " + " ".join(str(exc).splitlines()) + "\n").encode("utf-8"))
            sys.exit(1)
        output.write(f"{len(table)}\n".encode("ascii"))
        output.write(table)
        sys.exit()
    if len(sys.argv) > 1:
        lua(Path(sys.argv[2]), json.loads(sys.argv[3]))
        sys.exit()
    try:
        print(
            json.dumps(
                {"value": dispatch(json.load(sys.stdin.buffer))}, allow_nan=False
            )
        )
    except Exception as exc:
        print(json.dumps({"error": str(exc)}))
        sys.exit(1)
