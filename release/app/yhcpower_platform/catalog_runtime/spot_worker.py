"""One local import process: stdin JSON -> stdout JSON; no network or storage.

Native owns path/size checks, persistence and the bundled Python identity. This
worker imports only its sibling byte-identical pure stdlib modules.
"""
from __future__ import annotations

import base64
import json
from pathlib import Path
import sys

# Isolated Python (-I) omits the script directory. Add only this verified bundle.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from spot_banding import derive_spot_price_bands  # noqa: E402
from spot_xlsx import MAX_FILE_BYTES, SpotFileError, read_spot_xlsx  # noqa: E402


def main() -> int:
    try:
        content = sys.stdin.buffer.read(MAX_FILE_BYTES * 4 // 3 + 4097)
        if len(content) > MAX_FILE_BYTES * 4 // 3 + 4096:
            raise SpotFileError("INVALID_FILE_SIZE")
        request = json.loads(content)
        if not isinstance(request, dict) or set(request) != {"fileBase64"} or not isinstance(request["fileBase64"], str):
            raise SpotFileError("INVALID_REQUEST")
        blob = base64.b64decode(request["fileBase64"], validate=True)
        imported = read_spot_xlsx(blob)
        hourly = imported["series"][0]["hourly"]
        derived = derive_spot_price_bands(hourly)
        result = {"sourceSha256": imported["sourceSha256"], "policyVersion": derived["policyVersion"],
                  "rounding": derived["rounding"],
                  "hourly": [row for day in derived['daily'] for row in day['assignments']],
                  "monthly": derived["monthly"]}
        sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
        return 0
    except (SpotFileError, ValueError, KeyError, TypeError) as error:
        result = {"error": {"code": getattr(error, "code", "INVALID_IMPORT"),
                            "row": getattr(error, "row", 0), "column": getattr(error, "column", 0)}}
        sys.stdout.buffer.write(json.dumps(result).encode("utf-8"))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
