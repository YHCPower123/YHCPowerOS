"""One exact financial evaluation of an explicitly normalized economic ledger.

No I/O, policy defaults, legal-entity inference, growth or cash balancing entry.
The existing model settlement and physical engines are deliberately untouched.
"""
from copy import deepcopy
from fractions import Fraction as F
from .contract import prepare,validate_result,SCOPES,TAX_FIELDS
from .statements import nullable as n,add,subtract as sub,loan_schedule,working_capital_schedule,initial_asset_schedule,MASTER,project_master
from .metrics import cashflow_metrics
if __package__ == 'yhc_finance':
    from yhc_coupled_formal.contract import digest
else:
    from ..yhc_coupled_formal.contract import digest

ZERO=F(0)
NA=dict(value=None,status='NOT_APPLICABLE')


def mul(a,b):
    if a==0 or b==0:return ZERO
    return None if a is None or b is None else a*b


def positive(value):return None if value is None else max(value,ZERO)


def credit(available,output):
    if available==0 or output==0:return ZERO
    return None if available is None or output is None else min(available,output)


def output_vat(gross,rate):
    if gross==0 or rate==0:return ZERO
    # A negative annual net tax base needs an explicit credit/refund policy;
    # never turn it into an unapproved refund or pretend the rule is known.
    if gross is None or rate is None or gross<0:return None
    return gross*rate/(1+rate)


def cell(value):return dict(value=value,status='MISSING' if value is None else 'COMPLETE')


def ratio(numerator,denominator):
    if numerator is None or denominator is None:return cell(None)
    return dict(NA) if denominator==0 else cell(numerator/denominator)


def tax_tier(profit,small):
    if small is False:return 'HIGH'
    if small is None or profit is None:return None
    return 'LOW' if profit<=1000000 else 'MIDDLE' if profit<3000000 else 'HIGH'


def construction_interest(gross,financing):
    # A missing optional field identifies an unchanged historical request.
    if 'constructionMonths' not in financing:return ZERO
    months=financing['constructionMonths'];loan=mul(gross,n(financing['loanRatio']))
    return mul(mul(loan,n(financing['annualInterestRate'])),None if months is None else F(months,12))


def first_rates(account,internal_revenue,interest):
    """Finite tier consistency check; no guessed tier or numeric iteration."""
    taxes=account['taxes'];small=taxes['smallEnterprise'];first=account['years'][0]
    gross=n(account['investment']['grossCny']);vat=n(account['investment']['inputVatCny'])
    revenue=n(first['revenueCny']);expense=add(n(first['operatingCostCny']),n(first['disposalCny']))
    external=sub(revenue,internal_revenue);replacement=n(first['replacementCny']);rep_vat=n(first['replacementInputVatCny'])
    possible=[]
    for name,raw in taxes['tiers'].items():
        rates={k:n(v) for k,v in raw.items()}
        out=output_vat(external,rates['vatRatio']);used=credit(vat,out);rep_used=credit(rep_vat,sub(out,used))
        initial=initial_asset_schedule(add(gross,construction_interest(gross,account['financing'])),vat,used,account['asset'],1)[1]['depreciation']
        updated=initial_asset_schedule(replacement,rep_vat,rep_used,account['asset'],1)[1]['depreciation']
        profit=sub(sub(sub(revenue,expense),add(initial,updated)),interest)
        tier=tax_tier(profit,small)
        if tier is None or tier==name:possible.append(rates)
    # Unknown membership does not erase a rate that is identical in every
    # possible configured tier. Conflicting rates remain genuinely unknown.
    if not possible:possible=[{k:n(v) for k,v in rates.items()} for rates in taxes['tiers'].values()]
    return {key:possible[0][key] if all(r[key]==possible[0][key] for r in possible) else None for key in TAX_FIELDS.split()}


def assessed_income_tax(account,profit):
    tier=tax_tier(profit,account['taxes']['smallEnterprise'])
    rates=[n(account['taxes']['tiers'][tier]['incomeTaxRatio'])] if tier is not None else [n(r['incomeTaxRatio']) for r in account['taxes']['tiers'].values()]
    rate=rates[0] if all(v==rates[0] for v in rates) else None
    return mul(positive(profit),rate)


def account_rows(account,transactions,years):
    code=account['scopeCode'];gross=n(account['investment']['grossCny']);contained=n(account['investment']['inputVatCny'])
    internal=[sum((n(t['amountCny']) for t in transactions if t['supplier']==code and t['year']==year),ZERO) for year in range(1,years+1)]
    capitalized=construction_interest(gross,account['financing']);construction=add(gross,capitalized)
    debt=loan_schedule(gross,account['financing'],years);wc=working_capital_schedule(account['years'],account['workingCapital'])
    rates=first_rates(account,internal[0],debt[1]['interest'])
    out=[output_vat(sub(n(y['revenueCny']),internal[i]),rates['vatRatio']) for i,y in enumerate(account['years'])]
    used=credit(contained,out[0]);initial=initial_asset_schedule(construction,contained,used,account['asset'],years)
    cohorts=[];rep_credit=[]
    for i,year in enumerate(account['years'],1):
        available_output=sub(out[i-1],used) if i==1 else out[i-1]
        taken=credit(n(year['replacementInputVatCny']),available_output);rep_credit.append(taken)
        cohorts.append((i,initial_asset_schedule(n(year['replacementCny']),n(year['replacementInputVatCny']),taken,account['asset'],years-i+1)))
    empty=dict(assetBasis=ZERO,depreciation=ZERO,endingNetValue=ZERO,terminalRecovery=ZERO,carryingValue=ZERO)
    replacement=[]
    for year in range(years+1):
        parts=[cohort[year-start+1] for start,cohort in cohorts if start<=year]
        replacement.append({key:add(*(r[key] for r in parts)) if parts else ZERO for key in empty})
    first_profit=sub(sub(sub(n(account['years'][0]['revenueCny']),add(n(account['years'][0]['operatingCostCny']),n(account['years'][0]['disposalCny']))),add(initial[1]['depreciation'],replacement[1]['depreciation'])),debt[1]['interest'])
    corporate=mul(positive(first_profit),rates['incomeTaxRatio']);adjusted_corporate=mul(positive(add(first_profit,debt[1]['interest'])),rates['incomeTaxRatio'])
    first_payable=positive(sub(sub(out[0],used),rep_credit[0]))
    surcharge=add(*(mul(first_payable,rates[k]) for k in ('localEducationRatio','cityConstructionRatio','educationRatio')),
        mul(initial[1]['assetBasis'],rates['propertyRatio']),ZERO if rates['landUseRatio']==0 else None)
    paid_capital=sub(construction,debt[0]['draw']);retained=ZERO;surplus=ZERO;rows=[]
    for year in range(years+1):
        y=account['years'][year-1] if year else None;d=debt[year];w=wc[year];a=initial[year];r=replacement[year]
        revenue=n(y['revenueCny']) if y else ZERO;opex=add(n(y['operatingCostCny']),n(y['disposalCny'])) if y else ZERO
        # Expand already-booked savings for gross presentation, with no invented VAT.
        if y and 'reporting' in account:
            saving=n(account['reporting']['years'][year-1]['avoidedCostCny']);revenue=add(revenue,saving);opex=add(opex,saving)
        replacement_cost=n(y['replacementCny']) if y else ZERO;output=out[year-1] if y else ZERO
        initial_credit=used if year==1 else ZERO;replacement_credit=rep_credit[year-1] if y else ZERO
        vat=positive(sub(sub(output,initial_credit),replacement_credit)) if y else ZERO
        tax=surcharge if y else ZERO;cit=corporate if y else ZERO;adj_cit=adjusted_corporate if y else ZERO
        dep=add(a['depreciation'],r['depreciation']);recovery=add(a['terminalRecovery'],r['terminalRecovery'])
        fixed_end=add(a['carryingValue'],r['carryingValue']);net_revenue=sub(revenue,output)
        ebitda=sub(net_revenue,opex);ebit=sub(ebitda,dep);pretax=sub(sub(ebit,d['interest']),tax);profit=sub(pretax,cit)
        previous_retained=retained;retained=add(retained,profit)
        wc_investment=add(w['initialInvestment'],w['change'])
        full_inflow=add(revenue,recovery,w['recovery']);full_outflow=add(construction if year==0 else ZERO,opex,replacement_cost,wc_investment,vat,tax,adj_cit)
        equity_outflow=add(paid_capital if year==0 else ZERO,opex,replacement_cost,wc_investment,vat,tax,cit,d['principal'],d['interest'])
        full_cf=sub(full_inflow,full_outflow);equity_cf=sub(full_inflow,equity_outflow)
        equity_funding=paid_capital if year==0 else ZERO
        fund_sources=add(profit,dep,d['draw'],equity_funding,recovery,w['recovery'],output)
        fund_uses=add(construction if year==0 else ZERO,replacement_cost,wc_investment,d['principal'],vat)
        fund_surplus=sub(fund_sources,fund_uses);surplus=add(surplus,fund_surplus)
        active=year!=years
        cash=add(surplus,w['cash'] if active else ZERO);receivable=w['receivable'] if active else ZERO;inventory=w['inventory'] if active else ZERO;payable=w['payable'] if active else ZERO
        current_assets=add(cash,receivable,inventory);assets=add(current_assets,fixed_end);liabilities=add(payable,d['endingBalance']);equity=add(paid_capital,retained)
        balance=sub(assets,add(liabilities,equity));debt_check=sub(sub(add(debt[year-1]['endingBalance'] if year else ZERO,d['draw']),d['principal']),d['endingBalance'])
        asset_check=sub(sub(sub(sub(add(rows[-1]['fixedEnd'] if rows else ZERO,construction if year==0 else ZERO,replacement_cost),add(initial_credit,replacement_credit)),dep),recovery),fixed_end)
        retention_check=sub(add(previous_retained,profit),retained)
        for check in (balance,debt_check,asset_check,retention_check,w['rollforwardCheck']):
            if check is not None and check!=0:raise ValueError('FINANCE_ACCOUNTING_RECONCILIATION_INVALID')
        rows.append(dict(year=year,gross=gross if year==0 else ZERO,construction=construction if year==0 else ZERO,capitalized=capitalized if year==0 else ZERO,constructionInterestEnabled='constructionMonths' in account['financing'],revenue=revenue,netRevenue=net_revenue,output=output,vat=vat,
            feeBreakdown=bool(y and 'insuranceCny' in y),insurance=None if y and 'insuranceCny' not in y else n(y['insuranceCny']) if y else ZERO,
            management=None if y and 'managementCny' not in y else n(y['managementCny']) if y else ZERO,
            opex=opex,moduleOpex=ZERO if code=='COMMON' else opex,commonOpex=opex if code=='COMMON' else ZERO,
            replacement=replacement_cost,initialCredit=initial_credit,replacementCredit=replacement_credit,initialAsset=a,replacementAsset=r,
            depreciation=dep,recovery=recovery,fixedEnd=fixed_end,debt=d,wc=w,equityFunding=equity_funding,paidCapital=paid_capital,
            surcharge=tax,incomeTax=cit,adjustedIncomeTax=adj_cit,assessmentBase=positive(first_profit) if year else ZERO,
            ebitda=ebitda,ebit=ebit,pretax=pretax,profit=profit,retained=retained,retentionCheck=retention_check,
            fullInflow=full_inflow,fullOutflow=full_outflow,fullCf=full_cf,equityOutflow=equity_outflow,equityCf=equity_cf,
            fundsSources=fund_sources,fundsUses=fund_uses,fundSurplus=fund_surplus,surplus=surplus,
            cash=cash,receivable=receivable,inventory=inventory,payable=payable,currentAssets=current_assets,assets=assets,
            liabilities=liabilities,equity=equity,balanceCheck=balance,debtCheck=debt_check,assetCheck=asset_check,
            modelCheck=add(balance,debt_check,asset_check,retention_check,w['rollforwardCheck'])))
    return rows


def master_mapping(rows,discount):
    """All master lines are explicitly mapped, including excluded extensions."""
    values={}
    def col(name):return [cell(r[name]) for r in rows]
    def fn(f):return [cell(f(r)) for r in rows]
    def na():return [dict(NA) for _ in rows]
    def zero():return [cell(ZERO) for _ in rows]
    def section(prefix,data):values.update({prefix+'.'+key:value for key,value in data.items()})
    section('financing',dict(
        investment_progress=[cell(F(1))]+[cell(ZERO) for _ in rows[1:]],
        construction_investment=col('gross'),capitalized_interest=col('capitalized') if any(r['constructionInterestEnabled'] for r in rows) else na(),construction_funding_need=col('construction'),
        working_capital_funding=fn(lambda r:add(r['wc']['initialInvestment'],r['wc']['change'])),
        total_funding_need=fn(lambda r:add(r['construction'],r['wc']['initialInvestment'],r['wc']['change'])),
        equity_funding=col('equityFunding'),debt_funding=fn(lambda r:r['debt']['draw']),total_loan=fn(lambda r:rows[0]['debt']['draw']),
        principal_repayment=fn(lambda r:r['debt']['principal']),interest_payment=fn(lambda r:r['debt']['interest']),
        debt_service=fn(lambda r:add(r['debt']['principal'],r['debt']['interest'])),
        ending_loan_balance=fn(lambda r:r['debt']['endingBalance']),debt_rollforward_check=col('debtCheck')))
    section('fixed_asset',dict(
        construction_investment=col('gross'),capitalized_interest=col('capitalized') if any(r['constructionInterestEnabled'] for r in rows) else na(),construction_input_vat=col('initialCredit'),
        initial_gross_value=fn(lambda r:r['initialAsset']['assetBasis']),initial_depreciation=fn(lambda r:r['initialAsset']['depreciation']),
        initial_ending_net_value=fn(lambda r:r['initialAsset']['endingNetValue']),replacement_investment=col('replacement'),
        replacement_input_vat=col('replacementCredit'),replacement_gross_value=fn(lambda r:r['replacementAsset']['assetBasis']),
        replacement_depreciation=fn(lambda r:r['replacementAsset']['depreciation']),replacement_ending_net_value=fn(lambda r:r['replacementAsset']['endingNetValue']),
        total_depreciation=col('depreciation'),total_net_value=fn(lambda r:add(r['initialAsset']['endingNetValue'],r['replacementAsset']['endingNetValue'])),
        terminal_residual_income=col('recovery'),net_value_check=col('assetCheck')))
    section('pl',dict(
        operating_revenue_tax_inclusive=col('revenue'),output_vat=col('output'),operating_revenue_tax_exclusive=col('netRevenue'),
        module_opex_tax_inclusive=col('moduleOpex'),operating_input_vat=zero(),module_opex_tax_exclusive=col('moduleOpex'),
        shared_labor_cost=na(),insurance_cost=col('insurance') if any(r['feeBreakdown'] for r in rows[1:]) else na(),management_cost=col('management') if any(r['feeBreakdown'] for r in rows[1:]) else na(),shared_rent_cost=na(),other_shared_fixed_cost=na(),
        total_project_cash_fixed_cost=col('commonOpex'),ebitda=col('ebitda'),depreciation=col('depreciation'),ebit=col('ebit'),
        finance_cost=fn(lambda r:r['debt']['interest']),deductible_input_vat=fn(lambda r:add(r['initialCredit'],r['replacementCredit'])),
        vat_payable=col('vat'),ending_uncredited_input_vat=zero(),tax_and_surcharge=col('surcharge'),stamp_tax=na(),
        profit_before_tax=col('pretax'),tax_loss_carryforward=na(),taxable_income=col('assessmentBase'),corporate_income_tax=col('incomeTax'),
        net_profit=col('profit'),net_profit_margin=[ratio(r['profit'],r['netRevenue']) for r in rows],
        ebitda_margin=[ratio(r['ebitda'],r['netRevenue']) for r in rows],statutory_surplus_reserve=na(),
        unappropriated_profit=col('retained'),profit_retention_check=col('retentionCheck')))
    section('wc',dict(
        operating_cash_required=fn(lambda r:r['wc']['cash']),accounts_receivable=fn(lambda r:r['wc']['receivable']),inventory=fn(lambda r:r['wc']['inventory']),
        total_current_operating_assets=fn(lambda r:add(r['wc']['cash'],r['wc']['receivable'],r['wc']['inventory'])),
        accounts_payable=fn(lambda r:r['wc']['payable']),current_tax_cash_payment=fn(lambda r:add(r['vat'],r['surcharge'],r['incomeTax'])),
        operating_current_liability_reference=fn(lambda r:r['wc']['payable']),operating_working_capital_need=fn(lambda r:r['wc']['need']),
        initial_investment=fn(lambda r:r['wc']['initialInvestment']),change=fn(lambda r:r['wc']['change']),terminal_recovery=fn(lambda r:r['wc']['recovery']),
        rollforward_check=fn(lambda r:r['wc']['rollforwardCheck'])))
    full=[r['fullCf'] for r in rows];equity=[r['equityCf'] for r in rows]
    def cumulative(series):
        total=ZERO;out=[]
        for value in series:total=add(total,value);out.append(cell(total))
        return out
    def cf(prefix,series):
        discounted=[None if value is None else value/(1+discount)**year for year,value in enumerate(series)]
        return dict(total_inflow=col('fullInflow'),operating_revenue_tax_exclusive=col('netRevenue'),residual_value_inflow=col('recovery'),
            working_capital_recovery=fn(lambda r:r['wc']['recovery']),output_vat_inflow=col('output'),
            total_outflow=col('fullOutflow' if prefix=='project' else 'equityOutflow'),
            module_opex_tax_exclusive=col('moduleOpex'),project_shared_fixed_cost=col('commonOpex'),replacement_investment=col('replacement'),
            net_cashflow=[cell(v) for v in series],cumulative_cashflow=cumulative(series),discounted_cashflow=[cell(v) for v in discounted],
            cumulative_discounted_cashflow=cumulative(discounted),sign_change_check=na(),standard_irr_series=[cell(v) for v in series])
    project=cf('project',full);project.update(construction_investment=col('construction'),initial_working_capital=fn(lambda r:r['wc']['initialInvestment']),
        working_capital_change=fn(lambda r:r['wc']['change']),vat_payment=col('vat'),surcharge_and_stamp_tax=col('surcharge'),adjusted_income_tax=col('adjustedIncomeTax'))
    section('project_cf',project)
    capital=cf('equity',equity);capital.update(equity_contribution=fn(lambda r:add(r['equityFunding'],r['wc']['initialInvestment'],r['wc']['change'])),
        vat_and_other_tax=fn(lambda r:add(r['vat'],r['surcharge'])),corporate_income_tax=col('incomeTax'),
        principal_repayment=fn(lambda r:r['debt']['principal']),interest_payment=fn(lambda r:r['debt']['interest']))
    section('equity_cf',capital)
    section('project_metric',dict(static_payback_period=na(),dynamic_payback_period=na(),standard_pirr=na()))
    section('equity_metric',dict(static_payback_period=na(),dynamic_payback_period=na(),standard_eirr=na()))
    section('debt_metric',dict(dscr=na()))
    section('funds',dict(
        total_source_reference=col('fundsSources'),net_profit=col('profit'),depreciation=col('depreciation'),debt_funding=fn(lambda r:r['debt']['draw']),
        equity_funding=col('equityFunding'),working_capital_recovery=fn(lambda r:r['wc']['recovery']),output_vat=col('output'),total_sources=col('fundsSources'),
        total_use_reference=col('fundsUses'),construction_interest_replacement=fn(lambda r:add(r['construction'],r['replacement'])),
        working_capital_investment_change=fn(lambda r:add(r['wc']['initialInvestment'],r['wc']['change'])),principal_repayment=fn(lambda r:r['debt']['principal']),
        operating_input_and_payable_vat=col('vat'),dividend_distribution=na(),total_uses=col('fundsUses'),surplus_cash=col('fundSurplus'),cumulative_surplus_cash=col('surplus')))
    section('bs',dict(
        total_assets=col('assets'),total_current_assets=col('currentAssets'),cash=col('cash'),accounts_receivable=col('receivable'),inventory=col('inventory'),
        other_current_assets=zero(),fixed_assets_net=col('fixedEnd'),total_liabilities=col('liabilities'),total_current_liabilities=col('payable'),accounts_payable=col('payable'),
        taxes_payable=zero(),long_term_debt=fn(lambda r:r['debt']['endingBalance']),total_equity=col('equity'),paid_in_capital=col('paidCapital'),
        cumulative_statutory_surplus=na(),cumulative_unappropriated_profit=col('retained'),balance_check=col('balanceCheck'),
        debt_to_asset_ratio=[ratio(r['liabilities'],r['assets']) for r in rows],return_on_equity=[ratio(r['profit'],r['equity']) for r in rows],
        model_check=col('modelCheck'),construction_period_assets=[cell(rows[0]['construction'])]+[dict(NA) for _ in rows[1:]]))
    return values


def refresh_metrics(values,discount):
    metrics={}
    for prefix,scope,irr in (('project','project','standard_pirr'),('equity','equity','standard_eirr')):
        cash=[c['value'] if c['status']=='COMPLETE' else None for c in values[prefix+'_cf.net_cashflow']]
        calculated=cashflow_metrics(cash,discount)
        for name,key in (('Irr','irr'),('Payback','payback'),('Npv','npv'),('DynamicPayback','dynamicPayback')):metrics[scope+name]=calculated[key]
        for line,key in ((irr,'irr'),('static_payback_period','payback'),('dynamic_payback_period','dynamicPayback')):
            result=calculated[key]
            values[prefix+'_metric.'+line]=[dict(NA) for _ in cash[:-1]]+[dict(value=n(result['value']),status=result['status'])]
        signs=[1 if v>0 else -1 for v in cash if v] if all(v is not None for v in cash) else None
        changes=None if signs is None else F(sum(a!=b for a,b in zip(signs,signs[1:])))
        values[prefix+'_cf.sign_change_check']=[dict(NA) for _ in cash[:-1]]+[cell(changes)]
    return metrics


def combined_mapping(views,transactions,years):
    result={}
    for key in views[0]:
        series=[]
        for year in range(years+1):
            relevant=[v[key][year] for v in views if v[key][year]['status']!='NOT_APPLICABLE']
            series.append(cell(add(*(c['value'] for c in relevant))) if relevant else dict(NA))
        result[key]=series
    eliminated=[ZERO]+[sum((n(t['amountCny']) for t in transactions if t['year']==year),ZERO) for year in range(1,years+1)]
    for key in ('pl.operating_revenue_tax_inclusive','pl.operating_revenue_tax_exclusive','pl.module_opex_tax_inclusive','pl.module_opex_tax_exclusive',
        'project_cf.total_inflow','project_cf.operating_revenue_tax_exclusive','project_cf.total_outflow','project_cf.module_opex_tax_exclusive',
        'equity_cf.total_inflow','equity_cf.operating_revenue_tax_exclusive','equity_cf.total_outflow','equity_cf.module_opex_tax_exclusive'):
        result[key]=[cell(sub(c['value'],amount)) for c,amount in zip(result[key],eliminated)]
    result['financing.investment_progress']=[cell(F(1))]+[cell(ZERO) for _ in range(years)]
    for target,numerator,denominator in (
        ('pl.net_profit_margin','pl.net_profit','pl.operating_revenue_tax_exclusive'),('pl.ebitda_margin','pl.ebitda','pl.operating_revenue_tax_exclusive'),
        ('bs.debt_to_asset_ratio','bs.total_liabilities','bs.total_assets'),('bs.return_on_equity','pl.net_profit','bs.total_equity')):
        result[target]=[ratio(a['value'],b['value']) for a,b in zip(result[numerator],result[denominator])]
    return result


def _prepare_finance(raw):
    # Private, generation-owned validated input and exact annual mappings.
    p=prepare(raw);years=p['evaluation']['operatingYears'];discount=n(p['evaluation']['discountRate']);tx=p['ledger']['internalTransactions']
    mappings=[];records=[];warnings=set()
    for account in sorted(p['ledger']['accounts'],key=lambda a:SCOPES.index(a['scopeCode'])):
        rows=account_rows(account,tx,years);mapping=master_mapping(rows,discount)
        mappings.append(mapping);records.append((account['scopeCode'],mapping,tax_tier(rows[1]['assessmentBase'],account['taxes']['smallEnterprise'])))
        if any(r['cash'] is not None and r['cash']<0 for r in rows):warnings.add('CASH_DEFICIT_NO_AUTOMATIC_FINANCING')
    records.insert(0,('COMBINED',combined_mapping(mappings,tx,years),None))
    return dict(input=p,records=records,warnings=warnings,metrics={})


def _export_prepared_finance(prepared):
    p=prepared['input'];years=p['evaluation']['operatingYears'];discount=n(p['evaluation']['discountRate']);tx=p['ledger']['internalTransactions']
    output=[]
    for code,mapping,band in prepared['records']:
        metrics=prepared['metrics'].get(code)
        if metrics is None:
            metrics=refresh_metrics(mapping,discount);prepared['metrics'][code]=metrics
        status='INCOMPLETE' if any(c['status']=='MISSING' for values in mapping.values() for c in values) else 'COMPLETE'
        output.append(dict(scopeCode=code,status=status,tables=project_master(mapping,years),metrics=metrics,**(dict(taxBand=band) if code!='COMBINED' else {})))
    result=dict(contractVersion='1.0.0',methodVersion='MODEL_FINANCIAL_STATEMENTS_V1',requestId=p['requestId'],context=deepcopy(p['context']),
        runIdentity=deepcopy(p['runIdentity']),ledgerId=p['ledger']['ledgerId'],
        evaluationIdentity=digest(dict(methodVersion='MODEL_FINANCIAL_STATEMENTS_V1',runIdentity=p['runIdentity'],ledgerId=p['ledger']['ledgerId'],evaluation=p['evaluation'])),
        evaluation=deepcopy(p['evaluation']),views=output,eliminations=sorted(deepcopy(tx),key=lambda t:(t['year'],t['supplier'],t['consumer'],t['transactionId'])),warnings=sorted(prepared['warnings']))
    from .contract import project_operating_accounts
    if any('reporting' in a for a in p['ledger']['accounts']):result['operatingAccounts']=project_operating_accounts(p['ledger']['accounts'])
    result['cashViews']=cash_views(p)
    return validate_result(result,p)


def calculate_financial_statements(raw):
    return _export_prepared_finance(_prepare_finance(raw))


def cash_views(p):
    """Same annual ledger and debt, no tax, depreciation, discount or book recovery."""
    from .statements import CASH_MASTER
    from .metrics import exact_text
    years=p['evaluation']['operatingYears'];records=[]
    for account in sorted(p['ledger']['accounts'],key=lambda a:SCOPES.index(a['scopeCode'])):
        gross=n(account['investment']['grossCny']);debt=loan_schedule(gross,account['financing'],years)
        interest=construction_interest(gross,account['financing']);investment=add(gross,interest)
        data={key:[] for key in ('construction_investment','construction_interest','total_investment','equity_investment','loan_draw','loan_balance','income','operating_expense','replacement','disposal','operating_net','loan_principal','loan_interest','debt_service','project_cf','equity_cf')}
        for year,d in enumerate(debt):
            y=account['years'][year-1] if year else None
            income=n(y['revenueCny']) if y else ZERO;expense=n(y['operatingCostCny']) if y else ZERO
            if year and 'reporting' in account:
                saving=n(account['reporting']['years'][year-1]['avoidedCostCny']);income=add(income,saving);expense=add(expense,saving)
            replacement=n(y['replacementCny']) if y else ZERO;disposal=n(y['disposalCny']) if y else ZERO
            net=sub(sub(sub(income,expense),replacement),disposal)
            project_cf=-investment if year==0 and investment is not None else None if year==0 else net
            equity_cf=add(project_cf,d['draw'],-d['principal'] if d['principal'] is not None else None,-d['interest'] if d['interest'] is not None else None)
            values=dict(construction_investment=gross if year==0 else ZERO,construction_interest=interest if year==0 else ZERO,total_investment=investment if year==0 else ZERO,
                equity_investment=sub(investment,d['draw']) if year==0 else ZERO,loan_draw=d['draw'],loan_balance=d['endingBalance'],income=income,operating_expense=expense,replacement=replacement,disposal=disposal,operating_net=net,loan_principal=d['principal'],loan_interest=d['interest'],debt_service=add(d['principal'],d['interest']),project_cf=project_cf,equity_cf=equity_cf)
            for key,value in values.items():data[key].append(value)
        records.append((account['scopeCode'],data))
    combined={key:[add(*(data[key][year] for _,data in records)) for year in range(years+1)] for key in records[0][1]}
    for tx in p['ledger']['internalTransactions']:
        for key in ('income','operating_expense'):combined[key][tx['year']]=sub(combined[key][tx['year']],n(tx['amountCny']))
    records.insert(0,('COMBINED',combined));output=[]
    for scope,data in records:
        metrics={}
        for prefix in ('project','equity'):
            series=data[prefix+'_cf'];data[prefix+'_cumulative']=[add(*series[:i+1]) for i in range(years+1)]
            m=cashflow_metrics(series,ZERO)
            for source,target in [('irr','Irr'),('payback','Payback'),('npv','Npv'),('dynamicPayback','DynamicPayback')]:metrics[prefix+target]=m[source]
        def encoded(c):return dict(value=None if c['value'] is None else exact_text(c['value']) if isinstance(c['value'],F) else c['value'],status=c['status'])
        tables=[]
        for meta in CASH_MASTER:
            rows=[]
            for row in meta['rows']:
                key=row['lineId'][5:]
                metric={'project_irr':'projectIrr','equity_irr':'equityIrr','project_npv':'projectNpv','project_payback':'projectPayback','equity_payback':'equityPayback'}.get(key)
                cells=[dict(NA) for _ in range(years)]+[metrics[metric]] if metric else [cell(v) for v in data[key]]
                rows.append(dict(**row,cells=[encoded(c) for c in cells]))
            tables.append(dict(sectionId=meta['sectionId'],label=meta['label'],rows=rows))
        metrics={k:encoded(v) for k,v in metrics.items()}
        status='INCOMPLETE' if any(c['status']=='MISSING' for t in tables for r in t['rows'] for c in r['cells']) else 'COMPLETE'
        output.append(dict(scopeCode=scope,status=status,tables=tables,metrics=metrics))
    return output
