/** Agency-price facts remain separate from final TOU tariffs. No inferred provincial rule. */
export function readAgencyPrice(data:Record<string,unknown>):string|null{
 // Workbook rows carry the price as a field; rows entered in the admin keep it as a component.
 const value=data.agencyPurchasePriceCnyPerKwh??(Array.isArray(data.components)
  ?data.components.find(v=>v&&typeof v==='object'&&v.componentCode==='AGENCY_PURCHASE_PRICE')?.energyPrice:null);
 return typeof value==='string'&&/^-?\d{1,30}(\.\d{1,24})?$/.test(value)?value:null;
}
