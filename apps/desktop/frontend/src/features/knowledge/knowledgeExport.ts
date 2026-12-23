import { Document, HeadingLevel, Packer, Paragraph, Table, TableRow, TableCell, TextRun, WidthType } from 'docx';
import type { KnowledgeCard } from '../../../../../../packages/domain/src/platformKnowledge';
import { knowledgeBrandText, knowledgeSourceTitle } from '../../application/knowledgeBrand';

export type ExportArticle = Pick<KnowledgeCard,'id'|'version'|'title'|'categoryId'|'sourceVersion'|'kind'|'summary'|'layers'|'sources'|'externalSource'>;
export interface KnowledgeExportSource { article:ExportArticle; sourceSha256:string; points:0|300 }

// All text is from one server-verified publication. No search or AI rewrite at export time.
export async function knowledgeWord(article:ExportArticle, brand:string):Promise<ArrayBuffer> {
  const display=(text:string)=>knowledgeBrandText(text,brand,article.id,article.kind);
  const blocks:Array<Paragraph|Table>=[new Paragraph({heading:HeadingLevel.TITLE,text:display(article.title)}),
    new Paragraph({text:display(article.summary)})];
  for(const layer of article.layers){
    const lines=display(layer.text).split('\n');
    for(let i=0;i<lines.length;i++){
      const line=lines[i]!;
      if(line.trim().startsWith('|')){
        const rows:string[][]=[];
        while(i<lines.length && lines[i]!.trim().startsWith('|')){
          const cells=lines[i]!.trim().replace(/^\||\|$/g,'').split('|').map(s=>s.trim());
          if(!cells.every(s=>/^:?-+:?$/.test(s))) rows.push(cells);
          i++;
        }
        i--;
        if(rows.length)blocks.push(new Table({width:{size:100,type:WidthType.PERCENTAGE},rows:rows.map((row,index)=>new TableRow({children:row.map(text=>new TableCell({children:[new Paragraph({children:[new TextRun({text,bold:index===0})]})]}))}))}));
      }else{
        const heading=/^(#{1,6})\s+(.+)$/.exec(line);
        blocks.push(new Paragraph(heading?{text:heading[2]!,heading:heading[1]!.length<3?HeadingLevel.HEADING_1:HeadingLevel.HEADING_2}:{text:line}));
      }
    }
  }
  if(article.sources.length){
    blocks.push(new Paragraph({heading:HeadingLevel.HEADING_1,text:'依据与来源'}));
    for(const source of article.sources)blocks.push(new Paragraph({text:[knowledgeSourceTitle(source,brand,article.id,article.kind),source.locator,source.url].filter(Boolean).join(' · ')}));
  }
  if(article.externalSource)blocks.push(new Paragraph({text:`原文：${article.externalSource.originalUrl}`}));
  const blob=await Packer.toBlob(new Document({creator:brand,title:display(article.title),sections:[{children:blocks}]}));
  return blob.arrayBuffer();
}
