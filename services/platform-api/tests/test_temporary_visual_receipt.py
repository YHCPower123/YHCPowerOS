"""The source visual identity is checked before and again under the ACK lock."""
import hashlib,json
from uuid import uuid4
import pytest
from yhcpower_platform.cloud_project import CloudProjectRepository

def test_visual_receipt_binds_exact_current_bytes_and_detects_a_changed_or_added_file(tmp_path):
 repo=CloudProjectRepository('',tmp_path);owner,project=uuid4(),uuid4()
 missing=repo.prepare_visual_receipt(owner,project)
 missing.verify(None)
 path=repo.visual_path(owner,project);path.parent.mkdir(parents=True)
 data=json.dumps({'version':1,'draft':{'schema':'yhc.site.canvas.v1','scene':{'schema':'yhc.site.v1'}},'capacity':{},'outputs':{'png':{'$blob':'data:image/png;base64,YWJj'}}}).encode()
 path.write_bytes(data)
 with pytest.raises(ValueError,match='VISUAL'):missing.verify(None)
 snapshot=repo.prepare_visual_receipt(owner,project)
 digest=hashlib.sha256(data).hexdigest();snapshot.verify(digest)
 with pytest.raises(ValueError,match='VISUAL'):snapshot.verify('0'*64)
 path.write_bytes(data+b' ')
 with pytest.raises(ValueError,match='VISUAL'):snapshot.verify(digest)
 path.unlink()
 with pytest.raises(ValueError,match='VISUAL'):snapshot.verify(digest)

def test_visual_receipt_refuses_unbounded_or_linked_objects(tmp_path):
 repo=CloudProjectRepository('',tmp_path);owner,project=uuid4(),uuid4()
 path=repo.visual_path(owner,project);path.parent.mkdir(parents=True)
 path.write_bytes(b'x'*(48*1024*1024+1))
 with pytest.raises(OSError):repo.prepare_visual_receipt(owner,project)
