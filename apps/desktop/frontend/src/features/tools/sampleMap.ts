import {sampleKeys} from './campusDirectory'
/** An invented town for the examples. It shows no real place; projects of a user need a licensed map. 1600 × 1000. */
const spots:[number,number][]=[[455,330],[640,470],[380,560],[1100,235],[1255,190],[1400,270],[1240,350],[1385,410],[1010,430],[1130,470],[1275,520],[1020,610],[1150,640],[1330,660]]
export const spotOf=(source:string)=>spots[sampleKeys.indexOf(source)]
const roads=['M-3000 826L4000 511','M-3000 336L4000 21','M150 -3000L350 2600','M925 -3000L785 2600','M1560 -3000L1440 2600','M-3000 540L560 400L1000 360L4000 435','M-3000 1108L900 860L4000 998']
const small=['M420 170L450 690','M560 165L600 690','M720 160L735 680','M960 155L980 660','M1120 145L1130 890','M1280 140L1290 890','M1400 135L1390 640','M80 200L110 700','M280 300L840 270','M290 520L840 490','M845 250L1490 230','M835 530L1480 500','M300 800L1470 780']
const chance=(k:number)=>{const v=Math.sin(k*91.7)*4375.85;return v-Math.floor(v)}
function houses(){
 let path='',k=0
 for(let y=-400;y<1500;y+=52)for(let x=-700;x<2400;x+=62){k++;if(chance(k+.9)<.28)continue;path+=`M${Math.round(x+chance(k)*14)} ${Math.round(y+chance(k+.5)*12)}h${Math.round(20+chance(k+.2)*26)}v${Math.round(16+chance(k+.7)*18)}h-${Math.round(20+chance(k+.2)*26)}z`}
 return path
}
export const town={roads,small,houses:houses(),green:'M60 40Q200 -20 260 90Q240 190 90 180Z M860 700Q990 660 1040 780Q990 880 880 850Z M1520 400Q1720 360 1740 560Q1600 640 1520 560Z M620 720Q760 690 790 800Q700 850 620 810Z',river:'M-3000 1100L-300 1030C200 960 420 760 700 780S1010 1010 1290 960S1600 760 1900 790L4000 850'}
