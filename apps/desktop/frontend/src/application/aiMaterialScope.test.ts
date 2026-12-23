import {describe,expect,it} from 'vitest';
import {projectMaterialScope,currentMaterialCommand,materialProjectMatches,canReadProjectMaterial} from './pvAssistantIntake';
describe('project conversation material ownership',()=>{
 it('allows only idle read-only attachments at TOTAL without fabricating a single-meter state',()=>{
  const total={scope:'TOTAL',busy:false};
  expect(canReadProjectMaterial(null,total,true,false)).toBe(true);
  expect(canReadProjectMaterial(null,total,false,false)).toBe(false);
  expect(canReadProjectMaterial(null,total,true,true)).toBe(false);
  expect(canReadProjectMaterial(null,{...total,busy:true},true,false)).toBe(false);
  expect(canReadProjectMaterial(null,{scope:'point-1',busy:false},true,false)).toBe(false);
  expect(canReadProjectMaterial({busy:false},{scope:'point-1',busy:false},true,false)).toBe(true);
  expect(canReadProjectMaterial({busy:true},{scope:'point-1',busy:false},true,false)).toBe(false);
 });
 it('distinguishes explicit independent material, current edits and ambiguity',()=>{
  expect(projectMaterialScope('另一个项目，每月15万度，想装光伏')).toBe('NEW');
  expect(projectMaterialScope('新建光储项目，使用这份资料')).toBe('NEW');
  expect(projectMaterialScope('不要新建光储项目')).toBeNull();
  expect(projectMaterialScope('不新建光储项目，把这份账单补充到当前项目')).toBe('CURRENT');
  expect(projectMaterialScope('不想新建光储项目，补充当前项目')).toBe('CURRENT');
  expect(projectMaterialScope('当前项目补录，每月15万度')).toBe('CURRENT');
  expect(projectMaterialScope('每月15万度，想装光伏')).toBe('ASK');
  expect(projectMaterialScope('储能台数改为2台')).toBeNull();
  expect(projectMaterialScope('如何新建光伏项目？')).toBeNull();
 });
 it('only translates a precise current energy fact to an existing allowed edit command',()=>{
  expect(currentMaterialCommand('补录当前项目，每月15万度')).toBe('典型月用电量改为150000 kWh');
  expect(currentMaterialCommand('用电15万度')).toBeNull();
 });
 it('keeps all exact-name candidates and never assigns by region or model alone',()=>{
  const rows=[{id:'B',name:'南城合成企业',region:'广东东莞',createdAt:'2026-12-01'},{id:'C',name:'南城合成企业',region:'广东东莞',createdAt:'2026-12-02'}];
  expect(materialProjectMatches('项目名“南城合成企业”，每月15万度',rows)).toEqual(['B','C']);
  expect(materialProjectMatches('东莞光伏每月15万度',rows)).toEqual([]);
 });
});
