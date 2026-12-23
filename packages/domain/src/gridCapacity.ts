/** Published sizes and factors for the grid connection. Shared by the admin try-out, desktop and web. */
export type GridProjectType='RESIDENTIAL'|'COMMERCIAL_INDUSTRIAL'|'UTILITY_SCALE';
export interface EnergyCapacityRule{enabled:boolean;safetyRatio:string;factor:string;tiers:string[];step:string}
export interface StationLine{upperMw:string|null;upperIncluded:boolean;voltageKv:string;alternativeVoltageKv:string|null;tiers:string[];step:string}
export interface StationRule{enabled:boolean;safetyRatio:string;lines:StationLine[]}
export interface GridCapacityRule{COMMERCIAL_INDUSTRIAL:EnergyCapacityRule;RESIDENTIAL:EnergyCapacityRule;UTILITY_SCALE:StationRule}

interface Ratio{n:bigint;d:bigint}
function ratio(value:string):Ratio{
 const match=/^(\d{1,40})(?:\.(\d{1,40}))?$/.exec(value);if(!match)throw Error('GRID_CAPACITY_NUMBER_INVALID');
 const decimals=match[2]??'';return {n:BigInt(match[1]!+decimals),d:10n**BigInt(decimals.length)};
}
const times=(a:Ratio,b:Ratio):Ratio=>({n:a.n*b.n,d:a.d*b.d});
const over=(a:Ratio,b:Ratio):Ratio=>({n:a.n*b.d,d:a.d*b.n});
const compare=(a:Ratio,b:Ratio)=>{const left=a.n*b.d,right=b.n*a.d;return left<right?-1:left>right?1:0;};
/** The first listed size that is large enough; above the list, whole steps. */
function listedSize(needed:Ratio,tiers:readonly string[],step:string):string{
 const tier=tiers.find(value=>compare(needed,ratio(value))<=0);if(tier!==undefined)return tier;
 const size=ratio(step),count=over(needed,size),whole=(count.n+count.d-1n)/count.d,total=whole*size.n;
 const integer=total/size.d,rest=total%size.d;
 return rest===0n?integer.toString():integer+'.'+rest.toString().padStart(size.d.toString().length-1,'0').replace(/0+$/,'');
}
/** One month stands for a year through the published month weights, never through a plain factor of 12. */
export function annualFromMonth(monthKwh:string,calendarMonth:number,weights:readonly string[]):string|null{
 const own=weights[calendarMonth-1];if(weights.length!==12||own===undefined||ratio(own).n===0n)return null;
 const sum=weights.map(ratio).reduce((a,b)=>({n:a.n*b.d+b.n*a.d,d:a.d*b.d}));
 const year=over(times(ratio(monthKwh),sum),ratio(own));
 const scaled=(year.n*20000n+year.d)/(year.d*2n),text=scaled.toString().padStart(5,'0');
 return (text.slice(0,-4)+'.'+text.slice(-4)).replace(/\.?0+$/,'')||'0';
}
export function energyCapacity(rule:EnergyCapacityRule,annualKwh:string):string|null{
 return rule.enabled?listedSize(times(over(ratio(annualKwh),ratio('10000')),ratio(rule.factor)),rule.tiers,rule.step):null;
}
export function stationCapacity(rule:StationRule,installedKw:string):{size:string;line:StationLine}|null{
 const installed=ratio(installedKw);if(!rule.enabled||installed.n===0n)return null;
 const megawatts=over(installed,ratio('1000'));
 const line=rule.lines.find(({upperMw,upperIncluded})=>{
  if(upperMw===null)return true;const order=compare(megawatts,ratio(upperMw));return order<0||upperIncluded&&order===0;
 });
 return line?{size:listedSize(over(installed,ratio(rule.safetyRatio)),line.tiers,line.step),line}:null;
}
