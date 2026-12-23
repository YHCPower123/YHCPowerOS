use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{Signed, Zero, One, ToPrimitive};
use std::{cmp::Ordering,fmt,hash::{Hash,Hasher},iter::Sum,
    ops::{Add,Sub,Mul,Div,Neg,AddAssign,SubAssign,MulAssign,DivAssign},
    sync::{Arc,OnceLock,atomic::{AtomicU64,Ordering as AtomicOrdering}}};

// Exact binary state, not a floating-point approximation. The old BigRational
// implementation remains the fallback and the independent test oracle.
enum Repr { Native(i128,i128), Large(Arc<BigRational>) }
pub struct Q { repr:Repr, wire:OnceLock<Box<BigRational>>,canonical:bool }
static NATIVE_OPS:AtomicU64=AtomicU64::new(0);
static LARGE_OPS:AtomicU64=AtomicU64::new(0);
static NATIVE_CMPS:AtomicU64=AtomicU64::new(0);
static LARGE_CMPS:AtomicU64=AtomicU64::new(0);
pub fn representation_stats()->[u64;4]{[NATIVE_OPS.load(AtomicOrdering::Relaxed),LARGE_OPS.load(AtomicOrdering::Relaxed),NATIVE_CMPS.load(AtomicOrdering::Relaxed),LARGE_CMPS.load(AtomicOrdering::Relaxed)]}

fn gcd(mut a:u128,mut b:u128)->u128{while b!=0{let r=a%b;a=b;b=r;}a}
fn normal(n:i128,d:i128)->Option<(i128,i128)>{
    if d==0{return None;}let (n,d)=if d<0{(n.checked_neg()?,d.checked_neg()?)}else{(n,d)};
    let g=i128::try_from(gcd(n.unsigned_abs(),d as u128)).ok()?;
    Some((n.checked_div(g)?,d/g))
}
fn native_add(a:(i128,i128),b:(i128,i128),subtract:bool)->Option<(i128,i128)>{
    let (an,ad)=a;let (bn,bd)=b;let g=gcd(ad as u128,bd as u128) as i128;
    let left=an.checked_mul(bd/g)?;let right=bn.checked_mul(ad/g)?;
    let n=if subtract{left.checked_sub(right)?}else{left.checked_add(right)?};
    let reduce=gcd(n.unsigned_abs(),g as u128) as i128;
    Some((n/reduce,(ad/g).checked_mul(bd/reduce)?))
}
fn native_mul(a:(i128,i128),b:(i128,i128))->Option<(i128,i128)>{
    let (an,ad)=a;let (bn,bd)=b;
    let g1=gcd(an.unsigned_abs(),bd as u128) as i128;let g2=gcd(bn.unsigned_abs(),ad as u128) as i128;
    Some(((an/g1).checked_mul(bn/g2)?,(ad/g2).checked_mul(bd/g1)?))
}
fn native_div(a:(i128,i128),b:(i128,i128))->Option<(i128,i128)>{
    if b.0==0{return None;}
    native_mul(a,normal(b.1,b.0)?)
}
fn floor_pair(n:i128,d:i128)->(i128,i128){
    let (q,r)=(n/d,n%d);if r<0{(q-1,r+d)}else{(q,r)}
}
fn native_cmp(mut a:(i128,i128),mut b:(i128,i128))->Ordering{
    if a.1==b.1{return a.0.cmp(&b.0);}
    if let (Some(x),Some(y))=(a.0.checked_mul(b.1),b.0.checked_mul(a.1)){return x.cmp(&y);}
    let mut reverse=false;
    loop{
        let (aq,ar)=floor_pair(a.0,a.1);let (bq,br)=floor_pair(b.0,b.1);
        let result=if aq!=bq{Some(aq.cmp(&bq))}else{match(ar==0,br==0){(true,true)=>Some(Ordering::Equal),(true,false)=>Some(Ordering::Less),(false,true)=>Some(Ordering::Greater),_=>None}};
        if let Some(result)=result{return if reverse{result.reverse()}else{result};}
        a=(a.1,ar);b=(b.1,br);reverse=!reverse;
    }
}

impl Q {
    fn native(n:i128,d:i128)->Self{Self{repr:Repr::Native(n,d),wire:OnceLock::new(),canonical:true}}
    fn from_big(value:BigRational)->Self{
        if let (Some(n),Some(d))=(value.numer().to_i128(),value.denom().to_i128()){
            if let Some((n,d))=normal(n,d){return Self::native(n,d);}
        }
        Self{repr:Repr::Large(Arc::new(value)),wire:OnceLock::new(),canonical:true}
    }
    pub fn new(n:BigInt,d:BigInt)->Self{
        if let (Some(n),Some(d))=(n.to_i128(),d.to_i128()){
            if let Some((n,d))=normal(n,d){return Self::native(n,d);}
        }
        Self::from_big(BigRational::new(n,d))
    }
    // Preserve raw spelling/bit guards. A reducible oversized raw ratio must
    // never become a small canonical value before checked() sees it.
    pub fn new_raw(n:BigInt,d:BigInt)->Self{Self{repr:Repr::Large(Arc::new(BigRational::new_raw(n,d))),wire:OnceLock::new(),canonical:false}}
    pub fn from_integer(n:BigInt)->Self{Self::new(n,BigInt::from(1))}
    fn big(&self)->&BigRational{match &self.repr{
        Repr::Large(value)=>value,
        Repr::Native(n,d)=>self.wire.get_or_init(||Box::new(BigRational::new_raw(BigInt::from(*n),BigInt::from(*d)))),
    }}
    pub fn numer(&self)->&BigInt{self.big().numer()}
    pub fn denom(&self)->&BigInt{self.big().denom()}
    pub fn is_integer(&self)->bool{match &self.repr{Repr::Native(_,d)=>*d==1,Repr::Large(q)=>q.is_integer()}}
    pub fn is_negative(&self)->bool{match &self.repr{Repr::Native(n,_)=>*n<0,Repr::Large(q)=>q.is_negative()}}
    pub fn is_positive(&self)->bool{match &self.repr{Repr::Native(n,_)=>*n>0,Repr::Large(q)=>q.is_positive()}}
    pub fn abs(&self)->Self{if self.is_negative(){-self}else{self.clone()}}
    pub fn pow(&self,power:i32)->Self{
        let mut base=if power<0{Self::one()/self}else{self.clone()};let mut n=power.unsigned_abs();let mut out=Self::one();
        while n>0{if n&1==1{out*=&base;}n>>=1;if n>0{base=&base*&base;}}out
    }
    fn pair(&self)->Option<(i128,i128)>{match self.repr{Repr::Native(n,d)=>Some((n,d)),_=>None}}
    fn binary(&self,b:&Self,op:u8)->Self{
        // Only constructor-proved canonical values may share these exact
        // identity results. Raw ratios retain the original oracle spelling.
        if self.canonical&&b.canonical{
            if (op==0||op==1)&&b.is_zero(){return self.clone();}
            if op==0&&self.is_zero(){return b.clone();}
            if op==2&&(self.is_zero()||b.is_zero()){return Self::zero();}
            if (op==2||op==3)&&b.is_one(){return self.clone();}
            if op==2&&self.is_one(){return b.clone();}
        }
        if let (Some(a),Some(b))=(self.pair(),b.pair()){
            let value=match op{0=>native_add(a,b,false),1=>native_add(a,b,true),2=>native_mul(a,b),3=>native_div(a,b),_=>unreachable!()};
            if let Some((n,d))=value{NATIVE_OPS.fetch_add(1,AtomicOrdering::Relaxed);return Self::native(n,d);}
        }
        LARGE_OPS.fetch_add(1,AtomicOrdering::Relaxed);
        Self::from_big(match op{0=>self.big()+b.big(),1=>self.big()-b.big(),2=>self.big()*b.big(),3=>self.big()/b.big(),_=>unreachable!()})
    }
}
impl Clone for Q {fn clone(&self)->Self{Self{repr:match &self.repr{Repr::Native(n,d)=>Repr::Native(*n,*d),Repr::Large(q)=>Repr::Large(q.clone())},wire:OnceLock::new(),canonical:self.canonical}}}
impl fmt::Debug for Q{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{fmt::Debug::fmt(self.big(),f)}}
impl fmt::Display for Q{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{fmt::Display::fmt(self.big(),f)}}
impl PartialEq for Q{fn eq(&self,b:&Self)->bool{match(self.pair(),b.pair()){(Some(a),Some(b))=>a==b,_=>self.big()==b.big()}}}
impl Eq for Q{}
impl Ord for Q{fn cmp(&self,b:&Self)->Ordering{if let (Some(a),Some(b))=(self.pair(),b.pair()){NATIVE_CMPS.fetch_add(1,AtomicOrdering::Relaxed);native_cmp(a,b)}else{LARGE_CMPS.fetch_add(1,AtomicOrdering::Relaxed);self.big().cmp(b.big())}}}
impl PartialOrd for Q{fn partial_cmp(&self,b:&Self)->Option<Ordering>{Some(self.cmp(b))}}
impl Hash for Q{fn hash<H:Hasher>(&self,h:&mut H){
    if let Some((mut n,mut d))=self.pair(){
        while d!=0{let(q,r)=floor_pair(n,d);BigInt::from(q).hash(h);n=d;d=r;}BigInt::from(0).hash(h);
    }else{self.big().hash(h);}
}}
impl Zero for Q{fn zero()->Self{Self::native(0,1)}fn is_zero(&self)->bool{match &self.repr{Repr::Native(n,_)=>*n==0,Repr::Large(q)=>q.is_zero()}}}
impl One for Q{fn one()->Self{Self::native(1,1)}fn is_one(&self)->bool{match &self.repr{Repr::Native(n,d)=>n==d,Repr::Large(q)=>q.is_one()}}}
impl Default for Q{fn default()->Self{Self::zero()}}
impl Neg for &Q{type Output=Q;fn neg(self)->Q{if let Some((n,d))=self.pair(){if let Some(n)=n.checked_neg(){return Q::native(n,d);}}Q{repr:Repr::Large(Arc::new(-self.big())),wire:OnceLock::new(),canonical:self.canonical}}}
impl Neg for Q{type Output=Q;fn neg(self)->Q{-&self}}
macro_rules! rational_op {($trait:ident,$method:ident,$assign:ident,$assign_method:ident,$op:literal)=>{
    impl $trait<&Q> for &Q{type Output=Q;fn $method(self,b:&Q)->Q{self.binary(b,$op)}}
    impl $trait<Q> for &Q{type Output=Q;fn $method(self,b:Q)->Q{self.binary(&b,$op)}}
    impl $trait<&Q> for Q{type Output=Q;fn $method(self,b:&Q)->Q{self.binary(b,$op)}}
    impl $trait<Q> for Q{type Output=Q;fn $method(self,b:Q)->Q{self.binary(&b,$op)}}
    impl $assign<&Q> for Q{fn $assign_method(&mut self,b:&Q){*self=self.binary(b,$op);}}
    impl $assign<Q> for Q{fn $assign_method(&mut self,b:Q){*self=self.binary(&b,$op);}}
};}
rational_op!(Add,add,AddAssign,add_assign,0);
rational_op!(Sub,sub,SubAssign,sub_assign,1);
rational_op!(Mul,mul,MulAssign,mul_assign,2);
rational_op!(Div,div,DivAssign,div_assign,3);
impl Sum for Q{fn sum<I:Iterator<Item=Self>>(values:I)->Self{values.fold(Self::zero(),|a,b|a+b)}}
impl<'a> Sum<&'a Q> for Q{fn sum<I:Iterator<Item=&'a Q>>(values:I)->Self{values.fold(Self::zero(),|a,b|a+b)}}
pub type Answer<T> = Result<T, String>;
pub fn checked_integer(n: BigInt) -> Answer<BigInt> {
    if n.bits()>4096 { Err("NUMERIC_OVERFLOW".into()) } else { Ok(n) }
}
pub fn checked(q: &Q) -> Answer<()> {
    if q.pair().is_some(){return Ok(());}
    if q.numer().bits()>4096 || q.denom().bits()>4096 { Err("NUMERIC_OVERFLOW".into()) } else { Ok(()) }
}
pub fn checked_add(a: &Q, b: &Q) -> Answer<Q> {
    checked(a)?; checked(b)?;
    // Native operands' unreduced cross products are at most 256 bits, well
    // within the original 4096-bit intermediate rule even after cancellation.
    if a.pair().is_some()&&b.pair().is_some(){return Ok(a+b);}
    let left=checked_integer(a.numer()*b.denom())?;
    let right=checked_integer(b.numer()*a.denom())?;
    let numerator=checked_integer(left+right)?;
    let denominator=checked_integer(a.denom()*b.denom())?;
    Ok(Q::new(numerator,denominator))
}
pub fn checked_mul(a: &Q, b: &Q) -> Answer<Q> {
    checked(a)?; checked(b)?;
    if a.pair().is_some()&&b.pair().is_some(){return Ok(a*b);}
    Ok(Q::new(checked_integer(a.numer()*b.numer())?,checked_integer(a.denom()*b.denom())?))
}
pub fn checked_div(a: &Q, b: &Q) -> Answer<Q> {
    checked(a)?; checked(b)?;
    if b.is_zero() { return Err("NUMERIC_DIVISION_BY_ZERO".into()); }
    if a.pair().is_some()&&b.pair().is_some(){return Ok(a/b);}
    Ok(Q::new(checked_integer(a.numer()*b.denom())?,checked_integer(a.denom()*b.numer())?))
}
pub fn text(q: &Q, scale: u32) -> Answer<String> {
    checked(q)?;
    if scale>4 { return Err("NUMERIC_SCALE_INVALID".into()); }
    // Decimal presentation of an existing native exact ratio needs no second
    // BigRational payload. Overflow falls through to the original guarded path.
    if let Some((n,d))=q.pair(){
        let factor=10u128.pow(scale);
        if let Some(magnitude)=n.unsigned_abs().checked_mul(factor){
            let denominator=d as u128;let mut units=magnitude/denominator;
            if (magnitude%denominator)*2>=denominator{units+=1;}
            let sign=if n<0&&units!=0{"-"}else{""};let whole=units/factor;
            return Ok(if scale==0{format!("{sign}{whole}")}else{format!("{sign}{whole}.{:0>width$}",units%factor,width=scale as usize)});
        }
    }
    let factor=BigInt::from(10).pow(scale);
    let magnitude=checked_integer(q.numer().abs()*&factor)?;
    let mut units=&magnitude/q.denom();
    if checked_integer((&magnitude%q.denom())*2)? >= *q.denom() { units=checked_integer(units+1)?; }
    let sign=if q.is_negative() && !units.is_zero() { "-" } else { "" };
    let whole=&units/&factor;
    if scale==0 { return Ok(format!("{sign}{whole}")); }
    Ok(format!("{sign}{whole}.{:0>width$}", (&units%&factor).to_string(), width=scale as usize))
}

#[cfg(test)]
mod native_text_tests{
 use super::*;
 fn oracle(q:&BigRational,scale:u32)->String{
  let factor=BigInt::from(10).pow(scale);let magnitude=q.numer().abs()*&factor;let mut units=&magnitude/q.denom();
  if (&magnitude%q.denom())*2>=*q.denom(){units+=1;}
  let sign=if q.is_negative()&&!units.is_zero(){"-"}else{""};let whole=&units/&factor;
  if scale==0{format!("{sign}{whole}")}else{format!("{sign}{whole}.{:0>width$}",(&units%&factor).to_string(),width=scale as usize)}
 }
 #[test]fn native_decimal_text_keeps_oracle_rounding_and_avoids_wire_materialization(){
  for n in [0,1,-1,5,-5,4999,-4999,i128::MAX,i128::MIN+1]{for d in [1,2,3,10000,20000,10000000000000001i128]{for scale in 0..=4{
   let original=BigRational::new(n.into(),d.into());let q=Q::new(n.into(),d.into());assert!(q.pair().is_some());
   assert_eq!(text(&q,scale).unwrap(),oracle(&original,scale));
   if n.unsigned_abs().checked_mul(10u128.pow(scale)).is_some(){assert!(q.wire.get().is_none(),"decimal export materialized a wire rational");}
  }}}
  let large=BigRational::from_integer(BigInt::from(1)<<180usize);assert_eq!(text(&Q::from_big(large.clone()),4).unwrap(),oracle(&large,4));
  let raw=Q::new_raw(BigInt::from(1)<<4090usize,BigInt::from(1)<<4090usize);assert_eq!(text(&raw,4).unwrap_err(),"NUMERIC_OVERFLOW");
  assert_eq!(text(&integer(0),5).unwrap_err(),"NUMERIC_SCALE_INVALID");
 }
}
pub fn parse(n: &str, d: &str) -> Answer<Q> {
    let parse_integer=|s: &str| -> Answer<BigInt> {
        let body=s.strip_prefix('-').unwrap_or(s);
        if body.is_empty() || !body.bytes().all(|c| c.is_ascii_digit()) { return Err("NUMERIC_VALUE_INVALID".into()); }
        checked_integer(s.parse::<BigInt>().map_err(|_| "NUMERIC_VALUE_INVALID".to_string())?)
    };
    let n=parse_integer(n)?; let d=parse_integer(d)?;
    if d.is_zero() { return Err("NUMERIC_DIVISION_BY_ZERO".into()); }
    let q=Q::new(n,d); checked(&q)?; Ok(q)
}
pub fn integer(n: i64) -> Q { Q::from_integer(BigInt::from(n)) }

// V9 projection-only read accessor; original numerical implementation above is intact.
impl Q { pub(crate) fn native_pair_for_projection(&self)->Option<(i128,i128)>{self.pair()} }
