"""Local electricity statement intake. Returns review data only."""

from base64 import b64decode
from collections import defaultdict
from datetime import datetime
from decimal import Decimal
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import re
import stat
import sys
from time import perf_counter, process_time
from typing import NamedTuple
from zipfile import BadZipFile, ZipFile


MIB = 1024**2
BANDS = ("尖", "峰", "平", "谷", "深谷")
AMOUNT = r"-?\d[\d,]*(?:\.\d+)?"
ENERGY = re.compile(rf"(?m)^[ \t]*(?:\S+[ \t]*)?正有功[ \t]*(深谷|[尖峰平谷])[^\r\n]*?[ \t]+({AMOUNT})[ \t]*\r?$")
METER = re.compile(r"计量点编号[：:]\s*([0-9A-Z]{4,64})")
ASSET = re.compile(r"(?m)^[ \t]*([0-9A-Z]{4,64})(?:[ \t]*\r?\n[ \t]*([0-9A-Z]{4,64}))?[ \t]+正有功[ \t]*(?:深谷|[尖峰平谷])")
WRAPPED_ASSET = re.compile(r"(?m)^[ \t]*([0-9A-Z]{4,64})[ \t]*\r?\n[ \t]*正有功[ \t]*(?:深谷|[尖峰平谷])[^\r\n]*\r?\n[ \t]*([0-9A-Z]{4,64})[ \t]*\r?$")
DATES = re.compile(r"用电开始时间[：:]\s*(\d{8}).*?用电结束时间[：:]\s*(\d{8})", re.S)
PRICE = re.compile(rf"\(\s*(\d+)\s*\)\s*(电能电费|输配电费|上网环节线损电费|系统运行费用)\((深谷|[尖峰平谷])\)\s+({AMOUNT})\s+({AMOUNT})\s+({AMOUNT})\s*$")
JOINT_PRICE = re.compile(rf"\(\s*\d+\s*\)\s*(深谷|[尖峰平谷])\s+({AMOUNT})\s+({AMOUNT})\s+({AMOUNT})\s*$")
DEMAND = re.compile(r"(?m)^[ \t]*最大需量[ \t]+([^\r\n]+)")
CAPACITY_HEADER = r"计费容量\s*\(\s*(?:千伏安|kVA)\s*\)"
CAPACITY_VALUE = re.compile(rf"^[ \t]*{CAPACITY_HEADER}[ \t]*[:：]?[ \t]*({AMOUNT})[ \t]*\r?$", re.I | re.M)
CAPACITY_TABLE = re.compile(
    rf"^[ \t]*{CAPACITY_HEADER}\s*容\(需\)量电费单价\s*\(元/(?:千伏安|kVA)[.·]月\)"
    rf"\s*每千伏安用电量\s*\(千瓦时/千伏安\)\s*需量电价折扣比例"
    rf"\s*(?:\(\d+\)\s*)?容\(需\)量电费\s*\(元\)[ \t]*\r?\n"
    rf"[ \t]*({AMOUNT})[ \t]+{AMOUNT}[ \t]+{AMOUNT}[ \t]+(?:-+|{AMOUNT}%?)[ \t]+{AMOUNT}[ \t]*\r?$",
    re.I | re.M)
BASIC_CHARGE = {
    "DEMAND": re.compile(r"计费需量|需量电费|基本电费计费方式[ \t：:]*需量计费"),
    "CAPACITY": re.compile(r"计费容量|容量电费|基本电费计费方式[ \t：:]*容量计费"),
}
CUSTOMER = re.compile(r"(?m)^[ \t]*结算户名[：:][ \t]*([^\r\n]{1,120})\r?$")
LOCATION_PREFIX = re.compile(r"^([\u4e00-\u9fff]{2,10}?(?:省|自治区)[\u4e00-\u9fff]{2,10}?市(?:[\u4e00-\u9fff]{2,10}?(?:区|县))?|(?:北京|天津|上海|重庆)市(?:[\u4e00-\u9fff]{2,10}?(?:区|县))?)")


class Statement(NamedTuple):
    energy: dict
    prices: dict
    source: dict
    demand: Decimal | None
    billing_method: str | None
    billing_capacity: Decimal | None
    billing_source: dict
    fund: Decimal | None = None


class BillPage(NamedTuple):
    text: str
    method: str = "TEXT"
    reliable: bool = True


def is_statement_auxiliary(text):
    if "正有功" in text:
        return False
    summary = all(label in text for label in ("应收电费合计", "平均电价", "用电状况", "信息公告"))
    daily_reads = all(label in text for label in ("尖峰日抄表信息", "表计资产编号", "抄表日期", "抄见电量"))
    return summary or daily_reads


def is_fee_continuation(previous, following):
    return (is_statement_auxiliary(following) and not METER.search(following) and not DATES.search(following)
            and re.search(r"\(17\)\s*市场化分摊总费用[^\r\n]*\s*\Z", previous)
            and (re.match(r"\s*功率因数标准\s*功率因数\s*调整系数\s*\(18\)\s*调整电费", following)
                 # Taken line by line, the units above and below the heading stand on lines of their own.
                 or re.match(r"\s*\(18\)\s*调整电费[^\r\n]*\r?\n\s*功率因数标准\s*功率因数\s*调整系数", following)))


def statement_asset(text):
    if "表计资产编号" not in text:
        return None
    rows = [head + tail for head, tail in WRAPPED_ASSET.findall(text) or ASSET.findall(text)]
    if len(rows) >= 2 and len(set(rows)) == 1 and len(rows[0]) <= 64:
        return rows[0]
    return None


def number(raw):
    value = Decimal(raw.replace(",", ""))
    if not value.is_finite() or len(raw) > 32:
        raise ValueError("invalid statement number")
    return value


def statement_demand(page):
    lines = DEMAND.findall(page)
    if len(lines) != 1:
        return None
    fields = lines[0].split()
    if len(fields) < 5 or any(not re.fullmatch(AMOUNT, field) for field in fields):
        return None
    readings = [number(field) for field in fields[-2:]]
    return readings[-1] if readings[0] == readings[-1] and readings[-1] >= 0 else None


def billing_capacity_matches(text):
    return [match for pattern in (CAPACITY_VALUE, CAPACITY_TABLE) for match in pattern.finditer(text)]


def statement_billing_capacity(text):
    values = {number(match[1]) for match in billing_capacity_matches(text)}
    return next(iter(values)) if len(values) == 1 and min(values) > 0 else None


def statement_location(page):
    lines = page.splitlines()
    for index, line in enumerate(lines):
        if not re.search(r"用电地址[：:]", line):
            continue
        address = re.split(r"用电地址[：:]", line, maxsplit=1)[1].strip()
        match = LOCATION_PREFIX.match(address)
        if not match and index:
            # The address can wrap above its label in the layout extraction.
            match = LOCATION_PREFIX.match(lines[index - 1].strip())
        if match:
            yield match.group(1)


def archive_members(archives):
    if not 1 <= len(archives) <= 4 or any(len(a) > 5 * MIB for a in archives) or sum(map(len, archives)) > 10 * MIB:
        raise ValueError("archive size limit")
    count = expanded = 0
    pdfs = []
    attachments = {"workbooks": 0, "images": 0, "other": 0, "workbookArchives": []}
    for index, archive in enumerate(archives):
        previous_workbooks = attachments["workbooks"]
        with ZipFile(BytesIO(archive)) as contents:
            members = contents.infolist()
            if not members or len(members) > 64:
                raise ValueError("archive member limit")
            for member in members:
                path = PurePosixPath(member.filename.replace("\\", "/"))
                if path.is_absolute() or ".." in path.parts or ":" in member.filename or member.flag_bits & 1 or stat.S_ISLNK(member.external_attr >> 16):
                    raise ValueError("unsafe archive member")
                if member.is_dir():
                    continue
                count += 1
                expanded += member.file_size
                if count > 32 or expanded > 40 * MIB or member.file_size > 8 * MIB:
                    raise ValueError("unsupported archive member")
                data = contents.read(member)
                suffix = path.suffix.lower()
                if suffix == ".pdf":
                    if not data.startswith(b"%PDF-"):
                        raise ValueError("invalid PDF")
                    pdfs.append((path.name, data))
                elif suffix in (".xls", ".xlsx"):
                    attachments["workbooks"] += 1
                elif (data.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff"))
                      or (data.startswith(b"RIFF") and data[8:12] == b"WEBP")):
                    attachments["images"] += 1
                else:
                    attachments["other"] += 1
        if attachments["workbooks"] > previous_workbooks:
            attachments["workbookArchives"].append(index)
    return pdfs, attachments


def statement_prices(lines, energy):
    components = defaultdict(dict)
    direct = defaultdict(set)
    for line in lines:
        combined = JOINT_PRICE.search(line)
        if combined:
            band, quantity, rate, amount = combined.groups()
            quantity, rate, amount = map(number, (quantity, rate, amount))
            if energy.get(band) == quantity and quantity > 0 and rate >= 0 and abs(rate * quantity - amount) <= Decimal('0.02'):
                direct[band].add(rate)
        row = PRICE.search(line)
        if row:
            _, label, band, _, rate, _ = row.groups()
            if label in components[band]:
                raise ValueError("duplicate price component")
            components[band][label] = number(rate)
    return {
        **{band: rates.pop() for band, rates in direct.items() if len(rates) == 1},
        **{
        band: sum(values.values())
        for band, values in components.items()
        if len(values) == 4 and (values["电能电费"] != 0 or energy.get(band, 0) > 0)
        },
    }


def statement_fund(text, energy):
    """The government fund per kWh charged on its own line; energy times rate giving the printed amount is the proof."""
    total = sum(energy.values())
    if "基金及附加费单价" not in text or total <= 0:
        return None
    rates = set()
    for line in text[text.index("基金及附加费单价"):].splitlines():
        values = [number(value) for value in re.findall(rf"(?<![\d.]){AMOUNT}(?![\d.%])", line)]
        rates.update(rate for rate, amount in zip(values, values[1:])
                     if 0 < rate < Decimal("0.2") and amount > 0 and abs(rate * total - amount) <= Decimal("0.02"))
    return rates.pop() if len(rates) == 1 else None


def relevant_bill_fields(text):
    spans = [match.span(group) for pattern in (METER, DATES, ENERGY, DEMAND) for match in pattern.finditer(text)
             for group in range(1, len(match.groups()) + 1)]
    spans.extend(match.span() for pattern in BASIC_CHARGE.values() for match in pattern.finditer(text))
    spans.extend(match.span(1) for match in billing_capacity_matches(text))
    offset = 0
    for line in text.splitlines(keepends=True):
        for pattern in (PRICE, JOINT_PRICE):
            if match := pattern.search(line):
                spans.extend((offset + match.start(i), offset + match.end(i)) for i in range(1, len(match.groups()) + 1))
        offset += len(line)
    return spans


def inspect_archives(archives, extract):
    pdfs, attachments = archive_members(archives)
    result = inspect_statements(pdfs, extract)
    if any(attachments.values()):
        result["attachmentMembers"] = attachments
    return result


def single_statement(name, content):
    if not isinstance(name, str) or not name or len(name) > 255 or any(c in name for c in "/\\:\x00"):
        raise ValueError("invalid statement name")
    if not 1 <= len(content) <= 5 * MIB:
        raise ValueError("statement size limit")
    kind = Path(name).suffix.lower()
    if not ((kind == ".pdf" and content.startswith(b"%PDF-"))
            or (kind == ".png" and content.startswith(b"\x89PNG\r\n\x1a\n"))
            or (kind in (".jpg", ".jpeg") and content.startswith(b"\xff\xd8\xff"))
            or (kind == ".webp" and content.startswith(b"RIFF") and content[8:12] == b"WEBP")
            or (kind == ".xlsx" and content.startswith(b"PK\x03\x04"))
            or (kind == ".xls" and content.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"))):
        raise ValueError("unsupported statement")
    return name, content


def statement_pdf(content):
    if content.startswith(b"%PDF-"):
        return content
    from PIL import Image, ImageOps

    try:
        with Image.open(BytesIO(content), formats=("PNG", "JPEG", "WEBP")) as image:
            if image.width * image.height > 24_000_000:
                raise ValueError("statement image size limit")
            image = ImageOps.exif_transpose(image)
            image.thumbnail((2800, 2800))
            rgba = image.convert("RGBA")
            background = Image.new("RGB", rgba.size, "white")
            background.paste(rgba, mask=rgba.getchannel("A"))
            output = BytesIO()
            background.save(output, "PDF", resolution=144.0, quality=95)
            return output.getvalue()
    except (OSError, Image.DecompressionBombError) as error:
        raise ValueError("invalid statement image") from error


def inspect_statements(statements, extract):
    started, cpu_started = perf_counter(), process_time()
    periods = {}
    customer_names, locations, assets = defaultdict(set), defaultdict(set), defaultdict(set)
    files = duplicates = skipped = 0
    needs_review = []
    for name, pdf in statements:
        files += 1
        digest = sha256(pdf).hexdigest()
        source = extract(pdf)
        recognized = False
        pages = [BillPage(text) for text in source.split("\f")] if isinstance(source, str) else list(source)
        review = [i for i, result in enumerate(pages, 1) if not result.reliable or
                  (result.method == "OCR" and not is_statement_auxiliary(result.text)
                   and not set(BANDS[:4]).issubset(band for band, _ in ENERGY.findall(result.text)))]
        if review:
            # Unreadable pages can belong to the same invoice. Do not turn a
            # subset of that PDF into an authoritative bill total.
            needs_review.extend({"file": name, "page": i} for i in review)
            skipped += 1
            continue
        for i, result in enumerate(pages, 1):
            page = result.text
            amounts = ENERGY.findall(page)
            if not amounts:
                continue
            meters, dates = set(METER.findall(page)), set(DATES.findall(page))
            if len(meters) != 1 or len(dates) != 1 or len({band for band, _ in amounts}) != len(amounts):
                raise ValueError("ambiguous meter, period or energy bands")
            meter, = meters
            customer_names[meter].update(value.strip() for value in CUSTOMER.findall(page) if value.strip())
            locations[meter].update(statement_location(page))
            assets[meter].add(statement_asset(page))
            (start, end), = dates
            first, last = (datetime.strptime(value, "%Y%m%d").date() for value in (start, end))
            if first > last or first.strftime("%Y-%m") != last.strftime("%Y-%m"):
                raise ValueError("unsupported billing period")
            energy = {band: number(value) for band, value in amounts}
            if min(energy.values()) < 0:
                raise ValueError("negative billing energy")
            recognized = True
            prices = statement_prices(page.splitlines(), energy)
            demand = statement_demand(page)
            billing_page = i
            billing_text = page
            if i < len(pages) and not any(pattern.search(page) for pattern in BASIC_CHARGE.values()):
                following = pages[i].text
                if is_fee_continuation(page, following):
                    billing_page = i + 1
                    billing_text = following
            methods = [method for method, pattern in BASIC_CHARGE.items() if pattern.search(billing_text)]
            billing_method = methods[0] if len(methods) == 1 else None
            billing_capacity = statement_billing_capacity(billing_text) if billing_method == "CAPACITY" else None
            fund = statement_fund(page if billing_text == page else page + "\n" + billing_text, energy)
            if fund is not None:
                # A price is what a kWh costs in all, as the published ones are.
                prices = {band: rate + fund for band, rate in prices.items()}
            key = (meter, first, last)
            existing = periods.get(key)
            if existing:
                if (energy, prices, demand, billing_method, billing_capacity) != (
                        existing.energy, existing.prices, existing.demand, existing.billing_method, existing.billing_capacity):
                    raise ValueError("conflicting billing period")
                duplicates += 1
            else:
                source_record = {"pdfSha256": digest, "page": i, "start": str(first), "end": str(last),
                                 "file": name, "method": result.method}
                billing_source = {**source_record, "page": billing_page, "method": pages[billing_page - 1].method}
                periods[key] = Statement(energy, prices, source_record, demand, billing_method, billing_capacity, billing_source, fund)
        if not recognized:
            skipped += 1

    groups = defaultdict(lambda: defaultdict(list))
    for (meter, first, _), data in sorted(periods.items()):
        groups[meter][first.strftime("%Y-%m")].append(data)

    def summarize(month, rows):
        for previous, following in zip(rows, rows[1:]):
            if previous.source["end"] > following.source["start"]:
                raise ValueError("overlapping billing periods")
        def quantity(band):
            values = [row.energy.get(band) for row in rows]
            return str(sum(values)) if all(value is not None for value in values) else None
        def price(band):
            values = {row.prices.get(band) for row in rows}
            value = next(iter(values))
            return str(value) if len(values) == 1 and value is not None else None
        demand = max(row.demand for row in rows) if all(row.demand is not None for row in rows) else None
        funds = {row.fund for row in rows}
        fund = next(iter(funds)) if len(funds) == 1 else None
        methods = {row.billing_method for row in rows if row.billing_method is not None}
        capacities = {row.billing_capacity for row in rows}
        capacity = next(iter(capacities)) if len(capacities) == 1 else None
        return {
            "month": month,
            "totalKwh": str(sum(sum(row.energy.values()) for row in rows)),
            "bandKwh": [quantity(band) for band in BANDS],
            "bandPrices": [price(band) for band in BANDS],
            **({"includedFundCnyPerKwh": str(fund)} if fund is not None and any(price(band) for band in BANDS) else {}),
            "sources": [row.source for row in rows],
            "maxDemandKw": str(demand) if demand is not None else None,
            "basicChargeMethod": next(iter(methods)) if len(methods) == 1 else None,
            "billingCapacityKva": str(capacity) if capacity is not None else None,
            "billingCapacitySources": [row.billing_source for row in rows] if capacity is not None else [],
            "demandSources": [row.source for row in rows if demand is not None and row.demand == demand],
        }

    return {
        "pdfFiles": files,
        "duplicates": duplicates,
        "unreadablePdfs": skipped,
        "needsReview": needs_review,
        "meters": [{"key": sha256(meter.encode("ascii")).hexdigest(), "number": meter, "suffix": meter[-4:],
                    "assetNumber": next(iter(assets[meter])) if len(assets[meter]) == 1 else None,
                    "customerName": next(iter(customer_names[meter])) if len(customer_names[meter]) == 1 else None,
                    "locationText": next(iter(locations[meter])) if len(locations[meter]) == 1 else None,
                    "months": [summarize(month, rows) for month, rows in months.items()]}
                   for meter, months in groups.items()],
        "usage": {"modelRequests": 0, "inputTokens": 0, "outputTokens": 0, "providerCostCny": "0",
                  "wallSeconds": round(perf_counter() - started, 6),
                  "parserCpuSeconds": round(process_time() - cpu_started, 6)},
    }


def main():
    try:
        root = Path(sys.argv[1]).resolve(strict=True)
        sys.path.insert(0, str(root / "vendor"))

        def local_only(event, _args):
            if event in {"socket.connect", "socket.getaddrinfo", "socket.sendto", "socket.gethostbyname"}:
                raise PermissionError("external network is disabled for bill recognition")

        sys.addaudithook(local_only)
        inputs = json.load(sys.stdin)
        def extract(content, single=False):
            from bill_pdf_reader import read_pdf
            return read_pdf(statement_pdf(content), root / "models", BillPage,
                            lambda text: (ENERGY.search(text) and METER.search(text) and DATES.search(text))
                            or is_statement_auxiliary(text),
                            relevant_bill_fields if single else None)

        if isinstance(inputs, dict):
            statement = single_statement(inputs["name"], b64decode(inputs["data"], validate=True))
            pages = inputs.get("pages")
            if pages is not None or Path(statement[0]).suffix.lower() in (".xls", ".xlsx"):
                if not isinstance(pages, list) or not 1 <= len(pages) <= 20 or not all(isinstance(page, str) for page in pages):
                    raise ValueError("invalid workbook pages")
                result = inspect_statements([statement], lambda _: [BillPage(page) for page in pages])
            else:
                result = inspect_statements([statement], lambda content: extract(content, single=True))
        else:
            result = inspect_archives([b64decode(value, validate=True) for value in inputs], extract)
    except (ImportError, OSError):
        result = {"error": "BILL_ZIP_READER_UNAVAILABLE"}
    except (BadZipFile, ValueError, RuntimeError, ArithmeticError, KeyError, TypeError):
        result = {"error": "BILL_ZIP_INVALID"}
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
