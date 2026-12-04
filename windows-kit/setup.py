"""Prepare a local WenDao release using Python supplied by DSH Desktop."""

import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys
import uuid
from contextlib import contextmanager
import tempfile
import tarfile
import zipfile

KIT = Path(__file__).resolve().parent
RELEASE = re.compile(r"wendao-data-[A-Za-z0-9_-]{1,96}")
BAD_PART = re.compile(
    r'[<>:"\\|?*\x00-\x1f]|[. ]$|^(?:CON|PRN|AUX|NUL|(?:COM|LPT)[1-9])(?:\.|$)', re.I
)
MAX_SIZE = 16 * 1024**3


def sha(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def save(path, data):
    with tempfile.NamedTemporaryFile(
        dir=path.parent, mode="w", encoding="utf-8", delete=False
    ) as out:
        json.dump(data, out, ensure_ascii=False, indent=2)
        out.flush()
        os.fsync(out.fileno())
    os.replace(out.name, path)


def parts(name):
    result = name.split("/")
    if any(not x or x in (".", "..") or BAD_PART.search(x) for x in result):
        raise ValueError(f"Invalid archive path: {name}")
    return result


def bundle_members(z):
    infos = z.infolist()
    if not infos or len(infos) > 100000 or sum(i.file_size for i in infos) > MAX_SIZE:
        raise ValueError("Archive size or entry count exceeds limit")
    names = set()
    roots = set()
    for i in infos:
        segments = parts(i.filename.rstrip("/"))
        roots.add(segments[0])
        key = "/".join(segments).casefold()
        if (
            key in names
            or i.flag_bits & 1
            or stat.S_IFMT(i.external_attr >> 16) not in (0, stat.S_IFREG, stat.S_IFDIR)
        ):
            raise ValueError(f"Invalid or duplicate entry: {i.filename}")
        names.add(key)
    if len(roots) != 1 or not RELEASE.fullmatch(next(iter(roots))):
        raise ValueError("Expected one platform release at ZIP root")
    release = next(iter(roots))
    meta = z.getinfo(release + "/manifest.json")
    if meta.file_size > 32 << 20:
        raise ValueError("Manifest too large")
    raw = z.read(meta)
    manifest = json.loads(raw)
    if (
        manifest.get("format"),
        manifest.get("format_version"),
        manifest.get("release_id"),
    ) != ("wendao-offline-files", 1, release):
        raise ValueError("Unsupported platform export manifest")
    files = {}
    for f in manifest["files"]:
        name = "/".join(parts(f["path"]))
        if name in files or not re.fullmatch("[0-9a-f]{64}", f["sha256"]):
            raise ValueError("Invalid checksum entry")
        files[name] = (f["size"], f["sha256"])
    expected = set(files) | {"manifest.json", "SHA256SUMS"}
    actual = {i.filename[len(release) + 1 :] for i in infos if not i.is_dir()}
    if actual != expected or "catalog.json" not in files:
        raise ValueError("Incomplete release or unexpected file")
    return release, raw, files


def materialize(archive, releases, expected_digest):
    archive_digest = sha(archive)
    if expected_digest and archive_digest.lower() != expected_digest.lower():
        raise ValueError("Downloaded ZIP differs from the supplied platform SHA-256")
    with zipfile.ZipFile(archive) as z:
        release, raw, files = bundle_members(z)
        dest = releases / release
        with tempfile.TemporaryDirectory(dir=releases) as temp:
            stage = Path(temp) / release
            if dest.exists():
                if (dest / "manifest.json").read_bytes() != raw:
                    raise ValueError(
                        "Installed release ID already has different contents"
                    )
                root = dest
            else:
                root = stage
                root.mkdir()
                for i in z.infolist():
                    if i.is_dir():
                        continue
                    path = root.joinpath(*parts(i.filename)[1:])
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with z.open(i) as source, path.open("xb") as out:
                        shutil.copyfileobj(source, out, 1024 * 1024)
            for name, (size, checksum) in files.items():
                path = (root / name).resolve(strict=True)
                if (
                    not path.is_relative_to(root.resolve())
                    or not path.is_file()
                    or path.stat().st_size != size
                    or sha(path) != checksum
                ):
                    raise ValueError(f"File verification failed: {name}")
            catalog = json.loads((root / "catalog.json").read_bytes())
            if (
                catalog.get("release_id") != release
                or catalog.get("format_version") != 1
            ):
                raise ValueError("Catalog does not match release")
            if root == stage:
                stage.rename(dest)
    return {"release_id": release, "directory": str(dest), "zip_sha256": archive_digest}


BASE = Path(os.environ.get("LOCALAPPDATA", ".")) / "WendaoCompanion"


def version_key(value):
    match = re.fullmatch(
        r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)"
        r"(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?"
        r"(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?",
        value,
    )
    if not match:
        raise ValueError(f"无效版本 {value}")
    major, minor, patch, pre = match.groups()
    if pre and any(s.isdigit() and len(s) > 1 and s.startswith("0") for s in pre.split(".")):
        raise ValueError(f"无效版本 {value}")
    suffix = (
        tuple((0, int(s)) if s.isdigit() else (1, s) for s in pre.split("."))
        if pre
        else ()
    )
    return int(major), int(minor), int(patch), not pre, suffix


def supports_dsh(required, installed):
    """New kits use an inclusive minimum; legacy kits declare an exact version."""
    actual = version_key(installed)
    required = required.strip()
    if required.startswith(">="):
        return actual >= version_key(required[2:].strip())
    return actual == version_key(required)


def read_json(path, default=None):
    return json.loads(path.read_bytes()) if path.exists() else default


def workspace_data(args):
    folder = Path(args.workspace_dir or args.workspace)
    if not folder.is_absolute() or not folder.is_dir():
        raise ValueError("请用 --workspace-dir 提供当前 DSH 工作区的实际绝对路径")
    return folder.resolve() / ".wendao" / "data"


@contextmanager
def install_lock():
    import msvcrt

    folder = BASE / "upgrades"
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / ".lock").open("a+b") as handle:
        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            raise ValueError("另一项升级操作正在进行，请稍后重试") from exc
        try:
            yield
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


def read_kit(z):
    if z.getinfo("kit.json").file_size > 65536:
        raise ValueError("kit.json 过大")
    m = json.loads(z.read("kit.json"))
    version_key(m["plugin_version"])
    if m["plugin_file"] != f"dsh-plugin-wendao-{m['plugin_version']}.tgz":
        raise ValueError("套件插件名与清单不符")
    for key in ("plugin_sha256", "engine_sha256"):
        if not re.fullmatch("[a-f0-9]{64}", m[key]):
            raise ValueError("套件摘要无效")
    for name in (m["plugin_file"], "pob-win-x64.zip"):
        if z.namelist().count(name) != 1 or z.getinfo(name).file_size > MAX_SIZE:
            raise ValueError("套件内容无效")
    return m


def jewel_inventory(datasets):
    for dataset in datasets:
        if dataset["dataset_id"] == "pob.passives" and dataset.get("timeless"):
            return {"commit": dataset["source"]["git_commit"], "tables": sorted(dataset["timeless"])}
    return {"commit": None, "tables": []}


def data_info(z):
    release, raw, files = bundle_members(z)
    if files["catalog.json"][0] > 8 << 20:
        raise ValueError("资料目录过大")
    catalog = z.read(release + "/catalog.json")
    if hashlib.sha256(catalog).hexdigest() != files["catalog.json"][1]:
        raise ValueError("资料目录摘要不符")
    datasets = json.loads(catalog)["datasets"]
    return dict(
        release_id=release,
        timeless=jewel_inventory(datasets),
        datasets=sorted(d["dataset_id"] for d in datasets),
        snapshot="zip1." + hashlib.sha256(raw).hexdigest(),
    )


def discover(args, current):
    root = Path(args.source).resolve(strict=True)
    candidates = [root] if root.is_file() else sorted(root.glob("*.zip"))
    kits, data, incompatible = [], [], []
    for path in candidates:
        if path.name.startswith("wendao-windows-kit") and (
            not args.kit or path.name == args.kit
        ):
            with zipfile.ZipFile(path) as z:
                meta = read_kit(z)
            if supports_dsh(meta["required_dsh"], args.dsh):
                kits.append(dict(meta, path=str(path)))
            else:
                incompatible.append(path.name)
        elif path.name.startswith("wendao-data-") and (
            not args.data or path.name == args.data
        ):
            with zipfile.ZipFile(path) as z:
                data.append(dict(data_info(z), path=str(path)))
    if (args.kit and not kits) or (args.data and not data):
        raise ValueError("指定文件不存在或套件与 DSH 不兼容")
    if not kits and not data:
        raise ValueError("此位置没有可用的问道 ZIP；请核对 DSH 版本及文件名")
    kit = max(kits, key=lambda k: version_key(k["plugin_version"]), default=None)
    if kit and any(
        k["plugin_version"] == kit["plugin_version"]
        and (k["plugin_sha256"], k["engine_sha256"])
        != (kit["plugin_sha256"], kit["engine_sha256"])
        for k in kits
    ):
        raise ValueError("多个同版本套件的内容不同，请按文件名指定")
    if (
        kit
        and current["version"]
        and version_key(kit["plugin_version"]) < version_key(current["version"])
    ):
        if args.kit or root.is_file() or not data:
            raise ValueError("所选插件早于当前版本")
        kit = None
    data.sort(key=lambda d: d["release_id"], reverse=True)
    target = data[0] if data else None
    if len(data) > 1 and (
        not all(
            re.fullmatch(r"wendao-data-\d{8}T\d{6}Z-[a-zA-Z0-9]+", d["release_id"])
            for d in data
        )
        or data[0]["release_id"][:28] == data[1]["release_id"][:28]
        or set(current["datasets"]) - set(target["datasets"])
    ):
        return dict(choose_data=data, current_datasets=current["datasets"])
    if (
        target
        and target["release_id"] == current["release_id"]
        and target["snapshot"] != current["snapshot"]
    ):
        raise ValueError("资料发布 ID 与当前版本相同但内容不同，请核对发布包")
    if kit and kit["plugin_version"] == current["version"]:
        receipt = read_json(runtime_file(current["version"])) or read_json(
            BASE / "setup.json", {}
        )
        if receipt.get("plugin_version") == current["version"]:
            known_plugin = receipt.get("plugin_sha256")
            legacy = Path(receipt.get("plugin") or "")
            if not known_plugin and legacy.is_file():
                known_plugin = sha(legacy)
            known_engine = (
                receipt.get("engine_sha256") or Path(receipt.get("engine") or "").name
            )
            if (known_plugin and known_plugin != kit["plugin_sha256"]) or (
                known_engine and known_engine != kit["engine_sha256"]
            ):
                raise ValueError("相同插件版本的套件摘要与安装记录不同，请核对发布文件")
    if not current["version"] and not kit:
        raise ValueError("首次安装需要与当前 DSH 兼容的 Windows 套件")
    skipped_older_data = None
    if target and not args.data and root.is_dir() and current["release_id"]:

        def timestamp(release):
            match = re.fullmatch(r"wendao-data-(\d{8}T\d{6}Z)-[a-zA-Z0-9]+", release)
            return match[1] if match else None

        before, after = timestamp(current["release_id"]), timestamp(
            target["release_id"]
        )
        if before and after and after < before:
            skipped_older_data = target["path"]
            target = None
    missing = (
        sorted(set(current["datasets"]) - set(target["datasets"])) if target else []
    )
    guide = None
    if kit:
        with zipfile.ZipFile(kit["path"]) as archive:
            if "UPGRADE.md" in archive.namelist():
                if archive.getinfo("UPGRADE.md").file_size > 128 << 10:
                    raise ValueError("升级指南过大")
                guide = archive.read("UPGRADE.md").decode("utf-8")
    return dict(
        kit=kit,
        data=target,
        upgrade_guide=guide,
        incompatible_kits=incompatible,
        skipped_older_data=skipped_older_data,
        removed_datasets=missing,
        removed_timeless_tables=sorted(set(current["timeless"]["tables"]) - set(target["timeless"]["tables"])) if target else [],
        changes_plugin=bool(kit and kit["plugin_version"] != current["version"]),
        changes_data=bool(target and target["snapshot"] != current["snapshot"]),
    )


def store_plugin(path, expected):
    folder = BASE / "plugins" / expected
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / path.name
    if not dest.exists():
        with tempfile.TemporaryDirectory(dir=folder) as temp:
            copy = Path(temp) / path.name
            shutil.copyfile(path, copy)
            if sha(copy) != expected:
                raise ValueError("插件摘要不符")
            os.replace(copy, dest)
    if sha(dest) != expected:
        raise ValueError("已暂存插件摘要不符")
    return str(dest)


def browser_for_host(source, dsh, expected=None):
    """Stage the optional provider bundle with official modules matching this Desktop."""
    with zipfile.ZipFile(source) as kit:
        meta = read_kit(kit)
        if expected and any(meta.get(k) != expected.get(k) for k in ("browser_bundle", "plugin_sha256", "required_dsh", "recommended_dsh")):
            raise ValueError("套件在选择后发生变化")
        if not supports_dsh(meta["required_dsh"], dsh):
            raise ValueError("当前 DSH 版本低于套件要求或与旧套件不匹配")
        version = meta["plugin_version"]
        name = "dsh-plugin-wendao-build-browser"
        filename = f"{name}-{version}.tgz"
        bundle = meta["browser_bundle"]
        if bundle["file"] != filename:
            raise ValueError("浏览器组件文件名与清单不符")
        raw = kit.read(filename)
        if hashlib.sha256(raw).hexdigest() != bundle["sha256"]:
            raise ValueError("浏览器组件摘要不符")
    provider_version = dsh.partition("+")[0]
    if version_key(provider_version) != version_key(meta.get("recommended_dsh", meta["required_dsh"])):
        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
            files = {key: archive.extractfile("package/" + key).read()
                     for key in ("package.json", "cordis.patch.yml", "LICENSE")}
        manifest = json.loads(files["package.json"])
        manifest["dependencies"] = {
            "@deepseek-ai/dsh-browser-use": provider_version,
            "@deepseek-ai/dsh-experimental-browser-use-playwright-mcp": provider_version,
        }
        files["package.json"] = json.dumps(manifest, indent=2).encode()
        output = io.BytesIO()
        with gzip.GzipFile(fileobj=output, mode="wb", mtime=0) as zipped, tarfile.open(fileobj=zipped, mode="w") as archive:
            for key, body in files.items():
                entry = tarfile.TarInfo("package/" + key)
                entry.size = len(body)
                archive.addfile(entry, io.BytesIO(body))
        raw = output.getvalue()
    digest = hashlib.sha256(raw).hexdigest()
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / filename
        path.write_bytes(raw)
        return {"plugin": store_plugin(path, digest), "sha256": digest, "dsh": dsh}


def browser_setup(kit, dsh):
    if not kit or not kit.get("browser_bundle"):
        return {}
    staged = browser_for_host(kit["path"], dsh, kit)
    return {"browser_setup": {
        **staged,
        "if_missing": {"tool": "plugin_manager", "arguments": {
            "action": "install_bundle", "target": staged["plugin"], "enabled": True,
        }},
        "next": "在本次安装内检查当前 profile：已有可用提供方就复用，已安装但关闭则启用，缺少时执行 if_missing。随后在可见窗口导航并读取页面，完成浏览器验收。",
    }}


def stage_kit(kit):
    with zipfile.ZipFile(kit["path"]) as z, tempfile.TemporaryDirectory(
        dir=BASE
    ) as tmp:
        m = read_kit(z)
        if any(m[k] != kit[k] for k in m):
            raise ValueError("套件在选择后发生变化")
        for name, key in [
            (m["plugin_file"], "plugin_sha256"),
            ("pob-win-x64.zip", "engine_sha256"),
        ]:
            path = Path(tmp) / name
            with z.open(name) as src, path.open("wb") as dest:
                shutil.copyfileobj(src, dest)
            if sha(path) != m[key]:
                raise ValueError(f"{name} 摘要不符")
        plugin = store_plugin(Path(tmp) / m["plugin_file"], m["plugin_sha256"])
        engine = BASE / "engines" / m["engine_sha256"]
        engine.parent.mkdir(exist_ok=True)
        if not engine.exists():
            stage = Path(tmp) / "engine"
            with zipfile.ZipFile(Path(tmp) / "pob-win-x64.zip") as archive:
                if sum(i.file_size for i in archive.infolist()) > MAX_SIZE:
                    raise ValueError("引擎过大")
                for i in archive.infolist():
                    parts(i.filename.rstrip("/"))
                archive.extractall(stage)
            stage.rename(engine)
        commit = read_json(engine / "engine.json")["commit"]
        return dict(
            plugin=plugin,
            plugin_version=m["plugin_version"],
            plugin_sha256=m["plugin_sha256"],
            engine=str(engine),
            engine_sha256=m["engine_sha256"],
            commit=commit,
            required_dsh=m["required_dsh"],
            python=os.path.realpath(sys.executable),
        )


def runtime_file(version):
    version_key(version)
    return BASE / "versions" / version / "setup.json"


def current_state(args):
    datasets = []
    release_id = None
    if bool(args.root) != bool(args.snapshot) and args.action in ("plan", "prepare"):
        raise ValueError("已有工作区绑定时需要同时提供快照 ID 和资料目录")
    if args.root:
        c = read_json(Path(args.root) / "catalog.json")
        datasets = c["datasets"]
        release_id = c["release_id"]
    return dict(
        version=args.installed_version,
        root=args.root,
        snapshot=args.snapshot,
        release_id=release_id,
        datasets=[d["dataset_id"] for d in datasets],
        timeless=jewel_inventory(datasets),
    )


def perform(args):
    data_root = workspace_data(args)
    record_name = hashlib.sha256(args.workspace.encode()).hexdigest() + ".json"
    path = data_root / "upgrades" / record_name
    path.parent.mkdir(parents=True, exist_ok=True)
    record = read_json(path, {})
    if not record and args.action in ("status", "finish", "cancel") and args.installed_version:
        # A previous installer can have staged this very plugin before it was
        # reloaded. Finish only that in-flight installation in the new layout.
        old = read_json(BASE / "upgrades" / record_name, {})
        if (old.get("phase") == "prepared" and old.get("workspace") == args.workspace
                and old.get("target_version") == args.installed_version
                and old["previous"]["version"] != args.installed_version):
            record = dict(old)
            record["previous"] = dict(old["previous"], root=None, snapshot=None,
                                      release_id=None, datasets=[], timeless=jewel_inventory([]))
            if not record.get("data"):
                record["target_snapshot"] = None
    if args.action == "status":
        return record or {"phase": "idle"}
    if args.action in ("finish", "cancel") and args.transaction != record.get(
        "transaction"
    ):
        raise ValueError("升级记录已改变，请重新查看 status")
    if args.action == "cancel":
        if (args.installed_version, args.snapshot) != (
            record["previous"]["version"],
            record["previous"]["snapshot"],
        ):
            raise ValueError("尚未恢复升级前的插件和快照")
        if record.get("phase") in ("prepared", "verified"):
            record["phase"] = "cancelled"
            save(path, record)
        return record
    if args.action == "finish":
        if record.get("phase") not in ("prepared", "verified"):
            raise ValueError("当前工作区没有待验收升级")
        if (args.installed_version, args.snapshot) != (
            record["target_version"],
            record["target_snapshot"],
        ):
            raise ValueError("实际插件或工作区快照与升级目标不一致")
        if record.get("engine") and os.path.normcase(
            args.engine or ""
        ) != os.path.normcase(record["engine"]):
            raise ValueError("引擎路径与升级目标不符")
        if (
            record.get("engine_commit")
            and read_json(Path(args.engine) / "engine.json")["commit"]
            != record["engine_commit"]
        ):
            raise ValueError("引擎提交与目标不符")
        if record["target_snapshot"] and not args.prompt_source:
            raise ValueError("未取得当前工作区的提示词来源")
        record.update(phase="verified", prompt_source=args.prompt_source)
        if record.get("data") and args.root:
            record["data"]["directory"] = args.root
        save(path, record)
        return record
    if record.get("phase") == "prepared":
        return record
    current = current_state(args)
    plan = discover(args, current)
    if "choose_data" in plan or args.action == "plan":
        return plan
    if (plan["removed_datasets"] or plan["removed_timeless_tables"]) and not args.accept_partial:
        return dict(phase="requires_choice", **plan)
    kit, target = plan["kit"], plan["data"]
    if args.sha256 and (
        not target
        or not plan["changes_data"]
        and sha(Path(target["path"])) != args.sha256.lower()
    ):
        raise ValueError("指定的资料 ZIP 摘要与下载文件不符")
    if not plan["changes_plugin"] and not plan["changes_data"]:
        return {
            "phase": "current",
            "version": current["version"],
            "snapshot": current["snapshot"],
            **browser_setup(kit, args.dsh),
        }
    # The active binding comes from the Desktop session, never the global legacy receipt.
    previous = None
    if current["version"]:
        previous = read_json(runtime_file(current["version"])) or read_json(
            BASE / "setup.json", {}
        )
        if previous.get("plugin_version") != current["version"]:
            previous = {}
        previous = dict(previous)
        old = Path(previous.get("plugin") or "")
        if plan["changes_plugin"] and not old.is_file():
            folder = Path(args.source)
            if folder.is_file():
                folder = folder.parent
            for archive in sorted(folder.glob("wendao-windows-kit*.zip")):
                with zipfile.ZipFile(archive) as z:
                    m = read_kit(z)
                    if (
                        m["plugin_version"] == current["version"]
                        and Path(previous.get("engine", "")).name == m["engine_sha256"]
                    ):
                        with tempfile.TemporaryDirectory(dir=BASE) as tmp:
                            old = Path(tmp) / m["plugin_file"]
                            with z.open(m["plugin_file"]) as src, old.open("wb") as dst:
                                shutil.copyfileobj(src, dst)
                            old = Path(store_plugin(old, m["plugin_sha256"]))
                        break
        if plan["changes_plugin"] and old.is_file():
            previous["plugin"] = store_plugin(
                old, previous.get("plugin_sha256") or sha(old)
            )
    if (
        plan["changes_plugin"]
        and current["version"]
        and not Path((previous or {}).get("plugin") or "").is_file()
    ):
        raise ValueError(
            "请把当前已装版本的原始套件 ZIP 也放到下载目录，或恢复原安装记录中的 TGZ，以便保留回退文件"
        )
    browser = browser_setup(kit, args.dsh)
    prepared = stage_kit(kit) if plan["changes_plugin"] else previous or {}
    if plan["changes_data"]:
        releases = data_root / "releases"
        releases.mkdir(exist_ok=True)
        data = materialize(Path(target["path"]), releases, args.sha256)
        manifest = Path(data["directory"]) / "manifest.json"
        if "zip1." + sha(manifest) != target["snapshot"]:
            raise ValueError("资料包在选择后发生变化")
    else:
        data = None
    if plan["changes_plugin"]:
        receipt = runtime_file(prepared["plugin_version"])
        prior = read_json(receipt)
        if prior and (prior["plugin_sha256"], prior["engine_sha256"]) != (
            prepared["plugin_sha256"],
            prepared["engine_sha256"],
        ):
            raise ValueError("相同插件版本对应了不同文件")
        receipt.parent.mkdir(parents=True, exist_ok=True)
        save(receipt, prepared)
    helper = BASE / "installers" / "v1" / "setup.py"
    helper.parent.mkdir(parents=True, exist_ok=True)
    if KIT != helper.parent:
        with tempfile.TemporaryDirectory(dir=helper.parent) as tmp:
            copy = Path(tmp) / helper.name
            shutil.copyfile(__file__, copy)
            os.replace(copy, helper)
    record = dict(
        phase="prepared",
        **browser,
        transaction=uuid.uuid4().hex,
        workspace=args.workspace,
        previous=current,
        previous_runtime=previous,
        plugin=prepared.get("plugin") if plan["changes_plugin"] else None,
        engine=prepared.get("engine"),
        engine_commit=prepared.get("commit"),
        data=data,
        target_version=(
            prepared.get("plugin_version")
            if plan["changes_plugin"]
            else current["version"]
        ),
        target_snapshot=target["snapshot"] if data else current["snapshot"],
    )
    save(path, record)
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action", choices=["plan", "prepare", "status", "finish", "cancel", "browser"]
    )
    parser.add_argument("--workspace", required=True)
    parser.add_argument("--workspace-dir", help="当前 DSH 工作区的绝对路径")
    parser.add_argument("--transaction")
    parser.add_argument("--source")
    parser.add_argument("--dsh")
    parser.add_argument("--installed-version")
    parser.add_argument("--root")
    parser.add_argument("--snapshot")
    parser.add_argument("--engine")
    parser.add_argument("--prompt-source")
    parser.add_argument("--kit")
    parser.add_argument("--data")
    parser.add_argument("--sha256")
    parser.add_argument("--accept-partial", action="store_true")
    args = parser.parse_args()
    if args.action in ("prepare", "plan", "browser") and (not args.source or not args.dsh):
        parser.error("需要 --source 和 --dsh")
    if args.action == "browser":
        result = browser_for_host(args.source, args.dsh)
    elif args.action in ("status", "plan"):
        result = perform(args)
    else:
        with install_lock():
            result = perform(args)
    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    main()
