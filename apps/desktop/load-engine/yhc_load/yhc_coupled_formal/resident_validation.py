"""Closed compiled boundary; contains no platform values or alternate sources."""
from . import contract
from .contract import deepcopy

NUMERIC_POLICY=dict(policy='COUPLED_RESIDENT_FINITE_SPIKE_V4',guardPlaces=12,implementationVersion='V10_SELECTED_20261025')
METHOD='COUPLED_COMPILED_FINITE_V1'
FULL_FIELDS=set('contractVersion methodVersion requestId context runId inputSha256 period timestamps hourly sourceFlows models projection missingIndexes warnings numericPolicy numericRemainders'.split())

class _GenericPreparedGeneration:
    """One-use internal value; JSON callers cannot assert preparation ownership."""
    def __init__(self,raw,prepared):self._raw=raw;self._prepared=prepared
    def take(self,raw):
        if self._raw is not raw or self._prepared is None:raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        value=self._prepared;self._raw=None;self._prepared=None;return value

def validate_policy(value):
    if type(value)is not dict or set(value)!=set(NUMERIC_POLICY) or any(type(value[k])is not type(v) or value[k]!=v for k,v in NUMERIC_POLICY.items()):raise ValueError('COUPLED_RESIDENT_POLICY_INVALID')
    return deepcopy(value)

def legacy_request(raw):
    if type(raw)is not dict or raw.get('contractVersion')not in ('1.1.0','1.2.0','1.3.0','1.4.0','1.5.0'):raise ValueError('COUPLED_RESIDENT_CONTRACT_INVALID')
    validate_policy(raw.get('numericPolicy'));value=deepcopy(raw)
    if raw['contractVersion'] in ('1.2.0','1.3.0','1.4.0','1.5.0'):
        basis=contract.obj(value.get('statisticalBasis'),'methodVersion classification'+(' storageFirstReplacementYear' if 'storageFirstReplacementYear' in value.get('statisticalBasis',{}) else ''))
        if basis['methodVersion']!=contract.ANNUAL_STATISTICAL_METHOD:raise ValueError('COUPLED_STATISTICAL_METHOD_INVALID')
        return value  # Keep the new method/classification in the original hash.
    value.pop('numericPolicy');value['contractVersion']='1.0.0';return value

class _OwnedResidentInput:
    """Detached private source; never accepted from JSON or a caller flag."""
    __slots__=('raw','policy','_prepared_pv')
    def __init__(self,raw):
        self.policy=validate_policy(raw.get('numericPolicy'));self.raw=legacy_request(raw);self._prepared_pv=None

    @classmethod
    def _for_generic(cls,raw,*,transferred=False):
        # Generic input retains its current billing/statistical contract. The
        # same complete contract.prepare follows, with one detached source.
        # The JSON reader hands its own frame over instead of a second copy.
        value=cls.__new__(cls);value.policy=validate_policy(raw.get('numericPolicy'))
        value.raw=raw if transferred else deepcopy(raw);value._prepared_pv=None;return value

    @classmethod
    def _for_baseline(cls,raw,parent):
        if type(parent)is not cls:raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        value=cls.__new__(cls);value.policy=parent.policy;value.raw=raw;value._prepared_pv=None;return value

    @classmethod
    def _take_payload(cls,payload):
        # Only the private JSON-reader frame is transferred. A JSON trust flag
        # is never a substitute for this Python object or the following checks.
        if type(payload)is not dict or set(payload)not in ({'raw','adoptionSha256'},{'raw','adoptionSha256','savedFirstPv'}):raise ValueError('COUPLED_RESIDENT_PREPARE_INVALID')
        raw=payload['raw']
        if type(raw)is not dict or raw.get('contractVersion')not in ('1.1.0','1.2.0','1.3.0','1.4.0','1.5.0'):raise ValueError('COUPLED_RESIDENT_CONTRACT_INVALID')
        policy=validate_policy(raw.get('numericPolicy'))
        if raw['contractVersion'] in ('1.2.0','1.3.0','1.4.0','1.5.0'):
            basis=contract.obj(raw.get('statisticalBasis'),'methodVersion classification'+(' storageFirstReplacementYear' if 'storageFirstReplacementYear' in raw.get('statisticalBasis',{}) else ''))
            if basis['methodVersion']!=contract.ANNUAL_STATISTICAL_METHOD:raise ValueError('COUPLED_STATISTICAL_METHOD_INVALID')
        else:raw.pop('numericPolicy');raw['contractVersion']='1.0.0'
        value=cls.__new__(cls);value.raw=payload.pop('raw');value.policy=policy;value._prepared_pv=None;return value


    def _claim_pv_prepared(self,source):
        # This is consumed once after the original complete request validation.
        # No caller flag or cross-owner object can supply a prepared capability.
        value=self._prepared_pv;self._prepared_pv=None
        return value[1] if value is not None and value[0] is source else None


def execution_identity(original_sha,policy):
    if type(original_sha)is not str or len(original_sha)!=64 or any(c not in '0123456789abcdef' for c in original_sha):raise ValueError('COUPLED_RESIDENT_IDENTITY_INVALID')
    return contract.coupled_identity_digest(dict(sourceInputSha256=original_sha,numericPolicy=validate_policy(policy)))

def validate_delta(value,model='PV'):
    if type(value)is not dict or 'installedCapacityKw' not in value or set(value)-{'installedCapacityKw','operatingYears','annualParameters'}:raise ValueError('COUPLED_RESIDENT_DELTA_INVALID')
    contract.resident_capacity(model,value['installedCapacityKw'])
    if 'operatingYears'in value and(type(value['operatingYears'])is not int or not 1<=value['operatingYears']<=100):raise ValueError('COUPLED_RESIDENT_DELTA_INVALID')
    if 'annualParameters'in value:
        a=contract.obj(value['annualParameters'],'pvAnnualDegradationRatio storageLifecycle')
        if a['pvAnnualDegradationRatio']is not None and contract.decimal(a['pvAnnualDegradationRatio'],places=12)>=1:raise ValueError('COUPLED_RESIDENT_ANNUAL_INVALID')
        life=contract.obj(a['storageLifecycle'],'cycleLife cyclesPerPercent replacementMode sohThreshold'+(' firstReplacementYear' if 'firstReplacementYear' in a['storageLifecycle'] else ''))
        if 'firstReplacementYear' in life and (type(life['firstReplacementYear'])is not int or not 2<=life['firstReplacementYear']<=100):raise ValueError('COUPLED_RESIDENT_ANNUAL_INVALID')
        for key in ('cycleLife','cyclesPerPercent','sohThreshold'):
            if contract.decimal(life[key],places=12)<=0:raise ValueError('COUPLED_RESIDENT_ANNUAL_INVALID')
        if contract.decimal(life['sohThreshold'],places=12)>1 or life['replacementMode']not in ('SOH_THRESHOLD','CUMULATIVE_EFC'):raise ValueError('COUPLED_RESIDENT_ANNUAL_INVALID')
    return dict(value)

def validate_full_shape(value):
    statistical=type(value)is dict and value.get('contractVersion') in ('1.2.0','1.3.0','1.4.0','1.5.0')
    if type(value)is not dict or set(value)!=FULL_FIELDS or value.get('contractVersion')!=(value['contractVersion'] if statistical else '1.1.0') or value.get('methodVersion')!=(contract.STATISTICAL_METHOD if statistical else METHOD):raise ValueError('COUPLED_RESIDENT_FULL_REQUIRED')
    if statistical and(type(value.get('projection'))is not dict or value['projection'].get('methodVersion')!=contract.ANNUAL_STATISTICAL_METHOD or value.get('numericRemainders')!=[]):raise ValueError('COUPLED_RESIDENT_FULL_REQUIRED')
    validate_policy(value['numericPolicy'])
    if type(value['numericRemainders'])is not list:raise ValueError('COUPLED_RESIDENT_FULL_REQUIRED')
    if type(value['timestamps'])is not list or len(value['timestamps'])!=8760 or type(value['sourceFlows'])is not list or type(value['models'])is not list or type(value['projection'])is not dict:raise ValueError('COUPLED_RESIDENT_FULL_REQUIRED')
    return value


class _QualifiedNativeResponse:
    """One pinned-native check, bound to the exact same-generation public DTO.

    This is internal transport evidence, not a public permission to omit checks.
    The native producer evaluates the complete original response contract.
    """
    def __init__(self,frame,prepared):
        receipt=frame.get('responseValidation')
        if type(receipt)is not dict or receipt.keys()!={'methodVersion','inputSha256','sha256'} or receipt['methodVersion']!='COUPLED_COMPLETE_RESPONSE_CHECK_V1' or receipt['inputSha256']!=prepared['inputSha256'] or type(receipt['sha256'])is not str or len(receipt['sha256'])!=64:
            raise ValueError('COUPLED_RESPONSE_INVALID')
        self._result=frame['result'];self._sha=receipt['sha256'];self._input=prepared['inputSha256'];self._used=False;self._byte_owned=False;self._frame=frame
    def consume(self,raw,prepared):
        from hashlib import sha256
        if self._used or raw is not self._result or prepared['inputSha256']!=self._input:
            raise ValueError('COUPLED_RESPONSE_INVALID')
        self._used=True
        if self._byte_owned:
            # Only the private decoder creates this ownership proof. The same
            # decoded object moves directly into the workflow; no caller tree
            # or serialized trust flag enters this path.
            self._frame=None
            return
        actual=sha256(contract.canonical(raw).encode('utf8')).hexdigest()
        if actual!=self._sha:raise ValueError('COUPLED_RESPONSE_INVALID')


def _decode_native_full_reply(body):
    """Decode once and verify the exact result bytes emitted by the pinned DLL.

    Its fixed envelope is checked in full. The public result is its last value;
    we hash that original byte span rather than serialize the decoded tree again.
    This factory owns parsing; it never accepts a caller-provided decoded tree.
    """
    import json
    from hashlib import sha256
    reply=json.loads(body)
    if type(reply)is not dict:raise ValueError('COUPLED_RESPONSE_INVALID')
    if reply.get('ok')is not True:return reply,None
    if reply.keys()!={'ok','value'}:raise ValueError('COUPLED_RESPONSE_INVALID')
    frame=reply['value']
    if type(frame)is not dict or frame.keys()!={'identity','result','responseValidation'}:raise ValueError('COUPLED_RESPONSE_INVALID')
    descriptor=frame['responseValidation']
    if type(descriptor)is not dict or descriptor.keys()!={'methodVersion','inputSha256','sha256'} or descriptor['methodVersion']!='COUPLED_COMPLETE_RESPONSE_CHECK_V1' or any(type(descriptor[k])is not str or len(descriptor[k])!=64 for k in ('inputSha256','sha256')):raise ValueError('COUPLED_RESPONSE_INVALID')
    header=contract.canonical(dict(identity=frame['identity'],responseValidation=descriptor))
    prefix=('{"ok":true,"value":'+header[:-1]+',"result":').encode('utf8')
    if not body.startswith(prefix) or not body.endswith(b'}}') or sha256(memoryview(body)[len(prefix):-2]).hexdigest()!=descriptor['sha256']:raise ValueError('COUPLED_RESPONSE_INVALID')
    proof=_QualifiedNativeResponse.__new__(_QualifiedNativeResponse)
    proof._result=frame['result'];proof._sha=descriptor['sha256'];proof._input=descriptor['inputSha256'];proof._used=False;proof._byte_owned=True;proof._frame=frame
    return reply,proof
