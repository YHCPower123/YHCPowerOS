import {expect,it} from 'vitest';
import {tariffAnswerText} from './platformTariffQuestion';

const oldAnswer=`北京市 / 北京市 · 2026 年 9 月 · 平台分时电价
分时时段 · 北京电网 · BJ-2023-B
每日 峰 10:00–13:00、17:00–22:00；平 07:00–10:00、13:00–17:00、22:00–23:00；谷 00:00–07:00、23:00–24:00
适用条件　工商业用电 · 常规代理购电 · 两部制 · 1-10千伏 · TOTAL_RETAIL_TOU · 含税
代理购电各档单价（元/kWh）
尖 未公布；峰 0.83046875；平 0.59956675；谷 0.36866475；深谷 未公布
峰谷价差（峰－谷）　0.461804 元/kWh
分时时段出处　平台目录发布记录 092d9835-658f-5113-987d-61998362cb9c
代理购电价出处　平台目录发布记录 ae239a31-c388-5677-96f2-c500e66da2c9`;

it('presents the existing Beijing answer without changing its archived text or business values',()=>{
 const archived={text:oldAnswer};const visible=tariffAnswerText(archived.text);
 expect(visible).not.toMatch(/平台目录发布记录|092d9835|ae239a31|BJ-2023-B|TOTAL_RETAIL_TOU/u);
 for(const value of ['2026 年 9 月','北京电网','工商业用电','常规代理购电','两部制','1-10千伏','到户分时电价','含税','0.83046875','0.59956675','0.36866475','0.461804 元/kWh','17:00–22:00'])expect(visible).toContain(value);
 expect(archived.text).toBe(oldAnswer);
});

it('keeps readable published notice names and legal zeros, negative prices and units',()=>{
 const text='代理购电价（元/kWh）0\n系统运行费 -0.029667 元/kWh\n分时时段出处 北京市分时电价公告 · 2026年9月 · https://example.test/CATALOG_2026.pdf';
 expect(tariffAnswerText(text)).toBe(text);
});

it('does not expose known technical failure codes or rewrite unrelated conversation',()=>{
 expect(tariffAnswerText('电价目录读取失败：LOOPBACK_HTTP_503 CATALOG_UPDATE_HEADS_INVALID')).not.toMatch(/LOOPBACK_|CATALOG_/u);
 expect(tariffAnswerText('方案编号 BJ-2023-B，设备额定功率 20 kW')).toBe('方案编号 BJ-2023-B，设备额定功率 20 kW');
});
