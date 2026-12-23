/** Exact rational money arithmetic; rounds only on serialization (80 significant
 * digits, half-even, matching the established financial reference), never per hour. */
const abs=(n:bigint)=>n<0n?-n:n;
function gcd(a:bigint,b:bigint):bigint{a=abs(a);b=abs(b);while(b){const r=a%b;a=b;b=r;}return a||1n;}
type Operand=Exact|string;
export class Exact{
 readonly n:bigint;readonly d:bigint;
 constructor(n:bigint,d=1n){if(!d)throw Error('ECONOMIC_DIVISION_BY_ZERO');const g=gcd(n,d),sign=d<0n?-1n:1n;this.n=n/g*sign;this.d=abs(d)/g;}
 static of(value:Operand):Exact{
  if(value instanceof Exact)return value;
  if(typeof value!=='string'||! /^-?\d+(?:\.\d+)?$/.test(value)||value.length>2000)throw Error('ECONOMIC_DECIMAL_INVALID');
  const negative=value.startsWith('-'),[whole,fraction='']=(negative?value.slice(1):value).split('.');
  return new Exact(BigInt(whole!+fraction)*(negative?-1n:1n),10n**BigInt(fraction.length));
 }
 static ratio(value:{numerator:string;denominator:string}){return Exact.of(value.numerator).div(value.denominator);}
 add(v:Operand){const b=Exact.of(v);return new Exact(this.n*b.d+b.n*this.d,this.d*b.d);}
 sub(v:Operand){const b=Exact.of(v);return new Exact(this.n*b.d-b.n*this.d,this.d*b.d);}
 mul(v:Operand){const b=Exact.of(v);return new Exact(this.n*b.n,this.d*b.d);}
 div(v:Operand){const b=Exact.of(v);return new Exact(this.n*b.d,this.d*b.n);}
 compare(v:Operand){const b=Exact.of(v),x=this.n*b.d-b.n*this.d;return x<0n?-1:x>0n?1:0;}
 min(v:Operand){const b=Exact.of(v);return this.compare(b)<=0?this:b;}
 max(v:Operand){const b=Exact.of(v);return this.compare(b)>=0?this:b;}
 pow(n:number){if(!Number.isSafeInteger(n)||n<0||n>10000)throw Error('ECONOMIC_EXPONENT_INVALID');return new Exact(this.n**BigInt(n),this.d**BigInt(n));}
 text(places?:number):string{
  if(!this.n)return '0';
  const a=abs(this.n);let exponent=a.toString().length-this.d.toString().length;
  if(exponent>=0?a<this.d*10n**BigInt(exponent):a*10n**BigInt(-exponent)<this.d)exponent--;
  const digits=places??79-exponent;
  if(!Number.isInteger(digits)||Math.abs(digits)>2000)throw Error('ECONOMIC_PRECISION_INVALID');
  const numerator=digits>=0?a*10n**BigInt(digits):a,denominator=digits>=0?this.d:this.d*10n**BigInt(-digits);
  let q=numerator/denominator;const r=numerator%denominator;
  if(r*2n>denominator||r*2n===denominator&&q%2n===1n)q++;
  let result=q.toString();
  if(digits<0)result+='0'.repeat(-digits);
  else if(digits>0){result=result.padStart(digits+1,'0');result=result.slice(0,-digits)+'.'+result.slice(-digits);result=result.replace(/0+$/,'').replace(/\.$/,'');}
  return (this.n<0n&&q?'-':'')+result;
 }
}
export function economicSum(values:Iterable<Operand>):Exact{let n=new Exact(0n);for(const value of values)n=n.add(value);return n;}

