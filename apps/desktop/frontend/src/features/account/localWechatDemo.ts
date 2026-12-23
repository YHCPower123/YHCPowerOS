import type {ProductAccountStatus} from '../../application/productAccount';
import {invokeDesktopCommand} from '../../infrastructure/desktopBridge';
export type DemoSku = 'PERSONAL' | 'TEAM' | 'POINTS' | 'TEAM_POINTS';
export type DemoOrder = {id:string;sku:DemoSku;teamId:string|null;amountFen:number;points:number;state:'WAITING'|'FULFILLED'|'CLOSED';transactionId:string|null;qrImage?:string};
export type DemoAccount = {userId:string;displayName:string;wechatBound:boolean;phone:string|null;teamId:string;
  balances:{personal:number;team:number}; grants:{sku:'PERSONAL'|'TEAM';teamId:string|null;orderId:string}[];
  referrals?:{inviteUrl?:string;registrations:number;earnedPoints:number};
  orders:DemoOrder[]; ledger:{eventId?:string;kind?:'PAYMENT'|'REFERRAL'|'CONSUMPTION';orderId:string|null;points:number;teamId:string|null}[]};
export type DemoTicket = {challengeId:string;qrImage:string;scanPath:string;expiresAt:string;mode?:'official-account'|'mini-program'};
export type DemoPoll = {state:'waiting'|'scanned'|'expired'|'used'}|{state:'confirmed';account:ProductAccountStatus};
export function demoWechat<T>(action:string,body:Record<string,unknown>={}) {
  return invokeDesktopCommand<T>('local_wechat_demo',{action,body});
}
export const demoSkuNames:Record<DemoSku,string>={
  PERSONAL:'个人 OEM',TEAM:'团队 OEM',POINTS:'个人源力点',TEAM_POINTS:'团队源力点',
};
export const formatDemoAmount=(value:number)=>new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY'}).format(value/100);
