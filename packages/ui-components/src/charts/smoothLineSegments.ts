type DisplayPoint={x:number;y:number};
export function smoothLineSegments(points:readonly DisplayPoint[]){
 const slopes=points.slice(1).map((p,i)=>(p.y-points[i]!.y)/(p.x-points[i]!.x));
 const tangents=points.map((_,i)=>i===0?slopes[0]??0:i===points.length-1?slopes.at(-1)??0:slopes[i-1]!*slopes[i]!<=0?0:2/(1/slopes[i-1]!+1/slopes[i]!));
 return points.slice(1).map((to,i)=>{const from=points[i]!,dx=(to.x-from.x)/3,lo=Math.min(from.y,to.y),hi=Math.max(from.y,to.y),clip=(n:number)=>Math.max(lo,Math.min(hi,n));return {from,c1:{x:from.x+dx,y:clip(from.y+dx*tangents[i]!)},c2:{x:to.x-dx,y:clip(to.y-dx*tangents[i+1]!)},to};});
}
