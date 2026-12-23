const prefix='yhc:desktop:unsent-chat:v1:';
function key(owner:string,project:string|null){return prefix+JSON.stringify([owner,project]);}
export function readDesktopConversationDraft(storage:Pick<Storage,'getItem'>,owner:string,project:string|null):string{
 try{return (storage.getItem(key(owner,project))??'').slice(0,2000);}catch{return '';}
}
export function writeDesktopConversationDraft(storage:Pick<Storage,'setItem'|'removeItem'>,owner:string,project:string|null,text:string):void{
 try{
  if(!text.trim()){storage.removeItem(key(owner,project));return;}
  storage.setItem(key(owner,project),text.slice(0,2000));
 }catch{/* a device storage failure never blocks sending */}
}
