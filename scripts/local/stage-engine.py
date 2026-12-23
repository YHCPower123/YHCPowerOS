"""把仓库里的计算引擎源码放进测试版的资源目录，并更新全部运行清单里的大小和校验值。

用法：python stage-engine.py <仓库的 yhc_load 目录> <测试版的 resources 目录>
清单里的文件名不增不减；仓库没有的文件保持交接包原样，内容和清单不一致就停止。
"""
import hashlib
import json
import pathlib
import shutil
import sys

source, resources = map(pathlib.Path, sys.argv[1:3])
target = resources / 'load-engine' / 'yhc_load'
# 每种计算各有一份清单，同一个文件可能同时列在几份里。
manifests = []
for path in sorted((resources / 'load-runtime').glob('*-runtime/manifest.json')):
    manifest = json.loads(path.read_text('utf-8'))
    # 主测算清单的文件名相对 yhc_load，其他清单相对各自的计算包。
    folder = '' if path.parent.name == 'formal-runtime' else manifest['module'].removeprefix('yhc_load.') + '/'
    manifests.append((path, manifest, [(folder + entry['name'], entry) for entry in manifest['files'] + manifest.get('dependencies', [])]))
if 'formal-runtime' not in {path.parent.name for path, _, _ in manifests}:
    raise SystemExit('交接包里没有主测算的运行清单')

for file in sorted(source.rglob('*.py')):
    name = file.relative_to(source).as_posix()
    if '/' in name and not (target / name).is_file():
        raise SystemExit(f'交接包里没有这个计算文件：{name}')
    if (target / name).exists():
        (target / name).chmod(0o644)  # 交接包的文件可能是只读的，Windows 不能直接覆盖
    shutil.copyfile(file, target / name)

for path, manifest, entries in manifests:
    changed = 0
    for name, entry in entries:
        data = (target / name).read_bytes()
        actual = {'sha256': hashlib.sha256(data).hexdigest(), 'sizeBytes': len(data)}
        if all(entry[key] == value for key, value in actual.items()):
            continue
        if not (source / name).is_file():
            raise SystemExit(f'计算文件和清单不一致：{path.parent.name} {name}')
        entry.update(actual)
        changed += 1
    if changed:
        path.chmod(0o644)
        path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', 'utf-8', newline='\n')
    print(f'{path.parent.name}：清单 {len(entries)} 个文件，更新 {changed} 个')
