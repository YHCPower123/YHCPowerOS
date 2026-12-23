from hashlib import sha256
from pathlib import Path
from uuid import uuid4
import os
import pytest
from yhcpower_platform.cloud_project import CloudProjectRepository

def test_reused_or_unknown_object_is_never_replaced(tmp_path):
    owner=uuid4();root=tmp_path/'relay';root.mkdir();repo=CloudProjectRepository('unused',root)
    source=tmp_path/'incoming';source.write_bytes(b'synthetic frozen object');digest=sha256(source.read_bytes()).hexdigest()
    repo._persist(owner,digest,source);target=root/str(owner)/(digest+'.zip');before=target.stat()
    repo._persist(owner,digest,source);after=target.stat()
    assert before.st_ino==after.st_ino and before.st_mtime_ns==after.st_mtime_ns
    target.write_bytes(b'existing unknown object')
    with pytest.raises(OSError):repo._persist(owner,digest,source)
    assert target.read_bytes()==b'existing unknown object' and source.read_bytes()==b'synthetic frozen object'

def test_redirected_storage_root_is_refused_before_creating_owner_folder(tmp_path):
    outside=tmp_path/'outside';outside.mkdir();redirect=tmp_path/'relay'
    try:redirect.symlink_to(outside,target_is_directory=True)
    except OSError:pytest.skip('Normal user cannot create test symlink; no ACL/security change')
    owner=uuid4();source=tmp_path/'incoming';source.write_bytes(b'synthetic')
    with pytest.raises(OSError):CloudProjectRepository('unused',redirect)._persist(owner,sha256(source.read_bytes()).hexdigest(),source)
    assert list(outside.iterdir())==[]

def test_interrupted_publication_recovers_only_its_recorded_staging_link(tmp_path):
    import tempfile
    owner=uuid4();root=tmp_path/'relay';root.mkdir();repo=CloudProjectRepository('unused',root)
    with tempfile.NamedTemporaryFile(dir=root,delete=False) as file:
        interrupted=Path(file.name);file.write(b'synthetic crash window')
    digest=sha256(interrupted.read_bytes()).hexdigest();prepared=repo._prepare_object(owner,digest,interrupted)
    os.link(interrupted,prepared[3]);target=prepared[3];inode=target.stat().st_ino
    assert target.stat().st_nlink==2
    with tempfile.NamedTemporaryFile(dir=root,delete=False) as file:
        retry=Path(file.name);file.write(b'synthetic crash window')
    repo._publish_object(repo._prepare_object(owner,digest,retry))
    assert target.stat().st_ino==inode and target.stat().st_nlink==1 and target.read_bytes()==b'synthetic crash window'
    assert not interrupted.exists() and not prepared[5].exists()
    retry.unlink()

def test_new_temporary_budget_includes_previous_attachments_without_changing_legacy(tmp_path):
    from base64 import b64encode
    from fastapi import HTTPException
    from yhcpower_platform.cloud_project import build_h5_package
    project=uuid4();content=b64encode(b'x'*(5*1024*1024)).decode('ascii')
    previous,digest,size=build_h5_package(tmp_path,project,'Synthetic cumulative files',[
        {'name':f'{index}.bin','base64':content} for index in range(15)])
    # Same bytes/different retained file names are still counted in the frozen
    # attachment manifest. The old workflow is preserved; new temporary input
    # is rejected before a new archive is created.
    before=previous.read_bytes()
    with pytest.raises(HTTPException) as result:build_h5_package(tmp_path,project,'Synthetic cumulative files',[],previous,attachment_budget=64*1024*1024)
    assert result.value.status_code==413 and previous.read_bytes()==before
    rewritten,_,_=build_h5_package(tmp_path,project,'Synthetic cumulative files',[],previous)
    assert rewritten.exists() and previous.exists()
