import {expect,it} from 'vitest';
import {factoryLoadIssue,type FactoryLoadEvidence} from './factoryLoadEvidence';
import {parseHourlyRows} from './couplingImports';
import {pvClassificationAxis} from './pvGenerationClassification';
import {couplingPeriods} from './couplingPeriods';
const period=couplingPeriods('2026-11').history;
const load=()=>parseHourlyRows(pvClassificationAxis(period).map((t,i)=>[t,i===7?'0':'100']),['load_kw'],'LOAD',period);
const evidence=():FactoryLoadEvidence=>({schemaVersion:1,loadSha256:"a".repeat(64),coveredMeterNumbers:['A','B','C'],connectedMeterNumbers:null,sources:[{fileName:'synthetic.xlsx',sheet:'load',headerRow:1,startRow:2,endRow:8761,fileSha256:'a'.repeat(64)}],measuredHours:8760,missingHours:0});
it('requires electrical coverage independently of equal bill totals',()=>{
 const e=evidence(),l=load();expect(factoryLoadIssue(e,l)).toContain('接入范围');e.connectedMeterNumbers=['B'];expect(factoryLoadIssue(e,l)).toContain('对应的逐时负荷');
 e.connectedMeterNumbers=['C','B','A'];expect(factoryLoadIssue(e,l)).toBe('');
});
it('never makes partial or generated data an all-measured annual run',()=>{
 const l=load(),e=evidence();e.connectedMeterNumbers=['A','B','C'];l.series.load_kw![5]=null;l.missingIndexes.load_kw=[5];l.requiresConfirmation=true;e.measuredHours=8759;e.missingHours=1;
 expect(factoryLoadIssue(e,l)).toContain('不自动补齐');
 expect(factoryLoadIssue(e,{...l,origin:'GENERATED'})).toContain('重新核对');
});
