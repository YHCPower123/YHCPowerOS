"""Pictures and 3D files that came with a data update. They lie beside the program and go before its own copies."""
from __future__ import annotations

import os
from pathlib import Path
import re

FOLDER = "YHCPOWER_CONTENT_DIR"
# Pictures, models and lessons only. Pages and scripts of the program come with the program, which is signed.
_NAME = r"(?:/[A-Za-z0-9_-][A-Za-z0-9._-]{0,150})"
ALLOWED = re.compile(rf"(?:(?:web/models3d|web/visual-v62|interior){_NAME}{{1,6}}\.(?:glb|glbz|png|webp|jpg)"
                     rf"|knowledge-v2(?:{_NAME}{{1,5}}\.(?:jpg|png|webp|html)|/runtime/runtime\.(?:js|css)))")

# Pages of before 0.2.1 had models and pictures of their own. A server may still have them; nothing shows them any more.
RETIRED = re.compile(r"web/visual-v62/(?!previews/|assets/typical-scenes/)")

# The inside of the products is for members. Sites with a licence get it, the sample that everybody can load does not have it.
MEMBERS = ("interior/",)


def content_root(prefix: str) -> Path | None:
    folder = os.environ.get(FOLDER)
    return Path(folder) / prefix if folder else None


def supplied(prefix: str, name: str, program: Path) -> Path:
    """`name` is a plain file name that the caller has checked."""
    root = content_root(prefix)
    return root / name if root is not None and (root / name).is_file() else program / name
