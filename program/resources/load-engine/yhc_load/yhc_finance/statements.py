"""Exact schedules used by the fixed financial master projection.

These functions do not infer defaults, financing of working capital, tax policy,
asset replacement rules or financial accounting entities from a model name.
"""
from fractions import Fraction as F
from functools import lru_cache

@lru_cache(maxsize=32768)
def _parsed(text):return F(text)

def nullable(value):
    if value is None or type(value) is F:return value
    return _parsed(value) if type(value) is str else F(value)

def add(*values):return None if any(v is None for v in values) else sum(values,F(0))

def subtract(a,b):return None if a is None or b is None else a-b

def initial_asset_schedule(gross_cost,contained_input_vat,utilized_first_year_vat,parameters,years):
    """Capitalize unused construction input VAT; deduct only actual Y1 credit.

    T0 retains the paid gross investment. Credit reclassification occurs in Y1,
    once, with no extra cash payment or refund. Recovery is separate from the
    pre-disposal net value and occurs only at the adopted terminal year.
    """
    gross=nullable(gross_cost);contained=nullable(contained_input_vat);used=nullable(utilized_first_year_vat)
    if any(v is not None and v<0 for v in (gross,contained,used)) or gross is not None and contained is not None and contained>gross or used is not None and contained is not None and used>contained:
        raise ValueError('FINANCE_ASSET_INVALID')
    basis=subtract(gross,used);unused=subtract(contained,used)
    if basis is not None and basis<0:raise ValueError('FINANCE_ASSET_INVALID')
    term=parameters['depreciationYears'];residual=nullable(parameters['residualRatio'])
    if term is not None and (type(term) is not int or term<1) or residual is not None and not 0<=residual<=1:
        raise ValueError('FINANCE_ASSET_INVALID')
    zero=F(0)
    depreciation=zero if basis==0 else None if basis is None or term is None or residual is None else basis*(1-residual)/term
    rows=[dict(assetBasis=gross,unutilizedInputVat=contained,creditReclassification=zero,depreciation=zero,
        endingNetValue=gross,terminalRecovery=zero,carryingValue=gross,rollforwardCheck=zero)]
    net=basis
    for year in range(1,years+1):
        charge=depreciation if term is None or year<=term else zero
        net=subtract(net,charge)
        if net is not None and net<0:raise ValueError('FINANCE_ASSET_ROLLFORWARD_INVALID')
        recovery=net if year==years else zero;carrying=subtract(net,recovery)
        reclassification=used if year==1 else zero
        rolled=subtract(subtract(subtract(rows[-1]['carryingValue'],reclassification),charge),recovery)
        check=subtract(rolled,carrying)
        if check is not None and check!=0:raise ValueError('FINANCE_ASSET_ROLLFORWARD_INVALID')
        rows.append(dict(assetBasis=basis,unutilizedInputVat=unused,creditReclassification=reclassification,
            depreciation=charge,endingNetValue=net,terminalRecovery=recovery,carryingValue=carrying,rollforwardCheck=check))
    return rows

def loan_schedule(investment,parameters,years):
    """One initial draw, annual exact equal principal or annuity, no capitalization."""
    ratio=nullable(parameters['loanRatio'])
    if ratio==0:return [dict(draw=F(0),principal=F(0),interest=F(0),endingBalance=F(0)) for _ in range(years+1)]
    if investment is None or ratio is None:
        return [dict(draw=None,principal=F(0),interest=F(0),endingBalance=None)]+[dict(draw=F(0),principal=None,interest=None,endingBalance=None) for _ in range(years)]
    term=parameters['loanYears'];rate=nullable(parameters['annualInterestRate']);mode=parameters['repaymentMode']
    if type(term) is not int or not 1<=term<=years or rate is None or mode not in ('EQUAL_PRINCIPAL','ANNUITY'):raise ValueError('FINANCE_LOAN_INVALID')
    balance=investment*ratio;initial=balance
    payment=initial/F(term) if not rate else initial*rate*(1+rate)**term/((1+rate)**term-1)
    rows=[dict(draw=initial,principal=F(0),interest=F(0),endingBalance=initial)]
    for year in range(1,years+1):
        interest=balance*rate if year<=term else F(0)
        principal=(initial/F(term) if mode=='EQUAL_PRINCIPAL' else payment-interest) if year<=term else F(0)
        balance-=principal
        if balance<0:raise ValueError('FINANCE_DEBT_ROLLFORWARD_INVALID')
        rows.append(dict(draw=F(0),principal=principal,interest=interest,endingBalance=balance))
    if balance:raise ValueError('FINANCE_DEBT_ROLLFORWARD_INVALID')
    return rows

def working_capital_schedule(years,parameters):
    """Each explicit base/day pair; missing inventory is never synthesized.

    Opening investment, subsequent changes and the actual terminal recovery are
    separate. Taxes are settled in the current year, not financed in WC need.
    """
    fields=(('cash','cashCny','cashTurnoverDays'),('receivable','receivableCny','receivableTurnoverDays'),
        ('inventory','inventoryCny','inventoryTurnoverDays'),('payable','payableCny','payableTurnoverDays'))
    denominator=nullable(parameters['workingCapitalDaysPerYear'])
    def component(base,days):
        days=nullable(days);base=nullable(base)
        if days==0:return F(0)
        if days is None or base is None or denominator is None:return None
        if days<0 or denominator<=0:raise ValueError('FINANCE_WORKING_CAPITAL_INVALID')
        return base/denominator*days
    zero=dict(cash=F(0),receivable=F(0),inventory=F(0),payable=F(0),need=F(0),initialInvestment=F(0),change=F(0),recovery=F(0),carryingNeed=F(0),rollforwardCheck=F(0))
    result=[zero]
    for index,year in enumerate(years,1):
        row={name:component(year['workingCapitalBases'][base],parameters[days]) for name,base,days in fields}
        row['need']=subtract(add(row['cash'],row['receivable'],row['inventory']),row['payable'])
        row['initialInvestment']=row['need'] if index==1 else F(0)
        row['change']=F(0) if index==1 else subtract(row['need'],result[-1]['need'])
        row['recovery']=row['need'] if index==len(years) else F(0)
        row['carryingNeed']=subtract(row['need'],row['recovery'])
        rolled=subtract(add(result[-1]['carryingNeed'],row['initialInvestment'],row['change']),row['recovery'])
        row['rollforwardCheck']=subtract(rolled,row['carryingNeed'])
        result.append(row)
    return result

# Fixed business labels/order from the approved financial-master mapping.
# Source SHA256: 60ba36d37279cf047440aac5bf6f2620a9a4a7ef26f48482c938b21aa10f87d2
MASTER=(
    ("financing","融资规划",(
        ("financing.investment_progress","投资进度"),
        ("financing.construction_investment","建设投资"),
        ("financing.capitalized_interest","建设期资本化利息"),
        ("financing.construction_funding_need","建设期资金需求"),
        ("financing.working_capital_funding","流动资金"),
        ("financing.total_funding_need","资金需求合计"),
        ("financing.equity_funding","资本金"),
        ("financing.debt_funding","债务资金"),
        ("financing.total_loan","贷款总额"),
        ("financing.principal_repayment","还本"),
        ("financing.interest_payment","付息"),
        ("financing.debt_service","本息偿还总额"),
        ("financing.ending_loan_balance","贷款期末余额"),
        ("financing.debt_rollforward_check","债务滚存校验"),
    )),
    ("fixed_asset","固定资产及折旧",(
        ("fixed_asset.construction_investment","建设投资"),
        ("fixed_asset.capitalized_interest","建设期资本化利息"),
        ("fixed_asset.construction_input_vat","建设投资进项税"),
        ("fixed_asset.initial_gross_value","固定资产原值"),
        ("fixed_asset.initial_depreciation","初始资产折旧"),
        ("fixed_asset.initial_ending_net_value","初始资产期末净值"),
        ("fixed_asset.replacement_investment","更新投资"),
        ("fixed_asset.replacement_input_vat","更新投资进项税"),
        ("fixed_asset.replacement_gross_value","更新资产原值"),
        ("fixed_asset.replacement_depreciation","更新资产折旧"),
        ("fixed_asset.replacement_ending_net_value","更新资产期末净值"),
        ("fixed_asset.total_depreciation","折旧合计"),
        ("fixed_asset.total_net_value","固定资产净值合计"),
        ("fixed_asset.terminal_residual_income","期末残值收入"),
        ("fixed_asset.net_value_check","净值勾稽"),
    )),
    ("pl","利润表",(
        ("pl.operating_revenue_tax_inclusive","营业收入（含税）"),
        ("pl.output_vat","销项税"),
        ("pl.operating_revenue_tax_exclusive","营业收入（不含税）"),
        ("pl.module_opex_tax_inclusive","模块运营支出（含税）"),
        ("pl.operating_input_vat","运营进项税"),
        ("pl.module_opex_tax_exclusive","模块运营支出（不含税）"),
        ("pl.shared_labor_cost","共享人工支出"),
        ("pl.insurance_cost","保险费"),
        ("pl.management_cost","管理费"),
        ("pl.shared_rent_cost","共享租金"),
        ("pl.other_shared_fixed_cost","其他共享固定费用"),
        ("pl.total_project_cash_fixed_cost","项目级现金固定成本合计（含税）"),
        ("pl.ebitda","EBITDA"),
        ("pl.depreciation","固定资产折旧"),
        ("pl.ebit","EBIT"),
        ("pl.finance_cost","财务费用"),
        ("pl.deductible_input_vat","可抵扣进项税额"),
        ("pl.vat_payable","应交增值税"),
        ("pl.ending_uncredited_input_vat","期末未抵扣进项税"),
        ("pl.tax_and_surcharge","税金及附加"),
        ("pl.stamp_tax","印花税"),
        ("pl.profit_before_tax","利润总额"),
        ("pl.tax_loss_carryforward","以前年度可弥补亏损"),
        ("pl.taxable_income","应纳税所得额"),
        ("pl.corporate_income_tax","企业所得税"),
        ("pl.net_profit","净利润"),
        ("pl.net_profit_margin","净利润率"),
        ("pl.ebitda_margin","EBITDA率"),
        ("pl.statutory_surplus_reserve","法定盈余公积"),
        ("pl.unappropriated_profit","未分配利润"),
        ("pl.profit_retention_check","利润留存校验"),
    )),
    ("wc","营运资本",(
        ("wc.operating_cash_required","经营所需现金"),
        ("wc.accounts_receivable","应收账款"),
        ("wc.inventory","存货"),
        ("wc.total_current_operating_assets","流动资产合计"),
        ("wc.accounts_payable","应付账款"),
        ("wc.current_tax_cash_payment","当年税费现金支出"),
        ("wc.operating_current_liability_reference","经营性流动负债参考"),
        ("wc.operating_working_capital_need","经营性营运资本需求"),
        ("wc.initial_investment","营运资本期初投入"),
        ("wc.change","营运资本变动额"),
        ("wc.terminal_recovery","营运资本回收"),
        ("wc.rollforward_check","营运资本滚存校验"),
    )),
    ("project_cf","全投资现金流量表",(
        ("project_cf.total_inflow","现金流入"),
        ("project_cf.operating_revenue_tax_exclusive","营业收入（不含税）"),
        ("project_cf.residual_value_inflow","固定资产残值收入"),
        ("project_cf.working_capital_recovery","营运资本回收"),
        ("project_cf.output_vat_inflow","增值税销项税额"),
        ("project_cf.total_outflow","现金流出"),
        ("project_cf.construction_investment","建设投资"),
        ("project_cf.initial_working_capital","营运资本期初投入"),
        ("project_cf.working_capital_change","营运资本变动额"),
        ("project_cf.module_opex_tax_exclusive","模块运营支出（不含税）"),
        ("project_cf.project_shared_fixed_cost","项目级共享固定成本"),
        ("project_cf.replacement_investment","更新投资"),
        ("project_cf.vat_payment","应交增值税"),
        ("project_cf.surcharge_and_stamp_tax","税金及附加和印花税"),
        ("project_cf.adjusted_income_tax","调整企业所得税"),
        ("project_cf.net_cashflow","净现金流量"),
        ("project_cf.cumulative_cashflow","累计净现金流"),
        ("project_cf.discounted_cashflow","折现净现金流"),
        ("project_cf.cumulative_discounted_cashflow","累计折现净现金流"),
        ("project_metric.static_payback_period","静态回收期"),
        ("project_metric.dynamic_payback_period","动态回收期"),
        ("project_cf.sign_change_check","现金流符号校验"),
        ("project_metric.standard_pirr","标准PIRR"),
        ("project_cf.standard_irr_series","一次性投入标准IRR现金流"),
    )),
    ("equity_cf","资本金现金流量表",(
        ("equity_cf.total_inflow","现金流入"),
        ("equity_cf.operating_revenue_tax_exclusive","营业收入（不含税）"),
        ("equity_cf.residual_value_inflow","固定资产残值收入"),
        ("equity_cf.working_capital_recovery","营运资本回收"),
        ("equity_cf.output_vat_inflow","增值税销项税额"),
        ("equity_cf.total_outflow","现金流出"),
        ("equity_cf.equity_contribution","资本金投入"),
        ("equity_cf.module_opex_tax_exclusive","模块运营支出（不含税）"),
        ("equity_cf.project_shared_fixed_cost","项目级共享固定成本"),
        ("equity_cf.replacement_investment","更新投资"),
        ("equity_cf.vat_and_other_tax","增值税及税金"),
        ("equity_cf.corporate_income_tax","企业所得税"),
        ("equity_cf.principal_repayment","还本"),
        ("equity_cf.interest_payment","付息"),
        ("equity_cf.net_cashflow","净现金流量"),
        ("equity_cf.cumulative_cashflow","累计净现金流"),
        ("equity_cf.discounted_cashflow","折现净现金流"),
        ("equity_cf.cumulative_discounted_cashflow","累计折现净现金流"),
        ("equity_metric.static_payback_period","静态回收期"),
        ("equity_metric.dynamic_payback_period","动态回收期"),
        ("debt_metric.dscr","偿债覆盖倍数"),
        ("equity_cf.sign_change_check","现金流符号校验"),
        ("equity_metric.standard_eirr","标准EIRR"),
        ("equity_cf.standard_irr_series","一次性投入标准IRR现金流"),
    )),
    ("funds","财务资金预测",(
        ("funds.total_source_reference","资金来源"),
        ("funds.net_profit","净利润"),
        ("funds.depreciation","折旧"),
        ("funds.debt_funding","债务资金"),
        ("funds.equity_funding","资本金"),
        ("funds.working_capital_recovery","回收营运资本"),
        ("funds.output_vat","增值税销项税额"),
        ("funds.total_sources","资金来源合计"),
        ("funds.total_use_reference","资金使用"),
        ("funds.construction_interest_replacement","建设、资本化利息及更新投资"),
        ("funds.working_capital_investment_change","营运资本投入及变动"),
        ("funds.principal_repayment","还本"),
        ("funds.operating_input_and_payable_vat","运营进项税及应交增值税"),
        ("funds.dividend_distribution","分配股利"),
        ("funds.total_uses","资金使用合计"),
        ("funds.surplus_cash","盈余资金"),
        ("funds.cumulative_surplus_cash","累计盈余资金"),
    )),
    ("bs","资产负债表",(
        ("bs.total_assets","资产总额"),
        ("bs.total_current_assets","流动资产总额"),
        ("bs.cash","现金"),
        ("bs.accounts_receivable","应收账款"),
        ("bs.inventory","存货"),
        ("bs.other_current_assets","其他流动资产"),
        ("bs.fixed_assets_net","固定资产"),
        ("bs.total_liabilities","负债总额"),
        ("bs.total_current_liabilities","流动负债总额"),
        ("bs.accounts_payable","应付账款"),
        ("bs.taxes_payable","应交税费"),
        ("bs.long_term_debt","长期借款"),
        ("bs.total_equity","所有者权益"),
        ("bs.paid_in_capital","实收资本"),
        ("bs.cumulative_statutory_surplus","累计法定盈余"),
        ("bs.cumulative_unappropriated_profit","累计未分配利润"),
        ("bs.balance_check","资产负债表检查"),
        ("bs.debt_to_asset_ratio","资产负债率"),
        ("bs.return_on_equity","净资产收益率"),
        ("bs.model_check","模型检查"),
        ("bs.construction_period_assets","建设期资产"),
    )),
)

def _line_unit(line_id):
    if line_id=='financing.investment_progress' or line_id in ('pl.net_profit_margin','pl.ebitda_margin','bs.debt_to_asset_ratio','bs.return_on_equity','project_metric.standard_pirr','equity_metric.standard_eirr'):return '%'
    if line_id.endswith('payback_period'):return '年'
    if line_id=='debt_metric.dscr':return '倍'
    if line_id.endswith('sign_change_check'):return '次'
    return '元'

def project_master(values,years):
    """Project a complete explicit mapping. Missing implementation is an error,
    not a fabricated missing business input or a not-applicable financial row.
    """
    from .metrics import exact_text
    ids={line[0] for _,_,rows in MASTER for line in rows}
    if type(values) is not dict or set(values)!=ids:raise ValueError('FINANCE_MASTER_MAPPING_INVALID')
    result=[]
    for section,label,rows in MASTER:
        output=[]
        for identity,name in rows:
            series=values[identity]
            if type(series) is not list or len(series)!=years+1:raise ValueError('FINANCE_MASTER_MAPPING_INVALID')
            cells=[]
            for cell in series:
                if type(cell) is not dict or set(cell)!={'value','status'}:raise ValueError('FINANCE_MASTER_CELL_INVALID')
                value,status=cell['value'],cell['status']
                statuses={'COMPLETE','MISSING','NOT_APPLICABLE'}
                if identity in ('project_metric.standard_pirr','equity_metric.standard_eirr'):statuses.update(('NO_IRR','MULTIPLE_OR_AMBIGUOUS_IRR'))
                if identity.endswith('payback_period'):statuses.add('NOT_RECOVERED_WITHIN_HORIZON')
                if status not in statuses or (status=='COMPLETE')!=(type(value) is F) or status!='COMPLETE' and value is not None:raise ValueError('FINANCE_MASTER_CELL_INVALID')
                cells.append(dict(value=None if value is None else exact_text(value),status=status))
            output.append(dict(lineId=identity,label=name,unit=_line_unit(identity),cells=cells))
        result.append(dict(sectionId=section,label=label,rows=output))
    return result



# Direct cash view master; separate from tax and accounting statements.
CASH_MASTER = [{'sectionId': 'cash', 'label': '财务收支表', 'rows': [{'lineId': 'cash.construction_investment', 'label': '建设投资', 'unit': '元'}, {'lineId': 'cash.construction_interest', 'label': '建设期利息', 'unit': '元'}, {'lineId': 'cash.total_investment', 'label': '建设资金需求', 'unit': '元'}, {'lineId': 'cash.equity_investment', 'label': '自有资金投入', 'unit': '元'}, {'lineId': 'cash.loan_draw', 'label': '贷款提款', 'unit': '元'}, {'lineId': 'cash.loan_balance', 'label': '期末贷款余额', 'unit': '元'}, {'lineId': 'cash.income', 'label': '收入及节省电费', 'unit': '元'}, {'lineId': 'cash.operating_expense', 'label': '运营支出', 'unit': '元'}, {'lineId': 'cash.replacement', 'label': '换芯及设备更新支出', 'unit': '元'}, {'lineId': 'cash.disposal', 'label': '处置支出', 'unit': '元'}, {'lineId': 'cash.operating_net', 'label': '经营净现金收入', 'unit': '元'}, {'lineId': 'cash.loan_principal', 'label': '贷款还本', 'unit': '元'}, {'lineId': 'cash.loan_interest', 'label': '贷款利息', 'unit': '元'}, {'lineId': 'cash.debt_service', 'label': '还本付息', 'unit': '元'}, {'lineId': 'cash.project_cf', 'label': '全投资净现金流', 'unit': '元'}, {'lineId': 'cash.project_cumulative', 'label': '全投资累计净现金流', 'unit': '元'}, {'lineId': 'cash.equity_cf', 'label': '资本金净现金流', 'unit': '元'}, {'lineId': 'cash.equity_cumulative', 'label': '资本金累计净现金流', 'unit': '元'}, {'lineId': 'cash.project_irr', 'label': '全投资收益率', 'unit': '%'}, {'lineId': 'cash.equity_irr', 'label': '资本金收益率', 'unit': '%'}, {'lineId': 'cash.project_npv', 'label': '全投资净现值（未折现）', 'unit': '元'}, {'lineId': 'cash.project_payback', 'label': '全投资回收期', 'unit': '年'}, {'lineId': 'cash.equity_payback', 'label': '资本金回收期', 'unit': '年'}]}]
