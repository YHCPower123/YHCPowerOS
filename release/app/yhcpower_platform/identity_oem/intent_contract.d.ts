export type InputSource = 'ATTACHMENT'|'PROJECT'|'DAILY'|'WEB';
export function intentBoundary(contract:unknown,text:string,source:InputSource): {
  version:string;source:InputSource;goal:string;allowed:string[];readOnly:boolean;
  target:string;excludeCurrent:boolean;excludeNew:boolean;
  knowledge:boolean;exportOnly:boolean;refused:boolean;reported:boolean;measuredOnly:boolean;interpret:boolean;
};
