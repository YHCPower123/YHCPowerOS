"""Create the public and platform-only seed files for the green Windows package."""
import argparse
import asyncio
import hashlib
import json
import os
from pathlib import Path
import shutil

from yhcpower_platform.knowledge.service import KnowledgeService
from yhcpower_platform.product_catalog.distribution import configuration_changes, product_changes, scene_changes


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write(path, content):
    path.write_text(json.dumps(content, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


async def guest_knowledge(path):
    source = json.loads(path.read_bytes())

    class Publication:
        async def publication(self):
            return {
                "revision": source["revision"],
                "categories": [
                    {key: row[key] for key in ("id", "label", "position")} for row in source["categories"]
                ],
                "articles": [
                    {"id": row["id"], **row["content"], "version": row["active_version"],
                     "desktop": row["desktop"], "ai": row["ai"], "publishedAt": row["published_at"]}
                    for row in source["articles"]
                ],
            }

    service = KnowledgeService(Publication())
    guest = await service.snapshot(False)
    signed_in = await service.snapshot(True)
    assert len(guest["cards"]) == len(signed_in["cards"]) == 50
    assert sum(card["canRead"] for card in guest["cards"]) == 33
    for card in guest["cards"]:
        if not card["canRead"]:
            assert card["layers"] == card["sources"] == [] and card["externalSource"] is None
    return guest


def platform_products(path):
    tables = {key: [] for key in (
        "product_catalog_state", "product_catalog_clock", "product_scene_state", "product_scene_clock",
        "product_scene_reference", "product_scene_configuration_state", "product_scene_configuration_change",
    )}
    with path.open("rb") as source:
        for line in source:
            record = json.loads(line)
            if record["table"] in tables:
                tables[record["table"]].append(record["row"])
    products = tables["product_catalog_state"]
    scenes = tables["product_scene_state"]
    configs = {row["configuration_id"]: row["current_record"] for row in tables["product_scene_configuration_state"]}
    references = [row["reference"] for row in tables["product_scene_reference"]]
    assert len(products) == 688 and len(scenes) == len(configs) == len(references) == 54
    assert all(row["current_record"]["ownership"] == "PLATFORM" and row["current_record"]["ownerUserId"] is None
               for row in products)
    product_rows = product_changes({"items": [
        {"productId": row["product_id"], "action": "UPSERT", "current": row["current_record"]}
        for row in sorted(products, key=lambda row: row["product_id"])
    ]})["items"]
    scene_rows = scene_changes({"items": [
        {"sceneId": row["scene_id"], "current": row["current_record"]}
        for row in sorted(scenes, key=lambda row: row["scene_id"])
    ]})["items"]
    configuration_rows = configuration_changes({"items": [
        {"configurationId": row["configuration_id"], "revision": row["revision"],
         "current": configs[row["configuration_id"]]}
        for row in sorted(tables["product_scene_configuration_change"], key=lambda row: row["revision"])
    ]})["items"]
    return {
        "productRevision": tables["product_catalog_clock"][0]["revision"],
        "sceneRevision": tables["product_scene_clock"][0]["revision"],
        "items": product_rows,
        "scenes": scene_rows,
        "references": sorted(references, key=lambda row: row["sceneId"]),
        "configurations": configuration_rows,
    }


def main(args):
    output = args.output
    output.mkdir(parents=True, exist_ok=False)
    knowledge = output / "knowledge-public.json"
    products = output / "products.json"
    write(knowledge, asyncio.run(guest_knowledge(args.knowledge)))
    write(products, platform_products(args.platform))
    artifacts = args.artifacts.resolve()
    if os.name == "nt" and artifacts.drive.endswith(":"):
        artifacts = Path("\\\\?\\" + str(artifacts))
    manifests = []
    for path in artifacts.glob("projections/business-1/scopes/*/*/manifest.json"):
        manifest = json.loads(path.read_bytes())
        if manifest["contentScope"]["countryCode"] == "CN":
            manifests.append((path, manifest))
    if len(manifests) != 1:
        raise ValueError("Expected exactly one CN first-release price snapshot")
    source, manifest = manifests[0]
    tariff = output / "tariff"
    tariff.mkdir()
    shutil.copyfile(source, tariff / "manifest.json")
    for chunk in manifest["chunks"]:
        name = chunk["chunkId"]
        if name not in ("geo-grid.json", "tou-plans.json", "proxy-tariffs.json", "retail-tou-tariffs.json"):
            raise ValueError("Unexpected tariff chunk")
        path = source.parent / name
        if digest(path) != chunk["sha256"] or path.stat().st_size != chunk["byteLength"]:
            raise ValueError("Tariff chunk digest mismatch")
        shutil.copyfile(path, tariff / name)
    manifest_path = output / "manifest.json"
    write(manifest_path, {
        "origin": "https://yhcpower.com",
        "knowledgeSha256": digest(knowledge),
        "productsSha256": digest(products),
        "tariffManifestSha256": digest(tariff / "manifest.json"),
    })
    print(json.dumps({"seedManifestSha256": digest(manifest_path), "tariffPackageId": manifest["packageId"],
                      "products": 688, "publicKnowledgeBodies": 33, "loginKnowledgeBodies": 0}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("knowledge", "platform", "artifacts", "output"):
        parser.add_argument(f"--{name}", required=True, type=Path)
    main(parser.parse_args())
