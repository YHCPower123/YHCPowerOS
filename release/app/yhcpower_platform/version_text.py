"""How people see the version. The programs need plain numbers (0.2.2), the pages show two digits at the end (0.2.02)."""
from __future__ import annotations

import re


def shown(version: str) -> str:
    return re.sub(r"^(\d+\.\d+\.)(\d)$", r"\g<1>0\2", version)


def plain(version: str) -> str:
    """What someone types may have either form."""
    return re.sub(r"(^|\.)0+(?=\d)", r"\1", version)
