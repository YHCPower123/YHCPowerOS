"""The spreadsheet itself: one sheet, a header row, values only."""
from __future__ import annotations

from io import BytesIO

from .kinds import ImportError_, Kind, cell_text

MAX_BYTES = 8 * 1024 * 1024
MAX_ROWS = 20000
MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def write(kind: Kind, rows: list[dict[str, str]], notes: tuple[str, ...] = ()) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    book = Workbook()
    sheet = book.active
    sheet.title = kind.title[:31]
    for index, column in enumerate(kind.columns, 1):
        cell = sheet.cell(1, index, column.header + ("*" if column.required else ""))
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="2F6F4F" if column.identity else "9AA5B1" if column.readonly else "4A5568")
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        sheet.column_dimensions[get_column_letter(index)].width = max(12, min(28, len(column.header) * 2 + 4))
    for line, values in enumerate(rows, 2):
        for index, column in enumerate(kind.columns, 1):
            text = values.get(column.field, "")
            if text == "":
                continue
            sheet.cell(line, index, float(text) if column.kind == "number" else text)
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions
    guide = book.create_sheet("填写说明")
    lines = ["带 * 的列必须填写；绿色表头的列用来认定“同一行”，改了就算新的一行。",
             *(["浅灰色表头的列只是参考信息，改了也不会导入。"] if any(c.readonly for c in kind.columns) else []),
             "只需保留要新增或修改的行；没有出现在表里的数据保持原样，不会被删除。",
             "数字直接填数值，不要带单位；没有的价格留空。",
             *notes, *kind.notes,
             *(f"{c.header}：{c.note}" for c in kind.columns if c.note)]
    for line, text in enumerate(lines, 1):
        guide.cell(line, 1, text)
    guide.column_dimensions["A"].width = 110
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def read(kind: Kind, raw: bytes) -> list[dict]:
    """[{'line': 2, 'values': {...}} or {'line': 2, 'error': '...'}]; blank lines are skipped."""
    from openpyxl import load_workbook

    if len(raw) > MAX_BYTES:
        raise ImportError_("IMPORT_FILE_TOO_LARGE", "文件超过 8 MB，请分成几个文件导入。", 413)
    try:
        book = load_workbook(BytesIO(raw), read_only=True, data_only=True)
    except Exception:
        raise ImportError_("IMPORT_XLSX_REQUIRED", "这个文件打不开。请使用从本页下载的 Excel 表格（.xlsx）。") from None
    try:
        sheet = book.worksheets[0]
        rows = sheet.iter_rows(values_only=True)
        header = [str(cell).strip().rstrip("*") if cell is not None else "" for cell in next(rows, ())]
        place = {name: index for index, name in enumerate(header) if name}
        missing = [c.header for c in kind.columns if c.header not in place and (c.identity or c.required)]
        if missing:
            raise ImportError_("IMPORT_HEADER_MISMATCH", "表头缺少这些列：" + "、".join(missing) + "。请重新下载表格再填写。")
        result = []
        for line, cells in enumerate(rows, 2):
            if not any(cell not in (None, "") and str(cell).strip() for cell in cells):
                continue
            if len(result) >= MAX_ROWS:
                raise ImportError_("IMPORT_TOO_MANY_ROWS", f"一次最多导入 {MAX_ROWS} 行，请分成几个文件。")
            values, error = {}, None
            for column in kind.columns:
                index = place.get(column.header)
                if index is None or column.readonly:
                    continue    # a column left out of the sheet is left as it is
                cell = cells[index] if index < len(cells) else None
                try:
                    values[column.field] = cell_text(column, cell)
                except ValueError as problem:
                    error = error or str(problem)
                    continue
                if column.required and values[column.field] == "":
                    error = error or f"“{column.header}”没有填写"
            if kind.skip(values):
                continue
            result.append({"line": line, "values": values, **({"error": error} if error else {})})
        return result
    finally:
        book.close()
