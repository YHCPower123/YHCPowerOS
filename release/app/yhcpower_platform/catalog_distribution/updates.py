"""Internal heads/delta for existing immutable catalog chunks, not a new catalog authority."""
import json
import re

from pydantic import BaseModel,ConfigDict,Field
from typing import Annotated

from .artifacts import ArtifactError,_json_bytes,_sha,_validate_content_scope


Digest=Annotated[str,Field(pattern='^[0-9a-f]{64}$')]


class CheckRequest(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True)
    installedHeads: dict[str,Digest]=Field(max_length=1000)


class ChunkInventory(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True)
    records: dict[str,Digest]
    fields: dict[str,Digest]


class DeltaRequest(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True)
    targetPackageId: Digest
    inventory: dict[str,ChunkInventory]=Field(max_length=1000)


def prepare_update_heads(manifest,prepared,serialize):
    targets=[]
    for chunk_id,content,entry in prepared:
        # Producer work only. Consumer checks never rehash/read national bodies.
        actual=json.loads(serialize(content))
        digest=_sha(_json_bytes({key:value for key,value in actual.items() if key!='formalRevision'}))
        targets.append({'key':chunk_id,'catalogType':entry['catalogType'],'contentDigest':digest,
            'currentVersion':manifest['formalRevision'],'chunkSha256':entry['sha256']})
    return {'manifest':manifest,'targets':targets}


class CatalogUpdateService:
    def __init__(self,store): self.store=store

    async def check(self,revision_provider,settings_service,installed):
        revision=await revision_provider()
        result=self.heads(revision,installed)
        settings=await settings_service.get()
        if await revision_provider()!=revision or self._head(revision)['manifest']['packageId']!=result['packageId']:
            raise ArtifactError('UPDATE_TARGET_CHANGED')
        return {**result,'settings':settings}

    async def fetch_delta(self,revision_provider,target_package,inventory):
        revision=await revision_provider()
        result=self.delta(revision,target_package,inventory)
        if await revision_provider()!=revision:
            raise ArtifactError('UPDATE_TARGET_CHANGED')
        return result

    def _head(self,revision):
        pointer=self.store.root/'current.json'
        if not pointer.exists(): raise ArtifactError('UPDATE_HEADS_NOT_READY')
        package=json.loads(pointer.read_text(encoding='utf-8'))['packageId']
        if not isinstance(package,str) or not re.fullmatch('[0-9a-f]{64}',package): raise ArtifactError('INVALID_PACKAGE_ID')
        path=self.store.root/package/'update-heads.json'
        if not path.exists(): raise ArtifactError('UPDATE_HEADS_NOT_READY')
        head=json.loads(path.read_text(encoding='utf-8'))
        manifest=head['manifest']
        if manifest['packageId']!=package or manifest['formalRevision']!=revision:
            raise ArtifactError('UPDATE_TARGET_CHANGED')
        if manifest.get('projection','legacy')!=self.store.projection:raise ArtifactError('PROJECTION_MISMATCH')
        if 'contentScope' in manifest:
            _validate_content_scope(manifest['contentScope'])
            if self.store.root.name!=_sha(_json_bytes(manifest['contentScope'])):raise ArtifactError('CONTENT_SCOPE_MISMATCH')
        identity={**self.store._projection_identity(),'contractVersion':manifest['contractVersion'],
            'formalRevision':manifest['formalRevision'],'scopeType':manifest['scopeType'],
            'coverage':manifest['coverage'],'chunks':manifest['chunks'],
            **({'contentScope':manifest['contentScope']} if 'contentScope' in manifest else {})}
        if _sha(_json_bytes(identity))!=package:raise ArtifactError('MANIFEST_ID_MISMATCH')
        targets=head['targets']
        entries={row['chunkId']:row for row in manifest['chunks']}
        if len(targets)!=len(entries) or len({row['key'] for row in targets})!=len(entries):raise ArtifactError('UPDATE_HEADS_INVALID')
        for row in targets:
            entry=entries.get(row['key'])
            if entry is None or row['catalogType']!=entry['catalogType'] or row['chunkSha256']!=entry['sha256'] or row['currentVersion']!=revision or not re.fullmatch('[0-9a-f]{64}',row['contentDigest']):raise ArtifactError('UPDATE_HEADS_INVALID')
        return head

    def heads(self,revision,installed=None):
        head=self._head(revision);installed=installed or {}
        if not isinstance(installed,dict) or len(installed)>1000 or any(not isinstance(v,str) or not re.fullmatch('[0-9a-f]{64}',v) for v in installed.values()):raise ArtifactError('UPDATE_INVENTORY_INVALID')
        return {'packageId':head['manifest']['packageId'],'formalRevision':revision,
            'targets':[{**row,'changed':installed.get(row['key'])!=row['contentDigest'],'availability':'AVAILABLE'} for row in head['targets']]}

    def delta(self,revision,target_package,inventory):
        head=self._head(revision);manifest=head['manifest']
        if manifest['packageId']!=target_package:raise ArtifactError('UPDATE_TARGET_CHANGED')
        if not isinstance(inventory,dict) or set(inventory)-{row['chunkId'] for row in manifest['chunks']}:raise ArtifactError('UPDATE_INVENTORY_INVALID')
        parts=[]
        for entry in manifest['chunks']:
            chunk_id=entry['chunkId'];known=inventory.get(chunk_id,{'records':{},'fields':{}})
            if not isinstance(known,dict) or set(known)!={'records','fields'} or any(not isinstance(value,dict) or any(not isinstance(k,str) or not isinstance(v,str) or not re.fullmatch('[0-9a-f]{64}',v) for k,v in value.items()) for value in known.values()):raise ArtifactError('UPDATE_INVENTORY_INVALID')
            raw=(self.store.root/target_package/chunk_id).read_bytes()
            if len(raw)!=entry['byteLength'] or _sha(raw)!=entry['sha256']:raise ArtifactError('CHECKSUM_MISMATCH')
            content=json.loads(raw);order=[row['release']['releaseId'] for row in content['records']]
            if len(set(order))!=len(order):raise ArtifactError('UPDATE_RECORD_IDENTITY_INVALID')
            changed=[row for row in content['records'] if known['records'].get(row['release']['releaseId'])!=_sha(_json_bytes(row))]
            fields={key:({'reuse':_sha(_json_bytes(value))} if known['fields'].get(key)==_sha(_json_bytes(value)) else {'value':value}) for key,value in content.items() if key!='records'}
            parts.append({'chunkId':chunk_id,'recordOrder':order,'records':changed,
                'removedReleaseIds':sorted(set(known['records'])-set(order)),'fields':fields})
        # Never mix two producer targets when the pointer changes during the response.
        if self._head(revision)['manifest']['packageId']!=target_package:raise ArtifactError('UPDATE_TARGET_CHANGED')
        return {'manifest':manifest,'chunks':parts,'targets':head['targets']}
