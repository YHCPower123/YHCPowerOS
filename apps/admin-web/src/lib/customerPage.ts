import { onMounted, ref, shallowRef } from 'vue';
import { customerApi, type CustomerOptions } from '../api/customers';

/** What the customer pages share: the settings, one read at a time, and the customer that is open. */
export function useCustomerPage(read: () => Promise<void>) {
  const options = shallowRef<CustomerOptions | null>(null), opened = ref(''), busy = ref(false), error = ref('');
  let ticket = 0;
  async function load() {
    const current = ++ticket;
    busy.value = true; error.value = '';
    try {
      options.value ??= await customerApi.options();
      if (current === ticket) await read();
    } catch (reason) { if (current === ticket) error.value = reason instanceof Error ? reason.message : '暂时无法读取客户，请重试。'; }
    finally { if (current === ticket) busy.value = false; }
  }
  function closed(changed: boolean) { opened.value = ''; if (changed) void load(); }
  onMounted(load);
  return { options, opened, busy, error, load, closed, newest: () => { const own = ticket; return () => own === ticket; } };
}
