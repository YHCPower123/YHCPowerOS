"""Release-bound, editorially reviewed public documents. Never pass through a locator."""
from functools import lru_cache
from hashlib import sha256
from importlib.resources import files
import json
import re


@lru_cache(maxsize=1)
def _reviews():
    rows = json.loads(files(__package__).joinpath("verified_tariff_notices.json").read_text(encoding="utf-8"))
    reviewed = {}
    for row in rows:
        release = row["release"]
        note = row["publicNotice"]
        url = note["url"]
        if (set(release) != {"objectId", "categoryCode", "schemaVersion", "releaseId", "version",
                             "validFrom", "businessMonth"}
                or set(note) != {"kind", "sourceId", "publisher", "title", "url", "documentId", "effectiveFrom"}
                or (release["categoryCode"], note["kind"]) != ("TOU_PLAN", "IMPLEMENTATION_NOTICE")
                or row["sourceTypeCode"] not in ("ADMIN_CONFIRMED", "OFFICIAL_PUBLICATION")
                or note["effectiveFrom"][:7] != release["businessMonth"]
                or not re.fullmatch(r"https://(?:[a-z0-9-]+\.)+gov\.cn/(?:[\w-]+/)*[\w-]+\.html?", url, re.ASCII)
                or sha256(url.encode()).hexdigest() != note["documentId"]
                or release["releaseId"] in reviewed):
            raise ValueError("INVALID_PUBLIC_NOTICE_REVIEW")
        reviewed[release["releaseId"]] = row
    return reviewed


def public_notice(record):
    """A review can attest a source on file, never supply a missing one."""
    release = record["release"]
    if (release.get("categoryCode") != "TOU_PLAN" or release.get("scopeType") != "GLOBAL"
            or release.get("ownerOemId") is not None or release.get("status") != "PUBLISHED"):
        return None
    row = _reviews().get(release.get("releaseId"))
    if (not row or any(release.get(k) != v for k, v in row["release"].items())
            or record["data"].get("priceAreaObjectId") != row["priceAreaObjectId"]):
        return None
    note = row["publicNotice"]
    refs = [s for s in release.get("sourceRefs", ()) if s.get("sourceId") == note["sourceId"]]
    if (len(refs) != 1 or refs[0].get("sourceTypeCode") != row["sourceTypeCode"]
            or refs[0].get("locator") != note["url"]):
        return None
    return note.copy()
