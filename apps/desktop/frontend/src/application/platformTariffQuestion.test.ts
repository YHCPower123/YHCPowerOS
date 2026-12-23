import { describe, expect, it, vi } from 'vitest';
import { answerPlatformTariff, isDailyTariffLookup } from './platformTariffQuestion';
import { assistantBoundary } from './assistantIntent';
import type { CatalogContentScope } from './catalogTypes';
import implementation from '../../../../../contracts/catalog/data-distribution/business-1/tests/shandong-implementation.json';

const scope: CatalogContentScope = { countryCode: 'CN', scopeType: 'GLOBAL', ownerOemId: null, featureCodes: ['GEO_GRID', 'TOU_PERIOD', 'PROXY_TARIFF'] };
const today = new Date(2026, 10, 10);
const makeRecord = (categoryCode: string, data: object, locator: string) => ({
  release: { categoryCode, status: 'PUBLISHED', sourceRefs: [{ locator }] }, data,
});

function catalog() {
  const regions = [
    { regionObjectId: 'gd', displayName: '广东省', level: 'PROVINCE' },
    { regionObjectId: 'gz', displayName: '广州市', level: 'CITY', parentRegionObjectId: 'gd' },
    { regionObjectId: 'sz', displayName: '深圳市', level: 'CITY', parentRegionObjectId: 'gd' },
    { regionObjectId: 'dg', displayName: '东莞市', level: 'CITY', parentRegionObjectId: 'gd' },
    { regionObjectId: 'zs', displayName: '中山市', level: 'CITY', parentRegionObjectId: 'gd' },
  ];
  const navigation = vi.fn(async () => ({ response: { regions } }));
  const geo = vi.fn(async () => ({ response: { status: 'RESOLVED', priceAreaObjectId: 'area' } }));
  const query = vi.fn(async () => ({ response: { status: 'RESOLVED', record: makeRecord('TOU_PLAN', {
    periods: [{ month: 10, dayTypeCode: 'ALL_DAYS', tierCode: 'PEAK', startMinute: 600, endMinute: 720 },
      { month: 10, dayTypeCode: 'ALL_DAYS', tierCode: 'VALLEY', startMinute: 0, endMinute: 480 },
      { month: 9, dayTypeCode: 'ALL_DAYS', tierCode: 'PEAK', startMinute: 60, endMinute: 120 }],
  }, '分时公告') } }));
  const collection = vi.fn(async () => ({ response: { items: ['两部制', '单一制'].map(billingMode => ({
    status: 'RESOLVED', record: makeRecord('PROXY_TARIFF', { priceAreaObjectId: 'area', billingPeriod: '2026-10',
      userCategory: '工商业用电', userType: '常规代理购电', voltageLevel: '1-10千伏', billingMode,
      rates: [{ tierCode: 'PEAK', energyPrice: '0.900123' }, { tierCode: 'VALLEY', energyPrice: '0.302001' },
        { tierCode: 'FLAT', energyPrice: '0' }], sourceName: '月度电价公告', sourceUrl: 'https://www.nea.gov.cn/example/oct',
    }, '价格公示') })) } }));
  return { navigation, geo, query, collection };
}

describe('对话平台电价', () => {
  const asPort = (port: ReturnType<typeof catalog>) => port as unknown as Parameters<typeof answerPlatformTariff>[2];
  it('同名市和区县仅显示一次，仍保留两个定位 ID，工作簿不能冒充公告',async()=>{
    const port=catalog();
    const nav=await port.navigation();
    nav.response.regions.push({regionObjectId:'dg-area',displayName:'东莞市',level:'COUNTY',parentRegionObjectId:'dg'});
    const prices=await port.collection();
    const row=prices.response.items[0]!.record;
    Object.assign(row.release,{releaseId:'proxy-east',sourceRefs:[{sourceTypeCode:'APPROVED_V22_WORKBOOK_ROW',locator:'private.xlsx'}]});
    Object.assign(row.data,{sourceUrl:undefined,sourceName:undefined});
    port.collection.mockResolvedValueOnce(prices);
    const result=await answerPlatformTariff('广东省东莞市2026年10月工商业用电，两部制，常规代理购电价是多少？',undefined,asPort(port),scope,today);
    expect(result?.text).toContain('广东省 / 东莞市 · 2026 年 10 月');
    expect(result?.text).toContain('已审核的电价工作簿');
    expect(result?.text).toContain('未提供原文链接');
    expect(result?.text).not.toMatch(/private|APPROVED_V22|https:/);
    expect(result?.card).toMatchObject({cityId:'dg',countyId:'dg-area',releaseId:'proxy-east'});
    expect(result?.card?.originals).toBeUndefined();
  });
  it('无审核绑定的原始网址不生成原文按钮，保留不同区名',async()=>{
    const port=catalog();const nav=await port.navigation();
    nav.response.regions.push({regionObjectId:'gzth',displayName:'天河区',level:'COUNTY',parentRegionObjectId:'gz'});
    const prices=await port.collection();const row=prices.response.items[0]!.record;
    Object.assign(row.release,{releaseId:'gz-release'});
    Object.assign(row.data,{sourceUrl:'https://www.nea.gov.cn/example/notice.html'});
    port.collection.mockResolvedValueOnce(prices);
    const r=await answerPlatformTariff('广东省广州市天河区2026年10月工商业用电，两部制，常规代理购电价是多少？',undefined,asPort(port),scope,today);
    expect(r?.text).toContain('广东省 / 广州市 / 天河区');
    expect(r?.card?.originals).toBeUndefined();
    expect(r?.text).not.toContain('https:');
  });
  it('在广州和计费方式明确后才给出同月价格、分时、价差及来源', async () => {
    const port = catalog();
    const ask = (message: string, previous?: NonNullable<Awaited<ReturnType<typeof answerPlatformTariff>>>['pending']) =>
      answerPlatformTariff(message, previous, port as unknown as Parameters<typeof answerPlatformTariff>[2], scope, today);
    const first = await ask('广东省上个月的分时电价');
    expect(first?.text).toContain('2026 年 10 月');
    expect(first?.text).toContain('市或区县');
    expect(port.geo).not.toHaveBeenCalled();
    const second = await ask('广州市，工商业，1–10 kV', first?.pending);
    expect(second?.text).toMatch(/计费方式.*两部制.*单一制/s);
    expect(second?.text).not.toContain('0.900123');
    const final = await ask('两部制', second?.pending);
    expect(final?.pending).toBeUndefined();
    expect(final?.text).toContain('10:00–12:00');
    expect(final?.text).not.toContain('01:00–02:00');
    expect(final?.text).toContain('0.900123');
    expect(final?.text).toContain('平 0');
    expect(final?.text).toContain('尖 未公布');
    expect(final?.text).toContain('0.598122 元/kWh');
    expect(final?.text).toContain('分时公告');
    expect(final?.text).not.toContain('https://www.nea.gov.cn/example/oct');
    expect(final?.text).toContain('暂无可安全打开的原文链接');
    expect(port.geo).toHaveBeenCalledWith(scope, expect.objectContaining({ month: '2026-10', dimensions: expect.objectContaining({ provinceObjectId: 'gd', cityObjectId: 'gz' }) }));
  });

  it('指定但无适用档位时不改成其他计费方式，且教程问句不进入实价查询', async () => {
    const port = catalog();
    const workflow = port as unknown as Parameters<typeof answerPlatformTariff>[2];
    const missing = await answerPlatformTariff('广州市2026年10月分时电价，三部制', undefined, workflow, scope, today);
    expect(missing?.text).not.toContain('0.900123');
    expect(missing?.text).toContain('计费方式');
    expect(await answerPlatformTariff('如何在源和储查询分时电价？', missing?.pending, workflow, scope, today)).toBeNull();
  });
});

describe('电价分流与连续查询', () => {
  const asPort = (port: ReturnType<typeof catalog>) => port as unknown as Parameters<typeof answerPlatformTariff>[2];
  it('中山原问依次补年月和计费方式，只用同一来源的目录出价', async () => {
    const port=catalog();
    const text='广东中山工商业电价是多少？';
    expect(isDailyTariffLookup(text)).toBe(true);
    expect(isDailyTariffLookup(text,assistantBoundary(text,'PROJECT'))).toBe(false);
    const first=await answerPlatformTariff(text,undefined,asPort(port),scope,today);
    expect(first?.pending?.fields?.map(f=>f.id)).toEqual(['month']);
    expect(port.navigation).not.toHaveBeenCalled();
    expect(isDailyTariffLookup('10月',undefined,first?.pending)).toBe(true);
    expect((await answerPlatformTariff('10月',first?.pending,asPort(port),scope,today))?.pending?.fields?.[0]?.id).toBe('month');
    expect(isDailyTariffLookup('改为2026-13',undefined,first?.pending)).toBe(true);
    expect(isDailyTariffLookup('2026年10月',undefined,first?.pending)).toBe(true);
    const second=await answerPlatformTariff('2026年10月',first?.pending,asPort(port),scope,today);
    expect(second?.text).toContain('计费方式');
    expect(second?.text).not.toContain('0.900123');
    expect(isDailyTariffLookup('两部制',undefined,second?.pending)).toBe(true);
    const result=await answerPlatformTariff('两部制',second?.pending,asPort(port),scope,today);
    expect(result?.text).toContain('0.900123');
    expect(result?.text).toContain('月度电价公告');
    expect(result?.text).toContain('分时公告');
    expect(result?.card).toMatchObject({cityId:'zs',month:'2026-10',scopeType:'GLOBAL'});
    expect(await answerPlatformTariff('两部制',second?.pending,asPort(port),null,today)).toBeNull();
    expect(await answerPlatformTariff('2026年10月',{inputs:[text]},asPort(port),scope,today)).toBeNull();
  });
  it('目录追问允许补地点和改查字段，不把独立解释、假设、引用或操作当作查询条件',()=>{
    const prior={inputs:['2026年10月电价'],month:'2026-10',fields:[{id:'location',label:'用电地区',kind:'text' as const,required:true as const}]};
    for(const reply of ['中山','东莞市','各档单价是多少？','只看时段','全省通用','换成11月','下个月的电价是多少？']){
      expect(isDailyTariffLookup(reply,undefined,prior),reply).toBe(true);
    }
    for(const reply of ['电价是什么？','2026年10月为什么涨价？','两部制有什么好处？','请解释2026年10月工商业电价','如果采用两部制呢？','只查知识库，工商业电价是多少？','请引用“电价是多少？”','不要查询工商业电价','建个电价方案','明年电价会上涨吗？']){
      expect(isDailyTariffLookup(reply,undefined,prior),reply).toBe(false);
    }
    expect(isDailyTariffLookup('两部制')).toBe(false);
    expect(isDailyTariffLookup('2026年10月的电价比上月贵多少？')).toBe(false);
    expect(isDailyTariffLookup('给我查电价，2026年10月，工商业，1-10kV，两部制')).toBe(true);
    expect(isDailyTariffLookup('广州市2026年10月电价是什么？')).toBe(true);
    expect(isDailyTariffLookup('请说明两部制和单一制的差异',undefined,prior)).toBe(false);
  });
  it('改查下月不能继续返回上月电价',async()=>{
    const port=catalog();
    const first=await answerPlatformTariff('中山上个月电价',undefined,asPort(port),scope,today);
    const changed=await answerPlatformTariff('下个月的电价是多少？',first?.pending,asPort(port),scope,today);
    expect(port.navigation).toHaveBeenLastCalledWith(scope,'2026-12');
    expect(changed?.text).not.toContain('0.900123');
  });
  it('未识别的地点留在地点确认，未知地点和旧价格不互相替代',async()=>{
    const port=catalog();
    const first=await answerPlatformTariff('2026年10月工商业电价是多少？',undefined,asPort(port),scope,today);
    const unknown=await answerPlatformTariff('合成未收录地区',first?.pending,asPort(port),scope,today);
    expect(unknown?.pending?.locationPending).toBe(true);
    expect(port.geo).not.toHaveBeenCalled();
    const city=await answerPlatformTariff('中山',unknown?.pending,asPort(port),scope,today);
    expect(city?.text).toContain('计费方式');
  });
  it('山东实施公告绑定分时版本，不把网址或省级原件写进历史卡片',async()=>{
    const port=catalog();
    const region='aa2875ee-9c87-52f8-b654-57e057ee82ae';
    port.navigation.mockResolvedValueOnce({response:{regions:[{regionObjectId:region,displayName:'山东省',level:'PROVINCE'}]}});
    port.geo.mockResolvedValue({response:{status:'RESOLVED',priceAreaObjectId:implementation.data.priceAreaObjectId}});
    const query=await port.query();
    Object.assign(query.response,{record:implementation});
    port.query.mockResolvedValueOnce(query);
    const reply=await answerPlatformTariff('山东省2026年10月分时时段',undefined,asPort(port),scope,today);
    expect(reply?.text).toContain('威海市发展和改革委员会');
    expect(reply?.text).toContain('实施公告');
    expect(reply?.text).not.toMatch(/省政策原件|代理购电价表|https:/);
    expect(JSON.stringify(reply?.card)).not.toContain('https:');
    expect(reply?.card?.originals).toEqual([{kind:'TOU',releaseId:implementation.release.releaseId,
      areaId:implementation.data.priceAreaObjectId}]);
    expect(port.collection).not.toHaveBeenCalled();
  });
  it('只问分时时段不读取单价或追问电压计费方式', async () => {
    const port=catalog();
    const reply=await answerPlatformTariff('广州市2026年10月分时时段',undefined,asPort(port),scope,today);
    expect(reply?.pending).toBeUndefined();
    expect(reply?.text).toContain('10:00–12:00');
    expect(reply?.text).not.toMatch(/各档单价|计费方式|无法计算峰谷/);
    expect(port.collection).not.toHaveBeenCalled();
    expect(port.geo.mock.calls).toHaveLength(1);
    expect(reply?.card?.kind).toBe('TOU');
  });
  it('回答后更正地区或月份会重新查相应目录，同时保留未改的有效条件', async () => {
    const port=catalog();
    const first=await answerPlatformTariff('广州市2026年10月代理购电价，工商业，1-10kV，两部制',undefined,asPort(port),scope,today);
    const next=await answerPlatformTariff('改查东莞市',first?.context,asPort(port),scope,today);
    expect(next?.text).toContain('东莞市');
    expect(next?.text).not.toContain('广州市');
    expect(next?.card?.dimensions.billingMode).toBe('两部制');
    expect(port.geo).toHaveBeenLastCalledWith(scope,expect.objectContaining({dimensions:expect.objectContaining({cityObjectId:'dg'})}));
    port.collection.mockResolvedValueOnce({response:{items:[]}});
    const missing=await answerPlatformTariff('改为11月',next?.context,asPort(port),scope,today);
    expect(missing?.text).toContain('11 月');
    expect(missing?.text).not.toContain('0.900123');
    expect(port.collection).toHaveBeenLastCalledWith(scope,expect.objectContaining({month:'2026-11'}));
  });
  it('计费分类选项用结构化问题承接，缺值不写零，真实零仍可读', async () => {
    const port=catalog();
    const question=await answerPlatformTariff('东莞市2026年10月代理购电价',undefined,asPort(port),scope,today);
    expect(question?.pending?.fields).toEqual(expect.arrayContaining([expect.objectContaining({id:'billingMode',options:expect.arrayContaining([expect.objectContaining({value:'两部制'})])})]));
    const answer=await answerPlatformTariff('两部制',question?.pending,asPort(port),scope,today);
    expect(answer?.text).toContain('平 0');
    expect(answer?.text).toContain('尖 未公布');
    expect(answer?.card?.month).toBe('2026-10');
  });
  it('新来源范围、无关提问、非法月份和未知地区不会沿用旧价格', async () => {
    const port=catalog();
    const first=await answerPlatformTariff('广州市2026年10月代理购电价，两部制',undefined,asPort(port),scope,today);
    expect(await answerPlatformTariff('什么是逆变器？',first?.context,asPort(port),scope,today)).toBeNull();
    const badMonth=await answerPlatformTariff('改为2026年13月',first?.context,asPort(port),scope,today);
    expect(badMonth?.text).not.toContain('0.900123');
    const badRegion=await answerPlatformTariff('改查不存在市',first?.context,asPort(port),scope,today);
    expect(badRegion?.text).not.toContain('0.900123');
    const switched=await answerPlatformTariff('两部制',first?.context,asPort(port),{...scope,scopeType:'OEM',ownerOemId:'other'},today);
    expect(switched).toBeNull();
  });
  it('失败或停用不让旧结果或通用估价补位', async () => {
    const port=catalog();port.collection.mockResolvedValueOnce({response:{items:[{status:'STOPPED',record:null}]}} as never);
    const stopped=await answerPlatformTariff('广州市2026年10月代理购电价',undefined,asPort(port),scope,today);
    expect(stopped?.text).toContain('停用');expect(stopped?.text).not.toContain('0.900123');
    port.navigation.mockRejectedValueOnce(Error('network'));
    const failed=await answerPlatformTariff('广州市2026年10月代理购电价',undefined,asPort(port),scope,today);
    expect(failed?.text).toContain('读取失败');expect(failed?.text).not.toMatch(/大约|估计|0\.900123/);
  });
  it('按目录区分代理购电价和到户分时价，零电能量不变成未公布，查询措辞不当作价格分类',async()=>{
    const port=catalog();const values=await port.collection();
    for(const item of values.response.items)Object.assign(item.record.data,{agencyPurchasePriceCnyPerKwh:'0',priceComponent:'TOTAL_RETAIL_TOU'});
    port.collection.mockResolvedValue(values);
    const reply=await answerPlatformTariff('广州市2026年10月代理购电价格，两部制',undefined,asPort(port),scope,today);
    expect(reply?.text).toContain('代理购电价（元/kWh） 0');
    expect(reply?.text).toContain('到户分时单价');expect(reply?.text).not.toContain('TOTAL_RETAIL_TOU');
    expect(reply?.pending).toBeUndefined();
  });
  it('目录没有地区时明确缺目录，不反复让用户填写已经说出的地区',async()=>{
    const port=catalog();port.navigation.mockResolvedValue({response:{regions:[]}});
    const reply=await answerPlatformTariff('东莞市2026年10月分时时段',undefined,asPort(port),scope,today);
    expect(reply?.pending).toBeUndefined();expect(reply?.text).toContain('暂时没有可查询的电价');expect(reply?.text).not.toContain('请回复省市');
  });
  it('地区和年月同时更正时，未知地区及后续月份不能复用旧地区',async()=>{
    const port=catalog();const first=await answerPlatformTariff('广州市2026年10月代理购电价，两部制',undefined,asPort(port),scope,today);
    const missing=await answerPlatformTariff('改查不存在市 2026年11月',first?.context,asPort(port),scope,today);
    expect(missing?.pending?.fields?.[0]?.id).toBe('location');expect(missing?.text).not.toContain('0.900123');
    const next=await answerPlatformTariff('改为10月',missing?.pending,asPort(port),scope,today);
    expect(next?.text).not.toContain('0.900123');expect(next?.pending?.fields?.[0]?.id).toBe('location');
  });
  it('110千伏与不含税不能用包含关系选成10千伏或含税',async()=>{
    const port=catalog();const rows=await port.collection();
    for(const item of rows.response.items)Object.assign(item.record.data,{voltageLevel:'10千伏',taxIncluded:true});port.collection.mockResolvedValue(rows);
    for(const condition of ['110千伏','10千伏，不含税']){
      const answer=await answerPlatformTariff('广州市2026年10月代理购电价，两部制，'+condition,undefined,asPort(port),scope,today);
      expect(answer?.text).not.toContain('0.900123');expect(answer?.pending?.fields?.length).toBeGreaterThan(0);
    }
  });
  it.each(['广州市2026年10月代理购电单价是多少','广州市2026年10月电价是什么'])('实际单价问句进入确定性目录：%s',async message=>{
    const port=catalog();const reply=await answerPlatformTariff(message,undefined,asPort(port),scope,today);
    expect(reply).not.toBeNull();expect(port.collection).toHaveBeenCalled();
  });
  it.each(['分时时段','分时电价'])('时段停用独立于代理价展示：%s',async type=>{
    const port=catalog();port.query.mockResolvedValueOnce({response:{status:'STOPPED',record:null}} as never);
    const reply=await answerPlatformTariff('广州市2026年10月'+type+'，两部制',undefined,asPort(port),scope,today);
    expect(reply?.text).toContain('分时时段已停用');
  });
  it('follow-up asking the actual unit price stays in the catalog while tutorial questions can leave it',async()=>{
    const port=catalog();const first=await answerPlatformTariff('广州市2026年10月分时时段',undefined,asPort(port),scope,today);
    const next=await answerPlatformTariff('那单价呢？',first?.context,asPort(port),scope,today);
    expect(next?.pending?.fields?.[0]?.id).toBe('billingMode');
    expect(await answerPlatformTariff('如何查询分时电价？',next?.pending,asPort(port),scope,today)).toBeNull();
  });
  it('does not ask for an already stated location while only the month is missing',async()=>{
    const port=catalog();const reply=await answerPlatformTariff('查询东莞市的代理购电单价',undefined,asPort(port),scope,today);
    expect(reply?.pending?.fields?.map(f=>f.id)).toEqual(['month']);
  });
  it('invalid YYYY-MM clears the old month instead of returning its prices after a location answer',async()=>{
    const port=catalog();const first=await answerPlatformTariff('广州市2026年10月代理购电价，两部制',undefined,asPort(port),scope,today);
    const invalid=await answerPlatformTariff('改为2026-13',first?.context,asPort(port),scope,today);
    expect(invalid?.pending?.month).toBeUndefined();
    const next=await answerPlatformTariff('广州市',invalid?.pending,asPort(port),scope,today);
    expect(next?.text).not.toContain('0.900123');expect(next?.pending?.fields?.[0]?.id).toBe('month');
  });
});

describe('实时节点价专用通路（合成）',()=>{
  const row=(nodeId:string,displayName:string)=>({nodeId,displayName,countryCode:'CN',regionObjectId:'dg',sourceKind:'合成节点来源',releaseId:'release-'+nodeId,billingPeriod:'2026-10',summary:{yearMonth:'2026-10',sourceHourCount:744,missingHourCount:0,minimumPriceCnyPerKwh:'-0.05',maximumPriceCnyPerKwh:'1.2',bands:[{band:1,sourceHourCount:3,durationMinutes:180,averagePriceCnyPerKwh:'0'},{band:2,sourceHourCount:0,durationMinutes:0,averagePriceCnyPerKwh:null}]}});
  const spot=()=>({regions:vi.fn(async()=>({countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,regions:[{id:'cn',parentId:null,code:'CN',level:'COUNTRY',name:'中国'},{id:'gd',parentId:'cn',code:'44',level:'PROVINCE',name:'广东省'},{id:'dg',parentId:'gd',code:'dg',level:'CITY',name:'东莞市'},{id:'sz',parentId:'gd',code:'sz',level:'CITY',name:'深圳市'}]})),year:vi.fn(async()=>[row('a','合成节点甲'),row('b','合成节点乙')]),month:vi.fn(async()=>row('b','合成节点乙'))});
  it('只按当前地区与月份列节点，不用代理价；选择后读取原节点/原发布版本',async()=>{
    const port=catalog(),sp=spot();
    const first=await answerPlatformTariff('东莞市2026年10月实时节点电价',undefined,port as never,scope,today,sp as never);
    expect(first?.pending?.fields?.[0]?.options).toEqual(expect.arrayContaining([expect.objectContaining({value:'合成节点乙'})]));
    expect(port.collection).not.toHaveBeenCalled();
    const answer=await answerPlatformTariff('合成节点乙',first?.pending,port as never,scope,today,sp as never);
    expect(sp.month).toHaveBeenCalledWith(expect.objectContaining({nodeId:'b'}),'2026-10','release-b');
    expect(answer?.text).toContain('-0.05');expect(answer?.text).toContain('最低价档 0');expect(answer?.text).toContain('低价档 未公布');
    expect(answer?.text).not.toContain('深谷');
    expect(answer?.card).toMatchObject({kind:'SPOT',nodeId:'b',month:'2026-10'});
    const other=await answerPlatformTariff('改查深圳市',answer?.context,port as never,scope,today,sp as never);
    expect(other?.text).not.toContain('-0.05');expect(other?.text).toContain('暂无');
  });
  it('权限拒绝与版本不符不当成无数据，不向代理或模型回退',async()=>{
    const port=catalog(),sp=spot();sp.year.mockResolvedValueOnce([row('b','合成节点乙')]);sp.month.mockResolvedValueOnce({...row('b','合成节点乙'),billingPeriod:'2026-09'});
    const mismatch=await answerPlatformTariff('东莞市2026年10月实时节点电价',undefined,port as never,scope,today,sp as never);
    expect(mismatch?.text).toContain('更新');expect(mismatch?.text).not.toContain('-0.05');
    sp.year.mockRejectedValueOnce(Error('SPOT_HTTP_403'));
    const denied=await answerPlatformTariff('东莞市2026年10月实时节点电价',undefined,port as never,scope,today,sp as never);
    expect(denied?.text).toContain('当前账号不能查看');expect(denied?.text).not.toContain('暂无');expect(port.collection).not.toHaveBeenCalled();
  });
  it('retains an explicit node across month corrections and labels simulated references',async()=>{
    const port=catalog(),sp=spot();sp.year.mockResolvedValueOnce([{...row('b','合成节点乙'),sourceKind:'SIMULATED_REFERENCE'}]);sp.month.mockResolvedValueOnce({...row('b','合成节点乙'),sourceKind:'SIMULATED_REFERENCE'});
    const first=await answerPlatformTariff('东莞市2026年10月实时节点电价',undefined,port as never,scope,today,sp as never);
    expect(first?.text).toContain('模拟参考');expect(first?.text).not.toContain('真实节点');
    const nextRow={...row('a','合成节点甲'),billingPeriod:'2026-11',summary:{...row('a','合成节点甲').summary,yearMonth:'2026-11'}};
    sp.year.mockResolvedValueOnce([nextRow]);
    const next=await answerPlatformTariff('改查11月',first?.context,port as never,scope,today,sp as never);
    expect(next?.text).toContain('原节点');expect(next?.pending?.fields?.[0]?.id).toBe('node');expect(sp.month).toHaveBeenCalledTimes(1);
  });
});
