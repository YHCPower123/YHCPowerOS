import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createExitSave} from '../public/visual-v62/site-exit-save.js';

function setup(overrides={}){
 const values=new Map(), writes=[],events=[];
 const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 let state={scene:'first'},current=true;
 const options={scope:'account:synthetic:project:a',revision:null,storage,
  current:()=>current,capture:async()=>structuredClone(state),
  persist:async(value,revision)=>{writes.push({value,revision});return 'revision-'+writes.length;},
  status:value=>events.push(value),...overrides};
 return {values,writes,events,options,session:createExitSave(options),edit:value=>{state=value;},retire:()=>{current=false;}};
}
test('opening and leaving untouched writes neither project nor pending draft',async()=>{
 const x=setup();assert.equal(await x.session.flush(),true);assert.equal(x.writes.length,0);assert.equal(x.values.size,0);
});
test('edits only journal locally; controlled exit consolidates one canonical save',async()=>{
 const x=setup();for(let i=0;i<15;i++){x.edit({scene:i});x.session.mark();}
 assert.equal(x.writes.length,0);assert.equal(x.values.size,1);
 assert.equal(await x.session.flush(),true);assert.deepEqual(x.writes,[{value:{scene:14},revision:null}]);
 assert.equal(x.values.size,0);assert.equal(await x.session.flush(),true);assert.equal(x.writes.length,1);
});
test('failed save keeps pending state and later retry uses the same baseline',async()=>{
 let fail=true;const x=setup({persist:async()=>{if(fail)throw Error('offline');return 'next';}});
 x.session.mark();assert.equal(await x.session.flush(),false);assert.equal(x.values.size,1);
 fail=false;assert.equal(await x.session.flush(),true);assert.equal(x.values.size,0);
});
test('abrupt close recovers only same account/project and same remote revision after consent',async()=>{
 const x=setup();x.session.mark();const reopened=createExitSave(x.options);
 assert.equal(reopened.recoveryRequired,true);assert.equal(await reopened.flush(),false);assert.equal(x.writes.length,0);
 assert.equal(reopened.recover(),true);assert.equal(await reopened.flush(),true);assert.equal(x.writes.length,1);
 const foreign=createExitSave({...x.options,scope:'account:other:project:a'});assert.equal(foreign.recoveryRequired,false);
});
test('remote conflict never discards local pending draft or overwrites the remote version',async()=>{
 const x=setup({revision:'old'});x.session.mark();const reopened=createExitSave({...x.options,revision:'new'});
 assert.equal(reopened.recover(),false);assert.equal(await reopened.flush(),false);assert.equal(x.writes.length,0);assert.equal(x.values.size,1);
});
test('edit during save remains pending against the newly saved revision and is not reported complete',async()=>{
 let release;const x=setup({persist:()=>new Promise(r=>{release=r;})});
 x.session.mark();const first=x.session.flush(),duplicate=x.session.flush();await Promise.resolve();
 x.edit({scene:'latest'});x.session.mark();release('saved-first');
 assert.equal(await first,false);assert.equal(await duplicate,false);assert.equal(x.values.size,1);
 assert.equal(JSON.parse([...x.values.values()][0]).baseRevision,'saved-first');
});
test('account retirement during capture prevents persistence and keeps the draft',async()=>{
 let release;const x=setup({capture:()=>new Promise(r=>{release=r;})});x.session.mark();const saved=x.session.flush();
 x.retire();release({scene:'first'});assert.equal(await saved,false);assert.equal(x.writes.length,0);assert.equal(x.values.size,1);
});
test('quota failure refuses exit instead of claiming pending changes are durable',async()=>{
 const x=setup({storage:{getItem:()=>null,setItem:()=>{throw Error('quota');},removeItem:()=>{}}});
 x.session.mark();assert.equal(await x.session.flush(),false);assert.equal(x.writes.length,0);
});
test('another editor journal prevents both first and repeated stale exit before canonical write',async()=>{
 const x=setup(),other=createExitSave(x.options);x.session.mark();other.mark();
 assert.equal(await other.flush(),false);assert.equal(await other.flush(),false);assert.equal(x.writes.length,0);
 // Explicit recovery in a reopened editor retires the old journal owner.
 const reopened=createExitSave(x.options);assert.equal(reopened.recover(),true);
 assert.equal(await x.session.flush(),false);assert.equal(await x.session.flush(),false);assert.equal(x.writes.length,0);
 assert.equal(x.values.size,1);
});
test('a saved marker never claims that a failed actual canvas draft is recoverable',async()=>{
 const x=setup();x.session.mark({draftSaved:false});const reopened=createExitSave(x.options);
 assert.equal(reopened.recover(),false);assert.equal(await reopened.flush(),false);assert.equal(x.writes.length,0);assert.equal(x.values.size,1);
});
test('retry after journal quota recovery does not require another edit',async()=>{
 const x=setup();let full=true;const normal=x.options.storage.setItem;
 x.options.storage.setItem=(k,v)=>{if(full)throw Error('quota');normal(k,v);};
 x.session.mark();assert.equal(x.session.canKeepPending,false);assert.equal(await x.session.flush(),false);full=false;
 assert.equal(await x.session.flush(),true);assert.equal(x.writes.length,1);
});
test('retry after pending-marker cleanup failure never repeats a canonical write',async()=>{
 const x=setup();let full=true;const normal=x.options.storage.removeItem;
 x.options.storage.removeItem=k=>{if(full)throw Error('storage temporarily unavailable');normal(k);};
 x.session.mark();assert.equal(await x.session.flush(),false);assert.equal(x.writes.length,1);full=false;
 assert.equal(await x.session.flush(),true);assert.equal(x.writes.length,1);assert.equal(x.values.size,0);
});
test('late receipt for edited A cannot write or acknowledge unedited B after switching project',async()=>{
 let release,active='A';const writes=[];const x=setup({current:()=>active==='A',persist:async(value,revision)=>{
  writes.push({project:'A',value,revision});return new Promise(r=>{release=r;});}});
 x.session.mark();const leaving=x.session.flush();await Promise.resolve();active='B';
 const b=createExitSave({...x.options,scope:'account:synthetic:project:b',current:()=>active==='B',persist:async()=>{writes.push({project:'B'});return 'b';}});
 release('a-new-version');assert.equal(await leaving,false);assert.equal(await b.flush(),true);
 assert.deepEqual(writes.map(w=>w.project),['A']);assert.equal(x.values.size,1);
 assert.equal(JSON.parse([...x.values.values()][0]).baseRevision,null,'unknown A receipt must retain original baseline for conflict recheck');
});
test('failed actual draft plus failed small marker never becomes durable on retry',async()=>{
 let full=true;const x=setup({capture:async()=>{throw Error('draft flush still failed');}}),normal=x.options.storage.setItem;
 x.options.storage.setItem=(k,v)=>{if(full)throw Error('quota');normal(k,v);};
 x.session.mark({draftSaved:false});full=false;assert.equal(await x.session.flush(),false);
 assert.equal(JSON.parse([...x.values.values()][0]).durable,false);
 assert.equal(createExitSave(x.options).recover(),false);
});
test('successful actual draft flush upgrades durability before an offline remote write',async()=>{
 const x=setup({persist:async()=>{throw Error('offline');}});x.session.mark({draftSaved:false});
 assert.equal(await x.session.flush(),false);assert.equal(JSON.parse([...x.values.values()][0]).durable,true);
 assert.equal(createExitSave(x.options).recover(),true);
});
test('lost response retries the same captured object and original remote revision',async()=>{
 const sent=[];let fail=true,captures=0;const x=setup({capture:async()=>({at:++captures}),persist:async(design,revision)=>{
  sent.push({design,revision});if(fail)throw Error('response lost');return 'next';}});
 x.session.mark();assert.equal(await x.session.flush(),false);fail=false;assert.equal(await x.session.flush(),true);
 assert.equal(captures,1);assert.strictEqual(sent[0].design,sent[1].design);assert.equal(sent[0].revision,sent[1].revision);
});
test('a definite canonical conflict freezes edits and preserves pending content on every retry',async()=>{
 let calls=0;const x=setup({persist:async()=>{calls++;throw Error('VISUAL_REVISION_CONFLICT');}});x.session.mark();
 assert.equal(await x.session.flush(),false);assert.equal(x.session.editingBlocked,true);assert.equal(x.session.canKeepPending,true);
 assert.equal(await x.session.flush(),false);assert.equal(calls,1);assert.equal(x.values.size,1);
});
