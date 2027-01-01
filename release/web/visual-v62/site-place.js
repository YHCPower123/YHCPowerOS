/** Where the site lies and where its sun stands. World axes: +x east, -z north, metres. */
const rad=n=>n*Math.PI/180,deg=n=>n*180/Math.PI;
const fail=m=>{throw Error(m);};
const perDegree=lat=>{const p=rad(lat);return {lat:111132.92-559.82*Math.cos(2*p)+1.175*Math.cos(4*p),lon:111412.84*Math.cos(p)-93.5*Math.cos(3*p)};};
export function toSite(place,{lat,lon}){const k=perDegree(place.lat);return [(lon-place.lon)*k.lon,-(lat-place.lat)*k.lat];}
export function fromSite(place,[x,z]){const k=perDegree(place.lat);return {lat:place.lat-z/k.lat,lon:place.lon+x/k.lon};}

// 高德、腾讯 and 百度-free Chinese maps shift their coordinates; surveys and GPS do not.
const inChina=(lat,lon)=>lon>73.6&&lon<135.1&&lat>3.8&&lat<53.6;
export function toGcj({lat,lon}){
 if(!inChina(lat,lon))return {lat,lon};
 const a=6378245,ee=.00669342162296594323,x=lon-105,y=lat-35,pi=Math.PI;
 const wave=(20*Math.sin(6*x*pi)+20*Math.sin(2*x*pi))*2/3;
 let dLat=-100+2*x+3*y+.2*y*y+.1*x*y+.2*Math.sqrt(Math.abs(x))+wave+(20*Math.sin(y*pi)+40*Math.sin(y/3*pi))*2/3+(160*Math.sin(y/12*pi)+320*Math.sin(y*pi/30))*2/3;
 let dLon=300+x+2*y+.1*x*x+.1*x*y+.1*Math.sqrt(Math.abs(x))+wave+(20*Math.sin(x*pi)+40*Math.sin(x/3*pi))*2/3+(150*Math.sin(x/12*pi)+300*Math.sin(x/30*pi))*2/3;
 const p=rad(lat),m=1-ee*Math.sin(p)**2,root=Math.sqrt(m);
 dLat=dLat*180/(a*(1-ee)/(m*root)*pi);dLon=dLon*180/(a/root*Math.cos(p)*pi);
 return {lat:lat+dLat,lon:lon+dLon};
}
export function fromGcj(point){
 let out={...point};
 for(let i=0;i<6;i++){const g=toGcj(out);out={lat:out.lat+point.lat-g.lat,lon:out.lon+point.lon-g.lon};}
 return out;
}

/** Days people ask for. */
export const SUN_DAYS=Object.freeze({'03-20':'春分','06-21':'夏至','09-23':'秋分','12-22':'冬至'});
export const validDay=v=>typeof v==='string'&&/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v)&&!Number.isNaN(Date.parse('2024-'+v));
const dayNumber=day=>Math.round((Date.UTC(2025,...day.split('-').map((n,i)=>i?+n:+n-1))-Date.UTC(2025,0,0))/864e5);
/** Height and compass direction of the sun in degrees. Clock time of the place (Beijing time in China). */
export function sunPosition({lat,lon},day,clock,solar=false){
 const n=dayNumber(day),b=rad(360/365*(n-81)),decl=rad(23.45*Math.sin(b));
 const zone=lon>73&&lon<136&&lat>3&&lat<54?120:Math.round(lon/15)*15;
 const time=solar?clock:clock+(4*(lon-zone)+9.87*Math.sin(2*b)-7.53*Math.cos(b)-1.5*Math.sin(b))/60;
 const hour=rad(15*(time-12)),p=rad(lat);
 const east=-Math.cos(decl)*Math.sin(hour),north=Math.cos(p)*Math.sin(decl)-Math.sin(p)*Math.cos(decl)*Math.cos(hour),up=Math.sin(p)*Math.sin(decl)+Math.cos(p)*Math.cos(decl)*Math.cos(hour);
 return {altitude:deg(Math.asin(Math.max(-1,Math.min(1,up)))),azimuth:(deg(Math.atan2(east,north))+360)%360,vector:[east,up,-north]};
}
/** Sun height seen along the row direction at 9 o'clock solar time in midwinter: rows spaced for it stay clear until 15. */
export function winterRowAngle(lat=32){
 const s=sunPosition({lat:Math.abs(lat),lon:120},'12-22',9,true),south=-Math.cos(rad(s.azimuth));
 return Math.round(Math.max(8,Math.min(60,deg(Math.atan2(Math.tan(rad(Math.max(1,s.altitude))),Math.max(.1,south)))))*10)/10;
}

const dms=/(\d+(?:\.\d+)?)\s*[°度]\s*(?:(\d+(?:\.\d+)?)\s*[′'分]\s*)?(?:(\d+(?:\.\d+)?)\s*[″"秒]\s*)?/g;
const numbers=line=>(line.replace(dms,(_,d,m=0,s=0)=>' '+(+d+m/60+s/3600)+' ').match(/[-+]?\d+(?:\.\d+)?/g)??[]).map(Number);
const label=line=>line.replace(dms,' ').replace(/[-+]?\d+(?:\.\d+)?/g,' ').replace(/[NSEWnsew]\b|东经|北纬|经度|纬度|[,，;；:：()（）\s°′″'"]+/g,' ').trim().slice(0,40);
function readKml(text){
 const out=[];
 const blocks=text.match(/<Placemark[\s\S]*?<\/Placemark>/g)??[text];
 for(const block of blocks){
  const name=(block.match(/<name>\s*(?:<!\[CDATA\[)?([^<\]]*)/)?.[1]??'').trim().slice(0,40);
  const outer=block.match(/<outerBoundaryIs>[\s\S]*?<\/outerBoundaryIs>/g)??[block];
  for(const ring of outer)for(const m of ring.matchAll(/<coordinates>([\s\S]*?)<\/coordinates>/g)){
   const points=m[1].trim().split(/\s+/).map(t=>t.split(',').map(Number)).filter(p=>p.length>=2&&p.slice(0,2).every(Number.isFinite)).map(p=>p.slice(0,2));
   if(points.length>=3)out.push({name,points});
  }
 }
 return out;
}
/** Groups of corner points, one group per building; a blank line starts the next one. Or one building per line: position, length, width, height, direction. */
export function readCoordinates(text,kind='wgs84'){
 if(typeof text!=='string'||!text.trim())fail('请先填坐标。');
 if(text.length>2e6)fail('内容太多，请分几次导入。');
 const groups=[];
 if(/<coordinates>/.test(text)){groups.push(...readKml(text));if(kind==='metres')kind='wgs84';}
 else{
  let current=null;
  for(const line of text.split(/\r?\n/)){
   if(!line.trim()){current=null;continue;}
   const n=numbers(line);
   if(n.length<2){current={name:line.trim().slice(0,40),points:[]};groups.push(current);continue;}
   if(n.length>=4){groups.push({name:label(line),points:[n.slice(0,2)],size:{w:n[2],d:n[3],h:n[4],facing:n[5]}});current=null;continue;}
   if(!current){current={name:'',points:[]};groups.push(current);}
   current.points.push(n.slice(-2).length===2&&n.length===3&&Number.isInteger(n[0])&&Math.abs(n[0])<1000&&kind!=='metres'?n.slice(1):n.slice(0,2));
  }
 }
 const used=groups.filter(g=>g.points.length);
 if(!used.length)fail('没有找到坐标。每行写一个角点，例如：120.12345, 30.12345');
 if(used.some(g=>!g.size&&g.points.length<3))fail('每栋建筑至少要三个角点。只有一个点时，请在后面写上长和宽。');
 if(used.length>100||used.some(g=>g.points.length>64))fail('建筑或角点太多，请分几次导入。');
 if(kind==='metres'){
  // National plane coordinates: north first, seven digits.
  const flip=used.every(g=>g.points.every(([a,b])=>a>1.5e6&&a<6.5e6&&(b<1e6||b>1.3e7)));
  return {kind,groups:used.map(g=>({...g,points:g.points.map(([a,b])=>flip?[b,-a]:[a,-b])}))};
 }
 const geo=used.map(g=>({...g,points:g.points.map(([a,b])=>{
  // Longitude and latitude in either order.
  const lonFirst=Math.abs(a)>90||!(Math.abs(b)>90)&&!(a<55&&b>=73)&&!(a<55&&b>a&&b>=70);
  const p=lonFirst?{lon:a,lat:b}:{lon:b,lat:a};
  if(Math.abs(p.lat)>66||Math.abs(p.lon)>180)fail('经纬度超出范围。如果填的是米，请把坐标类型改成「米」。');
  return kind==='gcj02'?fromGcj(p):p;
 })}));
 return {kind,groups:geo};
}
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
/** Nearly rectangular corner points become a true rectangle, others stay as they are. */
export function outlineShape(points){
 let p=points.filter((v,i)=>!i||dist(v,points[i-1])>.02);
 if(p.length>3&&dist(p[0],p.at(-1))<.02)p=p.slice(0,-1);
 if(p.length!==4)return {shape:{kind:'line',closed:true,points:p}};
 const side=i=>[p[(i+1)%4][0]-p[i][0],p[(i+1)%4][1]-p[i][1]];
 const square=[0,1,2,3].every(i=>{const a=side(i),b=side((i+1)%4);return Math.abs(a[0]*b[0]+a[1]*b[1])<.12*Math.hypot(...a)*Math.hypot(...b);});
 if(!square)return {shape:{kind:'line',closed:true,points:p}};
 const a=side(0),c=side(2),b=side(1),d=side(3);
 const u=[(a[0]-c[0])/2,(a[1]-c[1])/2],v=[(b[0]-d[0])/2,(b[1]-d[1])/2];
 const center=[0,1].map(k=>p.reduce((s,q)=>s+q[k],0)/4);
 const sides=[u,v].map(s=>({len:Math.hypot(...s),angle:-deg(Math.atan2(s[1],s[0]))}));
 // One direction for both sides, weighed by length.
 const turn=sides[1].angle-sides[0].angle>0?90:-90,long=sides[0].len>=sides[1].len?0:1;
 const first=long?sides[1].angle-turn:sides[0].angle;
 let w=sides[0].len,depth=sides[1].len,yaw=first;
 if(w<depth){[w,depth]=[depth,w];yaw+=90;}
 yaw=((yaw+90)%180+180)%180-90;
 return {rectangle:{x:center[0],z:center[1],w,d:depth,yaw:Math.round(yaw*100)/100}};
}
