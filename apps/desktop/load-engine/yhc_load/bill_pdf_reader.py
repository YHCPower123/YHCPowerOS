"""PDFium text and local PP-OCR for electricity-statement pages."""

from contextlib import closing
from functools import lru_cache
from statistics import median
from unicodedata import normalize

MAX_PAGES = 50
MAX_TEXT = 2 * 1024 * 1024
MAX_SIDE = 2800
MIN_LINE_SCORE = 0.80

MODELS = {
    "Det": "ch_PP-OCRv5_det_mobile.onnx",
    "Cls": "ch_PP-LCNet_x0_25_textline_ori_cls_mobile.onnx",
    "Rec": "ch_PP-OCRv5_rec_mobile.onnx",
}


@lru_cache(maxsize=1)
def ocr_for(root):
    from rapidocr import EngineType, OCRVersion, RapidOCR

    params = {"Global.log_level": "error", "Global.text_score": 0.0,
              "EngineConfig.onnxruntime.intra_op_num_threads": 2,
              "EngineConfig.onnxruntime.inter_op_num_threads": 1}
    for part, name in MODELS.items():
        model = root / name
        if not model.is_file():
            raise FileNotFoundError(name)
        params[f"{part}.model_path"] = str(model)
        params[f"{part}.ocr_version"] = OCRVersion.PPOCRV5
        params[f"{part}.engine_type"] = EngineType.ONNXRUNTIME
    return RapidOCR(params=params)


def scan_page(page, models, reliable_fields=None):
    width, height = page.get_size()
    if min(width, height) <= 0:
        raise ValueError("invalid PDF page geometry")
    with closing(page.render(scale=min(3.0, MAX_SIDE / max(width, height)))) as bitmap:
        result = ocr_for(models)(bitmap.to_pil())
    if result.txts is None or result.boxes is None or result.scores is None:
        return "", False
    fragments = []
    for box, text, score in zip(result.boxes, result.txts, result.scores, strict=True):
        xs, ys = box[:, 0], box[:, 1]
        fragments.append((float(min(xs)), float((min(ys) + max(ys)) / 2),
                          float(max(ys) - min(ys)), normalize("NFKC", text).strip(), float(score)))
    if not fragments:
        return "", False
    tolerance = max(2, median(fragment[2] for fragment in fragments) * 0.45)
    rows = []
    for fragment in sorted(fragments, key=lambda f: f[1]):
        if not rows or fragment[1] - rows[-1][0][1] > tolerance:
            rows.append([])
        rows[-1].append(fragment)
    lines, offsets = [], []
    offset = 0
    for row in rows:
        words = []
        for _, _, _, word, score in sorted(row):
            words.append(word)
            offsets.append((offset, offset + len(word), score))
            offset += len(word) + 1
        lines.append(" ".join(words))
    text = "\n".join(lines)
    # A low-confidence page stays out of the draft. In particular, a missing
    # numerical cell must never look like a valid value from the next column.
    fields = reliable_fields(text) if reliable_fields is not None else None
    reliable = all(score >= MIN_LINE_SCORE for start, end, score in offsets
                   if fields is None or any(start < right and left < end for left, right in fields))
    return text, reliable


def read_pdf(content, models, page_result, has_bill_fields, reliable_fields=None):
    import pypdfium2 as pdfium

    extracted_bytes = 0
    with pdfium.PdfDocument(content) as document:
        if not 1 <= len(document) <= MAX_PAGES:
            raise ValueError("PDF page limit")
        for index in range(len(document)):
            with closing(document[index]) as page:
                with closing(page.get_textpage()) as textpage:
                    if textpage.count_chars() > MAX_TEXT:
                        raise ValueError("PDF text limit")
                    text = normalize("NFKC", textpage.get_text_bounded())
                if has_bill_fields(text):
                    result = page_result(text)
                else:
                    text, reliable = scan_page(page, models, reliable_fields)
                    result = page_result(text, "OCR", reliable and bool(has_bill_fields(text)))
                extracted_bytes += len(text.encode("utf-8"))
                if extracted_bytes > MAX_TEXT:
                    raise ValueError("PDF text limit")
                yield result
