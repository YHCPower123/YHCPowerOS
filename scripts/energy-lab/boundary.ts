// Fixture only: meter 001234, [month A opening, check, midnight, month B closing].
// The synthetic tariff is 80 / 40 fen per kWh. Never imported by the app.
export function splitMeter(values:(number|null)[]){
  if(values.length!==4||values.some((v,i)=>v===null||!Number.isFinite(v)||v<0||(i>0&&v<values[i-1]!)))return null;
  const a=values[2]!-values[0]!, b=values[3]!-values[2]!;
  return [a,b,Math.round(80*a+40*b)];
}
