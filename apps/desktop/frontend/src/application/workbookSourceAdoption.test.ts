import {expect,it,vi} from 'vitest';
import {retainWorkbookForAdoption} from './workbookSourceAdoption';
it('an unchanged business document causes no attachment write',async()=>{
 const retain=vi.fn();await retainWorkbookForAdoption({changed:false,expected:'A/meter1/rev5',current:()=> 'A/meter1/rev5',retain});expect(retain).not.toHaveBeenCalled();
});
it.each(['A/meter1/rev6','A/meter2/rev5','B/meter1/rev5'])('rejects a late original-file response after ownership changes to %s',async next=>{
 let context='A/meter1/rev5',release!:()=>void;const apply=vi.fn();
 const task=retainWorkbookForAdoption({changed:true,expected:context,current:()=>context,retain:()=>new Promise<void>(resolve=>{release=resolve;})}).then(apply);
 context=next;release();await expect(task).rejects.toThrow('变化');expect(apply).not.toHaveBeenCalled();
});
