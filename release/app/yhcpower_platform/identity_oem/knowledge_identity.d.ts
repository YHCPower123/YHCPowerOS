export type ArticleAnchor = {layerId:string; section:string; ordinal:number; line:number|null; headingLine?:number};
export function articleAnchor(card:unknown, citation:unknown): ArticleAnchor|null;
export function articleDigest(card:unknown): Promise<string>;
export function focusArticleText(root:HTMLElement|null|undefined, citation:unknown, anchor:ArticleAnchor, headingSelector:string, combined:boolean): boolean;
