import {read,utils,SSF} from 'xlsx'
import {labelTime} from './loads.js'
export function readSheet(bytes,format,sheetNo=0){
 if(!bytes.byteLength||bytes.byteLength>16*1024*1024)throw Error('请选择不超过 16 MB 的文件')
 const csv=format==='csv'
 if(!csv&&(bytes[0]!==80||bytes[1]!==75))throw Error('请使用未加密的 XLSX 文件')
 const input=csv?new TextDecoder('utf-8',{fatal:true}).decode(bytes):bytes
 if(csv&&/^\s*</.test(input))throw Error('CSV 文件格式不正确')
 const book=read(input,{type:csv?'string':'array',raw:true,cellFormula:true,cellNF:true,cellHTML:false,sheets:sheetNo,sheetRows:35139,FS:','})
 const names=book.SheetNames
 const sheet=book.Sheets[names[sheetNo]]
 if(!sheet?.['!ref'])throw Error('工作表为空')
 const range=utils.decode_range(sheet['!fullref']||sheet['!ref'])
 if(range.e.r>35137||range.e.c>127||(range.e.r+1)*(range.e.c+1)>2300000)throw Error('工作表过大，请保留时间和所需读数列')
 const rows=[]
 for(let r=0;r<=range.e.r;r++){
   const row=[]
   for(let c=0;c<=range.e.c;c++){
     const cell=sheet[utils.encode_cell({r,c})]
     let v=cell?.v??''
     if(cell?.f||cell?.t==='e')v='[公式或错误，请转为数值]'
     else if(!csv&&cell?.t==='n'&&SSF.is_date(cell.z||'')){
       const ms=(v-(book.Workbook?.WBProps?.date1904?24107:25569))*86400000
       const snap=Math.round(ms/60000)*60000
       v=Number.isFinite(ms)&&Math.abs(ms-snap)<1?labelTime(snap):'[时间含秒]'
     }
     row.push(String(v))
   }
   rows.push(row)
 }
 return {rows,names}
}
