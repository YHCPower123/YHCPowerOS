import {expect,it} from 'vitest';
import {projectResultInstallations,type ProjectResultCapacity} from './projectResultInstallations';
import type {ProjectCouplingDraft} from './projectCouplingContract';
const capacities:ProjectResultCapacity[]=[{model:'PV',capacityKw:'321.5',capacityKwh:null},{model:'STORAGE',capacityKw:'123',capacityKwh:'456'}];
function draft(){return {input:{models:['PV','STORAGE'],modelInputs:{PV:{capacityKw:'321.5'},STORAGE:{capacityKwh:'456'}},references:{},economicProfiles:{PV:{expense:{investmentMode:'LEGACY_TOTAL',constructionCnyPerUnit:'2.2593'}},STORAGE:{expense:{investmentMode:'LEGACY_TOTAL',constructionCnyPerUnit:'0'}}}},adopted:null} as unknown as ProjectCouplingDraft;}
it('projects qualified legacy prices and actual capacities, preserving zero without current defaults or total investment',()=>{
 const a=draft(),original=JSON.stringify(a),rows=projectResultInstallations(a,capacities);
 expect(rows).toEqual([{...capacities[0],unitInvestment:'2.2593'},{...capacities[1],unitInvestment:'0'}]);
 const b=draft();b.input.economicProfiles.PV!.expense={investmentMode:'LEGACY_TOTAL',constructionCnyPerUnit:'9.9'};
 expect(projectResultInstallations(b,capacities)[0]!.unitInvestment).toBe('9.9');expect(rows[0]!.unitInvestment).toBe('2.2593');expect(JSON.stringify(a)).toBe(original);
});
it('does not attach a price to a mismatched or missing physical/input capacity or absent archived price',()=>{
 const a=draft();a.input.modelInputs.PV!.capacityKw='999';delete (a.input.economicProfiles.STORAGE!.expense as Record<string,unknown>).constructionCnyPerUnit;
 expect(projectResultInstallations(a,capacities).map(x=>x.unitInvestment)).toEqual([null,null]);
 expect(projectResultInstallations(null,capacities)[0]).toEqual({...capacities[0],unitInvestment:null});
 expect(projectResultInstallations(a,[{model:'PV',capacityKw:null,capacityKwh:null}])[0]!.capacityKw).toBeNull();
});
it('uses the frozen expert three-part quotation and fees, never the saved project total',()=>{
 const a=draft(),ref={productId:'synthetic-storage',ownership:'PLATFORM',ownerUserId:null};
 a.input.modelInputs.STORAGE={capacityKwh:'456',productId:JSON.stringify(['PLATFORM',null,ref.productId]),sceneId:'00000000-0000-4000-8000-000000000001'};
 a.input.economicProfiles.STORAGE={expense:{investmentMode:'THREE_PART',engineeringCnyPerUnit:'0.1',designCnyPerUnit:'0.2',serviceCnyPerUnit:'0.03'}};
 const source={products:[{...ref,configurationVersion:'config-v1',priceVersion:'price-v1',draft:{category:'STORAGE',name:'合成设备',parameters:{ratedEnergyKwh:'100'},price:{currency:'CNY',unitPrice:'100000',basisQuantity:'1',basisUnit:'台',totalPrice:null}}}],scenes:{STORAGE:[{configurationId:'00000000-0000-4000-8000-000000000001',revision:1,ownership:'PLATFORM',ownerUserId:null,status:'PUBLISHED',baseSceneId:'synthetic',ruleVersion:'v1',updatedBy:'test',reference:{sceneId:'synthetic',name:'合成场景',modelCode:'STORAGE',primaryClass:'工商业',order:1,sourceVersion:'v1',sourceSha256:'a'.repeat(64),pluginReleaseId:null,roles:{STORAGE:['synthetic-storage']},manualOnlyProductIds:[],conditions:''},roles:{STORAGE:[ref]}}]}};
 a.adopted={sources:source} as unknown as NonNullable<ProjectCouplingDraft['adopted']>;
 const frozen=JSON.stringify(a),rows=projectResultInstallations(a,capacities);
 expect(rows[1]!.unitInvestment).toBe('1.33');expect(JSON.stringify(a)).toBe(frozen);
 (source.products[0]!.draft.price as Record<string,unknown>).unitPrice='900000';
 expect(rows[1]!.unitInvestment).toBe('1.33');
 delete (a.adopted!.sources as any).products;
 expect(projectResultInstallations(a,capacities)[1]!.unitInvestment).toBeNull();
});
