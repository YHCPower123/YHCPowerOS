import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { ref } from 'vue';

/**
 * Counts the times that pictures, 3D files or lessons of the website arrived on this computer after the start.
 * A page that lacks one reads it again then.
 */
export const contentArrivals = ref(0);
if (isTauri()) void listen('site-content-changed', () => { contentArrivals.value++; }).catch(() => {});
