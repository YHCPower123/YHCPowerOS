import { Exact } from './economicDecimal';

type NameEnergy = {period:'MONTHLY'|'ANNUAL';kwh:string};

function label(value?:string|null):string {
  return (value ?? '').replace(/[\u0000-\u001f\u007f]/gu,' ').trim();
}

/** Names are for display only. Never use a generated name as evidence of project ownership. */
export function assistantProjectName(input:{
  explicit?:string|undefined; customers?:readonly (string|undefined|null)[];
  location?:string|undefined; energy?:NameEnergy|null|undefined; fallback:string;
}):{name:string;temporary:boolean} {
  const explicit=label(input.explicit);
  if(explicit)return {name:explicit,temporary:false};
  const names=input.customers?.map(label)??[];
  if(names[0]&&names.every(name=>name===names[0]))return {name:names[0],temporary:false};

  let energyLabel='';
  if(input.energy&&/^\d{1,24}(?:\.\d{1,8})?$/u.test(input.energy.kwh)){
    const value=Exact.of(input.energy.kwh);
    const large=value.compare('10000')>=0;
    energyLabel=(input.energy.period==='MONTHLY'?'月用电':'年用电')+
      (large?value.mul('0.0001').text()+'万度':value.text()+'度');
  }
  const location=label(input.location);
  return {name:[location,energyLabel].filter(Boolean).join(' · ')||input.fallback,temporary:true};
}
