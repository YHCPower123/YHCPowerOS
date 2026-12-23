import type {ProjectInputPackageResult} from '../application/projectInputWorkbook';
import {invokeDesktopCommand} from './desktopBridge';

export interface PendingInputExport {
  receipt:string;
  fileName:string;
}

export function readPendingInputExport(accountEpoch:number){
  return invokeDesktopCommand<PendingInputExport|null>('read_pending_project_input_export',{accountEpoch});
}

export async function saveDesktopInputExport(accountEpoch:number,bytes:ArrayBuffer,headers:Record<string,string>):Promise<ProjectInputPackageResult>{
  try{
    const saved=await invokeDesktopCommand<{destination:string;weatherIncluded:boolean;deductedPoints:number}|null>(
      'save_project_input_export',bytes,{headers:{...headers,'x-yhc-account-epoch':String(accountEpoch)}});
    return saved?{saved:true,weatherIncluded:saved.weatherIncluded,deductedPoints:saved.deductedPoints}
      :{saved:false,weatherIncluded:false};
  }catch(error){
    const messages:Record<string,string>={
      SOURCE_POINTS_INSUFFICIENT:'源力点不足。免费会员每次打包导出需 300 点源力点。',
      ACCOUNT_SESSION_REQUIRED:'请登录并连接账户后验证导出权益。',
      ACCOUNT_STALE_OPERATION:'账户已改变，请重新打开导出。',
      PROPOSAL_EXPORT_BUSY:'另一个导出正在处理，请稍后重试。',
      PROJECT_EXPORT_DESTINATION_EXISTS:'该文件已存在，请另选文件名。',
      PROJECT_EXPORT_PRICE_CHANGED:'导出费用已变化，请核对最新权益后重新确认。',
      PROJECT_EXPORT_RESERVATION_EXPIRED:'导出权益验证已过期，请重新导出。',
      PROJECT_EXPORT_RECOVERY_REQUIRED:'本次导出尚未完成。请继续上次导出，系统将沿用同一笔结算。',
      PROJECT_EXPORT_RECOVERY_NOT_FOUND:'上次导出已结束，请核对记录后再确认导出。',
      PROPOSAL_EXPORT_WRITE_FAILED:'无法写入所选位置，请换一个文件夹。',
    };
    throw Error(messages[String(error)]??'导出遇到问题，请检查账户连接或改选保存位置后重试。');
  }
}
