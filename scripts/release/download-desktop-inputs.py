"""下载制作通用桌面程序需要的公开文件：Python 官方压缩包、电费单识别的程序包和模型。每个文件都和仓库里登记的校验值核对。

用法：python download-desktop-inputs.py <空的输出文件夹>
输出：python.zip，wheels/，models/，给 prepare-desktop-resources.py 和 build-bill-ocr-pack.py 使用。
"""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import sys
import time
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
MODELS = "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/"
MODEL_FILES = {
    "ch_PP-OCRv5_det_mobile.onnx": MODELS + "det/ch_PP-OCRv5_det_mobile.onnx",
    "ch_PP-OCRv5_rec_mobile.onnx": MODELS + "rec/ch_PP-OCRv5_rec_mobile.onnx",
    "ch_PP-LCNet_x0_25_textline_ori_cls_mobile.onnx": MODELS + "cls/ch_PP-LCNet_x0_25_textline_ori_cls_mobile.onnx",
    "PaddleOCR-LICENSE.txt": "https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/main/LICENSE",
}


def read(address: str) -> bytes:
    for wait in (5, 20, 60, 180, None):
        try:
            with urlopen(Request(address, headers={"User-Agent": "python"}), timeout=120) as answer:
                return answer.read()
        except OSError:
            if wait is None:
                raise
            time.sleep(wait)


def fetch(item) -> None:
    target, address, expected = item
    if address is None:  # PyPI 按文件名列出每个文件的地址
        name, version = target.name.split("-")[:2]
        address = next(row["url"] for row in json.loads(read(f"https://pypi.org/pypi/{name}/{version}/json"))["urls"] if row["filename"] == target.name)
    data = read(address)
    if sha256(data).hexdigest() != expected:
        raise SystemExit(f"{target.name} 和登记的校验值不一致")
    target.write_bytes(data)


def download(output: Path) -> None:
    python = json.loads((HERE / "desktop-runtimes.json").read_text(encoding="utf-8"))["python"]
    reader = json.loads((HERE / "bill-ocr-inputs.json").read_text(encoding="utf-8"))
    for name in ("wheels", "models"):
        (output / name).mkdir(parents=True)
    work = [(output / "python.zip", python["source"], python["zipSha256"]),
            *((output / "wheels" / name, None, value) for name, value in reader["wheels"].items()),
            *((output / "models" / name, MODEL_FILES[name], value) for name, value in reader["models"].items())]
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(fetch, work))


if __name__ == "__main__":
    if len(sys.argv) != 2 or Path(sys.argv[1]).exists():
        raise SystemExit(__doc__)
    download(Path(sys.argv[1]))
