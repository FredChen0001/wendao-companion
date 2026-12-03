"""Package a pinned upstream checkout for the Windows kit."""

import hashlib, json, os, subprocess, tarfile, tempfile, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PIN = "a41fec6c20f822a658ae5df1273e8c69d5969bac"


UPSTREAM = "https://github.com/PathOfBuildingCommunity/PathOfBuilding.git"


def engine_source():
    explicit = os.environ.get("WENDAO_POB_SOURCE")
    if explicit:
        # git archive below verifies the pinned commit; never mutate a supplied checkout.
        return Path(explicit).resolve()
    cache = ROOT / ".cache" / "pob.git"
    cache.parent.mkdir(parents=True, exist_ok=True)
    if not cache.exists():
        subprocess.run(["git", "init", "--quiet", "--bare", str(cache)], check=True)
    git = ["git", "-C", str(cache)]
    if subprocess.run([*git, "cat-file", "-e", PIN + "^{commit}"], stderr=subprocess.DEVNULL).returncode:
        subprocess.run([*git, "fetch", "--no-tags", "--depth=1", UPSTREAM, PIN], check=True)
    return cache


def build(dest):
    source = engine_source()
    git = ["git", "-C", str(source)]
    with tempfile.TemporaryFile() as raw:
        subprocess.run(
            [*git, "archive", PIN, "src", "runtime", "manifest.xml", "LICENSE.md"],
            stdout=raw,
            check=True,
        )
        raw.seek(0)
        with tarfile.open(fileobj=raw) as tar, zipfile.ZipFile(
            dest, "w", zipfile.ZIP_DEFLATED, compresslevel=6
        ) as out:
            report = {}
            libraries = {}
            for f in tar:
                p = Path(f.name)
                if not f.isfile() or p.suffix.lower() in {
                    ".png",
                    ".jpg",
                    ".jpeg",
                    ".webp",
                    ".dds",
                    ".tga",
                    ".exe",
                }:
                    continue
                if f.name.startswith(("src/Export/", "src/Assets/")) or p.name in {
                    "SimpleGraphic.dll",
                    "libGLESv2.dll",
                    "libEGL.dll",
                    "d3dcompiler_47.dll",
                    "glfw3.dll",
                }:
                    continue
                # PoB imports the Lua node maps during startup. Only the seed
                # lookup payloads are optional in the headless Windows kit.
                if f.name.startswith("src/Data/TimelessJewelData/") and p.suffix != ".lua":
                    continue
                content = tar.extractfile(f).read()
                out.writestr(zipfile.ZipInfo(f.name), content, zipfile.ZIP_DEFLATED)
                if p.suffix.lower() == ".dll":
                    libraries[f.name] = hashlib.sha256(content).hexdigest()
                group = "/".join(p.parts[:2])
                report[group] = report.get(group, 0) + f.size
            out.writestr(
                zipfile.ZipInfo("engine.json"), json.dumps(dict(commit=PIN, upstream=UPSTREAM, bytes_by_group=report, dll_sha256=libraries)), zipfile.ZIP_DEFLATED
            )
