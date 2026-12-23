import {it,expect,vi} from "vitest";
import {restoreQueue,type BatchRead} from "./collector";
import {defaults, type Frame} from "./energyLab";

function batch():BatchRead{
 const config=defaults();config.gasFactor=3;config.assets[1]!.enabled=false;
 const word=(n:number)=>[n>>>16,n&65535];
 return {config,records:[10,12,30].map((t,i)=>({seq:1+i,gap:i===0,words:[0x5948,1,0,88,...word(t),...Array.from({length:18},()=>word(2000)).flat()]}))};
}
it("uses the sampling revision and explicit gaps, even long after the screen closed",async()=>{
 const b=batch(),store=vi.fn().mockResolvedValue(undefined);
 const r=await restoreQueue(b,[],store);
 expect(store).toHaveBeenCalledWith(expect.anything(),2,true);
 expect(r.map(x=>x.at)).toEqual([10,12,30]);
 expect(r[0]?.process?.factor).toBe(3);
 expect(r[1]?.v[2]).toBeNull();expect(r[2]?.gap).toBe(true);
 expect((await restoreQueue(b,r,store)).length).toBe(3);
});
it("does not advance or return an ack on failed history commit",async()=>{
 const prior:Frame[]=[];
 await expect(restoreQueue(batch(),prior,async()=>{throw Error("full")})).rejects.toThrow("full");
 expect(prior).toEqual([]);
});
it("refuses partial frames and future timestamps",async()=>{
 const b=batch(),store=vi.fn();
 b.records[1]!.words.pop();
 await expect(restoreQueue(b,[],store)).rejects.toThrow();
 const c=batch();c.records[0]!.words[4]=65535;
 await expect(restoreQueue(c,[],store)).rejects.toThrow();
 expect(store).not.toHaveBeenCalled();
});
