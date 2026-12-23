import {ref,shallowRef} from 'vue'

// Whose energy-carbon management is on screen. null: this build has no accounts (plain preview, layout-only web page);
// '': nobody is signed in, only the samples show; otherwise the account whose enterprises, parks and settings are used.
export const owner=shallowRef<string|null>(null)
export const signedOut=()=>owner.value===''
export const signIn=shallowRef<(()=>void)|null>(null)
/** Changes on this computer that the account does not hold yet. */
export const waiting=ref(false)

/** Settings of one account, kept apart on a shared computer. */
const ownKeys=['yhcpower.energy.directory.v1','yhc.desktop.energy.connections.v1','yhc.desktop.simulation.lab01.config.v1']
export function useAccount(id:string|null){
 if(id)claimEarlier(id,ownKeys)
 waiting.value=false
 owner.value=id??''
}

const claimKey='yhcpower.energy.claimed.v1'
export const accountKey=(key:string)=>owner.value?key+'@'+owner.value:key
export const readOwn=(key:string)=>signedOut()?null:localStorage.getItem(accountKey(key))

/** Settings made before accounts were separated go to the first account that signs in here, never to a second one. */
export function claimEarlier(id:string,keys:readonly string[]){
 if(localStorage.getItem(claimKey)!==null)return
 const found=keys.flatMap(key=>{const value=localStorage.getItem(key);return value===null?[]:[[key+'@'+id,value] as const]})
 if(!found.length)return
 const written:string[]=[]
 try{
  for(const [key,value] of found)if(localStorage.getItem(key)===null){localStorage.setItem(key,value);written.push(key)}
  localStorage.setItem(claimKey,id)
 }catch{
  // Not enough room. The earlier settings are still there for the next start.
  for(const key of written)localStorage.removeItem(key)
 }
}
