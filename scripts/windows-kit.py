"""Build a portable download from the versioned tgz produced by pack:plugin."""
import hashlib
import io
import tarfile
import json
import os
from pathlib import Path
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
pkg = json.loads((root/'packages/wendao/package.json').read_bytes())
dist = root/'dist'
tgz = dist / f"{pkg['name']}-{pkg['version']}.tgz"
sdk_version = pkg['devDependencies']['@deepseek-ai/dsh-tools']
meta = dict(plugin_file=tgz.name, plugin_version=pkg['version'], required_dsh=pkg['engines']['dsh'],
            recommended_dsh=sdk_version,
            plugin_sha256=hashlib.sha256(tgz.read_bytes()).hexdigest())
from engine import build
engine = dist / "pob-win-x64.zip"
build(engine)
meta["engine_sha256"] = hashlib.sha256(engine.read_bytes()).hexdigest()
# Optional profile bundle. Install only when the Desktop has no browser provider.
browser_name = 'dsh-plugin-wendao-build-browser'
browser_file = f"{browser_name}-{pkg['version']}.tgz"
browser_manifest = {
    "name": browser_name, "version": pkg["version"],
    "license": "MIT",
    "description": "Chromium browser tools for browsing public build pages in DSH",
    "engines": {"dsh": meta["required_dsh"]},
    "dsh": {"bundle": {"patch": "./cordis.patch.yml"}},
    "dependencies": {name: sdk_version for name in (
        "@deepseek-ai/dsh-browser-use", "@deepseek-ai/dsh-experimental-browser-use-playwright-mcp"
    )},
}
browser = io.BytesIO()
with tarfile.open(fileobj=browser, mode="w:gz") as package:
    for name, body in (
        ("package.json", json.dumps(browser_manifest, indent=2).encode()),
        ("LICENSE", (root/"LICENSE").read_bytes()),
        ("cordis.patch.yml", (root/"windows-kit/build-browser/cordis.patch.yml").read_bytes()),
    ):
        entry = tarfile.TarInfo("package/" + name)
        entry.size = len(body)
        package.addfile(entry, io.BytesIO(body))
meta["browser_bundle"] = {"file": browser_file, "sha256": hashlib.sha256(browser.getvalue()).hexdigest()}
with tempfile.NamedTemporaryFile(dir=dist, delete=False) as temp:
    dest = Path(temp.name)
try:
    with ZipFile(dest, 'w', ZIP_DEFLATED) as archive:
        archive.write(tgz, tgz.name)
        archive.writestr(browser_file, browser.getvalue())
        archive.write(engine, engine.name, compress_type=0)
        for name in ['START-HERE.md', 'UPGRADE.md', 'setup.py']:
            archive.write(root/'windows-kit'/name, name)
        for name in ['LICENSE', 'THIRD_PARTY_NOTICES.md']:
            archive.write(root/name, name)
        archive.write(root/'windows-kit'/'START-HERE.en.md', 'START-HERE.en.md')
        archive.writestr('kit.json', json.dumps(meta, indent=2)+'\n')
    output = dist / f"wendao-windows-kit-v{pkg['version']}.zip"
    os.chmod(dest, 0o644)
    os.replace(dest, output)
    print(output)
finally:
    dest.unlink(missing_ok=True)
