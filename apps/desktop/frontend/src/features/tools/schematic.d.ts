export type PictureLoad={
 kind:'company';data:{load:boolean;pv:boolean;bat:{soc:number;warn:boolean}[]|null;ev:{on:number;off:boolean}[]|null}
}|{kind:'units';data:{kind:'pv'|'storage'|'charger';list:object[]}}|{kind:'many';data:{list:{id:string;has:string[]}[]}}
export type Schematic={
 show(o:PictureLoad&{flows?:Partial<Record<'pv'|'bat'|'ev'|'grid'|'load',number>>;inset?:number[];places:(at:Record<string,[number,number]>)=>void}):void
 resize():void;stop():void
}
export function createSchematic(canvas:HTMLCanvasElement):Schematic
