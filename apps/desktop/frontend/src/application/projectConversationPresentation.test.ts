import {expect,it} from 'vitest';
import {projectConversationMessage} from './projectConversationPresentation';
it('keeps project values, gaps, conflicts, units and genuine zero',()=>{
 for(const value of ['2026-05 峰电量 0 kWh，缺少谷电量。','账单分档与适用时段不同，已保留原值，请复核。','导出需 300 点，请确认。','变压器 1,250 kVA，模拟年电量 180 万 kWh'])expect(projectConversationMessage(value)).toBe(value);
});
it('does not expose support metadata, local paths or error codes in system notices',()=>{
 expect(projectConversationMessage('推荐暂不可用（错误码：SCENE_PREVIEW_SOLAR_METADATA_INVALID）')).toBe('推荐暂不可用');
 expect(projectConversationMessage('Error: COUPLING_SOURCE_CHANGED at C:\\build\\worker.ts:15')).not.toMatch(/COUPLING_|worker|build/);
 expect(projectConversationMessage('本轮尚无项目级合计负荷／统计持久化入口，未写入单点。')).toContain('全厂合计');
});
