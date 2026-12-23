"""用随软件自带的示例项目核对财务计算：重算结果必须与已保存结果逐字节相同。

用法：python check-finance-samples.py <load-engine 目录> <bundled-projects.sqlite3>
只读，不改任何项目。
"""
import copy
import hashlib
import json
import pathlib
import sqlite3
import sys
import time
import zlib

engine, samples = map(pathlib.Path, sys.argv[1:3])
sys.path.insert(0, str(engine / 'yhc_load'))
from yhc_finance import core

db = sqlite3.connect(samples.resolve().as_uri() + '?mode=ro&immutable=1', uri=True)
blocks = {row[0]: (row[1], row[2]) for row in db.execute('SELECT block_id,encoding,payload FROM project_payload_block')}
decoded = {}


def block(key):
    if key not in decoded:
        encoding, payload = blocks[key]
        value = json.loads(zlib.decompress(payload, -15))
        if encoding == 'tree-v1':
            value = node(value)
        elif encoding == 'columns-v1':
            value = [dict(zip(value[0], row)) for row in value[1]]
        decoded[key] = value
    return decoded[key]


def node(item):
    (kind, value), = item.items()
    if kind == 'a':
        return [node(v) for v in value]
    if kind == 'o':
        return {k: node(v) for k, v in value.items()}
    return block(value) if kind == 'r' else value


count = failed = 0
spent = 0.0
for version, raw in db.execute('SELECT project_version_id,payload_json FROM project_coupling_archive ORDER BY 1'):
    manifest = json.loads(raw)
    archive = node(manifest['root'])
    logical = json.dumps(archive, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()
    if hashlib.sha256(logical).hexdigest() != manifest['logicalSha256']:
        raise SystemExit('示例项目读取不完整：' + version)
    for record in archive['calculation']['records'].values():
        if record['operation'] != 'MODEL_FINANCIAL_STATEMENTS_V1':
            continue
        payload = copy.deepcopy(record['boundRequest']['payload'])
        started = time.perf_counter()
        result = core.calculate_financial_statements(payload)
        spent += time.perf_counter() - started
        count += 1
        failed += json.dumps(result, sort_keys=True) != json.dumps(record['result'], sort_keys=True)
print(f'财务核对：{count} 份，不一致 {failed} 份，合计用时 {spent:.2f} 秒')
raise SystemExit(1 if failed or not count else 0)
