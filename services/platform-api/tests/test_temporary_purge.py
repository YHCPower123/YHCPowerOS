"""Ended temporary projects lose their files; everything that is kept, shared or uploaded again stays."""
import asyncio
import json
import os
from pathlib import Path
import tempfile
from uuid import uuid4

import pytest

from account_access_fixture import add_account_access
from test_product_commerce import fixture_admin, owned_database, repositories, seed_account
from yhcpower_platform import temporary_purge
from yhcpower_platform.cloud_project import CloudProjectRepository, build_h5_package
from yhcpower_platform.temporary_relay import TemporaryRelay


def test_deleting_is_off_unless_it_is_switched_on(monkeypatch):
    monkeypatch.delenv("YHCPOWER_TEMPORARY_PURGE", raising=False)
    assert not temporary_purge.enabled()
    monkeypatch.setenv("YHCPOWER_TEMPORARY_PURGE", "1")
    assert temporary_purge.enabled()


def test_only_plain_files_inside_the_owners_folder_are_deleted(tmp_path):
    repository = CloudProjectRepository("", tmp_path / "cloud")
    owner, project, digest = uuid4(), uuid4(), "a" * 64
    temporary_purge.remove_files(repository, owner, project, [digest])  # Nothing there is not an error.
    folder = tmp_path / "cloud" / str(owner)
    folder.mkdir(parents=True)
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "file").write_bytes(b"other")
    package = folder / f"{digest}.zip"
    package.hardlink_to(outside / "file")
    with pytest.raises(OSError, match="UNSAFE"):
        temporary_purge.remove_files(repository, owner, project, [digest])
    package.unlink()
    package.symlink_to(outside / "file")
    with pytest.raises(OSError, match="UNSAFE"):
        temporary_purge.remove_files(repository, owner, project, [digest])
    package.unlink()
    (outside / f"{project}.json").write_bytes(b"other")
    (folder / "visual-designs").symlink_to(outside, target_is_directory=True)
    with pytest.raises(OSError, match="REDIRECT"):
        temporary_purge.remove_files(repository, owner, project, [])
    with pytest.raises(ValueError):
        temporary_purge.remove_files(repository, owner, project, ["../../outside/file"])
    assert {path.name for path in outside.iterdir()} == {"file", f"{project}.json"}


@pytest.mark.skipif(os.getenv("YHC_PRODUCT_COMMERCE_PG") != "1", reason="owned disposable database opt-in")
def test_ended_projects_lose_their_files_and_all_others_keep_them(owned_database, tmp_path, monkeypatch):
    async def run():
        async with fixture_admin(owned_database) as db:
            await add_account_access(db)
            free, paid = await seed_account(db), await seed_account(db)
        url = repositories(owned_database)[0].database_url
        repository = CloudProjectRepository(url, tmp_path, TemporaryRelay(url))
        unmarked = CloudProjectRepository(url, tmp_path)

        async def admin(query, *args):
            async with fixture_admin(owned_database) as db:
                return await db.execute(query, *args)

        async def save(owner, project, name, base=None, into=repository):
            staged, digest, size = build_h5_package(tmp_path, project, name, [], None if base is None else path(owner, base))
            await into.save(owner, project, digest, size, staged, "H5", base)
            staged.unlink(missing_ok=True)
            return digest

        def path(owner, digest):
            return tmp_path / str(owner) / f"{digest}.zip"

        async def age(project, days=16):
            await admin("UPDATE public.cloud_temporary_version SET created_at=created_at-make_interval(days=>$2),"
                        "expires_at=expires_at-make_interval(days=>$2) WHERE local_project_id=$1", project, days)

        ended, running, kept, permanent, shared = (uuid4() for _ in range(5))
        first = await save(free, ended, "ended")
        # Another project of the same owner still uses the first package.
        await admin("WITH p AS (INSERT INTO public.cloud_project(owner_user_id,local_project_id) VALUES($1,$2) RETURNING cloud_project_id) "
                    "INSERT INTO public.cloud_project_version(cloud_project_id,package_sha256,package_bytes) SELECT cloud_project_id,$3,10 FROM p",
                    free, shared, first)
        second = await save(free, ended, "ended, later", first)
        assert first != second
        design = {"version": 1, "draft": {"schema": "yhc.site.canvas.v1", "scene": {"schema": "yhc.site.v1", "name": "A"}}, "capacity": {}}
        await repository.save_visual(free, ended, json.dumps(design).encode(), None)
        visual = repository.visual_path(free, ended)
        present = await save(free, running, "running")
        stays = await save(paid, kept, "kept")
        await admin("UPDATE public.cloud_temporary_version SET status='KEPT' WHERE owner_user_id=$1", paid)
        old = await save(paid, permanent, "before limits", into=unmarked)

        assert await temporary_purge.purge(url, repository) == 0 and visual.is_file()
        await age(ended)
        await age(kept)

        # A file that cannot be deleted leaves the project for the next round.
        with monkeypatch.context() as patch:
            def refuse(*args):
                raise PermissionError
            patch.setattr(temporary_purge, "remove_files", refuse)
            assert await temporary_purge.purge(url, repository) == 0
        assert path(free, second).is_file()

        assert await temporary_purge.purge(url, repository) == 1
        assert not path(free, second).exists() and not visual.exists()
        assert all(path(*item).is_file() for item in ((free, first), (free, present), (paid, stays), (paid, old)))
        assert await repository.package(free, ended) is None and await repository.package(paid, kept) is not None
        assert await temporary_purge.purge(url, repository) == 0

        # Someone who uploads the project again from the computer gets a new period and a new file.
        package = path(free, present).read_bytes()

        async def upload():
            with tempfile.NamedTemporaryFile(dir=tmp_path, delete=False) as staged:
                staged.write(package)
            await repository.save(free, running, present, len(package), Path(staged.name))
        await age(running)
        assert await temporary_purge.purge(url, repository) == 1 and not path(free, present).exists()
        await upload()
        assert await temporary_purge.purge(url, repository) == 0 and path(free, present).read_bytes() == package
        assert (await repository.package(free, running))[1] == present
        await age(running)
        assert await temporary_purge.purge(url, repository) == 1 and not path(free, present).exists()
    asyncio.run(run())
