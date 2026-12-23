"""Local, explicit CSV column selection. Does not connect to any service.

Columns are 1-based. Keep the original, choose a new output directory and
specify whether kWh means an interval value or a cumulative meter reading.
Example:
python prepare_fleet_load.py load.csv split --time 1 --meters 2 3 4 5 6 \
    --kind kw --stamp start
"""
import argparse
import csv
import datetime as dt
import hashlib
import json
from decimal import Decimal, InvalidOperation, localcontext
from pathlib import Path
import re
import tempfile

STEP = dt.timedelta(minutes=15)
VALID = {('kw', 'start'), ('kw', 'end'), ('kwh', 'start'), ('kwh', 'end'), ('counter', 'reading')}


def split(source: Path, out: Path, *, time: int, meters: list[int], kind: str, stamp: str):
    if (kind, stamp) not in VALID:
        raise ValueError('平均功率或区间电量须标明区间起点/终点，累计表底须标明表底时刻')
    columns = [time, *meters]
    if (not meters or min(columns) < 1 or len(set(columns)) != len(columns)
            or len(meters) > 64 or source.stat().st_size > 100_000_000):
        raise ValueError('检查表列号和源文件大小。时间、点位列必须唯一')
    if out.exists() or out.is_symlink() or not out.parent.is_dir():
        raise ValueError('请使用已有父目录下的全新输出目录')
    if source.suffix.lower() != '.csv':
        raise ValueError('仅使用 UTF-8 CSV')
    first = previous = last = None
    frames = 0
    totals = [Decimal(0) for _ in meters]
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp, localcontext() as ctx:
        ctx.prec = 40
        stage = Path(tmp) / 'meters'
        stage.mkdir()
        names = [f'meter-{i+1:02}.csv' for i in range(len(meters))]
        streams = []
        try:
            for name in names:
                f = (stage/name).open('x', encoding='utf-8-sig', newline='')
                streams.append(f)
                f.write('时间,负荷(kW)\n')
            with source.open(encoding='utf-8-sig', newline='') as src:
                rows = csv.reader(src, strict=True)
                head = next(rows, [])
                if len(head) < max(columns):
                    raise ValueError('列数不足')
                for rowno, row in enumerate(rows, 2):
                    try:
                        if len(row) != len(head):
                            raise ValueError
                        s = row[time-1].strip()
                        if not re.fullmatch(r'\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::00)?', s):
                            raise ValueError
                        now = dt.datetime.fromisoformat(s)
                        if now.minute % 15 or last and now != last + STEP:
                            raise ValueError
                        raw = [row[col-1].strip() for col in meters]
                        if any(not re.fullmatch(r'[0-9]{1,16}(?:\.[0-9]{1,12})?', x) for x in raw):
                            raise ValueError
                        values = [Decimal(x) for x in raw]
                    except (ValueError, InvalidOperation) as exc:
                        raise ValueError(f'第 {rowno} 行不是连续北京时间整刻或缺少有效读数') from exc
                    last = now
                    if kind == 'counter':
                        if previous is None:
                            previous = values
                            continue
                        current = values
                        values = [a-b for a,b in zip(current, previous)]
                        previous = current
                    start = now if stamp == 'start' else now - STEP
                    if not 1990 <= start.year <= 2099 or frames >= 35136:
                        raise ValueError('单表上限 366 天，时间超出仿真年份')
                    first = first or start
                    for i, v in enumerate(values):
                        kw = v if kind == 'kw' else v * 4
                        if not 0 <= kw <= 1_000_000:
                            raise ValueError(f'第 {rowno} 行第 {meters[i]} 列越界或表底回退，不能自动补量')
                        streams[i].write(f'{start:%Y-%m-%d %H:%M},{kw:f}\n')
                        totals[i] += kw / 4
                    frames += 1
            if frames < 2:
                raise ValueError('至少需要两个完整区间')
        finally:
            for stream in streams:
                stream.close()
        report = dict(time='BJT', stepMinutes=15, kind=kind, stamp=stamp,
                      start=first.isoformat(), endExclusive=(first+frames*STEP).isoformat(),
                      intervals=frames, meters=[dict(file=n, column=meters[i], kWh=str(totals[i]),
                      sha256=hashlib.sha256((stage/n).read_bytes()).hexdigest()) for i,n in enumerate(names)])
        (stage/'manifest.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
        stage.rename(out)
        return report


if __name__ == '__main__':
    p = argparse.ArgumentParser(description='逐表整理仿真负荷。仅在本机处理，不上传。')
    p.add_argument('source', type=Path)
    p.add_argument('out', type=Path)
    p.add_argument('--time', type=int, required=True)
    p.add_argument('--meters', type=int, nargs='+', required=True)
    p.add_argument('--kind', choices=['kw', 'kwh', 'counter'], required=True)
    p.add_argument('--stamp', choices=['start', 'end', 'reading'], required=True)
    try:
        report = split(**vars(p.parse_args()))
        print(f"已校验 {len(report['meters'])} 个独立点位，每个 {report['intervals']} 段。未上传。")
    except (ValueError, csv.Error) as exc:
        p.error(str(exc))
