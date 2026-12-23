import {mount,flushPromises} from '@vue/test-utils';
import {defineComponent,h} from 'vue';
import {expect,it,vi} from 'vitest';
import ProjectMeterWorkspace from './ProjectMeterWorkspace.vue';
import * as bridge from '../../infrastructure/desktopBridge';
import {CouplingSession} from '../../application/couplingSession';
import {emptyBill} from '../../application/couplingProjection';
import {adoptBillZipRows,type BillZipConfirmation} from '../../application/billZipIntake';
import type {CouplingWorkspacePorts} from '../../application/couplingCatalog';
import type {MeterRead,MeterScope} from '../../application/projectMeterTotals';

it('exposes an already saved root meter on cold open without saving or opening management',async()=>{
 const native=vi.spyOn(bridge,'isNativeDesktop').mockReturnValue(true);
 const common={...new CouplingSession('CN').common,meteringPoint:{name:'计量点1',number:'SYN-COLD-123456'}};
 const invoke=vi.spyOn(bridge,'invokeDesktopCommand').mockImplementation(async(command)=>{
  if(command==='list_project_meter_scopes')return [{workspaceId:'root',ordinal:1,number:null}];
  if(command==='read_project_factory_scope')return null;
  if(command==='list_project_meter_proposals')return [];
  if(command==='read_project_meter_scope')return {projectName:'合成冷启动',countryCode:'CN',revision:7,common,models:[],bill:emptyBill(common.businessMonth)};
  throw Error(command);
 });
 const Child=defineComponent({setup(_,{expose}){expose({assistantState:()=>({busy:false,meterNumber:'SYN-COLD-123456'}),canLeave:async()=>true});return()=>h('div');}});
 const w=mount(ProjectMeterWorkspace,{props:{projectId:'root',contextKey:'synthetic-cold',assistant:true,countries:[],ports:{} as CouplingWorkspacePorts},global:{stubs:{ProjectWorkspace:Child,ProjectMeterTotals:true,ProjectRooftopVisual:true,Teleport:true}}});
 try{await flushPromises();expect(w.vm.assistantMeterState()?.points).toEqual([{workspaceId:'root',ordinal:1,number:'SYN-COLD-123456'}]);expect(invoke.mock.calls.every(([command])=>!command.startsWith('save_')&&!command.startsWith('add_'))).toBe(true);}
 finally{w.unmount();invoke.mockRestore();native.mockRestore();}
});

it('binds the first historical bill to the new root and retry does not add duplicate points',async()=>{
  const root='root';
  const points:MeterScope[]=[{workspaceId:root,ordinal:1,number:null}];
  const fresh=(month:string):MeterRead=>({projectName:'合成批量验收',countryCode:'CN',revision:1,
    common:{...new CouplingSession('CN').common,businessMonth:month},models:[],bill:emptyBill(month)});
  const database=new Map<string,MeterRead>([[root,fresh('2026-11')]]);
  const applied:string[]=[];
  const native=vi.spyOn(bridge,'isNativeDesktop').mockReturnValue(true);
  const invoke=vi.spyOn(bridge,'invokeDesktopCommand').mockImplementation(async(command,args:any)=>{
    if(command==='list_project_meter_scopes')return structuredClone(points);
    if(command==='read_project_factory_scope')return null;
    if(command==='list_project_meter_proposals')return [];
    if(command==='read_project_meter_scope')return structuredClone(database.get(args.workspaceId));
    if(command==='add_project_meter_scope'){
      points[0]!.number=database.get(root)!.common.meteringPoint?.number??null;
      const id='point-'+(points.length+1);points.push({workspaceId:id,ordinal:points.length+1,number:args.number});
      const value=fresh(database.get(root)!.common.businessMonth);value.common.meteringPoint={name:'计量点'+points.length,number:args.number};database.set(id,value);
      return structuredClone(points);
    }
    throw Error(command);
  });
  const Child=defineComponent({props:{projectId:{type:String,required:true}},setup(props,{expose}){
    let pending:MeterRead|undefined,preparing=false;
    expose({
      assistantState:()=>({busy:preparing}),
      canLeave:async()=>{expect(preparing).toBe(false);if(pending){database.set(props.projectId,pending);pending=undefined;}return true;},
      applyAssistantBillSettings:async(row:BillZipConfirmation,isNew:boolean,applyNewBatchPvInputs=false)=>{
        const value=structuredClone(database.get(props.projectId)!);
        if(isNew){value.projectName=row.settings.name!;value.common.businessMonth=row.settings.businessMonth!;value.bill=emptyBill(value.common.businessMonth);}
        value.common.meteringPoint??={name:'计量点'+row.ordinal,number:row.meter.number};
        value.models=row.settings.models??[];
        if(isNew||applyNewBatchPvInputs)value.modelInputs=row.settings.modelInputs??{};
        pending=value;return '';
      },
      applyAssistantBillArchive:(row:BillZipConfirmation['meter'])=>{
        const value=pending??structuredClone(database.get(props.projectId)!);
        const adopted=adoptBillZipRows(value.bill!,row);if(!adopted)return {error:'账期不在窗口'};
        value.bill=adopted.bill;pending=value;applied.push(props.projectId);
        // Applying an invoice starts an asynchronous expert load preparation.
        preparing=true;setTimeout(()=>{preparing=false;},10);
        return {error:''};
      },
    });
    return ()=>h('div');
  }});
  const wrapper=mount(ProjectMeterWorkspace,{props:{projectId:root,contextKey:'isolated',assistant:true,countries:[],ports:{} as CouplingWorkspacePorts},
    global:{stubs:{ProjectWorkspace:Child,ProjectMeterTotals:true,ProjectRooftopVisual:true,Teleport:true}}});
  try{
    await flushPromises();
    const confirmations:BillZipConfirmation[]=['110001','220001'].map((number,index)=>({
      meter:{key:number,number,suffix:'0001',months:[{month:'2025-06',totalKwh:String(index+1),bandKwh:[],bandPrices:[],sources:[]}]},
      ordinal:index+1,year:'2025',settings:{businessMonth:'2025-07',name:'合成批量验收',models:['PV'],modelInputs:{PV:{tiltDeg:'0',azimuthDeg:'0'}}},
    }));
    await wrapper.vm.adoptAssistantBillBatch(confirmations,true,()=>true,()=>{},()=>{});
    expect(points.map(point=>point.number)).toEqual(['110001','220001']);
    for(const point of points)expect(database.get(point.workspaceId)!.modelInputs?.PV).toEqual({tiltDeg:'0',azimuthDeg:'0'});
    expect(database.get(root)!.common.businessMonth).toBe('2025-07');
    expect(database.get(root)!.bill!.months.find(month=>month.month==='2025-06')!.totalKwh).toBe('1');
    expect(database.get('point-2')!.bill!.months.find(month=>month.month==='2025-06')!.totalKwh).toBe('2');
    await wrapper.vm.adoptAssistantBillBatch(confirmations,true,()=>true,()=>{},()=>{});
    expect(points).toHaveLength(2);expect(applied).toEqual(['root','point-2']);
    database.get('point-2')!.projectName='原有独立名称';
    database.get('point-2')!.modelInputs={PV:{tiltDeg:'19'}};
    database.get('point-2')!.bill=emptyBill('2025-07');
    await wrapper.vm.adoptAssistantBillBatch(confirmations,false,()=>true,()=>{},()=>{});
    expect(database.get('point-2')!.projectName).toBe('原有独立名称');
    expect(database.get('point-2')!.modelInputs?.PV?.tiltDeg).toBe('19');
    expect(applied).toEqual(['root','point-2','point-2']);
    database.get('point-2')!.common.businessMonth='2025-08';
    database.get('point-2')!.bill=emptyBill('2025-08');
    await expect(wrapper.vm.adoptAssistantBillBatch(confirmations,false,()=>true,()=>{},()=>{})).rejects.toThrow('业务月份');
    expect(database.get('point-2')!.common.businessMonth).toBe('2025-08');
    expect(database.get('point-2')!.projectName).toBe('原有独立名称');
    expect(database.get('point-2')!.modelInputs?.PV?.tiltDeg).toBe('19');
    expect(applied).toEqual(['root','point-2','point-2']);
  }finally{wrapper.unmount();invoke.mockRestore();native.mockRestore();}
});
