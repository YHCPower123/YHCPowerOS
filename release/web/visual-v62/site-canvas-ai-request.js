const errors={
 SOURCE_POINTS_INSUFFICIENT:'可用源力点不足，请充值后再试。',
 AI_SITE_PRICE_CHANGED:'计费规则已更新，请重新打开场地设计查看报价。',
 AI_SITE_QUOTE_REQUIRED:'请更新客户端或刷新网页后查看报价。',
 AI_SITE_REQUEST_PENDING:'上一次请求仍在处理，请稍后重试以取回结果。',
 AI_SITE_REQUEST_CLOSED:'上一次请求已结束或结果已过期。再次点击可重新发起。',
 BILLING_UNAVAILABLE:'暂时无法确认结算，请用同一张图重试或查看消费记录。',
 AI_NETWORK_FAILED:'连接中断，请用同一张图重试以取回结果。',
};

export function createSiteAiRequest(){
 let pending;
 return {
  prepare(key,quote){
   if(pending?.key===key)return {...pending,retry:true};
   if(!quote)return {key};
   return {key,quote,billing:{requestId:crypto.randomUUID(),ruleRevision:quote.ruleRevision}};
  },
  prompt(attempt,message){
   if(attempt.retry)return message+' 此次尝试取回上一次请求的结果，沿用原报价。';
   const quote=attempt.quote;
   return quote?message+' 本次最多 '+quote.points+' 源力点，按实际 AI 调用结算。成功交付后扣点。':message;
  },
  start(attempt){if(attempt.billing)pending=attempt;},
  finish(attempt){if(pending?.billing===attempt.billing)pending=undefined;},
  failure(attempt,error){
   const code=error?.message??String(error);
   const uncertain=error instanceof TypeError||error instanceof SyntaxError||
    ['502','503','504','AI_SITE_REQUEST_PENDING','AI_NETWORK_FAILED','AI_RESPONSE_INVALID','BILLING_UNAVAILABLE'].includes(code);
   if(!uncertain&&pending?.billing===attempt.billing)pending=undefined;
   return errors[code]?new Error(errors[code]):error;
  },
 };
}
