/** CAD-style window/crossing selection in CSS viewport coordinates. */
const finite=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const eps=1e-7;
const orient=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const on=(a,b,p)=>Math.abs(orient(a,b,p))<eps&&[0,1].every(i=>p[i]>=Math.min(a[i],b[i])-eps&&p[i]<=Math.max(a[i],b[i])+eps);
function crosses(a,b,c,d){
 const x=orient(a,b,c),y=orient(a,b,d),u=orient(c,d,a),v=orient(c,d,b);
 return ((x>eps&&y< -eps||x< -eps&&y>eps)&&(u>eps&&v< -eps||u< -eps&&v>eps))||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b);
}
function inPolygon(p,poly){
 let yes=false;
 for(let i=0,j=poly.length-1;i<poly.length;j=i++){
  const a=poly[j],b=poly[i];if(on(a,b,p))return true;
  if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])yes=!yes;
 }
 return yes;
}
export function marqueeSelect(a,b,objects){
 if(!finite(a)||!finite(b)||Math.abs(a[0]-b[0])<1||Math.abs(a[1]-b[1])<1)return [];
 const x0=Math.min(a[0],b[0]),x1=Math.max(a[0],b[0]),y0=Math.min(a[1],b[1]),y1=Math.max(a[1],b[1]);
 const corners=[[x0,y0],[x1,y0],[x1,y1],[x0,y1]],inside=p=>finite(p)&&p[0]>=x0-eps&&p[0]<=x1+eps&&p[1]>=y0-eps&&p[1]<=y1+eps;
 const hit=poly=>{
  if(poly.some(inside))return true;
  if(poly.length>=3&&poly.every(finite)&&corners.some(p=>inPolygon(p,poly)))return true;
  return poly.some((p,i)=>{
   const q=poly[(i+1)%poly.length];
   return finite(p)&&finite(q)&&corners.some((v,j)=>crosses(p,q,v,corners[(j+1)%4]));
  });
 };
 return objects.filter(o=>o.polygons.some(poly=>poly.some(finite))&&
  (b[0]>=a[0]?o.polygons.every(poly=>poly.every(inside)):o.polygons.some(hit))).map(o=>o.id);
}
