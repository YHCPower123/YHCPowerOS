import copy,hashlib,json
from datetime import datetime,timedelta
import pytest
from yhcpower_platform.weather_resource.irradiance_correction import seal_metadata
from yhcpower_platform.weather_resource.government_seat_tilt import prepare_government_seat_tilt
from yhcpower_platform.weather_resource.importer import PARAMS

def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
def fixture(monkeypatch):
 parent=seal_metadata({'countryCode':'CN','regionObjectId':'city','level':'CITY','displayName':'合成市','year':2024,'artifactSha256':'b'*64,'coordinates':None,'aggregationRule':'UNCHANGED','proofHashes':['c'*64]})
 record={'recordId':'synthetic-approved-seat','methodVersion':'VERIFIED_GOVERNMENT_SEAT_COORDINATES_V1','countryCode':'CN','regionObjectId':'city','regionLevel':'CITY','regionName':'合成市','seatName':'合成驻地街道','coordinates':[23.02486,113.74373],'coordinateSystem':'WGS84','pointScope':'STREET_REPRESENTATIVE_POINT','sources':[{'purpose':'government-seat','url':'https://example.invalid/approved-synthetic'}]}
 registry=canonical({'schemaVersion':1,'methodVersion':record['methodVersion'],'records':[record]})
 times=[(datetime(2023,12,31)+timedelta(hours=i)).strftime('%Y%m%d%H') for i in range(8808)]
 raw=canonical({'geometry':{'type':'Point','coordinates':[113.744,23.025,30]},'header':{'time_standard':'UTC','start':'20231231','end':'20241231','fill_value':-999},'parameters':{p:{'units':u} for p,u in zip(PARAMS.values(),['Wh/m^2','Wh/m^2','Wh/m^2','C','m/s','%','kPa'])},'properties':{'parameter':{p:{h:0 for h in times} for p in PARAMS.values()}}})
 receipt={'request':'https://power.larc.nasa.gov/api/temporal/hourly/point?parameters='+','.join(PARAMS.values())+'&community=RE&longitude=113.74373&latitude=23.02486&start=20231231&end=20241231&format=JSON&time-standard=UTC','responseSha256':hashlib.sha256(raw).hexdigest()}
 calls=[]
 def calculate(annual,*,coordinates,artifact_sha256):
  calls.append((annual,coordinates,artifact_sha256))
  return {'status':'AVAILABLE','tiltDeg':'19.25','referenceYear':2024,'methodVersion':'SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1','azimuthDeg':'180','albedo':'0.2','sourceArtifactSha256':artifact_sha256,'solarSourceSha256':'d'*64}
 monkeypatch.setattr('yhcpower_platform.weather_resource.government_seat_tilt.reference_tilt',calculate)
 return parent,registry,raw,receipt,calls

def prepare(data,**changes):
 parent,registry,raw,receipt,_=data
 args=dict(parent=parent,expected_parent_version=parent['resourceVersion'],registry_body=registry,expected_registry_sha256=hashlib.sha256(registry).hexdigest(),raw_response=raw,receipt=receipt)
 args.update(changes);return prepare_government_seat_tilt(**args)

def test_binds_real_source_recomputes_and_preserves_city_sequence(monkeypatch):
 data=fixture(monkeypatch);parent=copy.deepcopy(data[0]);result=prepare(data)
 assert data[0]==parent
 assert result.metadata['artifactSha256']==parent['artifactSha256']
 assert result.metadata['coordinates'] is None
 assert result.metadata['aggregationRule']==parent['aggregationRule']
 assert result.metadata['proofHashes']==parent['proofHashes']
 assert result.metadata['pvReferenceTilt']['tiltDeg']=='19.25'
 assert result.metadata['pvReferenceTiltSource']['seatName']=='合成驻地街道'
 assert result.metadata['resourceVersion']!=parent['resourceVersion']
 annual,coordinates,digest=data[-1][0]
 assert len(annual.hours)==8784 and annual.hours[0]==datetime(2024,1,1)
 assert coordinates==[23.02486,113.74373]
 assert digest in result.files
 assert hashlib.sha256(result.files[digest]).hexdigest()==digest
 assert data[3]['responseSha256'] in result.files

def test_refuses_existing_parent_value_or_stale_version(monkeypatch):
 data=fixture(monkeypatch)
 with pytest.raises(ValueError):prepare(data,expected_parent_version='stale')
 parent=seal_metadata({**data[0],'pvReferenceTilt':{'status':'AVAILABLE','tiltDeg':'0.00'}})
 with pytest.raises(ValueError):prepare(data,parent=parent,expected_parent_version=parent['resourceVersion'])
 assert data[-1]==[]

@pytest.mark.parametrize('change',['registry','hash','coordinates','missing','units','missing_geometry','wrong_response_point'])
def test_refuses_unbound_tampered_or_incomplete_source(monkeypatch,change):
 data=list(fixture(monkeypatch))
 if change=='registry':data[1]=data[1].replace(b'city',b'other-city')
 elif change=='hash':data[3]={**data[3],'responseSha256':'0'*64}
 elif change=='coordinates':data[3]={**data[3],'request':data[3]['request'].replace('23.02486','24.02486')}
 else:
  payload=json.loads(data[2]);key=next(iter(payload['properties']['parameter']['T2M']))
  if change=='missing':payload['properties']['parameter']['T2M'].pop('2023123116')
  elif change=='units':payload['parameters']['PS']['units']='Pa'
  elif change=='missing_geometry':payload.pop('geometry')
  else:payload['geometry']['coordinates']=[114.744,24.025,30]
  data[2]=canonical(payload);data[3]={**data[3],'responseSha256':hashlib.sha256(data[2]).hexdigest()}
 with pytest.raises(ValueError):prepare(data)
 assert data[-1]==[]
