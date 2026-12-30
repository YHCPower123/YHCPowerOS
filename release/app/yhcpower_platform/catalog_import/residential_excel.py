"""Fixed single-sheet, value-only resident workbook; no formulas or external IO."""
from copy import deepcopy
from decimal import Decimal,InvalidOperation
from hashlib import sha256
from io import BytesIO
import json
from pathlib import PurePosixPath
import re
import stat
import zipfile
import zlib
from xml.etree import ElementTree

from openpyxl import Workbook,load_workbook
from openpyxl.styles import Font,PatternFill,Alignment
from openpyxl.utils import get_column_letter,column_index_from_string
from openpyxl.worksheet.datavalidation import DataValidation

from .residential_reference import reference_plan,collected_groups,region_label,business_data,digest
from ..catalog_runtime.models import CatalogRuntimeError
from ..tou_period import CatalogValidationIssue

MAX_BYTES=8*1024*1024
TITLE='居民电价标准导入模板 V1'
SHEET='居民电价'
HEADERS=('国家','地区','居民方案','生效月份','结束月份（不含）','季节名称','季节范围','阶梯',
    '下界kWh（不含）','上界kWh（含）','不分时价','峰价','平价','谷价','峰时段','平时段','谷时段','价格单位',
    '阶梯周期','周期锚点MM-DD','周期说明','税口径','适用价区','备注')
COUNTRIES={'中国':'CN','越南':'VN','CN':'CN','VN':'VN'}
CYCLES={'自然年':'CALENDAR_YEAR','计量年':'METERING_YEAR','账单月':'BILLING_MONTH','未知':'UNKNOWN','不适用':'NOT_APPLICABLE'}
TAX={'含税':'INCLUDED','不含税':'EXCLUDED','未知':'UNKNOWN'}


def fail(code,message,*,reason=None):
    issues=(CatalogValidationIssue(severity='BLOCK',code=reason,message=message,fieldPath='/'),) if reason else ()
    raise CatalogRuntimeError(code,message,status_code=413 if code=='IMPORT_FILE_TOO_LARGE' else 422,issues=issues)
def text(v):return '' if v is None else str(v).strip()


def season_range(s):
    a=s['applicability'];kind=a['kind']
    if kind=='ALL_YEAR':return '全年'
    if kind=='UNKNOWN':return '未知'
    if kind=='MONTHS':return ','.join(map(str,a['months']))
    return a['startMonthDay']+'至'+a['endMonthDayExclusive']


def season_name(s):
    label=season_range(s)
    return label+'月' if s['applicability']['kind']=='MONTHS' else label


def fact_text(f):return f['value'] if f['status']=='KNOWN' else {'UNKNOWN':'未知','NOT_APPLICABLE':'不适用'}[f['status']]
def period_text(p):
    if p['status']!='KNOWN':return {'UNKNOWN':'未知','NOT_APPLICABLE':'不适用'}[p['status']]
    def clock(n):return f'{n//60:02}:{n%60:02}'
    return ';'.join(clock(i['startMinute'])+'-'+clock(i['endMinute']) for i in p['intervals'])


def tariff_rows(group,areas):
    d=group['payload']['data'];cycle=d['cycle']
    for season in d['seasons']:
        for index,tier in enumerate(season['tiers'],1):
            yield [{'CN':'中国','VN':'越南'}[d['countryCode']],region_label(group),d['displayName'],
                d['effectiveFromMonth'],d['effectiveToMonthExclusive'],season_name(season),season_range(season),index,
                '未知' if tier['lowerExclusiveKwh']=='UNKNOWN' else tier['lowerExclusiveKwh'],
                '未知' if tier['upperInclusiveKwh']=='UNKNOWN' else tier['upperInclusiveKwh'] if tier['upperInclusiveKwh'] is not None else '不限',
                fact_text(tier['allDayPrice']),*[fact_text(tier['prices'][k]) for k in ('PEAK','FLAT','VALLEY')],
                *[period_text(season['periods'][k]) for k in ('PEAK','FLAT','VALLEY')],d['energyUnit'],
                next(k for k,v in CYCLES.items() if v==cycle['kind']),
                cycle.get('anchorMonthDay') or ('未知' if cycle['kind']=='METERING_YEAR' else ''),
                cycle.get('boundaryDescription',''),next(k for k,v in TAX.items() if v==d['taxTreatment']),
                areas[group['priceAreaObjectId']],'']


def style_tariff_sheet(sheet,*,input_rows=False):
    last_data_row=sheet.max_row
    sheet.freeze_panes='D3'
    sheet.auto_filter.ref=f'A2:X{10002 if input_rows else max(3,last_data_row)}'
    # Preset text before typing, including zero and decimal trailing zeroes.
    # Column styles also cover later appended rows; copy a row when extending
    # with another spreadsheet editor that does not inherit column formatting.
    widths=(10,22,32,14,18,16,23,9,19,19,16,16,16,16,31,31,31,17,15,19,34,12,28,32)
    for c,width in enumerate(widths,1):
        dimension=sheet.column_dimensions[get_column_letter(c)]
        dimension.width=width;dimension.number_format='0' if c==8 else '@'
    for row in sheet.iter_rows(max_row=max(502,last_data_row) if input_rows else last_data_row,max_col=24):
        for cell in row:
            cell.alignment=Alignment(vertical='top',wrap_text=True)
            if cell.row>=3:cell.number_format='0' if cell.column==8 else '@'
            else:
                cell.font=Font(color='FFFFFF',bold=True);cell.fill=PatternFill('solid',fgColor='174B70')
    sheet.row_dimensions[1].height=28;sheet.row_dimensions[2].height=36
    for row in range(3,last_data_row+1):sheet.row_dimensions[row].height=45
    for column,options in [('A','中国,越南'),('S','自然年,计量年,账单月,未知,不适用'),('V','含税,不含税,未知')]:
        dv=DataValidation(type='list',formula1='"'+options+'"');sheet.add_data_validation(dv);dv.add(f'{column}3:{column}10002')
    sheet.print_title_rows='1:2';sheet.print_options.horizontalCentered=True
    sheet.print_area=f'A1:X{max(last_data_row,12)}'


def template_bytes(country='CN',*,blank=False,collected=None):
    plan=reference_plan();book=Workbook();sheet=book.active;sheet.title=SHEET
    sheet.append([TITLE]);sheet.merge_cells('A1:X1');sheet.append(HEADERS)
    areas={r['release']['objectId']:r['data']['displayName'] for r in plan['geoSnapshot']['priceAreas']}
    ready=[g for g in plan['groups'] if g['status']=='READY_FOR_ADMIN' and g['payload']['data']['countryCode']==country]
    if collected is not None:
        ready=[g for g in collected if g['payload']['data']['countryCode']==country]
        areas.update({g['priceAreaObjectId']:g['priceAreaName'] for g in ready})
        identities=book.create_sheet('采集来源');identities.sheet_state='hidden'
        identities.append(['国家','地区','居民方案','生效月份','适用价区','采集组'])
        if not blank:
            for g in ready:
                d=g['payload']['data'];identities.append([country,region_label(g),d['displayName'],d['effectiveFromMonth'],g['priceAreaName'],g['sourceGroupId']])
    if not blank:
        for group in ready:
            for row in tariff_rows(group,areas):sheet.append(row)
    prefilled=sheet.max_row>2
    style_tariff_sheet(sheet,input_rows=True)
    notes=book.create_sheet('填写说明')
    lines=[TITLE,
        '已采居民电价：待预览确认后导入。主表为已采真实资料，请在后台预览并明确确认。' if prefilled else
        '空白模板：从主表第3行填写；先看独立的“填写示例（不导入）”工作表，该示例不会导入。',
        '只导入“居民电价”主表，每行一档；同一方案各档重复填写国家、地区、政策月份、季节和时段，无需技术UUID。',
        '新增一档可复制主表同方案的整行，再改阶梯编号、边界和价格；不要把不同地区或不同方案混作一组。',
        '前500行已预设文本格式，后续请复制整行保留格式。筛选覆盖第3至10002行；上传最多10000个数据行，超出请分文件。',
        '价格：十进制（0有效）、未知、不适用。空白是未填，不能当0或未知。阶梯边界可填“未知”；上界“不限”仅表示已知无上限。',
        '季节范围：全年、未知、6,7,8,9,10 或 11-01至03-01（右开，可跨年）。',
        '时段：08:00-22:00；多段用英文分号，例如22:00-24:00;00:00-08:00。',
        '政策月份YYYY-MM；开始空或早于2023归2023-01，原输入保留后台。结束月不含，空延续至下一明确版本。居民产品固定不足1kV。',
        '价格单位必填：中国为CNY/kWh，越南为VND/kWh；国家须与页面选择一致，切换国家后单独上传。',
        '逐行核对辅助列S-X；空白模板需自行填写阶梯周期、周期说明和适用价区等。税口径不明确填未知；计量年锚点不明确填未知。',
        '仅上传xlsx值表，不支持公式、宏或外部工作簿链接；错误按工作表/行/列显示。',
        '资料截至2026-10-02，不代表新核现行政策。原样上传已采模板会补齐缺项并跳过已有版本、保留用户修正；修改单元格仍需预览更新差异。额外适用条件仅后台备注。' if collected is not None else
        '资料截至2026-10-02，不代表新核现行政策。下列为当前国家的已采待处理资料，不随模板自动补数；其他国家请切换后查看。']
    for line in lines:notes.append([line]);notes.merge_cells(start_row=notes.max_row,start_column=1,end_row=notes.max_row,end_column=3)
    notes.append(['地区','方案','待处理原因'])
    for g in plan['groups'] if collected is None else []:
        if g['geographicBinding']['countryCode']==country and g['status']!='READY_FOR_ADMIN':
            notes.append([region_label(g),g['geographicBinding'].get('utilityScope') or '居民方案（待确认）',{'HOLD_SCOPE_CONTRACT':'适用范围尚未确认','HOLD_CYCLE_FACT':'阶梯周期尚未确认','HOLD_UNKNOWN_TIER_BOUNDARY':'阶梯上下界尚未确认'}[g['status']]])
    for col,width in [('A',42),('B',55),('C',32)]:notes.column_dimensions[col].width=width
    for row in notes:
        notes.row_dimensions[row[0].row].height=45
        for cell in row:cell.alignment=Alignment(wrap_text=True,vertical='top')
    notes.freeze_panes=f'A{len(lines)+2}'
    notes['A1'].font=Font(bold=True,size=14,color='174B70')
    example=book.create_sheet('填写示例（不导入）')
    example.append(['格式示例（本页不导入）：摘自已采浙江资料，核验截至2026-10-02；填写自己的数据时请核对地区与政策。'])
    example.merge_cells('A1:X1');example.append(HEADERS)
    sample=next(g for g in plan['groups'] if g['status']=='READY_FOR_ADMIN' and region_label(g)=='浙江省')
    for row in tariff_rows(sample,areas):example.append(row)
    style_tariff_sheet(example)
    out=BytesIO();book.save(out);return out.getvalue()


def inspect_zip(raw):
    if len(raw)>MAX_BYTES:fail('IMPORT_FILE_TOO_LARGE','Excel文件超过8MiB上限。')
    try:
        with zipfile.ZipFile(BytesIO(raw)) as archive:
            entries=archive.infolist();names=[i.filename for i in entries]
            paths=[i.filename[:-1] if i.is_dir() else i.filename for i in entries]
            if len(entries)>2000 or len(paths)!=len(set(paths)):raise ValueError()
            total=0
            for info in entries:
                name=info.filename;directory=info.is_dir();entry=name[:-1] if directory else name;path=PurePosixPath(entry)
                if (not entry or name!=info.orig_filename or path.is_absolute() or '..' in path.parts or
                    '\\' in name or ':' in name or path.as_posix()!=entry or len(path.parts)>16 or info.flag_bits&1):raise ValueError()
                kind=stat.S_IFMT(info.external_attr>>16)
                if kind not in (0,stat.S_IFDIR if directory else stat.S_IFREG) or info.external_attr&0x400:raise ValueError()
                if not directory and info.external_attr&0x10:raise ValueError()
                lower=name.lower()
                if lower.startswith('xl/externallinks/'):
                    fail('IMPORT_FILE_INVALID','工作簿含外部链接。',reason='IMPORT_EXTERNAL_LINK')
                if 'vbaproject' in lower or any(lower.startswith('xl/'+part+'/') for part in ('macrosheets','dialogsheets','activex','embeddings')):
                    fail('IMPORT_FILE_INVALID','工作簿含不支持的宏或嵌入内容。',reason='IMPORT_ACTIVE_CONTENT')
                total+=info.file_size
                if total>32*1024*1024 or info.file_size>16*1024*1024 or info.file_size>max(1,info.compress_size)*250:raise ValueError()
                if directory:
                    # Excel editors may emit explicit empty directories. Validate
                    # them before skipping XML checks; never ignore hidden payload.
                    empty_size={zipfile.ZIP_STORED:0,zipfile.ZIP_DEFLATED:2}.get(info.compress_type)
                    if info.file_size!=0 or info.CRC!=0 or empty_size is None or info.compress_size!=empty_size:raise ValueError()
                content=archive.read(info)
                if len(content)!=info.file_size:raise ValueError()
                if directory:
                    if content:raise ValueError()
                    continue
                # Value-only OOXML. Relationships may point at any filename;
                # accepting arbitrary binary parts would let XML bypass checks.
                if not lower.endswith(('.xml','.rels')):raise ValueError()
                if lower.endswith(('.xml','.rels')):
                    xml=content.decode('utf-8-sig')
                    if '\x00' in xml or '<!DOCTYPE' in xml.upper() or '<!ENTITY' in xml.upper():
                        fail('IMPORT_FILE_INVALID','工作簿内部数据无法读取。',reason='IMPORT_XML_INVALID')
                    if name=='[Content_Types].xml' and any(marker in xml.lower() for marker in ('macroenabled','macrosheet','activex','oleobject')):
                        fail('IMPORT_FILE_INVALID','工作簿含不支持的宏或嵌入内容。',reason='IMPORT_ACTIVE_CONTENT')
                    if name.endswith('.rels') and re.search(r'TargetMode\s*=\s*["\x27]External["\x27]',xml,re.I):
                        fail('IMPORT_FILE_INVALID','工作簿含外部链接。',reason='IMPORT_EXTERNAL_LINK')
                    nodes=0;last_row=0;active_row=None;last_column=0
                    for event,element in ElementTree.iterparse(BytesIO(content),events=('start','end')):
                        local=element.tag.rsplit('}',1)[-1]
                        if event=='start':
                            if any(any(marker in value.lower() for marker in ('macroenabled','macrosheet','activex','oleobject','vbaproject')) for attr,value in element.attrib.items() if attr in ('ContentType','Type')):
                                fail('IMPORT_FILE_INVALID','工作簿含不支持的宏或嵌入内容。',reason='IMPORT_ACTIVE_CONTENT')
                            if local=='row':
                                number=int(element.attrib.get('r','0'))
                                if active_row is not None or not last_row<number<=10002:raise ValueError()
                                last_row=active_row=number;last_column=0
                            if local=='c':
                                coordinate=re.fullmatch(r'([A-Z]{1,3})([1-9][0-9]{0,4})',element.attrib.get('r',''))
                                if not coordinate or int(coordinate[2])!=active_row:raise ValueError()
                                column=column_index_from_string(coordinate[1])
                                if not last_column<column<=64:raise ValueError()
                                last_column=column
                            continue
                        nodes+=1
                        if nodes>400000:raise ValueError()
                        if local=='f':fail('IMPORT_FILE_INVALID','工作簿含公式。',reason='IMPORT_FORMULA_UNSUPPORTED')
                        if element.attrib.get('TargetMode','').lower()=='external':
                            fail('IMPORT_FILE_INVALID','工作簿含外部链接。',reason='IMPORT_EXTERNAL_LINK')
                        if local=='row' and not 1<=int(element.attrib.get('r','0'))<=10002:raise ValueError()
                        if local=='c':
                            coordinate=re.fullmatch(r'([A-Z]{1,3})([1-9][0-9]{0,4})',element.attrib.get('r',''))
                            if not coordinate or column_index_from_string(coordinate[1])>64 or int(coordinate[2])>10002:raise ValueError()
                        if local=='row':active_row=None
                        element.clear()
            if '[Content_Types].xml' not in names or 'xl/workbook.xml' not in names:raise ValueError()
    except (UnicodeError,ElementTree.ParseError):
        fail('IMPORT_FILE_INVALID','工作簿内部数据无法读取。',reason='IMPORT_XML_INVALID')
    except (ValueError,zipfile.BadZipFile,zlib.error,RuntimeError,KeyError,NotImplementedError):
        fail('IMPORT_FILE_INVALID','工作簿文件结构不受支持或已损坏。',reason='IMPORT_ARCHIVE_INVALID')


def read_workbook(raw):
    inspect_zip(raw);file_sha=sha256(raw).hexdigest();plan=reference_plan()
    try:book=load_workbook(BytesIO(raw),read_only=True,data_only=False,keep_links=False)
    except Exception:fail('IMPORT_FILE_INVALID','无法读取工作簿内容。',reason='IMPORT_WORKBOOK_UNREADABLE')
    try:
        if SHEET not in book.sheetnames or len(book.sheetnames)>6:fail('IMPORT_TEMPLATE_INVALID','缺少居民电价主表或工作表数量超限。')
        main_columns=0
        for sheet in book:
            sheet.reset_dimensions()  # Declared dimensions can hide real rows.
            count=0
            for row in sheet:
                for cell in row:
                    count+=1
                    if count>300000:fail('IMPORT_FILE_TOO_LARGE','工作表单元格数量超限。')
                    if cell.data_type=='f':fail('IMPORT_FILE_INVALID','工作簿含公式。',reason='IMPORT_FORMULA_UNSUPPORTED')
                    if isinstance(cell.value,str) and len(cell.value)>8192:fail('IMPORT_FILE_TOO_LARGE','单元格文本过长。')
                    if sheet.title==SHEET and cell.value is not None:main_columns=max(main_columns,cell.column)
        sheet=book[SHEET]
        if sheet['A1'].value!=TITLE or tuple(c.value for c in next(sheet.iter_rows(min_row=2,max_row=2,max_col=24)))!=HEADERS:
            fail('IMPORT_TEMPLATE_INVALID','模板版本或中文表头不匹配，请下载当前模板。')
        if main_columns>24:fail('IMPORT_TEMPLATE_INVALID','主表有未定义的额外列。')
        rows=[(n,tuple(c.value for c in row)) for n,row in enumerate(sheet.iter_rows(min_row=3,max_col=24),3) if any(c.value is not None for c in row)]
        source_rows=list(book['采集来源'].iter_rows(min_row=2,max_col=6,values_only=True)) if '采集来源' in book.sheetnames else []
    except CatalogRuntimeError:raise
    except Exception:fail('IMPORT_FILE_INVALID','无法读取工作簿内容。',reason='IMPORT_WORKBOOK_UNREADABLE')
    finally:book.close()
    if not rows:fail('IMPORT_TEMPLATE_INVALID','主表没有数据行。')
    references={(g['payload']['data']['countryCode'],region_label(g),g['payload']['data']['displayName'],g['payload']['data']['effectiveFromMonth']):g
        for g in plan['groups'] if g['status']=='READY_FOR_ADMIN'}
    sources={g['groupId']:g for g in collected_groups()};collected_refs={}
    for values in source_rows:
        country,region,name,month,area,gid=map(text,values)
        source=sources.get(gid)
        if source is None or (country,region,name,month)!=(source['data']['countryCode'],region_label(source),source['data']['displayName'],source['data']['effectiveFromMonth']):
            fail('IMPORT_TEMPLATE_INVALID','采集来源索引已改变，请重新下载模板。')
        key=(country,region,name,month,area)
        if key in collected_refs:fail('IMPORT_TEMPLATE_INVALID','采集来源索引重复。')
        collected_refs[key]={**source,'sourceGroupId':gid,'groupId':gid+'@'+digest(area)[:16],'payload':{'data':deepcopy(source['data'])}}
    groups={};issues=[]
    def issue(row,col,code,message):
        value={'sheet':SHEET,'row':row,'column':HEADERS[col],'code':code,'message':message}
        issues.append(value);return value
    def decimal(v,row,col):
        value=format(Decimal(str(v)),'f') if type(v) in (int,float) else text(v)
        try:
            if not value or not re.fullmatch(r'\d+(?:\.\d+)?',value):raise ValueError()
            if not Decimal(value).is_finite():raise ValueError()
            return value
        except (ValueError,InvalidOperation):issue(row,col,'DECIMAL_REQUIRED','请填写非负十进制数，0有效。');return '0'
    def fact(v,row,col):
        value=text(v)
        if value in ('未知','不适用'):return {'status':'UNKNOWN' if value=='未知' else 'NOT_APPLICABLE','value':None}
        if not value:issue(row,col,'REQUIRED_FACT','空白不能表示0、未知或不适用；请明确填写。');return {'status':'UNKNOWN','value':None}
        return {'status':'KNOWN','value':decimal(v,row,col)}
    def period(v,row,col):
        value=text(v)
        if value in ('未知','不适用'):return {'status':'UNKNOWN' if value=='未知' else 'NOT_APPLICABLE','intervals':[]}
        found=[]
        for part in value.split(';'):
            match=re.fullmatch(r'(\d{2}):([0-5]\d)-(\d{2}):([0-5]\d)',part.strip())
            if not match:issue(row,col,'PERIOD_REQUIRED','请填写明确时段，或未知/不适用。');return {'status':'UNKNOWN','intervals':[]}
            start=int(match[1])*60+int(match[2]);end=int(match[3])*60+int(match[4])
            if not 0<=start<end<=1440:issue(row,col,'PERIOD_INVALID','时段须在00:00—24:00内；跨午夜拆两段。');return {'status':'UNKNOWN','intervals':[]}
            found.append({'startMinute':start,'endMinute':end})
        return {'status':'KNOWN','intervals':found}
    def season(v,row):
        value=text(v)
        if value in ('全年','未知'):return {'kind':'ALL_YEAR' if value=='全年' else 'UNKNOWN'}
        if re.fullmatch(r'\d{1,2}(?:,\d{1,2})*',value):return {'kind':'MONTHS','months':[int(x) for x in value.split(',')]}
        if re.fullmatch(r'\d{2}-\d{2}至\d{2}-\d{2}',value):
            start,end=value.split('至');return {'kind':'DATE_RANGE','startMonthDay':start,'endMonthDayExclusive':end}
        issue(row,6,'SEASON_REQUIRED','请填全年、未知、月份集合或年内日期区间。');return {'kind':'UNKNOWN'}
    for row,cells in rows:
        values=list(map(text,cells));raw_start=values[3]
        normalized=not raw_start or bool(re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])',raw_start) and raw_start<'2023-01')
        if normalized:values[3]='2023-01'
        country=COUNTRIES.get(values[0],'');key=(country,values[1],values[2],values[3],values[22]);exact=collected_refs.get(key) or references.get(key[:4]);ref=exact
        if ref is None:
            family=[g for k,g in references.items() if k[:3]==key[:3]]
            if len(family)==1:ref=family[0]
        if key not in groups:
            data=deepcopy(ref['payload']['data']) if ref else {'countryCode':country,'priceAreaObjectId':'','priceAreaReleaseId':'','usePurpose':'RESIDENTIAL','voltageBand':'LT_1_KV',
                'schemeCode':'RESIDENTIAL_'+digest(key)[:16].upper(),'displayName':values[2],'effectiveFromMonth':values[3],'effectiveToMonthExclusive':values[4] or None,
                'currency':'','energyUnit':values[17],'taxTreatment':'UNKNOWN','cycle':{},'seasons':[],'sourceNotes':''}
            groups[key]={'groupId':exact['groupId'] if exact else 'EXCEL-'+digest(key)[:16],'referenceGroupId':ref['groupId'] if ref else None,'data':data,'region':values[1],'priceAreaName':values[22],
                'rows':[],'fieldOrigins':{},'issues':[],'_common':values,'_seasons':{},'_ref':ref,'_normalizations':[]}
            if ref and ref.get('sourceGroupId'):groups[key]['sourceGroupId']=ref['sourceGroupId']
            data['seasons']=[]
        g=groups[key];d=g['data'];first=g['_common'];g['rows'].append(row)
        if normalized:g['_normalizations'].append({'cell':f'{SHEET}!D{row}','original':raw_start,'effectiveFromMonth':'2023-01'})
        start_issues=len(issues)
        for col in (0,1,2,3,5,6,7,8,9,17,18):
            if not values[col]:issue(row,col,'REQUIRED_VALUE','此字段不能为空。')
        if not country:issue(row,0,'COUNTRY_INVALID','请选择中国或越南；不猜默认国家。')
        for col in (3,4):
            if values[col] and not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])',values[col]):issue(row,col,'MONTH_INVALID','月份须为YYYY-MM。')
        for col in (4,17,18,19,20,21,22,23):
            if values[col]!=first[col]:issue(row,col,'GROUP_INCONSISTENT','同方案、同生效月份的公共字段必须一致。')
        if not re.fullmatch(r'[A-Z]{3}/kWh',values[17]):issue(row,17,'UNIT_INVALID','请填写价格单位，例如CNY/kWh或VND/kWh。')
        d.update(countryCode=country,displayName=values[2],effectiveFromMonth=values[3],effectiveToMonthExclusive=values[4] or None,
            currency=values[17].split('/')[0],energyUnit=values[17],taxTreatment=TAX.get(values[21] or '未知','UNKNOWN'))
        if values[21] and values[21] not in TAX:issue(row,21,'TAX_INVALID','税口径为含税、不含税或未知。')
        kind=CYCLES.get(values[18],'UNKNOWN');d['cycle']={'kind':kind}
        if values[18] not in CYCLES:issue(row,18,'CYCLE_INVALID','请选择自然年、计量年、账单月、不适用或未知。')
        if kind in ('METERING_YEAR','BILLING_MONTH'):d['cycle']['boundaryDescription']=values[20]
        if kind!='METERING_YEAR' and values[19]:issue(row,19,'CYCLE_UNUSED_VALUE','只有计量年填写周期锚点；请清空或选择正确周期。')
        if kind not in ('METERING_YEAR','BILLING_MONTH') and values[20]:issue(row,20,'CYCLE_UNUSED_VALUE','此周期不使用边界说明；补充事实请填备注。')
        if kind=='METERING_YEAR':
            if not values[19]:issue(row,19,'ANCHOR_REQUIRED','计量年锚点不明确时填写未知。')
            d['cycle']['anchorMonthDay']=None if values[19] in ('','未知') else values[19]
        name=values[5];s=g['_seasons'].get(name)
        if s is None:
            old=next((x for x in ref['payload']['data']['seasons'] if season_name(x)==name),None) if ref else None
            s={'seasonId':old['seasonId'] if old else name,'applicability':season(cells[6],row),
                'periods':{k:period(cells[col],row,col) for k,col in (('PEAK',14),('FLAT',15),('VALLEY',16))},'tiers':[],
                '_values':values,'_numbers':set(),'_firstRow':row}
            g['_seasons'][name]=s;d['seasons'].append(s)
        else:
            for col in (6,14,15,16):
                if values[col]!=s['_values'][col]:issue(row,col,'SEASON_INCONSISTENT','同一季节各阶的范围和时段必须一致。')
        try:
            number=int(values[7])
            if number<1 or str(number)!=values[7] or number in s['_numbers']:raise ValueError()
            s['_numbers'].add(number)
        except ValueError:issue(row,7,'TIER_DUPLICATE','阶梯须为不重复的正整数。');number=len(s['tiers'])+1
        tier={'lowerExclusiveKwh':'UNKNOWN' if values[8]=='未知' else decimal(cells[8],row,8),'upperInclusiveKwh':None if values[9]=='不限' else 'UNKNOWN' if values[9]=='未知' else decimal(cells[9],row,9),
            'allDayPrice':fact(cells[10],row,10),'prices':{k:fact(cells[col],row,col) for k,col in (('PEAK',11),('FLAT',12),('VALLEY',13))},'_order':number}
        tier['_row']=row;s['tiers'].append(tier);si=d['seasons'].index(s)
        for field,col in [('countryCode',0),('displayName',2),('effectiveFromMonth',3),('effectiveToMonthExclusive',4),('cycle/kind',18),('cycle/anchorMonthDay',19),('cycle/boundaryDescription',20),('currency',17),('energyUnit',17),('taxTreatment',21)]:
            g['fieldOrigins'].setdefault('/'+field,f'{SHEET}!{get_column_letter(col+1)}{row}')
        for band,col in [('PEAK',14),('FLAT',15),('VALLEY',16)]:g['fieldOrigins'].setdefault(f'/seasons/{si}/periods/{band}',f'{SHEET}!{get_column_letter(col+1)}{row}')
        g['fieldOrigins'].setdefault(f'/seasons/{si}/applicability',f'{SHEET}!G{row}')
        g['issues'].extend(issues[start_issues:])
    result=[]
    for g in groups.values():
        ref=g.pop('_ref');first=g.pop('_common');g.pop('_seasons');normalizations=g.pop('_normalizations');d=g['data']
        for si,s in enumerate(d['seasons']):
            if s['_numbers']!=set(range(1,len(s['tiers'])+1)):
                g['issues'].append(issue(s['_firstRow'],7,'TIER_SEQUENCE','同季节阶梯从1开始连续编号，不能缺首档或中间档。'))
            s.pop('_firstRow')
            s.pop('_values');s.pop('_numbers');s['tiers'].sort(key=lambda t:t['_order'])
            for index,t in enumerate(s['tiers']):
                t.pop('_order');row=t.pop('_row')
                for field,col in [('lowerExclusiveKwh',8),('upperInclusiveKwh',9),('allDayPrice',10),('prices/PEAK',11),('prices/FLAT',12),('prices/VALLEY',13)]:
                    g['fieldOrigins'][f'/seasons/{si}/tiers/{index}/{field}']=f'{SHEET}!{get_column_letter(col+1)}{row}'
        unchanged=ref and business_data(d)==business_data(ref['payload']['data']) and not first[23] and not normalizations
        if g.get('sourceGroupId'):g['completionOnly']=bool(unchanged)
        if not unchanged:
            previous=deepcopy(d.get('provenance'))
            d['provenance']={'kind':'USER_FILE','recordId':previous['recordId'] if previous else 'EXCEL:'+digest([d['countryCode'],g['region'],d['displayName'],d['effectiveFromMonth']]),
                'version':'1','fileSha256':file_sha,'fieldPaths':deepcopy(g['fieldOrigins'])}
            d['sourceNotes']=json.dumps({'originalSourceNotes':d.get('sourceNotes',''),'originalProvenance':previous,'uploadedWorkbookSha256':file_sha,'note':first[23],'policyMonthNormalization':normalizations},ensure_ascii=False,separators=(',',':'))
        result.append(g)
    return {'fileSha256':file_sha,'groups':result,'issues':issues,
        'heldReferenceGroups':[] if collected_refs else [g for g in plan['groups'] if g['status']!='READY_FOR_ADMIN']}
