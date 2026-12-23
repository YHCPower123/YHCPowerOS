/** Retain a changed workbook only while the same account/project/meter/revision owns it. */
export async function retainWorkbookForAdoption(options:{changed:boolean;expected:string;current:()=>string;retain:()=>Promise<void>}){
 const check=()=>{if(options.current()!==options.expected)throw Error('项目资料已变化，请重新读取后再补充。');};
 check();if(options.changed)await options.retain();check();
}
