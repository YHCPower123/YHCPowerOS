"""Closed financial input. Unknown values are never converted to zero."""
from copy import deepcopy
from fractions import Fraction as F
from functools import lru_cache
import re
if __package__ == 'yhc_finance':
    from yhc_coupled_formal.contract import context,identity,canonical,digest,SAFE
else:
    from ..yhc_coupled_formal.contract import context,identity,canonical,digest,SAFE

METHOD='MODEL_FINANCIAL_STATEMENTS_V1'
SCOPES=('WIND','PV','DIESEL','STORAGE','CHARGING','COMMON')
TAX_FIELDS='vatRatio localEducationRatio cityConstructionRatio educationRatio propertyRatio landUseRatio incomeTaxRatio'
WC_FIELDS='cashTurnoverDays receivableTurnoverDays inventoryTurnoverDays payableTurnoverDays workingCapitalDaysPerYear'

def fail(code='INPUT_INVALID'):raise ValueError('FINANCE_'+code)

def obj(v,names):
    if type(v) is not dict or set(v)!=set(names.split()):fail()
    return v

_NUMBER=re.compile(r'-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?')

@lru_cache(maxsize=32768)
def _number(v):
    if len(v)>2000 or _NUMBER.fullmatch(v) is None:fail('NUMBER_INVALID')
    return F(v)

def amount(v,*,nullable=False,signed=False,ratio=False,positive=False):
    if v is None and nullable:return None
    if type(v) is not str:fail('NUMBER_INVALID')
    n=_number(v)
    if not signed and n<0 or positive and n<=0 or ratio and n>1:fail('NUMBER_INVALID')
    return n

def count(v,limit=SAFE,nullable=False):
    if v is None and nullable:return
    if type(v) is not int or not 1<=v<=limit:fail('PERIOD_INVALID')

def working_capital(v):
    obj(v,WC_FIELDS)
    for key,n in v.items():amount(n,nullable=True,positive=key=='workingCapitalDaysPerYear')

def account(v,n):
    obj(v,'scopeCode investment asset financing taxes workingCapital years'+(' reporting' if 'reporting' in v else ''))
    if type(v['scopeCode']) is not str or v['scopeCode'] not in SCOPES:fail('SCOPE_INVALID')
    investment=obj(v['investment'],'grossCny inputVatCny')
    gross=amount(investment['grossCny'],nullable=True);vat=amount(investment['inputVatCny'],nullable=True)
    if gross is not None and vat is not None and vat>gross:fail('ASSET_INVALID')
    asset=obj(v['asset'],'depreciationYears residualRatio')
    count(asset['depreciationYears'],nullable=True);amount(asset['residualRatio'],nullable=True,ratio=True)
    fin=obj(v['financing'],'loanRatio loanYears annualInterestRate repaymentMode'+(' constructionMonths' if 'constructionMonths' in v['financing'] else ''))
    if 'constructionMonths' in fin and fin['constructionMonths'] is not None and (type(fin['constructionMonths']) is not int or not 0<=fin['constructionMonths']<=9999):fail('CONSTRUCTION_PERIOD_INVALID')
    loan=amount(fin['loanRatio'],nullable=True,ratio=True)
    count(fin['loanYears'],n,nullable=True);amount(fin['annualInterestRate'],nullable=True,ratio=True)
    if fin['repaymentMode'] not in (None,'EQUAL_PRINCIPAL','ANNUITY'):fail('LOAN_INVALID')
    if loan is not None and loan>0 and any(fin[k] is None for k in ('loanYears','annualInterestRate','repaymentMode')):fail('LOAN_INVALID')
    taxes=obj(v['taxes'],'smallEnterprise pricesTaxInclusive tiers'+(' projectTierOverride' if 'projectTierOverride' in v['taxes'] else ''))
    if 'projectTierOverride' in taxes and type(taxes['projectTierOverride']) is not bool:fail('TAX_INVALID')
    for k in ('smallEnterprise','pricesTaxInclusive'):
        if taxes[k] is not None and type(taxes[k]) is not bool:fail('TAX_INVALID')
    tiers=obj(taxes['tiers'],'LOW MIDDLE HIGH')
    for tier in tiers.values():
        obj(tier,TAX_FIELDS)
        for x in tier.values():amount(x,nullable=True,ratio=True)
    working_capital(v['workingCapital'])
    if type(v['years']) is not list or len(v['years'])!=n:fail('PERIOD_INVALID')
    for i,y in enumerate(v['years'],1):
        fields='year revenueCny operatingCostCny replacementCny replacementInputVatCny disposalCny potentialRevenueCny workingCapitalBases'
        if 'insuranceCny' in y or 'managementCny' in y:
            fields+=' insuranceCny managementCny'
            amount(y.get('insuranceCny'),nullable=True);amount(y.get('managementCny'),nullable=True)
        if 'storageSettlement' in y:
            if v['scopeCode']!='STORAGE':fail('SCOPE_INVALID')
            fields+=' storageSettlement'
            items=obj(y['storageSettlement'],'renewableChargeCny gridChargeCny dischargeBenefitCny fixedSettlementCny ownerShareCny responseCompensationCny investorNetEnergyCny ownerNetEnergyCny ownerGridChargeCny')
            for value in items.values():amount(value,nullable=True,signed=True)
        obj(y,fields)
        if type(y['year']) is not int or y['year']!=i:fail('PERIOD_INVALID')
        for key in ('revenueCny','operatingCostCny','replacementCny','replacementInputVatCny','disposalCny','potentialRevenueCny'):
            amount(y[key],nullable=True,signed=key in ('revenueCny','operatingCostCny','potentialRevenueCny'))
        replacement=amount(y['replacementCny'],nullable=True);replacement_vat=amount(y['replacementInputVatCny'],nullable=True)
        if replacement is not None and replacement_vat is not None and replacement_vat>replacement:fail('ASSET_INVALID')
        bases=obj(y['workingCapitalBases'],'cashCny receivableCny inventoryCny payableCny')
        for x in bases.values():amount(x,nullable=True)

def ledger_identity(run,ledger):
    """One normalized ledger bound to its physical run, independent of tab order."""
    accounts=sorted(ledger['accounts'],key=lambda a:SCOPES.index(a['scopeCode']))
    transactions=sorted(ledger['internalTransactions'],key=lambda t:(t['year'],t['supplier'],t['consumer'],t['transactionId']))
    return digest(dict(runIdentity=run,accounts=accounts,internalTransactions=transactions))

def prepare(raw):
    v=obj(raw,'contractVersion requestId context runIdentity evaluation ledger')
    if v['contractVersion']!='1.0.0' or not identity(v['requestId']):fail()
    context(v['context']);run=obj(v['runIdentity'],'runId inputSha256')
    if not identity(run['runId']) or type(run['inputSha256']) is not str or re.fullmatch('[a-f0-9]{64}',run['inputSha256']) is None:fail('IDENTITY_INVALID')
    evaluation=obj(v['evaluation'],'operatingYears discountRate');count(evaluation['operatingYears']);amount(evaluation['discountRate'],ratio=True)
    ledger=obj(v['ledger'],'ledgerId accounts internalTransactions')
    if type(ledger['ledgerId']) is not str or re.fullmatch('[a-f0-9]{64}',ledger['ledgerId']) is None:fail('IDENTITY_INVALID')
    if type(ledger['accounts']) is not list or not 1<=len(ledger['accounts'])<=6:fail('SCOPE_INVALID')
    codes=[]
    for a in ledger['accounts']:
        account(a,evaluation['operatingYears'])
        if a['scopeCode'] in codes:fail('SCOPE_INVALID')
        codes.append(a['scopeCode'])
    if not any(k!='COMMON' for k in codes):fail('SCOPE_INVALID')
    if type(ledger['internalTransactions']) is not list:fail('LEDGER_INVALID')
    seen=set()
    for tx in ledger['internalTransactions']:
        obj(tx,'transactionId year supplier consumer amountCny')
        if type(tx['transactionId']) is not str or not tx['transactionId'].strip() or len(tx['transactionId'])>160 or tx['transactionId'] in seen:fail('LEDGER_INVALID')
        seen.add(tx['transactionId']);count(tx['year'],evaluation['operatingYears'])
        if tx['supplier'] not in codes or tx['consumer'] not in codes or tx['supplier']==tx['consumer'] or 'COMMON' in (tx['supplier'],tx['consumer']):fail('LEDGER_INVALID')
        amount(tx['amountCny'],signed=True)
    for a in ledger['accounts']:
        if 'reporting' in a:validate_reporting(a,ledger['internalTransactions'])
    for a in ledger['accounts']:
        if 'reporting' in a:validate_months(a)
    validate_month_pairs(ledger['accounts'])
    canonical(v)
    if ledger_identity(run,ledger)!=ledger['ledgerId']:fail('IDENTITY_INVALID')
    return deepcopy(v)


def validate_result(raw,request):
    """Closed output/master and identity check; never renders arbitrary labels."""
    from .statements import MASTER,CASH_MASTER,_line_unit
    if __package__ == 'yhc_finance':
        from yhc_coupled_formal.contract import digest
    else:
        from ..yhc_coupled_formal.contract import digest
    p=prepare(request);years=p['evaluation']['operatingYears']
    def bad():fail('RESPONSE_INVALID')
    def shape(value,names):
        if type(value) is not dict or set(value)!=set(names.split()):bad()
    def scalar(value,kind):
        shape(value,'value status');status=value['status']
        allowed={'COMPLETE','MISSING','NOT_APPLICABLE'}
        if kind=='irr':allowed.update(('NO_IRR','MULTIPLE_OR_AMBIGUOUS_IRR'))
        elif kind=='payback':allowed.add('NOT_RECOVERED_WITHIN_HORIZON')
        if type(status) is not str or status not in allowed:bad()
        if status=='COMPLETE':
            try:amount(value['value'],signed=True)
            except ValueError:bad()
        elif value['value'] is not None:bad()
    shape(raw,'contractVersion methodVersion requestId context runIdentity ledgerId evaluationIdentity evaluation views eliminations warnings'+(' operatingAccounts' if any('reporting' in a for a in p['ledger']['accounts']) else '')+(' cashViews' if 'cashViews' in raw else ''))
    if 'operatingAccounts' in raw and raw['operatingAccounts']!=project_operating_accounts(p['ledger']['accounts']):bad()
    if raw['contractVersion']!='1.0.0' or raw['methodVersion']!=METHOD or raw['requestId']!=p['requestId'] or raw['context']!=p['context'] or raw['runIdentity']!=p['runIdentity'] or raw['ledgerId']!=p['ledger']['ledgerId'] or raw['evaluation']!=p['evaluation']:bad()
    expected=digest(dict(methodVersion=METHOD,runIdentity=p['runIdentity'],ledgerId=p['ledger']['ledgerId'],evaluation=p['evaluation']))
    if raw['evaluationIdentity']!=expected:bad()
    scopes=['COMBINED']+sorted((a['scopeCode'] for a in p['ledger']['accounts']),key=SCOPES.index)
    if type(raw['views']) is not list or len(raw['views'])!=len(scopes):bad()
    metric_names='projectIrr equityIrr projectPayback equityPayback projectNpv equityNpv projectDynamicPayback equityDynamicPayback'
    for scope,view in zip(scopes,raw['views']):
        shape(view,'scopeCode status tables metrics'+(' taxBand' if 'taxBand' in view else ''))
        if 'taxBand' in view and (scope=='COMBINED' or view['taxBand'] not in (None,'LOW','MIDDLE','HIGH')):bad()
        if view['scopeCode']!=scope or type(view['tables']) is not list or len(view['tables'])!=8:bad()
        missing=False;lines={}
        for (section_id,label,master),table in zip(MASTER,view['tables']):
            shape(table,'sectionId label rows')
            if table['sectionId']!=section_id or table['label']!=label or type(table['rows']) is not list or len(table['rows'])!=len(master):bad()
            for (line_id,line_label),row in zip(master,table['rows']):
                shape(row,'lineId label unit cells')
                if row['lineId']!=line_id or row['label']!=line_label or row['unit']!=_line_unit(line_id) or type(row['cells']) is not list or len(row['cells'])!=years+1:bad()
                kind='irr' if line_id in ('project_metric.standard_pirr','equity_metric.standard_eirr') else 'payback' if line_id.endswith('payback_period') else 'amount'
                for value in row['cells']:
                    scalar(value,kind);missing|=value['status']=='MISSING'
                lines[line_id]=row['cells']
        shape(view['metrics'],metric_names)
        for name,value in view['metrics'].items():
            scalar(value,'irr' if name.endswith('Irr') else 'payback' if name.endswith('Payback') else 'amount')
            missing|=value['status']=='MISSING'
        for prefix,irr in (('project','standard_pirr'),('equity','standard_eirr')):
            for line,key in ((irr,prefix+'Irr'),('static_payback_period',prefix+'Payback'),('dynamic_payback_period',prefix+'DynamicPayback')):
                if lines[prefix+'_metric.'+line][-1]!=view['metrics'][key]:bad()
        if view['status']!=('INCOMPLETE' if missing else 'COMPLETE'):bad()

    if 'cashViews' in raw:
        if type(raw['cashViews']) is not list or len(raw['cashViews'])!=len(scopes):bad()
        for scope,view in zip(scopes,raw['cashViews']):
            shape(view,'scopeCode status tables metrics')
            if view['scopeCode']!=scope or type(view['tables']) is not list or len(view['tables'])!=1:bad()
            shape(view['metrics'],metric_names);missing=False;lines={}
            for meta,table in zip(CASH_MASTER,view['tables']):
                shape(table,'sectionId label rows')
                if table['sectionId']!=meta['sectionId'] or table['label']!=meta['label'] or type(table['rows']) is not list or len(table['rows'])!=len(meta['rows']):bad()
                for expected,row in zip(meta['rows'],table['rows']):
                    shape(row,'lineId label unit cells')
                    if any(row[k]!=expected[k] for k in ('lineId','label','unit')) or type(row['cells']) is not list or len(row['cells'])!=years+1:bad()
                    kind='irr' if row['lineId'].endswith('_irr') else 'payback' if row['lineId'].endswith('_payback') else 'amount'
                    for c in row['cells']:scalar(c,kind);missing|=c['status']=='MISSING'
                    lines[row['lineId']]=row['cells']
            for name,c in view['metrics'].items():scalar(c,'irr' if name.endswith('Irr') else 'payback' if name.endswith('Payback') else 'amount');missing|=c['status']=='MISSING'
            for line,key in [('project_irr','projectIrr'),('equity_irr','equityIrr'),('project_npv','projectNpv'),('project_payback','projectPayback'),('equity_payback','equityPayback')]:
                if lines['cash.'+line][-1]!=view['metrics'][key]:bad()
            for prefix in ('project','equity'):
                if view['metrics'][prefix+'DynamicPayback']!=view['metrics'][prefix+'Payback'] or view['metrics'][prefix+'Npv']!=lines['cash.'+prefix+'_cumulative'][-1]:bad()
            if view['status']!=('INCOMPLETE' if missing else 'COMPLETE'):bad()

    expected_tx=sorted(p['ledger']['internalTransactions'],key=lambda t:(t['year'],t['supplier'],t['consumer'],t['transactionId']))
    if raw['eliminations']!=expected_tx or type(raw['warnings']) is not list or any(type(s) is not str or s not in ('CASH_DEFICIT_NO_AUTOMATIC_FINANCING',) for s in raw['warnings']) or len(set(raw['warnings']))!=len(raw['warnings']):bad()
    return raw


UNITS={'kWh','kW','Wp','W','Wh','m²','L','吨','年'}
CODES={'fixed', 'demandBenefit', 'frequency', 'chargingService', 'marketExport', 'storageOwnerShare', 'operation', 'internalPurchase_WIND', 'avoidedCost', 'internalSupply_CHARGING', 'internalSupply', 'outageAvoidance', 'dieselSale', 'internalSupply_STORAGE', 'gridPurchase', 'internalPurchase_DIESEL', 'replacement', 'internalPurchase_STORAGE', 'capacity', 'lease', 'actualSupplyContract', 'peak', 'internalPurchase', 'mechanismExport', 'insurance', 'storageGridSale', 'internalPurchase_PV', 'storageFixedSettlement', 'leasedCapacity', 'disposal', 'thirdParty', 'chargingElectricity', 'commonOperation', 'management', 'mechanismAdjustment', 'rent', 'carbon', 'demandResponse', 'fuel'}

def near(a,b):
 if a is None or b is None:return a is None and b is None
 return abs(a-b)<=max(F(1),abs(a),abs(b))*F(1,10**65)

def validate_reporting(account,transactions):
 r=obj(account['reporting'],'capacityBaseUnits years'+(' firstYearMonths' if 'firstYearMonths' in account['reporting'] else '')+(' financing' if 'financing' in account['reporting'] else ''));amount(r['capacityBaseUnits'])
 if type(r['years']) is not list or len(r['years'])!=len(account['years']):fail('REPORT_INVALID')
 for y,d in zip(account['years'],r['years']):
  obj(d,'year avoidedCostCny lines'+(' ownerBenefit' if 'ownerBenefit' in d else ''))
  if 'ownerBenefit' in d:
   o=obj(d['ownerBenefit'],'cooperationMode settlementValue amountCny')
   if o['cooperationMode'] not in ('FIXED_PRICE','EMC','SELF_INVESTMENT','RENEWABLE_PAIRING'):fail('REPORT_INVALID')
   v=amount(o['settlementValue'],nullable=True);amount(o['amountCny'],nullable=True,signed=True)
   if o['cooperationMode']=='EMC' and v is not None and v>1:fail('REPORT_INVALID')
   if 'storageSettlement' in y and not near(amount(o['amountCny'],nullable=True,signed=True),amount(y['storageSettlement']['ownerNetEnergyCny'],nullable=True,signed=True)):fail('REPORT_INVALID')
  if type(d['year']) is not int or d['year']!=y['year'] or type(d['lines']) is not list or len(d['lines'])>100:fail('REPORT_INVALID')
  avoided=amount(d['avoidedCostCny'],nullable=True,signed=True);seen=set();sums={'INCOME':F(0),'EXPENSE':F(0),'POTENTIAL':F(0)}
  for line in d['lines']:
   obj(line,'code kind quantity quantityUnit amountCny internalTransactionId')
   if line['code'] not in CODES or line['kind'] not in sums or line['quantityUnit'] not in UNITS:fail('REPORT_INVALID')
   amount(line['quantity'],nullable=True);v=amount(line['amountCny'],nullable=True,signed=True)
   key=(line['kind'],line['code'],line['internalTransactionId'])
   if key in seen:fail('REPORT_INVALID')
   seen.add(key);sums[line['kind']]=None if v is None or sums[line['kind']] is None else sums[line['kind']]+v
   txid=line['internalTransactionId']
   if txid is not None:
    tx=next((t for t in transactions if t['transactionId']==txid and t['year']==y['year']),None)
    side='supplier' if line['kind']=='INCOME' else 'consumer'
    if not tx or tx[side]!=account['scopeCode'] or not line['code'].startswith('internalSupply' if side=='supplier' else 'internalPurchase') or not near(v,amount(tx['amountCny'],signed=True)):fail('REPORT_INVALID')
  revenue=amount(y['revenueCny'],nullable=True,signed=True);cost=amount(y['operatingCostCny'],nullable=True,signed=True)
  disposal=amount(y['disposalCny'],nullable=True);replacement=amount(y['replacementCny'],nullable=True)
  inc=None if revenue is None or avoided is None else revenue+avoided
  exp=None if any(v is None for v in (cost,avoided,disposal,replacement)) else cost+avoided+disposal+replacement
  if not near(sums['INCOME'],inc) or not near(sums['EXPENSE'],exp) or not near(sums['POTENTIAL'],amount(y['potentialRevenueCny'],nullable=True,signed=True)):fail('REPORT_RECONCILIATION_INVALID')

def project_operating_accounts(accounts):return [dict(scopeCode=a['scopeCode'],**deepcopy(a['reporting'])) for a in accounts if 'reporting' in a]

# Only actual operating energy/cash varies by month. Annual fees/services stay
# annual; monthly display does not redistribute or recalculate them.
MONTHLY_CODES=set('actualSupplyContract avoidedCost carbon chargingElectricity chargingService dieselSale fuel gridPurchase mechanismExport marketExport mechanismAdjustment storageFixedSettlement storageGridSale storageOwnerShare thirdParty internalSupply_CHARGING internalSupply_STORAGE internalPurchase_PV internalPurchase_WIND internalPurchase_STORAGE internalPurchase_DIESEL'.split())
def validate_months(a):
 r=a['reporting']
 if 'financing' in r:
  f=obj(r['financing'],'loanRatio loanYears annualInterestRate')
  if f!={k:a['financing'][k] for k in f}:fail('REPORT_INVALID')
 if 'firstYearMonths' not in r:return
 ms=r['firstYearMonths'];annual=r['years'][0]
 if type(ms) is not list or len(ms)!=12:fail('REPORT_INVALID')
 seen=set();keys=lambda l:(l['kind'],l['code'],l['internalTransactionId'])
 base={keys(l):l for l in annual['lines']};groups={};owners=[]
 for m in ms:
  obj(m,'month lines'+(' ownerBenefit' if 'ownerBenefit' in m else ''))
  stamp=m['month']
  if type(stamp) is not str or not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])',stamp) or stamp[-2:] in seen:fail('REPORT_INVALID')
  seen.add(stamp[-2:])
  if type(m['lines']) is not list or len(m['lines'])>100:fail('REPORT_INVALID')
  duplicate=set()
  for l in m['lines']:
   obj(l,'code kind quantity quantityUnit amountCny internalTransactionId');key=keys(l)
   if l['code'] not in MONTHLY_CODES or key in duplicate or key not in base or l['quantityUnit']!=base[key]['quantityUnit']:fail('REPORT_INVALID')
   duplicate.add(key);amount(l['quantity'],nullable=True);amount(l['amountCny'],nullable=True,signed=True);groups.setdefault(key,[]).append(l)
  o=m.get('ownerBenefit');expected=annual.get('ownerBenefit')
  if expected is not None:
   if o is None:fail('REPORT_INVALID')
   obj(o,'cooperationMode settlementValue amountCny')
   if any(o[k]!=expected[k] for k in ('cooperationMode','settlementValue')):fail('REPORT_INVALID')
   owners.append(amount(o['amountCny'],nullable=True,signed=True))
  elif o is not None:fail('REPORT_INVALID')
 def total(ls,key):
  vs=[amount(l[key],nullable=True,signed=key=='amountCny') for l in ls]
  return None if None in vs else sum(vs,F(0))
 for key,line in base.items():
  if line['code'] not in MONTHLY_CODES or line['quantityUnit']=='年' and line['code']=='actualSupplyContract':continue
  ls=groups.get(key,[])
  if not near(total(ls,'amountCny'),amount(line['amountCny'],nullable=True,signed=True)):fail('REPORT_MONTH_RECONCILIATION_INVALID')
  if line['quantityUnit']!='年' and not near(total(ls,'quantity'),amount(line['quantity'],nullable=True)):fail('REPORT_MONTH_RECONCILIATION_INVALID')
 if owners and not near(None if None in owners else sum(owners,F(0)),amount(annual['ownerBenefit']['amountCny'],nullable=True,signed=True)):fail('REPORT_MONTH_RECONCILIATION_INVALID')

def validate_month_pairs(accounts):
 pairs={}
 for a in accounts:
  for m in a.get('reporting',{}).get('firstYearMonths',[]):
   for l in m['lines']:
    if l['internalTransactionId'] is not None:pairs.setdefault((m['month'],l['internalTransactionId']),[]).append(l)
 for ls in pairs.values():
  if len(ls)!=2 or {l['kind'] for l in ls}!={'INCOME','EXPENSE'} or not near(amount(ls[0]['amountCny'],nullable=True,signed=True),amount(ls[1]['amountCny'],nullable=True,signed=True)) or not near(amount(ls[0]['quantity'],nullable=True),amount(ls[1]['quantity'],nullable=True)):fail('REPORT_MONTH_PAIR_INVALID')
