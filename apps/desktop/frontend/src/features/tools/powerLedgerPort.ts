import type {InjectionKey,Ref} from 'vue'
import type {LedgerPort} from '../../../../../../packages/ui-components/src/ledger/types'
/** Reads one address below the account's ledger. null: nobody is signed in. */
export type LedgerRead=<T>(tail:string)=>Promise<T>
export const powerLedgerKey:InjectionKey<Readonly<Ref<LedgerRead|null>>>=Symbol('power-ledger')
export const ledgerPortOf=(read:LedgerRead):LedgerPort=>({project:id=>read(`/${id}`),day:(id,day)=>read(`/${id}/days/${day}`),trace:(id,role,wh)=>read(`/${id}/readings/${role}/${wh}`)})
