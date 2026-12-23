/** Admin preview UI decimal scaling only; not a second calculator or stored ratio. */
function shift(value:string,places:number):string{
 if(value==='')return '';
 if(value.length>160||!/^\d+(?:\.\d{1,24})?$/.test(value))throw Error('PREVIEW_DECIMAL_INVALID');
 const [whole,tail='']=value.split('.');let digits=whole!+tail;
 let point=whole!.length+places;
 if(point<=0){digits='0'.repeat(1-point)+digits;point=1;}
 if(point>digits.length)digits=digits.padEnd(point,'0');
 const integer=digits.slice(0,point).replace(/^0+(?=\d)/,''),fraction=digits.slice(point).replace(/0+$/,'');
 if(fraction.length>24)throw Error('PREVIEW_DECIMAL_PRECISION');
 return integer+(fraction?'.'+fraction:'');
}
export function ratioToPercent(value:string):string{return shift(value,2);}
export function percentToRatio(value:string):string{return shift(value,-2);}
