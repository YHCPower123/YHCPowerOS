/** Agency-price facts remain separate from final TOU tariffs. No inferred provincial rule. */
export function readAgencyPrice(data:Record<string,unknown>):string|null{
 const value=Object.hasOwn(data,'agencyPurchasePriceCnyPerKwh')?data.agencyPurchasePriceCnyPerKwh
 :Array.isArray(data.components)?data.components.find(v=>v&&typeof v==='object'&&v.componentCode==='AGENCY_PURCHASE_PRICE')?.energyPrice:null;
 return typeof value==='string'&&/^-?\d{1,30}(\.\d{1,24})?$/.test(value)?value:null;
}
