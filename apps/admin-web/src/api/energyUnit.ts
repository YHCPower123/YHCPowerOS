export type EnergyUnit='kWh'|'万kWh';
// UI preference only. Calculation inputs and saved project values remain kWh.
const key='yhcpower.load.energy-unit';
export function readEnergyUnit():EnergyUnit{
 try{return localStorage.getItem(key)==='kWh'?'kWh':'万kWh';}catch{return '万kWh';}
}
export function saveEnergyUnit(unit:EnergyUnit):void{
 try{localStorage.setItem(key,unit);}catch{/* Storage may be unavailable; keep the current UI choice. */}
}
export function convertEnergy(value:string,from:EnergyUnit,to:EnergyUnit):string{
 const raw=value.trim();if(!raw)return '';
 if(!/^[0-9]+(?:\.[0-9]*)?$/.test(raw)||raw.length>80)throw Error('ENERGY_INPUT_INVALID');
 const [integer='',fraction='']=raw.split('.');
 let digits=integer+fraction,point=integer.length+(from===to?0:from==='万kWh'?4:-4);
 if(point<=0){digits='0'.repeat(1-point)+digits;point=1;}
 if(point>=digits.length)digits+='0'.repeat(point-digits.length);
 const whole=digits.slice(0,point).replace(/^0+(?=\d)/,'')||'0';
 const decimal=digits.slice(point).replace(/0+$/,'');
 return whole+(decimal?'.'+decimal:'');
}
