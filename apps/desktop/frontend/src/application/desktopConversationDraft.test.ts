import {expect,it} from 'vitest';
import {readDesktopConversationDraft,writeDesktopConversationDraft} from './desktopConversationDraft';
it('isolates unsent text by account and project and clears it after successful send',()=>{
 const saved=new Map<string,string>();
 const disk={getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value),removeItem:(key:string)=>saved.delete(key)};
 writeDesktopConversationDraft(disk,'one','A','第一行\n第二行');
 expect(readDesktopConversationDraft(disk,'one','A')).toBe('第一行\n第二行');
 expect(readDesktopConversationDraft(disk,'one',null)).toBe('');
 expect(readDesktopConversationDraft(disk,'one','B')).toBe('');
 expect(readDesktopConversationDraft(disk,'two','A')).toBe('');
 writeDesktopConversationDraft(disk,'one','A','');
 expect(readDesktopConversationDraft(disk,'one','A')).toBe('');
});
