from io import BytesIO
from zipfile import ZipFile
import re
import unittest

from yhc_load.bill_zip_intake import BillPage, inspect_archives, is_statement_auxiliary


def archive(*members):
    data = BytesIO()
    with ZipFile(data, "w") as output:
        for name, content in members:
            output.writestr(name, content)
    return data.getvalue()


def page(meter, start, end, peak):
    return f"""计量点编号：{meter}
用电开始时间：{start} 用电结束时间：{end}
仪表 正有功尖 0
仪表 正有功峰 {peak}
仪表 正有功平 10
仪表 正有功谷 5
"""


class BillZipIntakeTests(unittest.TestCase):
    def test_mixed_archive_routes_other_attachments_without_rejecting_its_bill(self):
        sample = archive(
            ("statements/bill.pdf", b"%PDF-1"),
            ("load/jan.xlsx", archive(("sample.xml", b"workbook content"))),
            ("总电量表", b"\xff\xd8\xff\xe0"),
            ("notes.txt", b"notes"),
        )
        result = inspect_archives([archive(("bill.pdf", b"%PDF-2")), sample],
                                  lambda _: page("11238023", "20250401", "20250430", "12"))
        self.assertEqual(result["pdfFiles"], 2)
        self.assertEqual(result["attachmentMembers"],
                         {"workbooks": 1, "images": 1, "other": 1, "workbookArchives": [1]})
        self.assertEqual(result["meters"][0]["months"][0]["totalKwh"], "27")

    def test_reads_capacity_from_bill_table_even_when_a_measured_demand_is_listed(self):
        text = page("11238023", "20250401", "20250430", "12") + (
            "最大需量 0 0 1500 950.55 950.55\n"
            "计费容量\n(千伏安)\n容(需)量电费单价\n(元/千伏安.月)\n"
            "每千伏安用电量\n(千瓦时/千伏安) 需量电价折扣比例 (21)容(需)量电费(元)\n"
            "1250.00 22.60 0.00 -- 28250.00\n")
        result = inspect_archives([archive(("bill.pdf", b"%PDF-1"))], lambda _: text)
        month, = result["meters"][0]["months"]
        self.assertEqual(month["basicChargeMethod"], "CAPACITY")
        self.assertEqual(month["billingCapacityKva"], "1250.00")
        self.assertEqual(month["maxDemandKw"], "950.55")

    def test_reads_explicit_capacity_but_rejects_demand_units_and_conflicting_capacities(self):
        first = page("11238023", "20250401", "20250415", "12")
        second = page("11238023", "20250416", "20250430", "15")
        bill = [archive(("bill.pdf", b"%PDF-1"))]
        for text, expected in (
            (first + "计费容量(kVA)：1,250.00\n", "1250.00"),
            (first + "计费需量(kW)：950.55\n", None),
            (first + "计费容量(kW)：950.55\n", None),
            (first + "计费容量(kVA)：1250\f" + second + "计费容量(kVA)：1600\n", None),
        ):
            with self.subTest(expected=expected):
                result = inspect_archives(bill, lambda _: text)
                month, = result["meters"][0]["months"]
                self.assertEqual(month["billingCapacityKva"], expected)

    def test_links_capacity_on_the_consecutive_fee_summary_page(self):
        detail = page("11238023", "20250701", "20250731", "12")
        summary = (
            "功率因数标准 功率因数 调整系数 (18)调整电费\n"
            "计费容量 (千伏安) 容(需)量电费单价 (元/千伏安.月) 每千伏安用电量 "
            "(千瓦时/千伏安) 需量电价折扣比例 (21)容(需)量电费(元)\n"
            "1250.00 22.60 0.00 -- 28250.00\n"
            "应收电费合计 平均电价 用电状况 信息公告\n")
        bill = [archive(("bill.pdf", b"%PDF-1"))]
        result = inspect_archives(bill, lambda _: detail + "(17)市场化分摊总费用 0 0 120\n\f" + summary)
        month, = result["meters"][0]["months"]
        self.assertEqual(month["billingCapacityKva"], "1250.00")
        self.assertEqual(month["billingCapacitySources"][0]["page"], 2)
        by_line = summary.replace("功率因数标准 功率因数 调整系数 (18)调整电费\n", "(18)调整电费(元)\n功率因数标准 功率因数 调整系数\n")
        result = inspect_archives(bill, lambda _: detail + "(17)市场化分摊总费用 0 0 120\n\f" + by_line)
        self.assertEqual(result["meters"][0]["months"][0]["billingCapacityKva"], "1250.00")
        result = inspect_archives(bill, lambda _: detail + "\f" + summary)
        month, = result["meters"][0]["months"]
        self.assertIsNone(month["billingCapacityKva"])

    def test_a_fund_charged_on_its_own_line_belongs_to_the_price(self):
        rates = {"电能电费": "0.40", "输配电费": "0.20", "上网环节线损电费": "0.01", "系统运行费用": "0.03"}
        rows = "".join(f"大工业 ({i}){name}(平) 10.00 {rate} {float(rate) * 10:.2f}\n" for i, (name, rate) in enumerate(rates.items(), 1))
        fund = "(18)调整电费 基金及附加费单价 (19)基金及附加费 (20)退补电费\n考核标准0.9 0.98 -0.0075 -1.20 0.02500000 {} 0.00\n"
        text = page("11238023", "20250701", "20250731", "985") + rows
        for amount, price, included in (("25.00", "0.66500000", "0.02500000"), ("26.00", "0.64", None)):
            result = inspect_archives([archive(("bill.pdf", b"%PDF-1"))], lambda _: text + fund.format(amount))
            month, = result["meters"][0]["months"]
            self.assertEqual(month["bandPrices"][2], price)
            self.assertEqual(month.get("includedFundCnyPerKwh"), included)

    def test_only_explicit_bill_appendices_can_skip_unneeded_ocr(self):
        summary = '应收电费合计\n平均电价\n用电状况 Electricity Consumption Status 信息公告\n'
        readings = '尖峰日抄表信息\n表计资产编号 抄表日期 抄见电量\n'
        self.assertTrue(is_statement_auxiliary(summary))
        self.assertTrue(is_statement_auxiliary(readings))
        self.assertFalse(is_statement_auxiliary('第2页（共5页）'))
        self.assertFalse(is_statement_auxiliary(readings + page('11238023', '20250401', '20250430', '12')))

    def test_links_the_complete_asset_number_across_wrapped_billing_lines(self):
        original = "表计资产编号\n" + page("11238023", "20250401", "20250430", "12")
        text = original.replace("仪表 正有功", "002SG001\n1000321 正有功")
        result = inspect_archives([archive(("a.pdf", b"%PDF-1"))], lambda _: text)
        self.assertEqual(result["meters"][0]["assetNumber"], "002SG0011000321")
        tampered = text.replace("1000321 正有功峰", "1000332 正有功峰")
        result = inspect_archives([archive(("a.pdf", b"%PDF-1"))], lambda _: tampered)
        self.assertIsNone(result["meters"][0]["assetNumber"])
        # Taken line by line, the number stands above and below its row.
        text = re.sub(r"仪表 (正有功[^\n]*)", r"002SG001\n\1\n1000321", original)
        result = inspect_archives([archive(("a.pdf", b"%PDF-1"))], lambda _: text)
        self.assertEqual(result["meters"][0]["assetNumber"], "002SG0011000321")

    def test_marks_ocr_source_and_refuses_page_with_unreliable_billing_lines(self):
        sample = archive(("scan.pdf", b"%PDF-1"), ("blurred.pdf", b"%PDF-2"))
        first = page("11238023", "20250401", "20250430", "12").replace("仪表 正有功", "正有功")
        second = page("11238023", "20250501", "20250531", "90")
        extracted = {b"%PDF-1": [BillPage(first, "OCR")], b"%PDF-2": [BillPage(second, "OCR", False)]}
        result = inspect_archives([sample], extracted.__getitem__)
        april, = result["meters"][0]["months"]
        self.assertEqual(april["totalKwh"], "27")
        self.assertEqual(april["sources"][0]["method"], "OCR")
        self.assertEqual(result["needsReview"], [{"file": "blurred.pdf", "page": 1}])

    def test_missing_scanned_band_does_not_publish_partial_total(self):
        full = page("11238023", "20250401", "20250430", "12")
        incomplete = full.replace("仪表 正有功峰 12\n", "")
        sample = archive(("scan.pdf", b"%PDF-1"))
        result = inspect_archives([sample], lambda _: [BillPage(full, "OCR"), BillPage(incomplete, "OCR")])
        self.assertEqual(result["meters"], [])
        self.assertEqual(result["needsReview"], [{"file": "scan.pdf", "page": 2}])

    def test_reliable_scanned_fee_summary_can_supply_capacity_without_energy_rows(self):
        detail = page("11238023", "20250701", "20250731", "12") + "(17)市场化分摊总费用 0 0 120\n"
        summary = (
            "功率因数标准 功率因数 调整系数 (18)调整电费\n"
            "计费容量(kVA)：1250.00\n"
            "应收电费合计 平均电价 用电状况 信息公告\n"
        )
        sample = archive(("scan.pdf", b"%PDF-1"))
        result = inspect_archives([sample], lambda _: [BillPage(detail), BillPage(summary, "OCR")])
        self.assertEqual(result["needsReview"], [])
        month, = result["meters"][0]["months"]
        self.assertEqual(month["totalKwh"], "27")
        self.assertEqual(month["billingCapacityKva"], "1250.00")
        self.assertEqual(month["billingCapacitySources"][0]["page"], 2)
        self.assertEqual(month["billingCapacitySources"][0]["method"], "OCR")
        self.assertEqual(month["sources"][0]["method"], "TEXT")

    def test_prefills_only_consistent_header_fields_from_the_same_meter(self):
        bill = archive(("a.pdf", b"%PDF-1"))
        header = "结算户名：示例企业\n             广东省广州市番禺区示例路\n用电类别：大工业用电         用电地址：地块一\n"
        first = header + page("11238023", "20250401", "20250430", "12")
        second = header.replace("示例企业", "另一个企业") + page("22348024", "20250401", "20250430", "20")
        one, two = inspect_archives([bill], lambda _: first + "\f" + second)["meters"]
        self.assertEqual(one["customerName"], "示例企业")
        self.assertEqual(one["locationText"], "广东省广州市番禺区")
        self.assertEqual(two["customerName"], "另一个企业")

    def test_monthly_demand_uses_highest_verified_period_without_summing(self):
        first = page("11238023", "20250401", "20250412", "12") + "最大需量 1 2 3 80.00 80.00\n"
        second = page("11238023", "20250412", "20250430", "13") + "最大需量 1 2 3 120.00 120.00\n"
        uncertain = page("11238023", "20250501", "20250531", "13") + "最大需量 1 2 3 100.00 90.00\n"
        result = inspect_archives([archive(("a.pdf", b"%PDF-1"))],
                                  lambda _: "\f".join((first, second, uncertain)))
        april, may = result["meters"][0]["months"]
        self.assertEqual(april["maxDemandKw"], "120.00")
        self.assertEqual(april["demandSources"], [april["sources"][1]])
        self.assertIsNone(may["maxDemandKw"])
        self.assertEqual(may["demandSources"], [])

    def test_billing_mode_is_not_inferred_from_the_meter_reading(self):
        base = page("11238023", "20250401", "20250430", "12") + "最大需量 1 2 3 960.80 960.80\n"
        for line, mode in (("", None), ("计费需量 960.80", "DEMAND"),
                           ("计费容量 1600", "CAPACITY"),
                           ("计费需量 960.80\n计费容量 1600", None)):
            with self.subTest(line=line):
                result = inspect_archives([archive(("bill.pdf", b"%PDF-1"))], lambda _: base + line + "\n")
                month, = result["meters"][0]["months"]
                self.assertEqual(month["basicChargeMethod"], mode)
                self.assertEqual(month["maxDemandKw"], "960.80")

    def test_groups_by_full_meter_and_deduplicates_real_billing_periods(self):
        one = page("11238023", "20250401", "20250412", "12")
        two = page("11238023", "20250412", "20250430", "13")
        different_meter = page("22348023", "20250401", "20250430", "100")
        first = archive(("a.pdf", b"%PDF-1"))
        second = archive(("copy.pdf", b"%PDF-2"))
        extracts = {b"%PDF-1": "\f".join([one, two, different_meter]), b"%PDF-2": one}
        result = inspect_archives([first, second], extracts.__getitem__)
        self.assertEqual(result["duplicates"], 1)
        self.assertEqual(len(result["meters"]), 2)
        self.assertTrue(all(row["suffix"] == "8023" for row in result["meters"]))
        self.assertNotEqual(*[row["key"] for row in result["meters"]])
        self.assertEqual(sorted(row["months"][0]["totalKwh"] for row in result["meters"]), ["115", "55"])
        self.assertTrue(all(row["months"][0]["bandKwh"][4] is None for row in result["meters"]))

    def test_unsafe_member_and_conflicting_statement_cannot_be_adopted(self):
        with self.assertRaises(ValueError):
            inspect_archives([archive(("../bill.pdf", b"%PDF-1"))], lambda _: "")
        sample = archive(("a.pdf", b"%PDF-1"))
        one = page("11238023", "20250401", "20250430", "12")
        two = page("11238023", "20250401", "20250430", "99")
        with self.assertRaises(ValueError):
            inspect_archives([sample], lambda _: one + "\f" + two)
