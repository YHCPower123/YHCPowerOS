import type { InjectionKey, Ref } from 'vue';
import { invokeDesktopCommand } from '../infrastructure/desktopBridge';
import type { ProductAccountStatus } from './productAccount';

/** What a signed-in user leaves so that the platform can call back. */
export type Wants = 'OEM' | 'TEAM_OEM' | 'CUSTOM' | 'ENERGY' | 'COOPERATION' | 'OTHER';
export const wantsTitles: Readonly<Record<Wants, string>> = { OEM: '开通 OEM', TEAM_OEM: '团队 OEM', CUSTOM: '定制专属版本', ENERGY: '能碳管理与设备接入', COOPERATION: '合作与代理', OTHER: '其他' };
export type Enquiry = { key: string; name: string; phone: string; wants: Wants; region: string; detail: string };

/** Provided by the app where there is an account to send from; without it no form shows. */
export const enquiryHost: InjectionKey<Readonly<{ account: Readonly<Ref<ProductAccountStatus>>; signIn: () => void }>> = Symbol('enquiryHost');

/** People write spaces, brackets and dashes in a number. */
export const phoneNumber = (value: string) => value.replace(/[\s()（）-]/g, '');
export const phoneValid = (value: string) => /^\+?[0-9]{5,20}$/.test(phoneNumber(value));
export const submitEnquiry = (accountEpoch: number, enquiry: Enquiry) =>
  invokeDesktopCommand<{ received: true }>('submit_enquiry', { accountEpoch, enquiry: { ...enquiry, phone: phoneNumber(enquiry.phone) } });
export function enquiryRefusal(error: unknown): string {
  const code = String(error);
  return code.includes('ENQUIRY_LIMIT_REACHED') ? '今天已经留言多次，我们会尽快联系您。'
    : code.includes('ACCOUNT_SESSION_REQUIRED') || code.includes('ACCOUNT_STALE') ? '登录已过期，请重新登录后再提交。'
      : '没有提交成功，请检查网络后重试。';
}
