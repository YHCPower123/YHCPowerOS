/** UI-only, inert presentation snapshot. Never a source for project writes or calculation inputs. */
export interface ConfirmationNode {tag:string;children:(string|ConfirmationNode)[];className?:string}
export interface ConfirmationSnapshot {id:string;nodes:ConfirmationNode[]}
const tags=new Set('section div dl dt dd h2 h3 h4 p ul ol li strong b small span table thead tbody tr th td details summary fieldset legend'.split(' '));
const maxNodes=2048,maxText=32768,maxBytes=65536;
export function validConfirmation(value:unknown):value is ConfirmationSnapshot {
 let count=0,text=0;
 const node=(v:unknown,depth:number):boolean=>{
  if(typeof v==='string'){text+=[...v].length;return text<=maxText&&!v.includes('\0');}
  if(!v||typeof v!=='object'||Array.isArray(v)||depth>16||++count>maxNodes)return false;
  const n=v as Record<string,unknown>;
  return Object.keys(n).every(k=>['tag','children','className'].includes(k))&&typeof n.tag==='string'&&tags.has(n.tag)&&
   (n.className===undefined||(typeof n.className==='string'&&/^[a-zA-Z0-9_ -]{0,200}$/.test(n.className)))&&
   Array.isArray(n.children)&&n.children.every(c=>node(c,depth+1));
 };
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const v=value as Record<string,unknown>;
 return Object.keys(v).length===2&&typeof v.id==='string'&&/^[a-zA-Z0-9_.:-]{1,160}$/.test(v.id)&&
  Array.isArray(v.nodes)&&v.nodes.length>0&&v.nodes.every(n=>typeof n!=='string'&&node(n,0))&&new TextEncoder().encode(JSON.stringify(v)).length<=maxBytes;
}
export function sameConfirmation(a:unknown,b:unknown):boolean {
 const ordered=(value:unknown):unknown=>Array.isArray(value)?value.map(ordered):value&&typeof value==='object'
  ?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,ordered(v)])):value;
 return validConfirmation(a)&&validConfirmation(b)&&JSON.stringify(ordered(a))===JSON.stringify(ordered(b));
}
export function captureConfirmation(root:HTMLElement,id:string):ConfirmationSnapshot {
 const walk=(source:Node):(string|ConfirmationNode)[]=>{
  if(source.nodeType===Node.TEXT_NODE)return source.textContent?[source.textContent]:[];
  if(!(source instanceof HTMLElement)||source.hidden||source.style.display==='none'||source.getAttribute('aria-hidden')==='true'||source.classList.contains('sr-only'))return [];
  // The attachment preview is also rendered as the user turn. Freeze only
  // the ownership choice and filenames in the confirmation receipt.
  if(source.hasAttribute('data-attachment-preview'))return [];
  const tag=source.tagName.toLowerCase();
  if(tag==='dialog'&&!(source as HTMLDialogElement).open)return [];
  if(tag==='button'&&source.closest('[data-project-meter-bar]'))return [{tag:'span',className:'confirmed-meter-label',children:[source.textContent??'']}];
  if(tag==='button')return source.getAttribute('aria-pressed')==='true'?[{tag:'p',children:[source.textContent??'']}]:[];
  if(['script','style','iframe','svg','img','a','footer'].includes(tag))return [];
  if((tag==='label'||source.classList.contains('radio-row'))&&source.querySelector('input[type=radio],input[type=checkbox]')&&!source.querySelector<HTMLInputElement>('input:checked'))return [];
  if(tag==='label'){
   const fields=Array.from(source.querySelectorAll<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>('input:not([type=radio]):not([type=checkbox]),textarea,select'));
   if(fields.length&&fields.every(field=>!field.value.trim()))return [];
  }
  if(source instanceof HTMLInputElement){
   if(['radio','checkbox','file','hidden','password','submit','button'].includes(source.type))return [];
   return source.value?[{tag:'strong',children:[source.value]}]:[];
  }
  if(source instanceof HTMLTextAreaElement)return source.value?[{tag:'span',children:[source.value]}]:[];
  if(source instanceof HTMLSelectElement)return [{tag:'strong',children:[source.selectedOptions[0]?.textContent??'']}];
  const children=Array.from(source.childNodes).flatMap(walk);
  if(!children.some(c=>typeof c!=='string'||c.trim()))return [];
  const outputTag=['label','form'].includes(tag)?'div':tag==='fieldset'?'section':tag==='legend'?'h3':tag;
  if(!tags.has(outputTag))return children;
  const className=[source.className,tag==='label'&&source.querySelector('input:not([type=radio]):not([type=checkbox]),textarea,select')?'confirmed-field':''].filter(Boolean).join(' ');
  return [{tag:outputTag,children,...(className&&/^[a-zA-Z0-9_ -]{1,200}$/.test(className)?{className}:{})}];
 };
 const nodes=walk(root).map(n=>typeof n==='string'?{tag:'p',children:[n]}:n);
 const snapshot={id,nodes};
 if(!validConfirmation(snapshot))throw Error('CONFIRMATION_PRESENTATION_INVALID');
 return snapshot;
}
