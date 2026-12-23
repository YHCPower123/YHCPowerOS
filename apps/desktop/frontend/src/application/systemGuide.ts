import guides from "./systemGuideCatalog.json";

function normalize(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

const guideQuestions = new Set(guides.flatMap(guide => guide.questions).map(normalize));

export function isSystemGuideQuestion(question: string): boolean {
  return guideQuestions.has(normalize(question));
}

export function systemGuideFollowUps(question: string, answer: string): string[] {
  const query = normalize(question);
  const reply = normalize(answer);
  let best: (typeof guides)[number] | undefined;
  let bestScore = 0;
  for (const guide of guides) {
    let score = 0;
    for (const term of guide.terms.map(normalize)) {
      if (query.includes(term)) score += term.length * 3;
      if (reply.includes(term)) score += term.length;
    }
    if (score > bestScore) {
      best = guide;
      bestScore = score;
    }
  }
  return [...new Set(best?.questions ?? [])]
    .filter(choice => normalize(choice) !== query)
    .slice(0, 2);
}

// Suggestions are questions only. They carry no action or authority to change a project.
export function contextualFollowUps(question:string,answer:string,suggestions:readonly string[]=[],useGuides=true):string[]{
  const content=(text:string)=>normalize(text.replace(/源和储|如何|怎么|什么|哪里|哪些|是否|可以|当前|项目|问题|查看|设置|查询|请问/gu,''));
  const context=content(question+' '+answer),query=normalize(question);
  if(!context||!answer.trim())return [];
  const grounded=[...new Set(suggestions.map(value=>value.trim()))].filter(value=>{
    if(!/[?？]$/u.test(value)||normalize(value)===query)return false;
    const topic=content(value);
    return Array.from({length:Math.max(0,topic.length-1)},(_,i)=>topic.slice(i,i+2)).some(term=>context.includes(term));
  });
  return (grounded.length?grounded:useGuides?systemGuideFollowUps(question,answer):[]).slice(0,3);
}
