"""A spreadsheet goes in the same way for every kind of base data: compare, submit, the owner publishes."""
import asyncio
from decimal import Decimal
from io import BytesIO

import pytest
from openpyxl import load_workbook

from yhcpower_platform.admin_staff.policy import Person, change, refusal
from yhcpower_platform.data_import import workbook
from yhcpower_platform.data_import.kinds import Column, ImportError_, Kind, Parameter, number_text
from yhcpower_platform.data_import.proxy_tariff import ProxyTariffMonth, data_patch, record_values
from yhcpower_platform.data_import.service import ImportService, InMemoryBatchStore

OWNER = Person('00000000-0000-4000-8000-000000000001', '负责人', True)
STAFF = Person('00000000-0000-4000-8000-000000000002', '小王', False, ('DATA',))


class Prices(Kind):
    key, title, page = 'prices', '示例电价', 'prices'
    parameters = (Parameter('month', '月份', r'[0-9]{4}-[0-9]{2}', '2026-09'),)
    columns = (Column('area', '价区', identity=True, required=True), Column('price', '平价', kind='number', minimum=Decimal(0)),
               Column('note', '备注'))

    def __init__(self):
        self.rows = {('甲',): {'area': '甲', 'price': '0.5', 'note': ''}, ('乙',): {'area': '乙', 'price': '0.6', 'note': '旧'}}
        self.applied = []

    async def current(self, parameters):
        return [{'values': dict(values), 'ref': key[0]} for key, values in self.rows.items()]

    async def apply(self, parameters, added, changed, *, source, actor_id):
        self.applied.append((source, actor_id, len(added), [row['ref'] for row in changed]))
        for row in [*added, *changed]:
            self.rows[(row['values']['area'],)] = {**self.rows.get((row['values']['area'],), {}), **row['values']}


def sheet(kind, rows, *, drop=()):
    raw = workbook.write(kind, rows)
    if not drop:
        return raw
    book = load_workbook(BytesIO(raw))
    page = book.worksheets[0]
    for index in sorted((i for i, c in enumerate(kind.columns, 1) if c.field in drop), reverse=True):
        page.delete_cols(index)
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def run(scenario):
    return asyncio.run(scenario)


def test_numbers_have_one_spelling():
    assert [number_text(v) for v in (0.65, '0.650', '1,234.50', 0, None, '')] == ['0.65', '0.65', '1234.5', '0', '', '']


def test_download_holds_what_is_published_and_reads_back_as_unchanged():
    async def scenario():
        kind = Prices()
        service = ImportService([kind], InMemoryBatchStore())
        name, raw = await service.workbook('prices', {'month': '2026-09'}, filled=True)
        assert name == '示例电价-2026-09-当前数据.xlsx'
        batch = await service.preview('prices', {'month': '2026-09'}, raw, name, STAFF)
        assert batch['counts'] == {'added': 0, 'changed': 0, 'same': 2, 'errors': 0, 'untouched': 0}
        with pytest.raises(ImportError_) as nothing:
            await service.submit(batch['batchId'], STAFF)
        assert nothing.value.code == 'IMPORT_NOTHING_TO_DO'
        with pytest.raises(ImportError_) as month:
            await service.workbook('prices', {}, filled=False)
        assert month.value.code == 'IMPORT_PARAMETER_INVALID'
    run(scenario())


def test_each_line_is_new_changed_same_or_explained():
    async def scenario():
        kind = Prices()
        service = ImportService([kind], InMemoryBatchStore())
        raw = sheet(kind, [{'area': '甲', 'price': '0.55', 'note': ''}, {'area': '乙', 'price': '0.6', 'note': '旧'},
                           {'area': '丙', 'price': '0.7', 'note': ''}, {'area': '丙', 'price': '0.8', 'note': ''},
                           {'area': '', 'price': '0.1', 'note': ''}])
        batch = await service.preview('prices', {'month': '2026-09'}, raw, 'a.xlsx', STAFF)
        assert batch['counts'] == {'added': 1, 'changed': 1, 'same': 1, 'errors': 2, 'untouched': 0}
        by_line = {row['line']: row for row in batch['rows']}
        assert by_line[2]['changes'] == [{'label': '平价', 'before': '0.5', 'after': '0.55'}]
        assert by_line[5]['message'] == '和第 4 行是同一条数据，请只保留一行'
        assert by_line[6]['message'] == '“价区”没有填写'
        assert [row['status'] for row in batch['rows']][:2] == ['ERROR', 'ERROR']   # what needs fixing comes first
        with pytest.raises(ImportError_) as errors:
            await service.publish(batch['batchId'], OWNER)
        assert errors.value.code == 'IMPORT_HAS_ERRORS' and kind.applied == []
    run(scenario())


def test_staff_submit_the_owner_publishes_and_can_put_it_back():
    async def scenario():
        kind = Prices()
        service = ImportService([kind], InMemoryBatchStore())
        raw = sheet(kind, [{'area': '甲', 'price': '0.55'}, {'area': '丙', 'price': '0.7'}], drop=('note',))
        batch = await service.preview('prices', {'month': '2026-09'}, raw, '九月.xlsx', STAFF)
        assert await service.list('prices') == []                    # an upload nobody submitted is not a record yet
        waiting = await service.submit(batch['batchId'], STAFF)
        assert waiting['status'] == 'WAITING' and kind.applied == []
        kind.rows[('甲',)]['price'] = '0.55'                          # somebody fixed it by hand meanwhile
        done = await service.publish(batch['batchId'], OWNER)
        assert done['status'] == 'PUBLISHED' and done['publishedByName'] == '负责人' and done['uploadedByName'] == '小王'
        assert done['counts']['changed'] == 0 and kind.applied == [('表格导入：九月.xlsx', OWNER.user_id, 1, [])]
        assert kind.rows[('乙',)]['note'] == '旧'                     # a column left out of the sheet is left alone
        with pytest.raises(ImportError_) as twice:
            await service.publish(batch['batchId'], OWNER)
        assert twice.value.status == 409
        with pytest.raises(ImportError_) as added_only:
            await service.revert(batch['batchId'], OWNER)
        assert added_only.value.code == 'IMPORT_NOTHING_TO_REVERT'

        second = await service.preview('prices', {'month': '2026-09'}, sheet(kind, [{'area': '乙', 'price': '0.9', 'note': '新'}]), 'b.xlsx', OWNER)
        await service.publish(second['batchId'], OWNER)
        back = await service.revert(second['batchId'], OWNER)
        assert back['status'] == 'PREVIEW' and back['fileName'] == '撤回：b.xlsx' and back['counts']['changed'] == 1
        await service.publish(back['batchId'], OWNER)
        assert kind.rows[('乙',)] == {'area': '乙', 'price': '0.6', 'note': '旧'}
        assert {item['fileName'] for item in await service.list('prices')} == {'九月.xlsx', 'b.xlsx', '撤回：b.xlsx'}
        assert (await service.withdraw((await service.preview('prices', {'month': '2026-09'}, raw, 'c.xlsx', STAFF))['batchId'], STAFF))['status'] == 'WITHDRAWN'
    run(scenario())


def test_a_wrong_file_is_explained_not_guessed():
    async def scenario():
        kind = Prices()
        service = ImportService([kind], InMemoryBatchStore())
        for raw, code in ((b'not a workbook', 'IMPORT_XLSX_REQUIRED'), (sheet(kind, [{'area': '甲'}], drop=('area',)), 'IMPORT_HEADER_MISMATCH'),
                          (sheet(kind, []), 'IMPORT_EMPTY')):
            with pytest.raises(ImportError_) as refused:
                await service.preview('prices', {'month': '2026-09'}, raw, 'x.xlsx', STAFF)
            assert refused.value.code == code
        bad = await service.preview('prices', {'month': '2026-09'}, sheet(kind, [{'area': '甲', 'price': '-1'}]), 'x.xlsx', STAFF)
        assert bad['rows'][0]['message'] == '“平价”不能小于 0'
    run(scenario())


def test_staff_may_upload_and_submit_but_only_the_owner_publishes():
    base = '/api/v2/admin/data-imports/'
    batch = base + 'batches/11111111-1111-4111-8111-111111111111'
    assert refusal(STAFF, 'POST', base + 'proxy-tariffs/preview') is None
    assert refusal(STAFF, 'POST', batch + '/submit') is None
    assert refusal(STAFF, 'DELETE', batch) is None
    assert refusal(STAFF, 'POST', batch + '/publish') == 'ADMIN_OWNER_REQUIRED'
    assert refusal(Person('x', '小李', False, ('CONTENT',)), 'POST', batch + '/submit') == 'ADMIN_ROLE_REQUIRED'
    assert change('POST', batch + '/publish')[:2] == ('表格导入', '发布')
    assert change('DELETE', batch)[:2] == ('表格导入', '撤回导入')


def test_proxy_tariff_rows_change_only_what_was_edited():
    record = {'release': {}, 'data': {
        'sourceWorkbookSha256': '0' * 64, 'userCategory': '工商业用电', 'userType': None, 'billingMode': '两部制', 'voltageLevel': '10千伏',
        'taxIncluded': True, 'agencyPurchasePriceCnyPerKwh': '0.4000', 'rates': [{'tierCode': 'FLAT', 'energyPrice': '0.650'}],
        'components': [{'componentCode': 'LINE_LOSS_FEE', 'energyPrice': '0.01'}], 'pendingComponentCodes': ['SYSTEM_OPERATION_FEE'],
        'capacityPriceCnyPerKvaMonth': 22, 'demandPriceCnyPerKwMonth': None}}
    before = record_values(record, '上海电网')
    assert before['FLAT'] == '0.65' and before['agencyPurchasePriceCnyPerKwh'] == '0.4' and before['userType'] == '' and before['taxIncluded'] == '是'
    after = {**before, 'FLAT': '0.7', 'LINE_LOSS_FEE': '', 'SYSTEM_OPERATION_FEE': '0.02', 'agencyPurchasePriceCnyPerKwh': '0.41',
             'capacityPriceCnyPerKvaMonth': ''}
    assert data_patch(record['data'], before, after) == {
        'agencyPurchasePriceCnyPerKwh': '0.41', 'capacityPriceCnyPerKvaMonth': None,
        'rates': [{'tierCode': 'FLAT', 'energyPrice': '0.7'}],
        'components': [{'componentCode': 'LINE_LOSS_FEE', 'energyPrice': None}, {'componentCode': 'SYSTEM_OPERATION_FEE', 'energyPrice': '0.02'}],
        'pendingComponentCodes': []}
    assert data_patch(record['data'], before, dict(before)) == {}
    # A row made on the page keeps its agency price among the components.
    assert data_patch({'components': []}, {}, {'agencyPurchasePriceCnyPerKwh': '0.4'}) == {
        'components': [{'componentCode': 'AGENCY_PURCHASE_PRICE', 'energyPrice': '0.4'}]}
    assert [c.header for c in ProxyTariffMonth.columns if c.identity] == ['价区', '用电分类', '代理购电类型', '计价方式', '电压等级', '是否含税']


def test_tou_cells_are_half_hours_and_other_months_keep_their_numbers():
    from yhcpower_platform.data_import.tou_plan import SLOTS, TouPlanMonth, month_periods, slot_values
    period = lambda month, start, end, tier, order, day='ALL_DAYS': dict(
        month=month, dayTypeCode=day, startMinute=start, endMinute=end, tierCode=tier, order=order)
    plan = [period(8, 0, 1440, 'FLAT', 1), period(9, 0, 480, 'VALLEY', 2), period(9, 480, 1410, 'PEAK', 3), period(9, 1410, 1440, 'SHARP', 4)]
    cells = slot_values(plan, 9)
    assert len(SLOTS) == 48 and (cells['00:00'], cells['07:30'], cells['08:00'], cells['23:00'], cells['23:30']) == ('谷', '谷', '峰', '峰', '尖')
    assert month_periods(cells, 9, plan) == plan[1:]                      # unchanged cells give back the same periods
    edited = {**cells, '12:00': '深谷', '12:30': '低谷'}                   # the longer names are understood too
    assert month_periods(edited, 9, plan) == [
        period(9, 0, 480, 'VALLEY', 2), period(9, 480, 720, 'PEAK', 3), period(9, 720, 750, 'DEEP_VALLEY', 4),
        period(9, 750, 780, 'VALLEY', 5), period(9, 780, 1410, 'PEAK', 6), period(9, 1410, 1440, 'SHARP', 7)]
    assert slot_values([period(9, 0, 1440, 'FLAT', 1, 'WORKDAY')], 9) is None
    assert slot_values([period(9, 0, 15, 'FLAT', 1), period(9, 15, 1440, 'PEAK', 2)], 9) is None

    class Catalog:
        class repository:
            @staticmethod
            async def month_range_keys(catalog_type, country):
                return {'touSources': {'a-sz': 'a-gd'}}

        @staticmethod
        async def month_records(catalog_type, request):
            return [{'release': {'releaseId': 'r1', 'status': 'PUBLISHED'}, 'data': {'priceAreaObjectId': 'a-gd', 'displayName': '广东', 'periods': plan}}]

    async def areas():
        return [dict(object_id=o, release_id=o, display_name=n, business_month='2023-01', business_end_month=None)
                for o, n in (('a-gd', '广东省网'), ('a-sz', '深圳'), ('a-new', '新价区'))]

    async def scenario():
        kind = TouPlanMonth(Catalog, areas)
        rows = await kind.current({'month': '2026-09'})
        assert rows[0]['ref'] == 'r1' and rows[0]['values']['area'] == '广东省网' and 'blocked' not in rows[0]
        check = await kind.checker({'month': '2026-09'})
        full = {**cells, 'displayName': '名'}
        assert check({**full, 'area': '广东省网'}) is None
        assert check({**full, 'area': '深圳'}) == '这个价区使用所在省的分时时段，不需要单独填写，请删除这一行'
        assert '不存在' in check({**full, 'area': '别处'})
        assert check({**full, 'area': '广东省网', '03:00': '低'}) == '03:00 等 1 个时间格没有填或填的不是“尖、峰、平、谷、深谷”'
        assert check({**cells, 'area': '新价区'}) == '请填写“方案名称”'
    run(scenario())


def test_published_rows_left_as_they_are_never_stop_an_upload_and_strangers_can_be_refused():
    from yhcpower_platform.data_import.service import compare

    class Fixed(Prices):
        unknown = '找不到这一行'

    kind = Fixed()
    current = [{'values': {'area': '甲', 'price': '-5', 'note': ''}}]        # old data that today's check would refuse
    refuse = lambda values: '价格不对'
    rows = compare(kind, refuse, [{'line': 2, 'values': {'area': '甲', 'price': '-5', 'note': ''}},
                                  {'line': 3, 'values': {'area': '丁', 'price': '1', 'note': ''}}], current)
    assert [(row['status'], row['message']) for row in rows] == [('SAME', ''), ('ERROR', '找不到这一行')]
    assert compare(kind, refuse, [{'line': 2, 'values': {'area': '甲', 'price': '1', 'note': ''}}], current)[0]['message'] == '价格不对'


def test_pv_reference_hours_go_region_by_region_and_parents_first():
    from yhcpower_platform.data_import.pv_reference import PvReferenceHours
    from yhcpower_platform.weather_resource.reference_hours import ReferenceHoursError

    def item(identity, parent, level, name, hours=None, inherited=None, weather='v1'):
        return dict(regionObjectId=identity, parentRegionObjectId=parent, level=level, displayName=name, resourceVersion=weather,
                    referenceHours=hours, resourceHours='1000.1234210576' if hours else None, correctionRatio='1.09986421882' if hours else None,
                    sourceNote='公报' if hours and not inherited else '', sourceKind='EXISTING_REFERENCE' if hours else 'MISSING',
                    inheritedFrom=inherited, draftRevision=0, draft=None)

    class Reference:
        def __init__(self):
            self.calls, self.revision = [], 7
            self.items = [item('p', None, 'PROVINCE', '广东省', '1100.0'),
                          item('c', 'p', 'CITY', '韶关市', '1100.0', dict(regionObjectId='p', displayName='广东省', level='PROVINCE')),
                          item('x', 'c', 'COUNTY', '乐昌市', None, None, None)]

        async def list(self, country, year, month, province=None):
            assert (country, year, month) == ('CN', 2024, '2026-12')
            return dict(revision=self.revision, items=[self.items[0]] if province is None else self.items)

        async def save(self, country, year, month, region, revision, draft_revision, value, actor):
            if region == 'c' and value['hours'] == '9':
                raise ReferenceHoursError('WEATHER_REFERENCE_BASELINE_MISSING', 409)
            assert revision == self.revision
            self.calls.append(('save', region, value)); self.revision += 1
            return dict(revision=self.revision, item=dict(draftRevision=draft_revision + 1))

        async def publish(self, country, year, month, region, revision, draft_revision, actor):
            assert revision == self.revision and draft_revision == 1
            self.calls.append(('publish', region)); self.revision += 1
            return dict(revision=self.revision, item=dict(draftRevision=0))

    async def latest():
        return '2024'

    async def scenario():
        reference = Reference()
        kind = PvReferenceHours(reference, latest_year=latest, month=lambda: '2026-12')
        service = ImportService([kind], InMemoryBatchStore())
        assert (await service.describe())[0]['parameters'] == [{'name': 'year', 'label': '气候资料年份', 'example': '2024', 'value': '2024'}]
        name, raw = await service.workbook(kind.key, {'year': '2024'}, filled=True)
        book = load_workbook(BytesIO(raw))
        lines = [[cell.value for cell in line] for line in book.worksheets[0].iter_rows(min_row=2)]
        assert lines == [['广东省', None, None, 1100, '公报', '1000.12342', '1.099864', '已设置'],
                         ['广东省', '韶关市', None, None, None, '1000.12342', '1.099864', '沿用广东省']]      # no weather, no line
        same = await service.preview(kind.key, {'year': '2024'}, raw, name, OWNER)
        assert same['counts'] == {'added': 0, 'changed': 0, 'same': 1, 'errors': 0, 'untouched': 2}                # the unfilled city is not an upload line

        page = book.worksheets[0]
        page.cell(3, 4).value, page.cell(3, 5).value = 1200, '项目经验'
        page.cell(2, 4).value, page.cell(2, 7).value = 1160.5, '9.9'                                             # the grey column is not read
        for column, value in enumerate(('广东省', '韶关市', '乐昌市', 1000, '经验'), 1):
            page.cell(4, column).value = value
        for column, value in enumerate(('广东省', '梅州市', None, 1000, None), 1):
            page.cell(5, column).value = value
        out = BytesIO(); book.save(out)
        batch = await service.preview(kind.key, {'year': '2024'}, out.getvalue(), 'pv.xlsx', OWNER)
        problems = {row['label']: row['message'] for row in batch['rows'] if row['status'] == 'ERROR'}
        assert problems == {'广东省 / 韶关市 / 乐昌市': '这个地区还没有气候资料，不能设置参考值',
                            '广东省 / 梅州市': '找不到这个地区，请与下载表格里的省、市、区县名称保持一致'}
        page.delete_rows(4, 2)
        out = BytesIO(); book.save(out)
        batch = await service.preview(kind.key, {'year': '2024'}, out.getvalue(), 'pv.xlsx', OWNER)
        assert batch['counts']['changed'] == 2
        await service.publish(batch['batchId'], OWNER)
        assert reference.calls == [('save', 'p', {'hours': '1160.5', 'sourceNote': '公报'}), ('publish', 'p'),
                                   ('save', 'c', {'hours': '1200', 'sourceNote': '项目经验'}), ('publish', 'c')]

        page.cell(2, 4).value, page.cell(3, 4).value = 1170, 9
        out = BytesIO(); book.save(out)
        again = await service.preview(kind.key, {'year': '2024'}, out.getvalue(), 'pv.xlsx', OWNER)
        with pytest.raises(ImportError_) as partly:
            await service.publish(again['batchId'], OWNER)
        assert partly.value.message == '前 1 个地区已发布；广东省 韶关市：还没有资源计算值，服务器暂时无法计算，不能设置参考值'
    run(scenario())


def test_province_tables_keep_one_answer_per_month_and_rewrite_only_what_changed():
    from yhcpower_platform.data_import.kinds import Column, cell_text
    from yhcpower_platform.data_import.province_reference import ProvinceCarbon, StorageRevenue
    from datetime import date

    month = Column('m', '开始月份', kind='month')
    assert [cell_text(month, v) for v in ('2026-01', '2026/3', 202612.0, date(2026, 5, 1), None)] == ['2026-01', '2026-03', '2026-12', '2026-05', '']
    with pytest.raises(ValueError):
        cell_text(month, '202613')

    def record(release, obj, version, region, start, factor, end=None, status='PUBLISHED'):
        return {'release': dict(releaseId=release, objectId=obj, version=version, status=status, scopeType='GLOBAL', ownerOemId=None),
                'data': dict(countryCode='CN', regionObjectId=region, displayName='名', effectiveFromMonth=start, effectiveToMonthExclusive=end,
                             emissionFactorKgCo2PerKwh=factor, factorYear=2023, factorSource='公告', priceSource='全国', priceCnyPerTonne=None,
                             factorUnit='kgCO2/kWh', priceUnit='CNY/tCO2', priceSourceMode='NATIONAL_CEA_MONTHLY')}

    O1, O3 = '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333'

    class Catalog:
        def __init__(self):
            self.records = [record('r1', O1, 1, 'sh', '2025-12', '0.5000'), record('r2', O1, 2, 'sh', '2025-12', '0.5737'),
                            record('r3', O3, 1, 'bj', '2025-12', '0.6000')]
            self.drafts, self.published = [], []
            self.repository = self

        async def list(self, catalog_type):
            return self.records

        async def list_published_geo_options(self, country, at, **options):
            return {'regions': [dict(displayName='上海市', regionObjectId='sh', level='PROVINCE'), dict(displayName='北京市', regionObjectId='bj', level='PROVINCE'),
                                dict(displayName='浦东新区', regionObjectId='pd', level='COUNTY')]}

        async def create_draft(self, catalog_type, request, actor, *, schema_version):
            self.drafts.append((catalog_type, schema_version, request))
            return {'release': {'releaseId': f'd{len(self.drafts)}'}}

        async def publish(self, catalog_type, release_id, actor):
            self.published.append(release_id)

    async def scenario():
        catalog = Catalog()
        kind = ProvinceCarbon(catalog)
        current = await kind.current({})
        assert sorted((row['values']['province'], row['values']['emissionFactorKgCo2PerKwh'], row['ref']) for row in current) == [
            ('上海市', '0.5737', 'r2'), ('北京市', '0.6', 'r3')]                       # the newest version of each record
        check = await kind.checker({})
        row = {'province': '上海市', 'effectiveFromMonth': '2026-03', 'displayName': '新', 'emissionFactorKgCo2PerKwh': '0.55', 'factorYear': '2024', 'factorSource': '新公告'}
        assert check(row) is None
        assert '不能再添加更早的开始月份' in check({**row, 'effectiveFromMonth': '2024-01'})
        assert '找不到“浦东新区”' in check({**row, 'province': '浦东新区'})
        assert check({**row, 'factorYear': '二零二四'}) == '年份请填 4 位数字，例如 2023'
        assert check({**row, 'emissionFactorKgCo2PerKwh': ''}) == '请填写“碳排放因子”'

        before = next(item for item in current if item['ref'] == 'r3')['values']
        await kind.apply({}, [{'values': row}], [{'values': {**before, 'emissionFactorKgCo2PerKwh': '0.61'}, 'before': before, 'ref': 'r3'}],
                         source='表格导入：a.xlsx', actor_id=OWNER.user_id)
        assert catalog.published == ['d1', 'd2', 'd3']
        changed, closed, new = (request for _, _, request in catalog.drafts)
        assert str(changed.object_id) == O3 and str(closed.object_id) == O1 and changed.data['emissionFactorKgCo2PerKwh'] == '0.61' and changed.data['factorSource'] == '公告'
        assert closed.data['effectiveFromMonth'] == '2025-12' and closed.data['effectiveToMonthExclusive'] == '2026-03' and closed.data['emissionFactorKgCo2PerKwh'] == '0.5737'
        assert new.object_id is None and new.valid_from == '2026-03-01T00:00:00Z' and new.data == {
            'countryCode': 'CN', 'regionObjectId': 'sh', 'displayName': '新', 'effectiveFromMonth': '2026-03', 'effectiveToMonthExclusive': None,
            'emissionFactorKgCo2PerKwh': '0.55', 'factorYear': 2024, 'factorSource': '新公告', 'priceSource': None, 'priceCnyPerTonne': None,
            'factorUnit': 'kgCO2/kWh', 'priceUnit': 'CNY/tCO2', 'priceSourceMode': 'NATIONAL_CEA_MONTHLY'}
        assert new.source_refs[0].locator == '表格导入：a.xlsx'
        assert [c.header for c in StorageRevenue.columns] == ['省', '开始月份', '名称', '容量电价', '调峰参考时长', '容量租赁价', '调峰服务价', '调频里程价']
        assert (await StorageRevenue(catalog).checker({}))({'province': '上海市', 'effectiveFromMonth': '2026-03', 'peakReferenceDurationHours': '0'}) == '“调峰参考时长”必须大于 0'
    run(scenario())


def test_mechanism_prices_are_known_by_name_and_remarks_keep_their_lines():
    from yhcpower_platform.data_import.kinds import Column, cell_text
    from yhcpower_platform.data_import.mechanism_price import MechanismPrice
    from yhcpower_platform.data_import.service import compare

    remark = Column('notes', '备注')
    assert cell_text(remark, ' 第一行 \r\n第二行  有空格\n') == '第一行\n第二行 有空格'
    assert cell_text(Column('displayName', '名称', identity=True), '上海\n 光伏') == '上海 光伏'

    def record(release, obj, name, model, project, start, price, notes, **extra):
        return {'release': dict(releaseId=release, objectId=obj, version=1, status='PUBLISHED', scopeType='GLOBAL', ownerOemId=None),
                'data': dict(countryCode='CN', regionObjectId='sh', displayName=name, modelCode=model, projectType=project, effectiveFromMonth=start,
                             effectiveToMonthExclusive=None, mechanismPriceCnyPerKwh=price, eligibleRatio='0.9', executionYears=12,
                             coalBenchmarkCnyPerKwh='0.4155', currency='CNY', taxIncluded=None, notes=notes, **extra)}

    O1, O2 = '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'

    class Catalog:
        def __init__(self):
            # The second record was written before regions could be listed.
            self.records = [record('r1', O1, '上海 光伏 集中式', 'PV', 'UTILITY_SCALE', '2026-01', '0.4155', '增量参考\n比例按上限', applicableRegionObjectIds=['sh']),
                            record('r2', O2, '上海 风电 户用', 'WIND', 'RESIDENTIAL', '2026-01', '0.4000', None)]
            self.drafts, self.published, self.repository = [], [], self

        async def list(self, catalog_type):
            return self.records

        async def list_published_geo_options(self, country, at, **options):
            return {'regions': [dict(displayName='上海市', regionObjectId='sh', level='PROVINCE')]}

        async def create_draft(self, catalog_type, request, actor, *, schema_version):
            self.drafts.append((catalog_type, schema_version, request))
            return {'release': {'releaseId': f'd{len(self.drafts)}'}}

        async def publish(self, catalog_type, release, actor):
            self.published.append(release)

    async def scenario():
        catalog = Catalog()
        kind = MechanismPrice(catalog)
        current = await kind.current({})
        first = next(row['values'] for row in current if row['ref'] == 'r1')
        assert (first['modelCode'], first['projectType'], first['executionYears'], first['notes']) == ('光伏', '集中式', '12', '增量参考\n比例按上限')
        check = await kind.checker({})
        # What was downloaded, uploaded as it is, changes nothing.
        assert [row['status'] for row in compare(kind, check, [{'line': n, 'values': dict(row['values'])} for n, row in enumerate(current, 2)], current)] == ['SAME', 'SAME']
        assert '不能在表格里改' in check({**first, 'effectiveFromMonth': '2026-06'})
        assert check({**first, 'modelCode': '水电'}) == '“发电类型”请填 光伏 或 风电'
        assert check({**first, 'eligibleRatio': '1.2'}) == '“机制电量比例”不能大于 1'
        assert check({**first, 'effectiveToMonthExclusive': '2026-01'}) == '“结束月份”必须晚于“开始月份”'
        assert check({**first, 'executionYears': '十二'}) == '“执行年限”请填整数年，例如 12'
        new = {'province': '上海市', 'displayName': '上海 光伏 户用', 'modelCode': '光伏', 'projectType': '户用', 'effectiveFromMonth': '2026-06',
               'effectiveToMonthExclusive': '', 'mechanismPriceCnyPerKwh': '0.25', 'eligibleRatio': '0.8', 'executionYears': '10', 'coalBenchmarkCnyPerKwh': '', 'notes': ''}
        assert check(new) is None
        second = next(row['values'] for row in current if row['ref'] == 'r2')
        await kind.apply({}, [{'values': new}], [{'values': {**second, 'mechanismPriceCnyPerKwh': '0.41'}, 'before': second, 'ref': 'r2'}],
                         source='表格导入：a.xlsx', actor_id=OWNER.user_id)
        (_, version, changed), (_, _, added) = catalog.drafts
        assert version == '5.0.0' and catalog.published == ['d1', 'd2']
        assert str(changed.object_id) == O2 and changed.data['mechanismPriceCnyPerKwh'] == '0.41' and changed.data['modelCode'] == 'WIND'
        assert changed.data['applicableRegionObjectIds'] == ['sh'] and changed.data['executionYears'] == 12
        assert added.object_id is None and added.valid_from == '2026-06-01T00:00:00Z'
        assert {k: added.data[k] for k in ('modelCode', 'projectType', 'regionObjectId', 'applicableRegionObjectIds', 'executionYears', 'eligibleRatio',
                                           'effectiveToMonthExclusive', 'coalBenchmarkCnyPerKwh', 'currency')} == {
            'modelCode': 'PV', 'projectType': 'RESIDENTIAL', 'regionObjectId': 'sh', 'applicableRegionObjectIds': ['sh'], 'executionYears': 10,
            'eligibleRatio': '0.8', 'effectiveToMonthExclusive': None, 'coalBenchmarkCnyPerKwh': None, 'currency': 'CNY'}
    run(scenario())


def test_sheets_of_a_site_update_are_published_once_and_later_edits_stay(tmp_path, capsys):
    import json
    from yhcpower_platform.data_import import bundled

    async def scenario():
        kind = Prices()
        service = ImportService([kind], InMemoryBatchStore())
        (tmp_path / 'new.xlsx').write_bytes(sheet(kind, [{'area': '甲', 'price': '0.7'}, {'area': '丙', 'price': '0.8'}]))
        (tmp_path / 'same.xlsx').write_bytes(sheet(kind, [{'area': '乙', 'price': '0.6', 'note': '旧'}]))
        (tmp_path / 'broken.xlsx').write_bytes(sheet(kind, [{'area': '甲', 'price': '-1'}]))
        entries = [{'file': name, 'kind': 'prices', 'parameters': {'month': '2026-09'}} for name in ('new.xlsx', 'same.xlsx', 'broken.xlsx')]
        (tmp_path / 'index.json').write_text(json.dumps(entries), encoding='utf-8')
        assert await bundled.install(service, tmp_path) is False
        assert len(kind.applied) == 1 and kind.rows[('甲',)]['price'] == '0.7' and kind.rows[('丙',)]['price'] == '0.8'
        kind.rows[('甲',)]['price'], kind.rows[('乙',)]['price'] = '0.9', '0.95'
        (tmp_path / 'index.json').write_text(json.dumps(entries[:2]), encoding='utf-8')
        assert await bundled.install(service, tmp_path) is True
        assert len(kind.applied) == 1 and (kind.rows[('甲',)]['price'], kind.rows[('乙',)]['price']) == ('0.9', '0.95')
    run(scenario())
    assert '没有导入 broken.xlsx' in capsys.readouterr().out
