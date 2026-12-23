//! V3-only bounded decimal working units. The original rational core is untouched.
use crate::exact::{self,Answer,Q};
use num_bigint::BigInt;
use num_traits::{Zero,One,Signed,ToPrimitive};
use std::{sync::{Arc,Weak,Mutex,atomic::{AtomicUsize,Ordering}},collections::HashMap,hash::{Hash,Hasher,DefaultHasher}};

// Outward integer bounds contain both the exact expression and its working
// point. Expression identity is structural, never a collision-prone hash.
#[derive(Clone,Debug,PartialEq,Eq,Hash)]
enum Expr { Exact(Q), Add(Arc<Node>,Arc<Node>), Sub(Arc<Node>,Arc<Node>), Mul(Arc<Node>,Arc<Node>), Div(Arc<Node>,Arc<Node>) }
#[derive(Debug)]
struct Node {expression:Expr,fingerprint:u64}
fn reference_node(expression:Expr)->Arc<Node>{let mut h=DefaultHasher::new();expression.hash(&mut h);Arc::new(Node{expression,fingerprint:h.finish()})}
// V8 direct-mapped, request-owned structural memo. Complete ordered keys and
// successful weak upgrade are both necessary; no arithmetic answers are cached.
#[derive(Clone,Copy,PartialEq,Eq,Hash)]
struct NodeKey(u8,usize,usize);
#[derive(Clone)]
struct NodeSlot {key:NodeKey,node:Weak<Node>}
struct NodeMemo {slots:Vec<Option<NodeSlot>>,stats:[usize;5]}
impl NodeKey {
 fn of(e:&Expr)->Option<Self>{match e {
  Expr::Exact(_)=>None,
  Expr::Add(a,b)=>Some(Self(1,Arc::as_ptr(a)as usize,Arc::as_ptr(b)as usize)),
  Expr::Sub(a,b)=>Some(Self(2,Arc::as_ptr(a)as usize,Arc::as_ptr(b)as usize)),
  Expr::Mul(a,b)=>Some(Self(3,Arc::as_ptr(a)as usize,Arc::as_ptr(b)as usize)),
  Expr::Div(a,b)=>Some(Self(4,Arc::as_ptr(a)as usize,Arc::as_ptr(b)as usize)),
 }}
}
// A fingerprint can only reject unequal trees. Equal fingerprints still use
// complete structural equality, including across independent finite contexts.
impl PartialEq for Node {fn eq(&self,b:&Self)->bool{self.fingerprint==b.fingerprint&&self.expression==b.expression}}
impl Eq for Node {}
impl Hash for Node {fn hash<H:Hasher>(&self,h:&mut H){self.fingerprint.hash(h)}}
#[derive(Clone,Debug)]
pub struct Bounded {pub units:BigInt,pub low:BigInt,pub high:BigInt,node:Arc<Node>}
#[derive(Default)]
struct Memo {literals:HashMap<Q,Bounded>,literal_hits:usize}
impl Bounded {
    fn same(&self,b:&Self)->bool{Arc::ptr_eq(&self.node,&b.node)||self.node==b.node}
    pub fn exact_zero(&self)->bool{self.low.is_zero()&&self.high.is_zero()}
}

#[derive(Clone,Copy)]
enum Direction { Floor, Ceil, HalfUp }

// The library already inlines single-word BigInts. Avoid allocating their
// two-word products as well. Every overflow returns to the original bounded
// BigInt operation; it never wraps, saturates, or changes working precision.
fn native_ratio(n:i128,d:i128,direction:Direction)->Option<i128>{
    let (n,d)=if d<0 {(n.checked_neg()?,d.checked_neg()?)}else{(n,d)};
    let q=n.checked_div(d)?;let r=n.checked_rem(d)?;
    match direction {
        Direction::Floor if r<0=>q.checked_sub(1),
        Direction::Ceil if r>0=>q.checked_add(1),
        Direction::HalfUp if r!=0 && r.unsigned_abs() >= (d as u128)/2+(d as u128)%2 =>
            if n<0 {q.checked_sub(1)}else{q.checked_add(1)},
        _=>Some(q),
    }
}

fn native_multiply(a:&Bounded,b:&Bounded,scale:i128)->Option<[i128;3]>{
    let products=[a.low.to_i128()?.checked_mul(b.low.to_i128()?)?,
        a.low.to_i128()?.checked_mul(b.high.to_i128()?)?,
        a.high.to_i128()?.checked_mul(b.low.to_i128()?)?,
        a.high.to_i128()?.checked_mul(b.high.to_i128()?)?];
    Some([native_ratio(a.units.to_i128()?.checked_mul(b.units.to_i128()?)?,scale,Direction::HalfUp)?,
        native_ratio(*products.iter().min()?,scale,Direction::Floor)?,
        native_ratio(*products.iter().max()?,scale,Direction::Ceil)?])
}

fn native_divide(a:&Bounded,b:&Bounded,scale:i128)->Option<[i128;3]>{
    let mut low=i128::MAX;let mut high=i128::MIN;
    for x in [&a.low,&a.high] {for y in [&b.low,&b.high] {
        let n=x.to_i128()?.checked_mul(scale)?;let d=y.to_i128()?;
        low=low.min(native_ratio(n,d,Direction::Floor)?);
        high=high.max(native_ratio(n,d,Direction::Ceil)?);
    }}
    Some([native_ratio(a.units.to_i128()?.checked_mul(scale)?,b.units.to_i128()?,Direction::HalfUp)?,low,high])
}

#[cfg(test)]
mod native_ratio_tests {
    use super::*;
    #[test]
    fn native_signed_rounding_matches_independent_integer_oracle_at_machine_edges(){
        for raw_n in [i128::MIN,i128::MIN+1,-9,-7,-2,-1,0,1,2,7,9,i128::MAX] {
            for d in [i128::MIN,-7,-2,-1,0,1,2,7,i128::MAX] {
                for direction in [Direction::Floor,Direction::Ceil,Direction::HalfUp] {
                    if d==0 {assert!(native_ratio(raw_n,d,direction).is_none());continue;}
                    let mut n=BigInt::from(raw_n);let mut d_big=BigInt::from(d);
                    if d_big.is_negative(){n=-n;d_big=-d_big;}
                    let q=&n/&d_big;let r=&n%&d_big;
                    let expected=match direction {
                        Direction::Floor if r.is_negative()=>q-1,
                        Direction::Ceil if r.is_positive()=>q+1,
                        Direction::HalfUp if r.abs()*2>=d_big=>q+n.signum(),
                        _=>q,
                    };
                    if let Some(actual)=native_ratio(raw_n,d,direction){
                        assert_eq!(BigInt::from(actual),expected);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod v5_reuse_tests {
    use super::*;
    #[test]
    fn v5_literal_reuse_and_expression_equality_are_owned_by_the_finite_context() {
        let f=Finite::new(12).unwrap();
        let q=exact::parse("1","3").unwrap();
        let a=f.bound(&q).unwrap();let b=f.bound(&q).unwrap();
        assert!(Arc::ptr_eq(&a.node,&b.node),"unchanged literal must not be rebuilt");
        let x=f.bound_add(&a,&b).unwrap();
        let y=f.clone().bound_add(&a,&b).unwrap();
        assert!(f.bound_same_reference(&x,&y),"reference equality must remain structural");
        let other=Finite::new(16).unwrap().bound(&q).unwrap();
        assert!(!Arc::ptr_eq(&a.node,&other.node),"precision contexts must not share working bounds");
        assert!(f.bound_same_reference(&a,&other),"exact reference equality remains structural");
        let capped=f.bound_cap_work(&a,&f.bound(&exact::parse("1","4").unwrap()).unwrap()).unwrap();
        assert_ne!(capped.units,a.units,"working units are not part of exact-expression identity");
        assert_eq!(a.units,b.units,"reuse must not mutate prior working values");
    }
    #[test]
    fn v5_literal_reuse_never_hides_oversized_raw_rationals(){
        let f=Finite::new(12).unwrap();f.bound(&integer_one()).unwrap();
        let huge=BigInt::one()<<5000usize;
        assert!(f.bound(&Q::new_raw(huge.clone(),huge)).is_err());
    }
    fn integer_one()->Q{Q::one()}
}
#[derive(Clone)]
pub struct Finite { pub places:u32,pub scale:BigInt,memo:Arc<Mutex<Memo>>,zero:Bounded,one:Bounded,constant_hits:Arc<AtomicUsize>,nodes:Option<Arc<Mutex<NodeMemo>>> }
impl Finite {
    pub fn new(places:u32)->Answer<Self>{
        if ![12,16].contains(&places){return Err("V3_PRECISION_INVALID".into());}
        let scale=BigInt::from(10).pow(places);
        let zero=Bounded{units:BigInt::zero(),low:BigInt::zero(),high:BigInt::zero(),node:reference_node(Expr::Exact(Q::zero()))};
        let one=Bounded{units:scale.clone(),low:scale.clone(),high:scale.clone(),node:reference_node(Expr::Exact(Q::one()))};
        Ok(Self{places,scale,memo:Arc::new(Mutex::new(Memo::default())),zero,one,constant_hits:Arc::new(AtomicUsize::new(0)),nodes:None})
    }
    pub fn with_node_slots(places:u32,slots:usize)->Answer<Self>{let mut f=Self::new(places)?;f.set_node_slots(slots)?;Ok(f)}
    pub fn set_node_slots(&mut self,slots:usize)->Answer<()>{
        if slots>32768{return Err("V8_NODE_CAPACITY_INVALID".into());}
        self.nodes=if slots==0{None}else{Some(Arc::new(Mutex::new(NodeMemo{slots:vec![None;slots],stats:[0;5]})))};Ok(())
    }
    pub fn node_stats(&self)->Answer<[usize;6]>{
        if let Some(m)=&self.nodes{let m=m.lock().map_err(|_|"ABI_LOCK_POISONED")?;Ok([m.stats[0],m.stats[1],m.stats[2],m.stats[3],m.stats[4],m.slots.len()])}else{Ok([0;6])}
    }
    fn node(&self,expression:Expr)->Answer<Arc<Node>>{
        let Some((table,key))=self.nodes.as_ref().zip(NodeKey::of(&expression))else{return Ok(reference_node(expression));};
        let mut memo=table.lock().map_err(|_|"ABI_LOCK_POISONED")?;
        let mut h=DefaultHasher::new();key.hash(&mut h);let index=h.finish()as usize%memo.slots.len();
        if let Some(previous)=&memo.slots[index]{
            if previous.key==key{if let Some(node)=previous.node.upgrade(){memo.stats[1]+=1;return Ok(node);}memo.stats[3]+=1;}
            memo.stats[4]+=1;
        }
        memo.stats[2]+=1;let node=reference_node(expression);memo.stats[0]+=1;
        memo.slots[index]=Some(NodeSlot{key,node:Arc::downgrade(&node)});Ok(node)
    }
    pub fn reuse_stats(&self)->Answer<[usize;3]>{let m=self.memo.lock().map_err(|_|"ABI_LOCK_POISONED")?;Ok([m.literals.len(),m.literal_hits,self.constant_hits.load(Ordering::Relaxed)])}
    fn round_ratio(n:BigInt,d:BigInt)->Answer<BigInt>{
        if d.is_zero(){return Err("NUMERIC_DIVISION_BY_ZERO".into());}
        exact::checked_integer(n.clone())?;exact::checked_integer(d.clone())?;
        if let (Some(n),Some(d))=(n.to_i128(),d.to_i128()){
            if let Some(value)=native_ratio(n,d,Direction::HalfUp){return Ok(BigInt::from(value));}
        }
        let sign=n.signum()*d.signum();let n=n.abs();let d=d.abs();
        let mut q=&n/&d;if (&n%&d)*2>=d{q+=1;}
        exact::checked_integer(q*sign)
    }
    pub fn quantize(&self,q:&Q)->Answer<(BigInt,Q)>{
        exact::checked(q)?;
        if q.is_zero(){return Ok((BigInt::zero(),Q::zero()));}if q.is_one(){return Ok((self.scale.clone(),Q::zero()));}
        let n=Self::round_ratio(q.numer()*&self.scale,q.denom().clone())?;
        let remainder=q-self.exact(&n);Ok((n,remainder))
    }
    pub fn exact(&self,n:&BigInt)->Q{if n.is_zero(){Q::zero()}else if n==&self.scale{Q::one()}else{Q::new(n.clone(),self.scale.clone())}}
    pub fn mul(&self,a:&BigInt,b:&BigInt)->Answer<BigInt>{
        if let (Some(a),Some(b),Some(scale))=(a.to_i128(),b.to_i128(),self.scale.to_i128()){
            if let Some(value)=a.checked_mul(b).and_then(|n|native_ratio(n,scale,Direction::HalfUp)){return Ok(BigInt::from(value));}
        }
        Self::round_ratio(a*b,self.scale.clone())
    }
    pub fn div(&self,a:&BigInt,b:&BigInt)->Answer<BigInt>{
        if let (Some(a),Some(b),Some(scale))=(a.to_i128(),b.to_i128(),self.scale.to_i128()){
            if let Some(value)=a.checked_mul(scale).and_then(|n|native_ratio(n,b,Direction::HalfUp)){return Ok(BigInt::from(value));}
        }
        Self::round_ratio(a*&self.scale,b.clone())
    }
    pub fn render(&self,n:&BigInt,places:u32)->Answer<String>{exact::text(&self.exact(n),places)}
    fn floor_ratio(n:BigInt,d:BigInt)->Answer<BigInt>{
        if d.is_zero(){return Err("NUMERIC_DIVISION_BY_ZERO".into());}
        exact::checked_integer(n.clone())?;exact::checked_integer(d.clone())?;
        if let (Some(n),Some(d))=(n.to_i128(),d.to_i128()){
            if let Some(value)=native_ratio(n,d,Direction::Floor){return Ok(BigInt::from(value));}
        }
        let (n,d)=if d.is_negative(){(-n,-d)}else{(n,d)};
        let q=&n/&d;let r=&n%&d;
        exact::checked_integer(if n.is_negative()&&!r.is_zero(){q-1}else{q})
    }
    fn ceil_ratio(n:BigInt,d:BigInt)->Answer<BigInt>{Ok(-Self::floor_ratio(-n,d)?)}
    fn bounded(&self,units:BigInt,low:BigInt,high:BigInt,node:Expr)->Answer<Bounded>{
        if low>high{return Err("V4_BOUNDS_INVALID".into());}
        let low=low.min(units.clone());let high=high.max(units.clone());
        for q in [&units,&low,&high]{exact::checked_integer(q.clone())?;}
        let node=self.node(node)?;
        Ok(Bounded{units,low,high,node})
    }
    pub fn bound(&self,q:&Q)->Answer<Bounded>{
        // Raw limits precede every reuse lookup, even for reducible rationals.
        exact::checked(q)?;
        if q.is_zero(){self.constant_hits.fetch_add(1,Ordering::Relaxed);return Ok(self.zero.clone());}
        if q.is_one(){self.constant_hits.fetch_add(1,Ordering::Relaxed);return Ok(self.one.clone());}
        {let mut memo=self.memo.lock().map_err(|_|"ABI_LOCK_POISONED")?;
         if let Some(value)=memo.literals.get(q).cloned(){memo.literal_hits+=1;return Ok(value);}}
        let (units,_)=self.quantize(q)?;
        let value=self.bounded(units,Self::floor_ratio(q.numer()*&self.scale,q.denom().clone())?,Self::ceil_ratio(q.numer()*&self.scale,q.denom().clone())?,Expr::Exact(q.clone()))?;
        self.memo.lock().map_err(|_|"ABI_LOCK_POISONED")?.literals.insert(q.clone(),value.clone());Ok(value)
    }
    pub fn bound_add(&self,a:&Bounded,b:&Bounded)->Answer<Bounded>{
        if a.exact_zero(){return Ok(b.clone());}if b.exact_zero(){return Ok(a.clone());}
        self.bounded(&a.units+&b.units,&a.low+&b.low,&a.high+&b.high,Expr::Add(a.node.clone(),b.node.clone()))
    }
    pub fn bound_sub(&self,a:&Bounded,b:&Bounded)->Answer<Bounded>{
        if a.same(b){return self.bound(&Q::zero());}if b.exact_zero(){return Ok(a.clone());}
        self.bounded(&a.units-&b.units,&a.low-&b.high,&a.high-&b.low,Expr::Sub(a.node.clone(),b.node.clone()))
    }
    pub fn bound_mul(&self,a:&Bounded,b:&Bounded)->Answer<Bounded>{
        if a.exact_zero()||b.exact_zero(){return self.bound(&Q::zero());}
        if a.low==self.scale&&a.high==self.scale{return Ok(b.clone());}
        if b.low==self.scale&&b.high==self.scale{return Ok(a.clone());}
        if let Some(values)=native_multiply(a,b,self.scale.to_i128().unwrap()){
            let [units,low,high]=values;
            return self.bounded(units.into(),low.into(),high.into(),Expr::Mul(a.node.clone(),b.node.clone()));
        }
        let products=[&a.low*&b.low,&a.low*&b.high,&a.high*&b.low,&a.high*&b.high];
        for q in &products{exact::checked_integer(q.clone())?;}
        self.bounded(self.mul(&a.units,&b.units)?,Self::floor_ratio(products.iter().min().unwrap().clone(),self.scale.clone())?,Self::ceil_ratio(products.iter().max().unwrap().clone(),self.scale.clone())?,Expr::Mul(a.node.clone(),b.node.clone()))
    }
    pub fn bound_div(&self,a:&Bounded,b:&Bounded)->Answer<Bounded>{
        if b.exact_zero(){return Err("NUMERIC_DIVISION_BY_ZERO".into());}
        if b.low<=BigInt::zero()&&b.high>=BigInt::zero(){return Err("NEEDS_EXACT_BOUNDARY".into());}
        if a.same(b){return self.bound(&Q::one());}if a.exact_zero(){return self.bound(&Q::zero());}
        if let Some(values)=native_divide(a,b,self.scale.to_i128().unwrap()){
            let [units,low,high]=values;
            return self.bounded(units.into(),low.into(),high.into(),Expr::Div(a.node.clone(),b.node.clone()));
        }
        let mut lows=vec![];let mut highs=vec![];
        for x in [&a.low,&a.high]{for y in [&b.low,&b.high]{
            lows.push(Self::floor_ratio(x*&self.scale,y.clone())?);highs.push(Self::ceil_ratio(x*&self.scale,y.clone())?);
        }}
        self.bounded(self.div(&a.units,&b.units)?,lows.into_iter().min().unwrap(),highs.into_iter().max().unwrap(),Expr::Div(a.node.clone(),b.node.clone()))
    }
    pub fn bound_min(&self,a:&Bounded,b:&Bounded)->Answer<Bounded>{
        if a.same(b)||a.high<b.low||(a.low==a.high&&a.high==b.low&&b.low==b.high){return Ok(a.clone());}
        if b.high<a.low{return Ok(b.clone());}
        Err("NEEDS_EXACT_BOUNDARY".into())
    }
    pub fn bound_positive(&self,a:&Bounded)->Answer<Bounded>{
        if a.low>=BigInt::zero(){return Ok(a.clone());}
        if a.high<=BigInt::zero(){return self.bound(&Q::zero());}
        Err("NEEDS_EXACT_BOUNDARY".into())
    }
    pub fn bound_zero(&self,a:&Bounded)->Answer<bool>{
        if a.exact_zero(){return Ok(true);}
        if a.low>BigInt::zero()||a.high<BigInt::zero(){return Ok(false);}
        Err("NEEDS_EXACT_BOUNDARY".into())
    }
    pub fn bound_le(&self,a:&Bounded,b:&Bounded)->Answer<()>{
        if a.same(b)||a.high<=b.low{return Ok(());}
        Err("NEEDS_EXACT_BOUNDARY".into())
    }
    pub fn bound_cmp(&self,a:&Bounded,b:&Bounded)->Answer<std::cmp::Ordering>{
        if a.same(b)||(a.low==a.high&&a.high==b.low&&b.low==b.high){return Ok(std::cmp::Ordering::Equal);}
        if a.high<b.low{return Ok(std::cmp::Ordering::Less);}if a.low>b.high{return Ok(std::cmp::Ordering::Greater);}
        Err("NEEDS_EXACT_BOUNDARY".into())
    }
    pub fn bound_cap_work(&self,a:&Bounded,cap:&Bounded)->Answer<Bounded>{
        if cap.low<BigInt::zero(){return Err("NEEDS_EXACT_BOUNDARY".into());}
        let units=a.units.clone().min(cap.low.clone());
        self.bounded(units,a.low.clone(),a.high.clone(),a.node.expression.clone())
    }
    pub fn bound_same_reference(&self,a:&Bounded,b:&Bounded)->bool{a.same(b)}
    pub fn bound_shares(&self,total:&Bounded,weights:&[Bounded])->Answer<Vec<Bounded>>{
        let mut denominator=self.bound(&Q::zero())?;
        for w in weights{denominator=self.bound_add(&denominator,w)?;}
        let units=self.apportion(&total.units,&weights.iter().map(|w|w.units.clone()).collect::<Vec<_>>(),&vec![total.units.clone();weights.len()])?;
        if weights.len()==1{return Ok(vec![total.clone()]);}
        weights.iter().zip(units).map(|(w,units)|{
            let value=self.bound_div(&self.bound_mul(total,w)?,&denominator)?;
            self.bounded(units,value.low,value.high,value.node.expression.clone())
        }).collect()
    }
    pub fn apportion(&self,total:&BigInt,weights:&[BigInt],caps:&[BigInt])->Answer<Vec<BigInt>>{
        if total.is_negative()||weights.len()!=caps.len()||weights.iter().chain(caps).any(|n|n.is_negative()){
            return Err("V3_ALLOCATION_INVALID".into());
        }
        let denominator:BigInt=weights.iter().cloned().sum();
        if total.is_zero(){return Ok(vec![BigInt::zero();weights.len()]);}
        if denominator.is_zero(){return Err("V3_ALLOCATION_INVALID".into());}
        let mut rows=vec![];let mut remainders=vec![];
        for (i,w) in weights.iter().enumerate(){
            let product=exact::checked_integer(total*w)?;
            rows.push((&product/&denominator).min(caps[i].clone()));
            remainders.push((i,&product%&denominator));
        }
        let mut remaining=total-rows.iter().cloned().sum::<BigInt>();
        remainders.sort_by(|a,b|b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        // Each proportional floor contributes at most one unit. A cap that
        // needs a different business allocation is not silently redistributed.
        for (i,_) in remainders{
            if remaining.is_zero(){break;}
            if !weights[i].is_zero()&&rows[i]<caps[i]{rows[i]+=BigInt::one();remaining-=1;}
        }
        if !remaining.is_zero(){return Err("NEEDS_EXACT_BOUNDARY".into());}
        Ok(rows)
    }
}
