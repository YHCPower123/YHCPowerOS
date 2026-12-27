import { shallowRef } from 'vue';
import type { BillPage } from './billOnline';

export interface BillSendPage { label: string; page: BillPage }

/** The pages waiting for the user's yes, and the answer: the pages as they may be sent, or nothing. */
export interface BillSendRequest { pages: BillSendPage[]; answer: (pages: BillPage[] | null) => void }

export const billSendRequest = shallowRef<BillSendRequest | null>(null);

/** Shows what leaves this computer. Nothing is sent without this yes. */
export function askToSendBills(pages: BillSendPage[]): Promise<BillPage[] | null> {
  billSendRequest.value?.answer(null);
  return new Promise(resolve => {
    billSendRequest.value = { pages, answer(answer) { billSendRequest.value = null; resolve(answer); } };
  });
}
