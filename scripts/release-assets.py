"""Stage the explicit assets used in a GitHub Release draft."""
import hashlib
import io
import json
import tarfile
import shutil
from pathlib import Path
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
dist = root / 'dist'
package = json.loads((root / 'packages/wendao/package.json').read_bytes())
version = package['version']
tag = f'v{version}'
required = package['engines']['dsh']
kit = dist / f'wendao-windows-kit-{tag}.zip'
plugin = dist / f"{package['name']}-{version}.tgz"
with ZipFile(kit) as archive:
    meta = json.loads(archive.read('kit.json'))
    if (meta['plugin_version'], meta['required_dsh'], meta['plugin_file']) != (version, required, plugin.name):
        raise ValueError('Build a fresh Windows kit for the selected version')
    if archive.testzip() is not None:
        raise ValueError('Damaged kit ZIP')
    plugin_bytes = archive.read(plugin.name)
    if plugin_bytes != plugin.read_bytes():
        raise ValueError('The kit and standalone plugin differ')
    browser = meta['browser_bundle']
    for filename, expected in [(plugin.name, meta['plugin_sha256']), (browser['file'], browser['sha256']),
                               ('pob-win-x64.zip', meta['engine_sha256'])]:
        if hashlib.sha256(archive.read(filename)).hexdigest() != expected:
            raise ValueError(f'Kit checksum mismatch for {filename}')
    with tarfile.open(fileobj=io.BytesIO(plugin_bytes), mode='r:gz') as bundle:
        catalog = json.load(bundle.extractfile('package/dist/trade-data/manifest.json'))['snapshot']
        for notice in ['package/dist/LICENSE', 'package/dist/licenses/Zod.txt', 'package/assets/licenses/PathOfBuilding.md']:
            if not bundle.getmember(notice).size:
                raise ValueError(f'Missing license: {notice}')
    with ZipFile(io.BytesIO(archive.read('pob-win-x64.zip'))) as engine:
        info = json.loads(engine.read('engine.json'))
        dlls = {name: hashlib.sha256(engine.read(name)).hexdigest() for name in engine.namelist() if name.lower().endswith('.dll')}
        if not dlls or dlls != info['dll_sha256'] or not engine.read('LICENSE.md'):
            raise ValueError('Engine license or DLL inventory mismatch')

out = dist / 'release'
out.mkdir(exist_ok=True)
# Only stage named release products; never collect platform exports or private keys.
kit_name = f'wendao-windows-kit-{tag}.zip'
entries = [(kit, kit_name), (plugin, plugin.name)]
checksums = []
for source, name in entries:
    shutil.copyfile(source, out / name)
    checksums.append(f'{hashlib.sha256(source.read_bytes()).hexdigest()}  {name}')
(out / 'SHA256SUMS').write_text('\n'.join(checksums) + '\n', encoding='utf-8')
(out / 'RELEASE-NOTES.md').write_text(f'''DSH Desktop 兼容范围为 `{required}`，推荐使用满足该范围的最新版。PoB 提交为 `{info["commit"]}`，交易目录为 `{catalog}`。

1. 将 **{kit_name}** 和可选的兼容游戏资料 ZIP 下载到本地。
2. 在原 DSH Desktop 工作区告诉 Agent：“新版在我的下载目录，请读取新版套件 ZIP 根目录的 UPGRADE.md 并升级问道。”提供目录绝对路径。

单独安装插件可下载 `{plugin.name}`。附件摘要见 SHA256SUMS。
''', encoding='utf-8')
