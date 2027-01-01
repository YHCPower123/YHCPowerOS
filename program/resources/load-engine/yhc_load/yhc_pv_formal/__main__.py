"""One bounded request, fixed allowlisted local operations, then process exit."""
import json
import re
import sys

from .contract import identity

LIMIT=16*1024*1024
OPERATIONS=('CABLE_LOSS_REFERENCE_V1','PV_FORMAL_FIRST_YEAR_V1','STORAGE_FORMAL_FIRST_YEAR_V1','WIND_FORMAL_FIRST_YEAR_V1','CHARGING_FORMAL_FIRST_YEAR_V1','DIESEL_FORMAL_FIRST_YEAR_V1','MODEL_FINANCIAL_STATEMENTS_V1','COUPLED_FORMAL_FIRST_YEAR_V1')


def invalid(*_):
    raise ValueError('FORMAL_PROTOCOL_INVALID')


def unique_object(pairs):
    value={}
    for key,item in pairs:
        if key in value:invalid()
        value[key]=item
    return value


def main():
    response=dict(protocolVersion=1,requestId=None,operation=None,ok=False)
    status=2
    try:
        if len(sys.argv)!=1:invalid()
        raw=sys.stdin.buffer.read(LIMIT+1)
        if len(raw)>LIMIT:invalid()
        value=json.loads(raw.decode('utf-8'),object_pairs_hook=unique_object,parse_constant=invalid)
        if (type(value) is not dict or set(value)!={'protocolVersion','requestId','operation','payload'}
                or type(value['protocolVersion']) is not int or value['protocolVersion']!=1
                or not identity(value['requestId']) or value['operation'] not in OPERATIONS
                or type(value['payload']) is not dict):invalid()
        operation=value['operation'];payload=value['payload']
        response.update(requestId=value['requestId'],operation=operation)
        if operation=='COUPLED_FORMAL_FIRST_YEAR_V1':
            if payload.get('requestId')!=value['requestId']:invalid()
            if __package__=='yhc_pv_formal':
                from yhc_coupled_formal.core import calculate_coupled
            else:
                from ..yhc_coupled_formal.core import calculate_coupled
            result=calculate_coupled(payload)
        elif operation=='MODEL_FINANCIAL_STATEMENTS_V1':
            if payload.get('requestId')!=value['requestId']:invalid()
            if __package__=='yhc_pv_formal':
                from yhc_finance.capability import calculate_financial_statements
            else:
                from ..yhc_finance.capability import calculate_financial_statements
            result=calculate_financial_statements(payload)
        elif operation=='PV_FORMAL_FIRST_YEAR_V1':
            if payload.get('requestId')!=value['requestId']:invalid()
            from .core import calculate_formal_pv
            result=calculate_formal_pv(payload)
        elif operation=='DIESEL_FORMAL_FIRST_YEAR_V1':
            if payload.get('requestId')!=value['requestId']:invalid()
            if __package__=='yhc_pv_formal':
                from yhc_diesel_formal.core import calculate_formal_diesel
            else:
                from ..yhc_diesel_formal.core import calculate_formal_diesel
            result=calculate_formal_diesel(payload)
        elif operation=='CHARGING_FORMAL_FIRST_YEAR_V1':
            if payload.get('requestId')!=value['requestId']:invalid()
            if __package__=='yhc_pv_formal':
                from yhc_charging_formal.core import calculate_formal_charging
            else:
                from ..yhc_charging_formal.core import calculate_formal_charging
            result=calculate_formal_charging(payload)
        elif operation=='WIND_FORMAL_FIRST_YEAR_V1':
            if payload.get('requestId')!=value['requestId']:invalid()
            if __package__=='yhc_pv_formal':
                from yhc_wind_formal.core import calculate_formal_wind
            else:
                from ..yhc_wind_formal.core import calculate_formal_wind
            result=calculate_formal_wind(payload)
        elif operation=='STORAGE_FORMAL_FIRST_YEAR_V1':
            if payload.get('requestId')!=value['requestId']:invalid()
            if __package__=='yhc_pv_formal':
                from yhc_storage_formal.core import calculate_formal_storage
            else:
                from ..yhc_storage_formal.core import calculate_formal_storage
            result=calculate_formal_storage(payload)
        else:
            if __package__=='yhc_pv_formal':
                from yhc_cable.core import calculate_cable_loss
            else:
                from ..yhc_cable.core import calculate_cable_loss
            result=calculate_cable_loss(payload)
        response.update(ok=True,result=result);status=0
    except (UnicodeDecodeError,json.JSONDecodeError):
        response['errorCode']='FORMAL_PROTOCOL_INVALID'
    except ValueError as error:
        code=str(error)
        response['errorCode']=code if re.fullmatch(r'(?:FORMAL_DIESEL|FORMAL_CHARGING|FORMAL_PROTOCOL|PV_FORMAL|PV_SOLAR|CABLE|STORAGE_FORMAL|STORAGE|WIND_FORMAL|WIND|NUMERIC|SOC|FINANCE|COUPLED)_[A-Z0-9_]+',code) else 'FORMAL_PROTOCOL_INVALID'
    except Exception:
        response['errorCode']='FORMAL_CALCULATION_FAILED'
    sys.stdout.buffer.write((json.dumps(response,ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n').encode('utf-8'))
    sys.stdout.buffer.flush()
    return status


if __name__=='__main__':
    raise SystemExit(main())
