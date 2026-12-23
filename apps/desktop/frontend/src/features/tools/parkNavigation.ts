import type { InjectionKey, ShallowRef } from 'vue'

// The dashboard owns the selection and the only receiver poll. Its shell
// supplies a mount point while the independent energy sidebar is visible.
export const parkNavigationHost: InjectionKey<ShallowRef<HTMLElement | null>> = Symbol('park-navigation')
