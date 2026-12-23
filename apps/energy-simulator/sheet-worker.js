import { readSheet } from './read-sheet.js'
self.onmessage=({data:{bytes,format,no}})=>{
 try{self.postMessage(readSheet(new Uint8Array(bytes),format,no))}
 catch(e){self.postMessage({error:/[\u4e00-\u9fff]/.test(e.message)?e.message:'读取失败，请检查 XLSX 或 UTF-8 CSV 格式'})}
}
