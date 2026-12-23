use coupled_kernel::exact::*;
use num_bigint::BigInt;
use coupled_kernel::{storage,wire};
use serde_json::json;
use std::sync::atomic::AtomicBool;

// Measure only the calling test thread. The production DLL keeps its allocator.
struct ObservedAllocator;
thread_local! {
    static COUNT_ALLOCATIONS: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    static ALLOCATIONS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}
unsafe impl std::alloc::GlobalAlloc for ObservedAllocator {
    unsafe fn alloc(&self, layout: std::alloc::Layout) -> *mut u8 {
        if COUNT_ALLOCATIONS.try_with(|v| v.get()).unwrap_or(false) {
            let _ = ALLOCATIONS.try_with(|v| v.set(v.get()+1));
        }
        unsafe { std::alloc::GlobalAlloc::alloc(&std::alloc::System, layout) }
    }
    unsafe fn dealloc(&self, p: *mut u8, layout: std::alloc::Layout) {
        unsafe { std::alloc::GlobalAlloc::dealloc(&std::alloc::System, p, layout) }
    }
}
#[global_allocator]
static OBSERVED_ALLOCATOR: ObservedAllocator = ObservedAllocator;

#[test]
fn v6_common_exact_rational_operation_has_no_heap_arithmetic_payload(){
    let a=parse("123456789012345678901","100000000000000000000").unwrap();
    let b=parse("1","3").unwrap();
    ALLOCATIONS.with(|v|v.set(0));COUNT_ALLOCATIONS.with(|v|v.set(true));
    let result=&a*&b;
    COUNT_ALLOCATIONS.with(|v|v.set(false));
    let count=ALLOCATIONS.with(|v|v.get());
    assert_eq!(wire::out(&result),json!({"$q":["123456789012345678901","300000000000000000000"]}));
    assert_eq!(count,0,"ordinary exact rational multiplication still allocated {count} arithmetic payloads");
}

#[test]
fn v6_annual_static_bounds_prepare_once_but_changed_year_factor_recomputes_source(){
 use coupled_kernel::annual_finite::GuardedProgram;
 let q=|n|wire::out(&integer(n));let atom=|pv,base|json!({"windKwh":q(0),"pvKwh":q(pv),"baseLoadKwh":q(base),"chargingInputKwh":q(0),"dieselBaseKwh":q(0),"dieselChargingKwh":q(0),"importLimitKw":q(0),"exportLimitKw":q(0)});
 let common=json!({"atoms":[atom(5,0),atom(0,10)],"indexToAtom":[0,1],"onsite":[false,true],"operationMode":"LOAD","reserve":q(0),"allocation":"PV_FIRST","etaC":q(1),"etaD":q(1),"minimumSpread":q(0),"prices":[q(0),q(1)]});
 let mut program=GuardedProgram::new(&common,12).unwrap();let flag=AtomicBool::new(false);
 let mut input=json!({"dataKey":"static","data":{"chargePowerKw":q(5),"dischargePowerKw":q(10),"gridChargePlan":[],"repeatablePaths":[{"chargeIndex":0,"dischargeIndex":1,"sourceAcKwh":q(5)}]},"factor":q(1),"pvFactor":q(1)});
 assert_eq!(wire::field(&program.admit(&input,&flag).unwrap(),"dischargeKwh").unwrap(),integer(5));
 input.as_object_mut().unwrap().remove("data");input["pvFactor"]=wire::out(&parse("1","2").unwrap());
 assert_eq!(wire::field(&program.admit(&input,&flag).unwrap(),"dischargeKwh").unwrap(),parse("5","2").unwrap());
 assert_eq!(program.reuse_stats().unwrap()["staticBoundPreparations"],2,"static atom bounds must be prepared exactly once across annual states");
 assert_eq!(program.reuse_stats().unwrap()["pathBoundPreparations"],1,"unchanged path bounds must not be rehashed every year");
}

#[test]
fn v6_canonical_large_identity_operations_share_exact_payload_but_raw_ratios_keep_oracle_spelling(){
 use num_rational::BigRational as Oracle;
 let large=Q::new(BigInt::from(1),BigInt::from(1)<<200usize);
 ALLOCATIONS.with(|v|v.set(0));COUNT_ALLOCATIONS.with(|v|v.set(true));
 let answers=[&large+&integer(0),&large*&integer(1),&integer(1)*&large,&large/&integer(1)];
 COUNT_ALLOCATIONS.with(|v|v.set(false));let count=ALLOCATIONS.with(|v|v.get());
 for answer in answers{assert_eq!(answer,large);}assert_eq!(count,0,"exact identity operations still allocated {count} payloads");
 for (n,d) in [(2,4),(-2,4),(0,4)]{
  let raw=Q::new_raw(BigInt::from(n),BigInt::from(d));let oracle=Oracle::new_raw(BigInt::from(n),BigInt::from(d));
  for (actual,expected) in [(&raw+&integer(0),&oracle+Oracle::from_integer(0.into())),(&raw*&integer(1),&oracle*Oracle::from_integer(1.into())),(&raw/&integer(1),&oracle/Oracle::from_integer(1.into()))]{assert_eq!(actual.numer(),expected.numer());assert_eq!(actual.denom(),expected.denom());}
 }
}

#[test]
fn v6_interrupt_cancels_current_work_without_closing_resident_assets_or_a_new_generation(){
 use coupled_kernel::{new_resident_task,execute_resident_task,close_resident_task};
 let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
 let identity=json!({"requestId":"interrupt","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
 let id=new_resident_task(identity.clone()).unwrap();let call=|op:&str,payload:serde_json::Value|execute_resident_task(id,&json!({"identity":identity,"operation":op,"payload":payload}));
 let prepare=json!({"modelCodes":["PV"],"operationMode":"LOAD","storage":null,"bus":{"base":vector(1),"pv":vector(0),"wind":vector(0),"imports":vector(5),"exports":vector(5),"onsite":[false,true],"allocation":"PV_FIRST"}});
 call("session.assets",json!({"first":prepare})).unwrap();let mut next=identity.clone();next["generation"]=2.into();
 call("session.begin",json!({"identity":next,"pv":vector(2)})).unwrap();call("session.first",json!({"generation":2,"setup":null})).unwrap();
 assert!(call("session.interrupt",json!({"generation":2})).is_ok(),"resident interruption must be distinct from permanent owner close");
 assert!(call("session.first.read",json!({"generation":2})).is_err());next["generation"]=3.into();
 call("session.begin",json!({"identity":next,"pv":vector(2)})).unwrap();assert!(call("session.interrupt",json!({"generation":2})).is_err());
 call("session.first",json!({"generation":3,"setup":null})).unwrap();close_resident_task(id).unwrap();
}

#[test]
fn v6_exact_arithmetic_matches_independent_big_rational_oracle(){
    use num_rational::BigRational as Oracle;
    use num_traits::{Zero,One};
    use std::hash::{Hash,Hasher,DefaultHasher};
    let large=BigInt::from(1)<<200usize;
    let inputs=vec![(BigInt::from(0),BigInt::from(1)),(BigInt::from(1),BigInt::from(3)),
        (BigInt::from(-7),BigInt::from(11)),(BigInt::from(i128::MIN),BigInt::from(-7)),
        (BigInt::from(i128::MAX),BigInt::from(i128::MAX-1)),(large.clone(),&large+1),
        (BigInt::from(1234567890123456789i128),BigInt::from(1000000000000000000i128))];
    let matches=|a:Q,b:Oracle|{assert_eq!(a.numer(),b.numer());assert_eq!(a.denom(),b.denom());};
    for (an,ad) in &inputs {for (bn,bd) in &inputs {
        let a=Q::new(an.clone(),ad.clone());let b=Q::new(bn.clone(),bd.clone());
        let oa=Oracle::new(an.clone(),ad.clone());let ob=Oracle::new(bn.clone(),bd.clone());
        matches(&a+&b,&oa+&ob);matches(&a-&b,&oa-&ob);matches(&a*&b,&oa*&ob);
        if !ob.is_zero(){matches(&a/&b,&oa/&ob);}
        assert_eq!(a.cmp(&b),oa.cmp(&ob));matches(-&a,-&oa);
        let raw=Q::new_raw(an*2,ad*2);assert_eq!(raw,a);
        let hash=|q:&Q|{let mut h=DefaultHasher::new();q.hash(&mut h);h.finish()};
        assert_eq!(hash(&raw),hash(&a),"representation must not change equality/hash semantics");
        matches(a.clone().pow(3),oa.pow(3));
    }}
    matches([Q::one(),Q::one()].into_iter().sum(),Oracle::from_integer(BigInt::from(2)));
    let huge=BigInt::from(1)<<5000usize;
    assert!(checked(&Q::new_raw(huge.clone(),huge)).is_err());
}

#[test]
fn v6_negating_raw_ratio_retains_raw_fields_and_numeric_equality(){
    let raw=Q::new_raw(BigInt::from(2),BigInt::from(4));let negated=-&raw;
    assert_eq!(negated,parse("-1","2").unwrap());
    assert_eq!(wire::out(&negated),json!({"$q":["-2","4"]}));
}

#[test]
fn v6_fixed_first_year_plan_accepts_only_capacity_delta_and_matches_full_original_inputs(){
    use coupled_kernel::{new_resident_task,execute_resident_task,close_resident_task,first_year::PreparedFirst};
    let flag=AtomicBool::new(false);let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
    let mut pv=vector(0);pv[0]=q(2);let mut available=vector(0);available[0]=q(1);
    let mut space=vector(1);space[0]=q(0);let mut head=vector(4);head[0]=q(5);
    let mut prices=vector(1);prices[1]=q(3);
    let mut primary=vec![json!({"charges":{},"discharge":q(1)});8760];primary[0]=json!({"charges":{"PV":q(1)},"discharge":q(0)});
    let mut storage=storage_input();storage["etaC"]=q(1);storage["etaD"]=q(1);storage["primary"]=json!(primary);storage["space"]=json!(space);storage["headroom"]=json!(head);storage["available"]=json!({"PV":available,"GRID":head});
    let seed=json!({"modelCodes":["PV","STORAGE"],"operationMode":"LOAD","bus":{"base":vector(1),"pv":pv,"wind":vector(0),"imports":vector(5),"exports":vector(5),"onsite":[false,true],"allocation":"PV_FIRST"},"storage":storage,"prices":prices,"sourcePrices":{"PV":prices}});
    let identity=json!({"requestId":"fixed-first-plan","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
    let id=new_resident_task(identity.clone()).unwrap();let call=|op:&str,payload:serde_json::Value|execute_resident_task(id,&json!({"identity":identity,"operation":op,"payload":payload}));
    assert!(call("session.plan.assets",json!({"first":seed,"projection":null,"seedCapacityKw":q(2),"reserve":q(0),"pvContractVersion":"1.4.0"})).is_ok(),"fixed typed plan preparation missing");
    for (generation,capacity) in [(2,3),(3,4)]{
        let mut next=identity.clone();next["generation"]=generation.into();next["inputSha256"]=json!(generation.to_string().repeat(64));
        let response=call("session.plan.begin",json!({"identity":next,"capacityKw":q(capacity)})).unwrap();assert!(response.get("boundary").is_none());
        call("session.first",json!({"generation":generation,"setup":null})).unwrap();let mut actual=call("session.first.read",json!({"generation":generation})).unwrap();
        let mut original=seed.clone();original["bus"]["pv"][0]=q(capacity);original["storage"]["primary"][0]["charges"]["PV"]=q(capacity-1);original["storage"]["available"]["PV"][0]=q(capacity-1);
        let mut expected=PreparedFirst::new(&original,&flag).unwrap().run(&json!({"witness":false}),&flag).unwrap();
        actual.as_object_mut().unwrap().remove("roundComputeNanos");expected.as_object_mut().unwrap().remove("roundComputeNanos");assert_eq!(actual,expected);
        let stats=call("session.stats",json!({"generation":generation})).unwrap();assert_eq!(stats["planPreparations"],1);
    }
    assert!(call("session.first.read",json!({"generation":2})).is_err());
    // A horizon-only generation shares the unchanged first-year identity and
    // capacity; it must retain the qualified 8760 facts without another pass.
    let prior=call("session.first.read",json!({"generation":3})).unwrap();
    for (generation,capacity,reused) in [(4,4,true),(5,5,false)]{
        let mut next=identity.clone();next["generation"]=generation.into();next["inputSha256"]=json!("3".repeat(64));
        call("session.plan.begin",json!({"identity":next,"capacityKw":q(capacity)})).unwrap();
        let observed=std::sync::atomic::AtomicUsize::new(0);
        coupled_kernel::execute_resident_task_observed(id,&json!({"identity":identity,"operation":"session.first","payload":{"generation":generation,"setup":null}}),&|_,_|{observed.fetch_add(1,std::sync::atomic::Ordering::Relaxed);}).unwrap();
        assert_eq!(observed.load(std::sync::atomic::Ordering::Relaxed)==0,reused);
        if reused{assert_eq!(call("session.first.read",json!({"generation":generation})).unwrap(),prior);}
        assert!(call("session.first",json!({"generation":generation,"setup":null})).is_err());
    }
    let mut invalid=identity.clone();invalid["generation"]=6.into();assert!(call("session.plan.begin",json!({"identity":invalid,"capacityKw":q(0)})).is_err());
    assert_eq!(call("session.generation",json!({})).unwrap()["generation"],5);
    close_resident_task(id).unwrap();
}

#[test]
fn v6_annual_typed_boundary_does_not_materialize_path_json_before_export(){
    use coupled_kernel::annual_finite::GuardedProgram;
    let q=|n|wire::out(&integer(n));let flag=AtomicBool::new(false);
    let atom=|pv,base|json!({"windKwh":q(0),"pvKwh":q(pv),"baseLoadKwh":q(base),"chargingInputKwh":q(0),"dieselBaseKwh":q(0),"dieselChargingKwh":q(0),"importLimitKw":q(0),"exportLimitKw":q(0)});
    let paths=(1..=20).map(|d|json!({"source":"PV","chargeIndex":0,"dischargeIndex":d,"sourceAcKwh":q(1),"deliveredKwh":q(1)})).collect::<Vec<_>>();
    let data=json!({"chargePowerKw":q(50),"dischargePowerKw":q(5),"gridChargePlan":[],"repeatablePaths":paths,"firstCycles":q(1),"repeatCycles":q(1),"firstDischargeKwh":q(20),"repeatDischargeKwh":q(20),"firstChargeBySourceKwh":{"WIND":q(0),"PV":q(20),"GRID":q(0)},"initialInventoryDischargeKwh":q(0)});
    let common=json!({"atoms":[atom(20,0),atom(0,100)],"indexToAtom":std::iter::once(0).chain(std::iter::repeat_n(1,20)).collect::<Vec<_>>(),"onsite":[false,true],"operationMode":"LOAD","reserve":q(0),"allocation":"PV_FIRST","etaC":q(1),"etaD":q(1),"minimumSpread":q(0),"prices":std::iter::once(q(0)).chain(std::iter::repeat_n(q(1),20)).collect::<Vec<_>>(),"lifecycle":{"initialSoh":q(1),"cyclesPerPercent":q(1),"cycleLife":q(200),"sohThreshold":wire::out(&parse("4","5").unwrap()),"replacementMode":"CUMULATIVE_EFC","configurationByYear":[0,0],"configurations":[data]}});
    let mut old=GuardedProgram::new(&common,12).unwrap();let mut new=GuardedProgram::new(&common,12).unwrap();
    old.year(&json!({"year":1,"pvFactor":q(1)}),&flag).unwrap();let first=new.year_typed(&json!({"year":1,"pvFactor":q(1)}),&flag).unwrap();
    let request=json!({"year":2,"pvFactor":q(1)});let expected=old.year(&request,&flag).unwrap();
    ALLOCATIONS.with(|v|v.set(0));COUNT_ALLOCATIONS.with(|v|v.set(true));let mut actual=new.year_typed(&request,&flag).unwrap();COUNT_ALLOCATIONS.with(|v|v.set(false));let count=ALLOCATIONS.with(|v|v.get());
    assert_eq!(actual.to_value(),expected);
    assert!(count<1000,"20-path typed annual execution still allocated {count} objects before export");
    let mut base=vec![q(100);8760];base[0]=q(0);let mut pv=vec![q(0);8760];pv[0]=q(20);
    let p=coupled_kernel::bus::prepare(&json!({"base":base,"wind":vec![q(0);8760],"pv":pv,"imports":vec![q(0);8760],"exports":vec![q(0);8760],"onsite":[false,true],"allocation":"PV_FIRST"}),&flag).unwrap();
    let mut storage=storage_input();storage["etaC"]=q(1);storage["etaD"]=q(1);let s=storage::PreparedStorage::new(&storage).unwrap();
    let mut policy=common["lifecycle"].clone();policy.as_object_mut().unwrap().remove("configurations");policy.as_object_mut().unwrap().remove("configurationByYear");policy["operatingYears"]=2.into();policy["reserve"]=q(0);policy["minimumSpread"]=q(0);
    let mut dispatch=vec![integer(1);8760];dispatch[0]=integer(0);let valuation=vec![Some(integer(1));8760];let axis=vec!["2026-01-01T00:00:00".to_owned();8760];
    let checker=||coupled_kernel::validation::AnnualChecks::new(12,&policy,common["lifecycle"]["configurations"][0].clone()).unwrap();
    let mut checks=checker();checks.year_typed(&p,&dispatch,&valuation,&axis,&s,&mut first.clone(),&integer(1),&flag).unwrap();
    ALLOCATIONS.with(|v|v.set(0));COUNT_ALLOCATIONS.with(|v|v.set(true));checks.year_typed(&p,&dispatch,&valuation,&axis,&s,&mut actual,&integer(1),&flag).unwrap();COUNT_ALLOCATIONS.with(|v|v.set(false));let check_count=ALLOCATIONS.with(|v|v.get());
    assert!(check_count<1000,"20-path independent typed check allocated {check_count} objects before export");
    let mut optimized=checker();optimized.year_typed_profiled(&p,&dispatch,&valuation,&axis,&s,&mut first.clone(),&integer(1),&flag,true,true).unwrap();
    let mut next=actual.clone();next.remainders=None;let summary=optimized.year_typed_profiled(&p,&dispatch,&valuation,&axis,&s,&mut next,&integer(1),&flag,true,true).unwrap();assert_eq!(next.to_value(),actual.to_value());
    assert_eq!(summary.year(),2);assert_eq!(summary.profile()["integerPathAdds"],40);let(charges,deliveries)=summary.into_parts().unwrap();assert_eq!(charges[&0][1],actual.admission.charges[1]);assert_eq!(deliveries.values().map(|v|v[0].clone()).sum::<Q>(),actual.admission.discharge);
    for change in 0..8{let mut altered=actual.clone();altered.remainders=None;match change{0=>altered.admission.paths[0].delivered+=parse("1","1000000000000").unwrap(),1=>altered.admission.paths[0].source=0,2=>altered.proofs[0].units+=BigInt::from(1),3=>altered.admission.paths[0].source_bounds[0]+=BigInt::from(100000000000000i64),4=>altered.admission.paths[0].residual+=integer(1),5=>altered.admission.charges[1]+=integer(1),6=>altered.replacement_next=!altered.replacement_next,_=>altered.admission.paths[0].ac=parse("1","3").unwrap()}
     for units in [false,true]{let mut checks=checker();checks.year_typed_profiled(&p,&dispatch,&valuation,&axis,&s,&mut first.clone(),&integer(1),&flag,units,false).unwrap();assert!(checks.year_typed_profiled(&p,&dispatch,&valuation,&axis,&s,&mut altered.clone(),&integer(1),&flag,units,false).is_err());}
    }
}

#[test]
fn v10_independent_units_are_exact_without_rounding_or_new_intermediate_limits(){
 use coupled_kernel::validation::independent_work_units;
 for places in [12,16]{let scale=BigInt::from(10).pow(places);
  for n in [-1000000000001i64,-1,0,1,1000000000001i64]{let q=Q::new(BigInt::from(n),scale.clone());assert_eq!(independent_work_units(&q,&scale).unwrap(),BigInt::from(n));}
  assert!(independent_work_units(&parse("1","3").unwrap(),&scale).is_err());
  let huge=(BigInt::from(1)<<4090usize)+BigInt::from(1);let q=Q::new(huge.clone(),scale.clone());assert_eq!(independent_work_units(&q,&scale).unwrap(),huge);
 }
}

#[test]
fn v10_checked_sums_pipeline_preserves_all_facts_at_both_guard_precisions(){
 for places in [12,16]{let expected=v7_annual_sample(None,places,&|_,_,_,_|{}).unwrap().0;
  let(actual,reply)=v7_annual_sample(Some(json!({"stateWorkers":2,"statePrefetchYears":2,"fixedLayout":false,"nodeSlots":0,"projectionAggregate":true,"projectionDiagnostics":false,"independentUnitSums":true,"annualCheckDiagnostics":true})),places,&|_,_,_,_|{}).unwrap();assert_eq!(actual,expected);assert_eq!(reply["reuseStats"]["annualCheckProfile"].as_array().unwrap().len(),5);
 }
}

#[test]
fn v6_typed_numeric_accounting_matches_original_partition_without_path_objects(){
    use coupled_kernel::{annual_finite::NumericRemainder,projection::{Month,Year,partition_numeric_sources,partition_typed_sources}};
    use std::collections::BTreeMap;
    let zero=integer(0);let one=integer(1);let tail=parse("1","1000000000000").unwrap();
    let remainder=NumericRemainder{year:2,month:"2027-01".into(),hour:0,sink:3,raw:one.clone(),work:&one-&tail,energy:tail.clone(),value:Some(&tail*integer(2))};
    let mut metrics=std::array::from_fn(|_|zero.clone());metrics[7]=one.clone();
    let month=Month{name:"2027-01".into(),flows:BTreeMap::from([((1,3),one.clone())]),weights:BTreeMap::from([((1,3),[integer(2),zero.clone()])]),metrics,generation:std::array::from_fn(|_|zero.clone())};
    let original=json!({"months":[{"year":2,"month":"2027-01","totals":{"gridExportKwh":wire::out(&one)},"flows":[{"source":"PV","sink":"GRID","energyKwhExact":wire::out(&one),"purchaseValueCnyExact":wire::out(&integer(2))}]}],"remainders":[remainder.to_value(false)],"baseMonths":["2026-01"]});
    let expected=partition_numeric_sources(&original,&AtomicBool::new(false)).unwrap();let mut years=[Year{year:2,months:vec![month.clone()],storage:None}];
    let mut indexed=[Year{year:2,months:vec![month.clone()],storage:None}];
    coupled_kernel::projection::partition_typed_sources_options(&mut indexed,std::iter::once(&remainder),&["2026-01-01T00:00:00".into()],&AtomicBool::new(false),true).unwrap();
    partition_typed_sources(&mut years,std::iter::once(&remainder),&["2026-01-01T00:00:00".into()],&AtomicBool::new(false)).unwrap();
    assert_eq!(indexed[0].months[0].metrics,years[0].months[0].metrics);assert_eq!(indexed[0].months[0].flows,years[0].months[0].flows);assert_eq!(indexed[0].months[0].weights,years[0].months[0].weights);
    assert_eq!(years[0].months[0].metrics[7],wire::field(&expected["months"][0]["totals"],"gridExportKwh").unwrap());
    assert_eq!(years[0].months[0].flows[&(1,3)],wire::field(&expected["months"][0]["flows"][0],"energyKwhExact").unwrap());
    assert_eq!(years[0].months[0].weights[&(1,3)][0],wire::field(&expected["months"][0]["flows"][0],"purchaseValueCnyExact").unwrap());
    assert_eq!(remainder.to_value(true),expected["numericRemainders"][0]);
    let mut repeated=[Year{year:2,months:vec![month],storage:None}];
    assert!(partition_typed_sources(&mut repeated,[&remainder,&remainder].into_iter(),&["2026-01-01T00:00:00".into()],&AtomicBool::new(false)).is_err());
}

#[test]
fn v5_common_bounded_multiply_does_not_allocate_integer_payloads() {
    use coupled_kernel::finite::Finite;
    let f=Finite::new(12).unwrap();
    let a=f.bound(&parse("1037","10").unwrap()).unwrap();
    let b=f.bound(&parse("2511","100").unwrap()).unwrap();
    ALLOCATIONS.with(|v|v.set(0));COUNT_ALLOCATIONS.with(|v|v.set(true));
    let value=f.bound_mul(&a,&b).unwrap();
    COUNT_ALLOCATIONS.with(|v|v.set(false));
    let count=ALLOCATIONS.with(|v|v.get());
    assert_eq!(f.exact(&value.units),parse("2603907","1000").unwrap());
    assert!(count<=1,"bounded multiplication allocated {count} objects; only its exact-reference node may allocate");
}

#[test]
fn v5_bounded_integer_fast_path_preserves_overflow_fallback_and_rounding() {
    use coupled_kernel::finite::Finite;
    // Include signed halves, products beyond i128, and the original 4096-bit stop.
    for places in [12,16] {
        let f=Finite::new(places).unwrap();
        let magnitude=BigInt::from(1)<<180usize;
        let cases=[parse("1","3").unwrap(),parse("-2","7").unwrap(),
            Q::from_integer(magnitude),parse("99999999999999999999","10000000000000000").unwrap()];
        for a in &cases { for b in &cases {
            let x=f.bound(a).unwrap();let y=f.bound(b).unwrap();
            for (actual,exact) in [(f.bound_add(&x,&y).unwrap(),a+b),
                (f.bound_sub(&x,&y).unwrap(),a-b),(f.bound_mul(&x,&y).unwrap(),a*b),
                (f.bound_div(&x,&y).unwrap(),a/b)] {
                assert!(f.exact(&actual.low)<=exact && exact<=f.exact(&actual.high));
                assert!(actual.low<=actual.units && actual.units<=actual.high);
            }
            assert_eq!(f.exact(&f.bound_mul(&x,&y).unwrap().units),f.exact(&f.mul(&x.units.clone().into(),&y.units.clone().into()).unwrap()));
        }}
        let too_big=Q::from_integer(BigInt::from(1)<<4090usize);
        assert!(f.bound(&too_big).is_err(),"working-scale intermediates must retain the existing bit limit");
    }
}

#[test]
fn v5_resident_projection_uses_typed_facts_and_matches_legacy_atom_statistics(){
    use coupled_kernel::{bus,projection::Projector};
    use std::collections::BTreeMap;
    let flag=AtomicBool::new(false);let q=|n|wire::out(&integer(n));
    let vector=|n|vec![q(n);8760];
    let mut base=vector(3);let mut pv=vector(0);let mut prices=vector(1);
    for h in 0..8760 {base[h]=q(1+(h%11) as i64);pv[h]=q((h%17) as i64);if h%7==0{prices[h]=serde_json::Value::Null;}}
    let data=json!({"base":base,"wind":vector(0),"pv":pv,"imports":vector(5),"exports":vector(2),"onsite":[false,true],"allocation":"PV_FIRST"});
    let prepared=bus::prepare(&data,&flag).unwrap();let first=bus::finish(&prepared,None,&flag).unwrap();
    let axis=[31,28,31,30,31,30,31,31,30,31,30,31].into_iter().enumerate().flat_map(|(m,days)|(1..=days).flat_map(move|d|(0..24).map(move|h|format!("2026-{:02}-{d:02}T{h:02}:00:00",m+1)))).collect::<Vec<_>>();
    let metadata=json!({"axis":axis,"prices":prices,"referencePrices":vector(1),"pvSelected":true,"baseMissing":[5],"pvMissing":[8]});
    let old=Projector::prepare(&metadata,&prepared,&first,&flag).unwrap();
    let new=Projector::prepare_resident(&metadata,&prepared,&first,&flag).unwrap();
    assert!(new.atoms.is_empty()&&new.index.is_empty(),"resident projection still materializes legacy JSON atoms");
    let compare=|a:Vec<coupled_kernel::projection::Month>,b:Vec<coupled_kernel::projection::Month>|{
        assert_eq!(a.len(),b.len());for (a,b) in a.iter().zip(b){assert_eq!(a.name,b.name);assert_eq!(a.metrics,b.metrics);assert_eq!(a.flows,b.flows);assert_eq!(a.weights,b.weights);assert_eq!(a.generation,b.generation);}
    };
    compare(old.first_year(&prepared,&first).unwrap(),new.first_year(&prepared,&first).unwrap());
    for factor in [parse("1","1").unwrap(),parse("9","10").unwrap(),parse("3","7").unwrap()] {
        let charges=BTreeMap::from([(16,[integer(0),parse("1","10").unwrap(),integer(0)])]);
        let deliveries=BTreeMap::from([(17,[parse("1","20").unwrap(),integer(0),integer(0)])]);
        compare(old.later_year(&prepared,2,&factor,&charges,&deliveries,&flag).unwrap(),new.later_year(&prepared,2,&factor,&charges,&deliveries,&flag).unwrap());
    }
    let mut scaled=data.clone();scaled["pv"]=json!(prepared.pv.iter().map(|q|wire::out(&(q*integer(2)))).collect::<Vec<_>>());
    let current=bus::prepare(&scaled,&flag).unwrap();let current_first=bus::finish(&current,None,&flag).unwrap();
    let current_oracle=Projector::prepare(&metadata,&current,&current_first,&flag).unwrap();
    for factor in [parse("1","1").unwrap(),parse("9","10").unwrap(),parse("3","7").unwrap()] {
        compare(current_oracle.later_year(&current,2,&factor,&BTreeMap::new(),&BTreeMap::new(),&flag).unwrap(),new.later_year_scaled(&current,2,&factor,&integer(2),&BTreeMap::new(),&BTreeMap::new(),&flag).unwrap());
    }
    flag.store(true,std::sync::atomic::Ordering::Release);
    assert_eq!(Projector::prepare_resident(&metadata,&prepared,&first,&flag).err().unwrap(),"FORMAL_CANCELLED");
}

#[test]
fn v5_first_year_profile_preserves_complete_business_facts(){
    use coupled_kernel::first_year::PreparedFirst;
    let q=|n|wire::out(&integer(n));let repeated=|n|vec![q(n);8760];
    let mut storage=storage_input();storage["available"]["PV"]=json!(repeated(2));storage["primary"][0]["charges"]=json!({"PV":q(2)});
    let prepared=json!({"modelCodes":["PV","STORAGE"],"operationMode":"LOAD","bus":{"base":repeated(1),"pv":repeated(2),"wind":repeated(0),"imports":repeated(5),"exports":repeated(5),"onsite":[false,true],"allocation":"PV_FIRST"},"storage":storage,"prices":repeated(1),"sourcePrices":{"PV":repeated(1)}});
    let flag=AtomicBool::new(false);
    let mut old=PreparedFirst::new(&prepared,&flag).unwrap().run(&json!({"witness":true}),&flag).unwrap();
    let mut measured=PreparedFirst::new(&prepared,&flag).unwrap().run(&json!({"witness":true,"profileTimings":true}),&flag).unwrap();
    let costs=measured.as_object_mut().unwrap().remove("executionProfileNanos");
    assert!(costs.is_some(),"first-year boundary costs must be separately observed");
    let costs=costs.unwrap();for key in ["setupParse","busFinish","storageExport","busExport","assemble"]{assert!(costs[key].as_u64().is_some());}
    old.as_object_mut().unwrap().remove("roundComputeNanos");measured.as_object_mut().unwrap().remove("roundComputeNanos");
    assert_eq!(measured,old,"profiling/move assembly must preserve every full fact and witness");
}

#[test]
fn v5_lossless_pool_roundtrip_preserves_full_rational_tree_and_rejects_tampering(){
    use coupled_kernel::{pool_encode,pool_decode};
    let flag=AtomicBool::new(false);let q=wire::out(&parse("-1234567890123456789","7777777777777777777").unwrap());
    let original=json!({"values":vec![q.clone();100],"booleans":[true,false],"other":[null,5,"5"],"nested":{"exact":q}});
    let packed=pool_encode(&original,&flag).unwrap();
    assert_eq!(packed["rationals"].as_array().unwrap().len(),1);
    assert_eq!(pool_decode(&packed,&flag).unwrap(),original);
    for bad in [json!({"formatVersion":5,"rationals":[["1","3"]],"tree":{"$r":1}}),
      json!({"formatVersion":5,"rationals":[["1","0"]],"tree":{"$r":0}}),
      json!({"formatVersion":5,"rationals":[["1","3"]],"tree":{"$r":true}}),
      json!({"formatVersion":5,"rationals":[["1","3"]],"tree":{"$r":0,"extra":1}}),
      json!({"formatVersion":5,"rationals":[["1","3"]],"tree":{"$q":["1","3"]}}),
      json!({"formatVersion":5,"rationals":[],"tree":null,"extra":1})]{assert!(pool_decode(&bad,&flag).is_err());}
    flag.store(true,std::sync::atomic::Ordering::Release);
    assert_eq!(pool_encode(&original,&flag).unwrap_err(),"FORMAL_CANCELLED");
    assert_eq!(pool_decode(&packed,&flag).unwrap_err(),"FORMAL_CANCELLED");
}

#[test]
fn v4_directed_bounds_enclose_signed_exact_arithmetic() {
    use coupled_kernel::finite::Finite;
    for places in [12,16] {
        let f=Finite::new(places).unwrap();
        let a=f.bound(&parse("1","3").unwrap()).unwrap();
        let b=f.bound(&parse("-2","7").unwrap()).unwrap();
        for (v,q) in [
            (f.bound_add(&a,&b).unwrap(),parse("1","21").unwrap()),
            (f.bound_sub(&a,&b).unwrap(),parse("13","21").unwrap()),
            (f.bound_mul(&a,&b).unwrap(),parse("-2","21").unwrap()),
            (f.bound_div(&a,&b).unwrap(),parse("-7","6").unwrap()),
        ] {
            assert!(f.exact(&v.low)<=q && q<=f.exact(&v.high));
            assert!(v.low<=v.units && v.units<=v.high);
        }
        let zero=f.bound_sub(&a,&a.clone()).unwrap();
        assert_eq!(zero.low,BigInt::from(0));assert_eq!(zero.high,BigInt::from(0));
        assert_eq!(f.bound_div(&a,&a).unwrap().units,f.scale);
    }
}

#[test]
fn v4_overlapping_branch_bounds_fail_instead_of_guessing() {
    use coupled_kernel::finite::Finite;
    let f=Finite::new(12).unwrap();
    let a=f.bound(&parse("1","3").unwrap()).unwrap();
    let b=f.bound(&parse("3333333333334","10000000000000").unwrap()).unwrap();
    assert_eq!(f.bound_min(&a,&b).unwrap_err(),"NEEDS_EXACT_BOUNDARY");
    let f=Finite::new(16).unwrap();
    let a=f.bound(&parse("1","3").unwrap()).unwrap();
    let b=f.bound(&parse("3333333333334","10000000000000").unwrap()).unwrap();
    assert_eq!(f.bound_min(&a,&b).unwrap().units,a.units);
    let zero=f.bound(&integer(0)).unwrap();
    assert_eq!(f.bound_div(&a,&zero).unwrap_err(),"NUMERIC_DIVISION_BY_ZERO");
}

#[test]
fn v4_guarded_annual_rejects_uncertain_state_and_unsupported_grid_mode() {
    use coupled_kernel::annual_finite::GuardedProgram;
    let q=|a,b|wire::out(&parse(a,b).unwrap());
    let mut common=json!({"atoms":[{"windKwh":q("0","1"),"pvKwh":q("1","3"),"baseLoadKwh":q("3333333333334","10000000000000"),"chargingInputKwh":q("0","1"),"dieselBaseKwh":q("0","1"),"dieselChargingKwh":q("0","1"),"importLimitKw":q("5","1"),"exportLimitKw":q("0","1")}],"indexToAtom":[0],"onsite":[false,true],"operationMode":"LOAD","reserve":q("0","1"),"allocation":"PV_FIRST","etaC":q("1","1"),"etaD":q("1","1"),"minimumSpread":q("0","1"),"prices":[q("1","1")]});
    let p=GuardedProgram::new(&common,12).unwrap();
    assert!(p.state_value(0,&integer(1)).unwrap_err().starts_with("NEEDS_EXACT_BOUNDARY"));
    let p=GuardedProgram::new(&common,16).unwrap();assert!(p.state_value(0,&integer(1)).is_ok());
    common["operationMode"]=json!("GRID");
    assert!(GuardedProgram::new(&common,12).is_err());
    common["operationMode"]=json!("LOAD");
    common["atoms"][0]["pvKwh"]=q("-1","1000000000000000");
    assert!(GuardedProgram::new(&common,12).is_err(),"negative raw supply must not round into a valid zero");
}

#[test]
fn v4_guarded_admission_obeys_real_source_power_and_cancellation() {
    use coupled_kernel::annual_finite::GuardedProgram;
    let q=|n|wire::out(&integer(n));
    let atom=|pv,base|json!({"windKwh":q(0),"pvKwh":q(pv),"baseLoadKwh":q(base),"chargingInputKwh":q(0),"dieselBaseKwh":q(0),"dieselChargingKwh":q(0),"importLimitKw":q(0),"exportLimitKw":q(0)});
    let mut common=json!({"atoms":[atom(5,0),atom(0,2)],"indexToAtom":[0,1],"onsite":[false,true],"operationMode":"LOAD","reserve":q(0),"allocation":"PV_FIRST","etaC":q(1),"etaD":q(1),"minimumSpread":q(0),"prices":[q(0),q(1)]});
    let mut p=GuardedProgram::new(&common,12).unwrap();
    let mut input=json!({"dataKey":"test","data":{"chargePowerKw":q(5),"dischargePowerKw":q(1),"gridChargePlan":[],"repeatablePaths":[{"chargeIndex":0,"dischargeIndex":1,"sourceAcKwh":q(5)}]},"factor":q(1),"pvFactor":q(1)});
    let result=p.admit(&input,&AtomicBool::new(false)).unwrap();
    assert_eq!(wire::field(&result,"dischargeKwh").unwrap(),integer(1));
    assert_eq!(wire::q(&result["chargeBySourceKwh"]["PV"]).unwrap(),integer(1));
    assert_eq!(wire::field(&result,"numericResidual").unwrap(),integer(0));
    input["pvFactor"]=q(0);
    assert_eq!(wire::field(&p.admit(&input,&AtomicBool::new(false)).unwrap(),"dischargeKwh").unwrap(),integer(0));
    assert_eq!(p.admit(&input,&AtomicBool::new(true)).unwrap_err(),"FORMAL_CANCELLED");
    common["atoms"][0]["pvKwh"]=wire::out(&parse("2","3").unwrap());input["pvFactor"]=q(1);
    let mut p=GuardedProgram::new(&common,12).unwrap();
    let legal=p.admit(&input,&AtomicBool::new(false)).unwrap();
    assert!(wire::q(&legal["chargeBySourceKwh"]["PV"]).unwrap()<=parse("2","3").unwrap(),"rounding cannot create a fraction of extra source energy");
    common["atoms"][0]["pvKwh"]=q(5);common["atoms"][1]["baseLoadKwh"]=wire::out(&parse("2","3").unwrap());
    let mut p=GuardedProgram::new(&common,12).unwrap();
    match p.admit(&input,&AtomicBool::new(false)) {
        Ok(legal)=>assert!(wire::field(&legal,"dischargeKwh").unwrap()<=parse("2","3").unwrap(),"rounding cannot overfill a real receiving space"),
        Err(error)=>assert!(error.starts_with("NEEDS_EXACT_BOUNDARY"),"an uncertain receiving boundary must fail closed"),
    }
}

#[test]
fn v5_dispatch_eligibility_reuses_only_unchanged_prices_and_efficiencies(){
    use coupled_kernel::annual_finite::GuardedProgram;
    let q=|n|wire::out(&integer(n));
    let atom=|pv,base|json!({"windKwh":q(0),"pvKwh":q(pv),"baseLoadKwh":q(base),"chargingInputKwh":q(0),"dieselBaseKwh":q(0),"dieselChargingKwh":q(0),"importLimitKw":q(0),"exportLimitKw":q(0)});
    let mut common=json!({"atoms":[atom(5,0),atom(0,2)],"indexToAtom":[0,1],"onsite":[false,true],"operationMode":"LOAD","reserve":q(0),"allocation":"PV_FIRST","etaC":q(1),"etaD":q(1),"minimumSpread":q(0),"prices":[q(0),q(1)]});
    let input=json!({"dataKey":"test","data":{"chargePowerKw":q(5),"dischargePowerKw":q(1),"gridChargePlan":[],"repeatablePaths":[{"chargeIndex":0,"dischargeIndex":1,"sourceAcKwh":q(5)}]},"factor":q(1),"pvFactor":q(1)});
    let mut p=GuardedProgram::new(&common,12).unwrap();let flag=AtomicBool::new(false);
    let first=p.admit(&input,&flag).unwrap();let second=p.admit(&input,&flag).unwrap();assert_eq!(first,second);
    assert_eq!(p.reuse_stats().unwrap()["eligibilityEntries"].as_u64(),Some(1));
    assert!(p.reuse_stats().unwrap()["eligibilityHits"].as_u64().unwrap_or(0)>0);
    common["prices"][1]=q(0);let mut changed=GuardedProgram::new(&common,12).unwrap();
    assert_eq!(wire::field(&changed.admit(&input,&flag).unwrap(),"dischargeKwh").unwrap(),integer(0));
}

#[test]
fn v4_resident_identity_is_separate_and_cannot_reuse_stale_generations() {
    use coupled_kernel::{new_resident_task,execute_resident_task,cancel_resident_task,close_resident_task,resident_kernel_version};
    assert_eq!(resident_kernel_version(),4);
    let identity=json!({"requestId":"v4-A","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
    let id=new_resident_task(identity.clone()).unwrap();let mut changed=identity.clone();changed["generation"]=json!(2);
    assert_eq!(execute_resident_task(id,&json!({"identity":changed,"operation":"annual.admit","payload":{}})).unwrap_err(),"ABI_IDENTITY_MISMATCH");
    assert_eq!(execute_resident_task(id,&json!({"identity":identity,"operation":"annual.admit","payload":{}})).unwrap_err(),"V4_ANNUAL_NOT_PREPARED");
    cancel_resident_task(id).unwrap();
    assert_eq!(execute_resident_task(id,&json!({"identity":identity,"operation":"annual.admit","payload":{}})).unwrap_err(),"FORMAL_CANCELLED");
    close_resident_task(id).unwrap();assert!(execute_resident_task(id,&json!({})).is_err());
    let mut old=identity.clone();old["policy"]=json!("COUPLED_ANNUAL_FINITE_SPIKE_V3");assert!(new_resident_task(old).is_err());
}

#[test]
fn v4_lifetime_propagates_source_admitted_cycles_and_replacement() {
    use coupled_kernel::annual_finite::GuardedProgram;
    let q=|n|wire::out(&integer(n));
    let atom=|pv,base|json!({"windKwh":q(0),"pvKwh":q(pv),"baseLoadKwh":q(base),"chargingInputKwh":q(0),"dieselBaseKwh":q(0),"dieselChargingKwh":q(0),"importLimitKw":q(0),"exportLimitKw":q(0)});
    let data=json!({"chargePowerKw":q(5),"dischargePowerKw":q(5),"gridChargePlan":[],"repeatablePaths":[{"chargeIndex":0,"dischargeIndex":1,"sourceAcKwh":q(5)}],"firstCycles":q(1),"repeatCycles":q(1),"firstDischargeKwh":q(5),"repeatDischargeKwh":q(5),"firstChargeBySourceKwh":{"WIND":q(0),"PV":q(5),"GRID":q(0)},"initialInventoryDischargeKwh":q(0)});
    let common=json!({"atoms":[atom(5,0),atom(0,10)],"indexToAtom":[0,1],"onsite":[false,true],"operationMode":"LOAD","reserve":q(0),"allocation":"PV_FIRST","etaC":q(1),"etaD":q(1),"minimumSpread":q(0),"prices":[q(0),q(1)],
        "lifecycle":{"initialSoh":q(1),"cyclesPerPercent":q(1),"cycleLife":q(2),"sohThreshold":wire::out(&parse("4","5").unwrap()),"replacementMode":"CUMULATIVE_EFC","configurationByYear":[0,0,0,0],"configurations":[data]}});
    let mut p=GuardedProgram::new(&common,12).unwrap();let flag=AtomicBool::new(false);
    let first=p.year(&json!({"year":1,"pvFactor":q(1)}),&flag).unwrap();
    assert_eq!(wire::field(&first,"endSoh").unwrap(),parse("99","100").unwrap());
    let second=p.year(&json!({"year":2,"pvFactor":q(1)}),&flag).unwrap();
    assert_eq!(wire::field(&second,"endSoh").unwrap(),parse("9801","10000").unwrap());
    assert_eq!(second["sourceLimited"],false);assert_eq!(second["replacementNextYear"],false);
    let third=p.year(&json!({"year":3,"pvFactor":q(1)}),&flag).unwrap();assert_eq!(third["replacementNextYear"],true);
    let fourth=p.year(&json!({"year":4,"pvFactor":q(1)}),&flag).unwrap();assert_eq!(fourth["replacedAtStart"],true);
    assert_eq!(wire::field(&fourth,"cumulativeCycles").unwrap(),integer(1));
    assert!(p.year(&json!({"year":4,"pvFactor":q(1)}),&flag).is_err());
}

#[test]
fn v4_proven_source_tail_is_a_numeric_remainder_never_curtailment_or_revenue() {
    use coupled_kernel::projection::partition_numeric_sources;
    let q=|a,b|wire::out(&parse(a,b).unwrap());
    let mut input=json!({"months":[{"year":2,"month":"2027-11","totals":{"dumpedKwh":q("1","1000000000000"),"gridExportKwh":q("0","1")},"flows":[{"source":"PV","sink":"CURTAILMENT","energyKwhExact":q("1","1000000000000"),"purchaseValueCnyExact":q("1","2000000000000")}]}],
        "remainders":[{"year":2,"month":"2027-11","hour":0,"source":"PV","sink":"CURTAILMENT","rawCapKwh":q("1","1"),"workingChargeKwh":q("999999999999","1000000000000"),"energyKwh":q("1","1000000000000"),"valuationCny":q("1","2000000000000")}],"baseMonths":["2026-11"]});
    let output=partition_numeric_sources(&input,&AtomicBool::new(false)).unwrap();
    assert_eq!(output["months"][0]["flows"].as_array().unwrap().len(),0);
    assert_eq!(wire::q(&output["months"][0]["totals"]["dumpedKwh"]).unwrap(),integer(0));
    assert_eq!(output["numericRemainders"][0]["isCashIncome"],false);
    input["remainders"][0]["energyKwh"]=q("2","1000000000000");
    assert!(partition_numeric_sources(&input,&AtomicBool::new(false)).is_err());
}

#[test]
fn finite_working_units_keep_conversion_remainder_and_signed_half_up() {
    use coupled_kernel::finite::Finite;
    let f=Finite::new(12).unwrap();
    let (n,r)=f.quantize(&parse("1","3").unwrap()).unwrap();
    assert_eq!(n,BigInt::from(333333333333_i64));
    assert_eq!(f.exact(&n)+r,parse("1","3").unwrap());
    assert_eq!(f.render(&f.quantize(&parse("-1","32").unwrap()).unwrap().0,4).unwrap(),"-0.0313");
    assert!(Finite::new(8).is_err());
}

#[test]
fn finite_proportional_remainders_preserve_total_and_respect_caps() {
    use coupled_kernel::finite::Finite;
    let f=Finite::new(12).unwrap();
    let n=|n|BigInt::from(n);
    assert_eq!(f.apportion(&n(10),&[n(1),n(1),n(1)],&[n(10),n(10),n(10)]).unwrap(),vec![n(4),n(3),n(3)]);
    assert!(f.apportion(&n(10),&[n(1),n(1)],&[n(4),n(4)]).is_err());
    assert!(f.div(&n(1),&n(0)).is_err());
}

#[test]
fn v3_state_program_keeps_year_factors_distinct_and_reuses_only_equal_states() {
    use coupled_kernel::annual_finite::Program;
    let q=|n|wire::out(&integer(n));
    let common=json!({"atoms":[{"windKwh":q(0),"pvKwh":q(5),"baseLoadKwh":q(2),"chargingInputKwh":q(0),"dieselBaseKwh":q(0),"dieselChargingKwh":q(0),"importLimitKw":q(5),"exportLimitKw":q(0)}],"indexToAtom":[0],"onsite":[false,true],"operationMode":"LOAD","reserve":q(0),"allocation":"PV_FIRST","etaC":q(1),"etaD":q(1),"minimumSpread":q(0),"prices":[q(1)]});
    let mut p=Program::new(&common,12,"SP").unwrap();
    let a=p.state_value(0,&integer(1)).unwrap();
    assert_eq!(wire::q(&a["surplus"]["PV"]).unwrap(),integer(3));
    assert_eq!(p.state_value(0,&integer(1)).unwrap(),a);
    let b=p.state_value(0,&parse("1","5").unwrap()).unwrap();
    assert_eq!(wire::field(&b,"baseNeed").unwrap(),integer(1));
    assert_eq!(p.static_preparations,1);
    assert_eq!(p.dynamic_evaluations,2);
}

#[test]
fn v3_identity_binds_precision_and_cancelled_or_closed_work_cannot_publish() {
    use coupled_kernel::{new_finite_task,execute_finite_task,cancel_finite_task,close_finite_task};
    let identity=json!({"requestId":"v3-A","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_ANNUAL_FINITE_SPIKE_V3","guardPlaces":12,"mode":"SP"});
    let handle=new_finite_task(identity.clone()).unwrap();let mut changed=identity.clone();changed["guardPlaces"]=json!(16);
    assert_eq!(execute_finite_task(handle,&json!({"identity":changed,"operation":"finish","payload":{}})).unwrap_err(),"ABI_IDENTITY_MISMATCH");
    cancel_finite_task(handle).unwrap();
    assert_eq!(execute_finite_task(handle,&json!({"identity":identity,"operation":"finish","payload":{}})).unwrap_err(),"FORMAL_CANCELLED");
    close_finite_task(handle).unwrap();
    assert!(execute_finite_task(handle,&json!({})).is_err());
}

#[test]
fn checked_operations_preserve_unrounded_fraction() {
    let a=parse("1","3").unwrap(); let b=parse("2","7").unwrap();
    assert_eq!(checked_add(&a,&b).unwrap(),parse("13","21").unwrap());
    assert_eq!(checked_mul(&a,&b).unwrap(),parse("2","21").unwrap());
    assert_eq!(checked_div(&a,&b).unwrap(),parse("7","6").unwrap());
}

#[test]
fn reducible_raw_intermediate_overflow_is_not_hidden_by_cancellation() {
    let n=(BigInt::from(1)<<4094usize)+BigInt::from(1);
    let a=Q::new(n.clone(),n.clone()+BigInt::from(1));
    let reciprocal=Q::new(n+BigInt::from(1),a.numer().clone());
    assert_eq!(checked_mul(&a,&reciprocal).unwrap_err(),"NUMERIC_OVERFLOW");
    assert_eq!(checked_add(&a,&(-a.clone())).unwrap_err(),"NUMERIC_OVERFLOW");
}

#[test]
fn zero_denominator_and_oversized_integer_are_rejected() {
    assert_eq!(parse("1","0").unwrap_err(),"NUMERIC_DIVISION_BY_ZERO");
    let too_large=BigInt::from(1)<<4096usize;
    assert_eq!(parse(&too_large.to_string(),"1").unwrap_err(),"NUMERIC_OVERFLOW");
    assert_eq!(checked_div(&integer(1),&integer(0)).unwrap_err(),"NUMERIC_DIVISION_BY_ZERO");
}

#[test]
fn output_rounding_matches_original_half_up_and_has_no_negative_zero() {
    assert_eq!(text(&parse("1","32").unwrap(),4).unwrap(),"0.0313");
    assert_eq!(text(&parse("-1","32").unwrap(),4).unwrap(),"-0.0313");
    assert_eq!(text(&parse("-1","100000").unwrap(),4).unwrap(),"0.0000");
    assert_eq!(text(&parse("19999","20000").unwrap(),4).unwrap(),"1.0000");
    assert_eq!(text(&integer(0),5).unwrap_err(),"NUMERIC_SCALE_INVALID");
}

fn storage_input() -> serde_json::Value {
    let z=wire::out(&integer(0)); let one=wire::out(&integer(1)); let two=wire::out(&integer(2));
    let half=wire::out(&parse("1","2").unwrap());
    let mut requests=vec![json!({"charges":{},"discharge":z});8760];
    requests[0]=json!({"charges":{"GRID":two},"discharge":z});
    requests[1]=json!({"charges":{},"discharge":one});
    json!({"capacity":two,"initialUsable":z,"initialAbsolute":z,"usableCapacity":two,
        "chargePower":two,"dischargePower":one,"etaC":half,"etaD":half,
        "auxiliary":vec![z.clone();8760],"headroom":vec![two.clone();8760],
        "space":vec![one.clone();8760],"available":{"GRID":vec![two.clone();8760]},
        "primary":requests,"secondary":vec![json!({"charges":{},"discharge":z});8760],"allocation":"PV_FIRST"})
}

#[test]
fn v4_first_year_rejects_unqualified_proposals_before_returning_storage() {
    use coupled_kernel::{new_resident_task,execute_resident_task,close_resident_task};
    let q=|n|wire::out(&integer(n));
    let identity=json!({"requestId":"v4-first","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
    let id=new_resident_task(identity.clone()).unwrap();
    let call=|operation:&str,payload:serde_json::Value|execute_resident_task(id,&json!({"identity":identity,"operation":operation,"payload":payload}));
    assert_eq!(call("first.run",json!({"witness":true})).unwrap_err(),"V4_FIRST_NOT_PREPARED");
    let mut storage=storage_input();storage["available"]["PV"]=json!(vec![q(2);8760]);
    storage["primary"][0]["charges"]=json!({"PV":q(2)});
    let repeated=|n|vec![q(n);8760];
    let prepared=json!({"modelCodes":["PV","STORAGE"],"operationMode":"LOAD","bus":{"base":repeated(1),"pv":repeated(2),"wind":repeated(0),"imports":repeated(5),"exports":repeated(5),"onsite":[false,true],"allocation":"PV_FIRST"},"storage":storage,"prices":repeated(1),"sourcePrices":{"PV":repeated(1)}});
    call("first.prepare",prepared.clone()).unwrap();
    assert_eq!(call("first.prepare",prepared).unwrap_err(),"V4_FIRST_ALREADY_PREPARED");
    let result=call("first.run",json!({"witness":true})).unwrap();
    assert_eq!(result["rounds"],2);assert_eq!(result["witness"][0]["rejected"],json!([[0,"PV"]]));
    assert_eq!(wire::field(&result["storage"]["hours"][0],"chargeKwh").unwrap(),integer(0));
    assert_eq!(call("first.run",json!({"witness":false})).unwrap_err(),"V4_FIRST_ALREADY_RUN");
    close_resident_task(id).unwrap();
}

#[test]
fn v4_first_year_cancellation_inside_hours_and_between_qualification_rounds_returns_no_facts(){
    use coupled_kernel::first_year::PreparedFirst;
    use std::sync::{Arc,Barrier,mpsc,atomic::Ordering};
    for (round,hour) in [(0,100),(1,0)]{
        let q=|n|wire::out(&integer(n));let repeated=|n|vec![q(n);8760];
        let mut storage=storage_input();storage["available"]["PV"]=json!(repeated(2));storage["primary"][0]["charges"]=json!({"PV":q(2)});
        let payload=json!({"modelCodes":["PV","STORAGE"],"operationMode":"LOAD","bus":{"base":repeated(1),"pv":repeated(2),"wind":repeated(0),"imports":repeated(5),"exports":repeated(5),"onsite":[false,true],"allocation":"PV_FIRST"},"storage":storage,"prices":repeated(1),"sourcePrices":{"PV":repeated(1)}});
        let mut prepared=PreparedFirst::new(&payload,&AtomicBool::new(false)).unwrap();
        let flag=Arc::new(AtomicBool::new(false));let barrier=Arc::new(Barrier::new(2));let (tx,rx)=mpsc::channel();
        let worker_flag=flag.clone();let worker_barrier=barrier.clone();
        let worker=std::thread::spawn(move||prepared.run_observed(&json!({"witness":false}),&worker_flag,&|r,h|{if (r,h)==(round,hour){tx.send((r,h)).unwrap();worker_barrier.wait();}}));
        assert_eq!(rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap(),(round,hour));flag.store(true,Ordering::Release);barrier.wait();
        assert_eq!(worker.join().unwrap().unwrap_err(),"FORMAL_CANCELLED");
    }
}

#[test]
fn v4_finite_annual_cancellation_inside_new_batch_never_returns_partial_year(){
    use coupled_kernel::annual_finite::GuardedProgram;
    use std::sync::{Arc,Barrier,mpsc,atomic::Ordering};
    let q=|n|wire::out(&integer(n));
    let atoms=(0..4).map(|i|json!({"windKwh":q(0),"pvKwh":q(if i%2==0{5}else{0}),"baseLoadKwh":q(if i%2==0{0}else{2}),"chargingInputKwh":q(0),"dieselBaseKwh":q(0),"dieselChargingKwh":q(0),"importLimitKw":q(0),"exportLimitKw":q(0)})).collect::<Vec<_>>();
    let common=json!({"atoms":atoms,"indexToAtom":[0,1,2,3],"onsite":[false,true],"operationMode":"LOAD","reserve":q(0),"allocation":"PV_FIRST","etaC":q(1),"etaD":q(1),"minimumSpread":q(0),"prices":[q(0),q(1),q(0),q(1)]});
    let input=json!({"dataKey":"cancel-v4","data":{"chargePowerKw":q(5),"dischargePowerKw":q(1),"gridChargePlan":[],"repeatablePaths":[{"chargeIndex":0,"dischargeIndex":1,"sourceAcKwh":q(5)},{"chargeIndex":2,"dischargeIndex":3,"sourceAcKwh":q(5)}]},"factor":q(1),"pvFactor":q(1)});
    let mut p=GuardedProgram::new(&common,12).unwrap();let flag=Arc::new(AtomicBool::new(false));let barrier=Arc::new(Barrier::new(2));let (tx,rx)=mpsc::channel();let worker_flag=flag.clone();let worker_barrier=barrier.clone();
    let worker=std::thread::spawn(move||p.admit_observed(&input,&worker_flag,&|h|{if h==2{tx.send(h).unwrap();worker_barrier.wait();}}));
    assert_eq!(rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap(),2);flag.store(true,Ordering::Release);barrier.wait();
    assert_eq!(worker.join().unwrap().unwrap_err(),"FORMAL_CANCELLED");
}

#[test]
fn continuous_state_and_fifo_do_not_round_efficiencies_or_repeat_initial_stock() {
    let result=storage::execute(&storage_input(),&AtomicBool::new(false)).unwrap();
    assert_eq!(wire::field(&result["hours"][0],"storedKwh").unwrap(),integer(1));
    assert_eq!(wire::field(&result["hours"][1],"loadDischargeKwh").unwrap(),parse("1","2").unwrap());
    assert_eq!(wire::field(&result,"finalBatteryKwh").unwrap(),integer(0));
    assert_eq!(result["events"][0]["source"],"GRID");
    assert_eq!(wire::q(&result["repeatableChargeBySource"]["GRID"][0]).unwrap(),integer(2));
    assert_eq!(wire::q(&result["repeatableDischargeByHour"][1]).unwrap(),integer(1));
    assert_eq!(result["events"].as_array().unwrap().len(),1);
}

#[test]
fn cancelled_continuous_replay_does_not_publish_a_result() {
    assert_eq!(storage::execute(&storage_input(),&AtomicBool::new(true)).unwrap_err(),"FORMAL_CANCELLED");
}

#[test]
fn request_identity_mismatch_and_closed_or_cancelled_handles_cannot_execute() {
    use coupled_kernel::{new_task,execute_task,cancel_task,close_task};
    let identity=json!({"requestId":"request-A","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64)});
    let handle=new_task(identity.clone()).unwrap();
    let wrong=json!({"identity":{"requestId":"request-B"},"operation":"storage.execute","payload":storage_input()});
    assert_eq!(execute_task(handle,&wrong).unwrap_err(),"ABI_IDENTITY_MISMATCH");
    cancel_task(handle).unwrap();
    let request=json!({"identity":identity,"operation":"storage.execute","payload":storage_input()});
    assert_eq!(execute_task(handle,&request).unwrap_err(),"FORMAL_CANCELLED");
    close_task(handle).unwrap();
    assert_eq!(execute_task(handle,&request).unwrap_err(),"ABI_HANDLE_CLOSED");
}

#[test]
fn shared_bus_uses_actual_renewables_and_a_single_bounded_grid_meter() {
    use coupled_kernel::bus;
    let repeated=|n|vec![wire::out(&integer(n));8760];
    let v=json!({"base":repeated(3),"wind":repeated(0),"pv":repeated(5),"imports":repeated(1),"exports":repeated(2),"onsite":[true,true],"allocation":"PV_FIRST"});
    let a=bus::without_storage(&v,&AtomicBool::new(false)).unwrap();
    assert_eq!(wire::q(&a["hourly"]["servedBaseKwh"][0]).unwrap(),integer(3));
    assert_eq!(wire::q(&a["hourly"]["gridImportKwh"][0]).unwrap(),integer(0));
    assert_eq!(wire::q(&a["hourly"]["gridExportKwh"][0]).unwrap(),integer(2));
    let mut v=v;v["pv"]=json!(repeated(0));
    let a=bus::without_storage(&v,&AtomicBool::new(false)).unwrap();
    assert_eq!(wire::q(&a["hourly"]["servedBaseKwh"][0]).unwrap(),integer(1));
    assert_eq!(wire::q(&a["hourly"]["unservedBaseKwh"][0]).unwrap(),integer(2));
    assert_eq!(wire::q(&a["hourly"]["gridImportKwh"][0]).unwrap(),integer(1));
}

#[test]
fn annual_admission_shrinks_both_ends_to_real_source_and_discharge_power() {
    use coupled_kernel::annual;
    let q=|n|wire::out(&integer(n));
    let atom=|pv,base|json!({"windKwh":q(0),"pvKwh":q(pv),"baseLoadKwh":q(base),"chargingInputKwh":q(0),"dieselBaseKwh":q(0),"dieselChargingKwh":q(0),"importLimitKw":q(0),"exportLimitKw":q(0)});
    let data=json!({"chargePowerKw":q(5),"dischargePowerKw":q(1),"gridChargePlan":[],"repeatablePaths":[{"chargeIndex":0,"dischargeIndex":1,"sourceAcKwh":q(5)}]});
    let common=json!({"atoms":[atom(5,0),atom(0,2)],"indexToAtom":[0,1],"onsite":[false,true],"operationMode":"LOAD","reserve":q(0),"allocation":"PV_FIRST","etaC":q(1),"etaD":q(1),"minimumSpread":q(0),"prices":[q(0),q(1)]});
    let mut v=json!({"common":common,"data":data,"factor":q(1),"windFactor":q(0),"pvFactor":q(1)});
    let actual=annual::admit_once(&v,&AtomicBool::new(false)).unwrap();
    assert_eq!(wire::field(&actual,"dischargeKwh").unwrap(),integer(1));
    assert_eq!(wire::q(&actual["chargeBySourceKwh"]["PV"]).unwrap(),integer(1));
    assert_eq!(wire::q(&actual["paths"][0]["deliveries"]["BASE_LOAD"]).unwrap(),integer(1));
    v["pvFactor"]=q(0);
    let actual=annual::admit_once(&v,&AtomicBool::new(false)).unwrap();
    assert_eq!(wire::field(&actual,"dischargeKwh").unwrap(),integer(0));
    assert!(actual["paths"].as_array().unwrap().is_empty());
}

#[test]
fn exact_positive_prefixes_keep_crossings_and_missing_price_weights() {
    use coupled_kernel::projection::PositiveTotals;
    let t=PositiveTotals::new(vec![(integer(2),integer(-4),integer(1),integer(3),integer(0)),
        (integer(0),integer(2),integer(2),integer(5),integer(1)),
        (integer(1),integer(0),integer(3),integer(4),integer(2))]);
    assert_eq!(t.at(&parse("1","4").unwrap()),[integer(5),parse("19","2").unwrap(),parse("5","2").unwrap()]);
    assert_eq!(t.at(&parse("1","2").unwrap()),[integer(5),integer(9),integer(3)]);
}

#[test]
fn cancellation_inside_the_continuous_loop_returns_no_completed_facts() {
    use std::sync::{Arc,Barrier,mpsc,atomic::Ordering};
    let input=storage_input();let flag=Arc::new(AtomicBool::new(false));let resume=Arc::new(Barrier::new(2));let (tx,rx)=mpsc::channel();
    let worker_flag=flag.clone();let worker_resume=resume.clone();
    let worker=std::thread::spawn(move||storage::execute_observed(&input,&worker_flag,&|h|{if h==100{tx.send(h).unwrap();worker_resume.wait();}}));
    assert_eq!(rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap(),100);
    flag.store(true,Ordering::Release);resume.wait();
    assert_eq!(worker.join().unwrap().unwrap_err(),"FORMAL_CANCELLED");
}

#[test]
fn cancellation_after_one_annual_batch_never_returns_partial_admission() {
    use coupled_kernel::annual::{Common,Data,admit_observed};
    use std::sync::{Arc,Barrier,mpsc,atomic::Ordering};
    let q=|n|wire::out(&integer(n));
    let atoms=(0..4).map(|i|json!({"windKwh":q(0),"pvKwh":q(if i%2==0{5}else{0}),"baseLoadKwh":q(if i%2==0{0}else{2}),"chargingInputKwh":q(0),"dieselBaseKwh":q(0),"dieselChargingKwh":q(0),"importLimitKw":q(0),"exportLimitKw":q(0)})).collect::<Vec<_>>();
    let mut common=Common::parse(&json!({"atoms":atoms,"indexToAtom":[0,1,2,3],"onsite":[false,true],"operationMode":"LOAD","reserve":q(0),"allocation":"PV_FIRST","etaC":q(1),"etaD":q(1),"minimumSpread":q(0),"prices":[q(0),q(1),q(0),q(1)]})).unwrap();
    let data=Data::parse(&json!({"chargePowerKw":q(5),"dischargePowerKw":q(1),"gridChargePlan":[],"repeatablePaths":[{"chargeIndex":0,"dischargeIndex":1,"sourceAcKwh":q(5)},{"chargeIndex":2,"dischargeIndex":3,"sourceAcKwh":q(5)}]})).unwrap();
    let flag=Arc::new(AtomicBool::new(false));let resume=Arc::new(Barrier::new(2));let (tx,rx)=mpsc::channel();
    let worker_flag=flag.clone();let worker_resume=resume.clone();
    let worker=std::thread::spawn(move||admit_observed(&mut common,&data,&integer(1),&[integer(0),integer(1)],&worker_flag,&|c|{if c==2{tx.send(c).unwrap();worker_resume.wait();}}));
    assert_eq!(rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap(),2);
    flag.store(true,Ordering::Release);resume.wait();
    assert_eq!(worker.join().unwrap().err().unwrap(),"FORMAL_CANCELLED");
}

#[test]
fn v5_workspace_retains_typed_assets_and_only_publishes_current_generation(){
    use coupled_kernel::{new_resident_task,execute_resident_task,close_resident_task};
    let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
    let identity=json!({"requestId":"asset-owner","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
    let id=new_resident_task(identity.clone()).unwrap();
    let call=|op:&str,payload:serde_json::Value|execute_resident_task(id,&json!({"identity":identity,"operation":op,"payload":payload}));
    let prepare=json!({"modelCodes":["PV"],"operationMode":"LOAD","storage":null,"bus":{"base":vector(3),"pv":vector(0),"wind":vector(0),"imports":vector(5),"exports":vector(5),"onsite":[false,true],"allocation":"PV_FIRST"}});
    assert!(call("session.assets",json!({"first":prepare})).is_ok(),"V5 typed asset initialization missing");
    for generation in [2,3]{
        let mut next=identity.clone();next["generation"]=generation.into();next["inputSha256"]=json!(if generation==2{"c"}else{"d"}.repeat(64));
        call("session.begin",json!({"identity":next,"pv":vector(generation)})).unwrap();
        let ready=call("session.first",json!({"generation":generation,"setup":null})).unwrap();
        assert_eq!(ready["ready"],true);assert!(ready.get("bus").is_none(),"compact update must not export 8760 facts");
        let full=call("session.first.read",json!({"generation":generation})).unwrap();
        assert_eq!(wire::q(&full["bus"]["hourly"]["gridImportKwh"][0]).unwrap(),integer(3-generation));
        assert_eq!(call("session.stats",json!({"generation":generation})).unwrap()["staticPreparations"],1);
    }
    assert_eq!(call("session.first.read",json!({"generation":2})).unwrap_err(),"V5_STALE_GENERATION");
    let mut wrong=identity.clone();wrong["generation"]=4.into();wrong["adoptionSha256"]=json!("e".repeat(64));
    assert!(call("session.begin",json!({"identity":wrong,"pv":vector(1)})).is_err());
    close_resident_task(id).unwrap();assert!(call("session.stats",json!({"generation":3})).is_err());
}

#[test]
fn v6_cancel_at_each_actual_annual_pipeline_stage_exposes_no_partial_financial_input(){
 use coupled_kernel::{new_resident_task,execute_resident_task,execute_resident_task_observed,close_resident_task};
 use std::sync::{Arc,Barrier,mpsc};
 for stage in [1000,1001,1002]{
  let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
  let identity=json!({"requestId":"annual-pipeline-cancel","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
  let id=new_resident_task(identity.clone()).unwrap();let request=|op:&str,payload:serde_json::Value|json!({"identity":identity,"operation":op,"payload":payload});
  let axis=[31,28,31,30,31,30,31,31,30,31,30,31].into_iter().enumerate().flat_map(|(m,days)|(1..=days).flat_map(move|d|(0..24).map(move|h|format!("2026-{:02}-{d:02}T{h:02}:00:00",m+1)))).collect::<Vec<_>>();
  let prepare=json!({"modelCodes":["PV","STORAGE"],"operationMode":"LOAD","storage":null,"bus":{"base":vector(1),"pv":vector(0),"wind":vector(0),"imports":vector(5),"exports":vector(5),"onsite":[false,true],"allocation":"PV_FIRST"}});
  execute_resident_task(id,&request("session.assets",json!({"first":prepare,"projection":{"axis":axis,"prices":vector(1),"referencePrices":vector(1),"pvSelected":true,"baseMissing":[],"pvMissing":[]}}))).unwrap();
  let mut next=identity.clone();next["generation"]=2.into();let mut pv=vector(0);pv[0]=q(2);
  execute_resident_task(id,&request("session.begin",json!({"identity":next,"pv":pv}))).unwrap();
  let mut storage=storage_input();storage["available"]["PV"]=json!(vector(2));storage["primary"][0]["charges"]=json!({"PV":q(2)});
  execute_resident_task(id,&request("session.first",json!({"generation":2,"setup":{"storage":storage,"prices":vector(1),"sourcePrices":{"PV":vector(1)}}}))).unwrap();
  let policy=json!({"operatingYears":3,"initialSoh":q(1),"cyclesPerPercent":q(255),"cycleLife":q(6000),"sohThreshold":wire::out(&parse("4","5").unwrap()),"replacementMode":"SOH_THRESHOLD","reserve":q(0),"minimumSpread":q(0)});
  let annual=request("session.annual",json!({"generation":2,"policy":policy,"pvFactors":vec![q(1);3]}));
  let barrier=Arc::new(Barrier::new(2));let resume=barrier.clone();let(tx,rx)=mpsc::channel();
  let worker=std::thread::spawn(move||execute_resident_task_observed(id,&annual,&|s,y|if s==stage&&y==2{tx.send(()).unwrap();resume.wait();}));
  rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap();execute_resident_task(id,&request("session.interrupt",json!({"generation":2}))).unwrap();barrier.wait();
  assert!(worker.join().unwrap().is_err());assert!(execute_resident_task(id,&request("session.financial.read",json!({"generation":2}))).is_err());
  next["generation"]=3.into();execute_resident_task(id,&request("session.begin",json!({"identity":next,"pv":vector(0)}))).unwrap();close_resident_task(id).unwrap();
 }
}

#[test]
fn v5_workspace_annual_batch_is_compact_validated_and_full_facts_are_read_on_demand(){
 use coupled_kernel::{new_resident_task,execute_resident_task,close_resident_task};
 let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
 let identity=json!({"requestId":"asset-annual","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
 let id=new_resident_task(identity.clone()).unwrap();let call=|op:&str,payload:serde_json::Value|execute_resident_task(id,&json!({"identity":identity,"operation":op,"payload":payload}));
 let axis=[31,28,31,30,31,30,31,31,30,31,30,31].into_iter().enumerate().flat_map(|(m,days)|(1..=days).flat_map(move|d|(0..24).map(move|h|format!("2026-{:02}-{d:02}T{h:02}:00:00",m+1)))).collect::<Vec<_>>();
 let prepare=json!({"modelCodes":["PV","STORAGE"],"operationMode":"LOAD","storage":null,"bus":{"base":vector(1),"pv":vector(0),"wind":vector(0),"imports":vector(5),"exports":vector(5),"onsite":[false,true],"allocation":"PV_FIRST"}});
 let projection=json!({"axis":axis,"prices":vector(1),"referencePrices":vector(1),"pvSelected":true,"baseMissing":[],"pvMissing":[]});
 call("session.assets",json!({"first":prepare,"projection":projection})).unwrap();
 let mut next=identity.clone();next["generation"]=2.into();let mut pv=vector(0);pv[0]=q(2);call("session.begin",json!({"identity":next,"pv":pv})).unwrap();
 let mut storage=storage_input();storage["available"]["PV"]=json!(vector(2));storage["primary"][0]["charges"]=json!({"PV":q(2)});
 call("session.first",json!({"generation":2,"setup":{"storage":storage,"prices":vector(1),"sourcePrices":{"PV":vector(1)}}})).unwrap();
 let policy=json!({"operatingYears":3,"initialSoh":q(1),"cyclesPerPercent":q(255),"cycleLife":q(6000),"sohThreshold":wire::out(&parse("4","5").unwrap()),"replacementMode":"SOH_THRESHOLD","reserve":q(0),"minimumSpread":q(0)});
 let reply=call("session.annual",json!({"generation":2,"policy":policy,"pvFactors":vec![q(1);3]}));
 assert!(reply.is_ok(),"V5 retained annual/independent validation pipeline missing: {reply:?}");
 let reply=reply.unwrap();assert_eq!(reply["years"],3);assert_eq!(reply["constraintsChecked"],true);assert!(reply.get("paths").is_none());assert_eq!(reply["pipelineStages"],3,"independent production/check/projection stages must run as one bounded pipeline");
 let detail=call("session.annual.read",json!({"generation":2})).unwrap();assert_eq!(detail.as_array().unwrap().len(),3);
 let verify=|rows|call("session.verify",json!({"generation":2,"policy":policy,"pvFactors":vec![q(1);3],"rows":rows}));
 assert!(verify(detail.clone()).is_ok());let mut changed=detail.clone();changed[1]["dischargeKwh"]=wire::out(&parse("1","1000000000000").unwrap());assert!(verify(changed).is_err());
 let mut changed=detail;changed[1]["extra"]=q(0);assert!(verify(changed).is_err());
 let compact=call("session.financial.read",json!({"generation":2})).unwrap();assert_eq!(compact["years"].as_array().unwrap().len(),3);assert!(compact.get("hourly").is_none());
 let metadata=json!({"header":{"requestId":"asset-annual","runId":"asset-annual","inputSha256":"a".repeat(64),"timestamps":projection["axis"],"missingIndexes":[]},"models":[{"modelCode":"PV","capacityKw":q(2),"capacityKwh":null,"missingIndexes":[]},{"modelCode":"STORAGE","capacityKw":q(1),"capacityKwh":q(2),"missingIndexes":[]}]});
 let full=call("session.full.read",json!({"generation":2,"metadata":metadata})).unwrap();assert_eq!(full["financialView"]["sourceFlows"][0]["source"],"PV","preserve original source/sink contract order");
 let mut wrong=metadata;wrong["header"]["inputSha256"]=json!("f".repeat(64));assert!(call("session.full.read",json!({"generation":2,"metadata":wrong})).is_err());
 assert!(call("session.annual",json!({"generation":2,"policy":policy,"pvFactors":vec![q(1);3]})).is_err());close_resident_task(id).unwrap();
}

#[test]
fn v5_workspace_actual_a_b_c_cancels_old_hourly_work_and_never_publishes_b(){
 use coupled_kernel::{new_resident_task,execute_resident_task,execute_resident_task_observed,close_resident_task};
 use std::sync::{Arc,Barrier,mpsc};
 let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
 let identity=json!({"requestId":"v5-abc","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
 let id=new_resident_task(identity.clone()).unwrap();let request=|op:&str,payload:serde_json::Value|json!({"identity":identity,"operation":op,"payload":payload});
 let prepare=json!({"modelCodes":["PV","STORAGE"],"operationMode":"LOAD","storage":null,"bus":{"base":vector(1),"pv":vector(0),"wind":vector(0),"imports":vector(5),"exports":vector(5),"onsite":[false,true],"allocation":"PV_FIRST"}});
 execute_resident_task(id,&request("session.assets",json!({"first":prepare}))).unwrap();
 let begin=|generation:u64|{let mut next=identity.clone();next["generation"]=generation.into();request("session.begin",json!({"identity":next,"pv":vector(2)}))};
 execute_resident_task(id,&begin(2)).unwrap();let mut storage=storage_input();storage["available"]["PV"]=json!(vector(2));storage["primary"][0]["charges"]=json!({"PV":q(2)});
 let first=request("session.first",json!({"generation":2,"setup":{"storage":storage,"prices":vector(1),"sourcePrices":{"PV":vector(1)}}}));
 let barrier=Arc::new(Barrier::new(2));let worker_barrier=barrier.clone();let (tx,rx)=mpsc::channel();
 let a=std::thread::spawn(move||execute_resident_task_observed(id,&first,&|round,h|if (round,h)==(0,100){tx.send(()).unwrap();worker_barrier.wait();}));
 rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap();
 let wait=|target|{let stop=std::time::Instant::now()+std::time::Duration::from_secs(3);loop{let v=execute_resident_task(id,&request("session.generation",json!({}))).unwrap();if v["generation"].as_u64().unwrap()>=target{break;}assert!(std::time::Instant::now()<stop);std::thread::yield_now();}};
 let br=begin(3);let b=std::thread::spawn(move||execute_resident_task(id,&br));wait(3);
 let cr=begin(4);let c=std::thread::spawn(move||execute_resident_task(id,&cr));wait(4);barrier.wait();
 assert!(a.join().unwrap().is_err());assert!(b.join().unwrap().is_err());assert!(c.join().unwrap().is_ok());
 assert!(execute_resident_task(id,&request("session.first.read",json!({"generation":2}))).is_err());
 let now=std::time::Instant::now();let mut invalid=identity.clone();invalid["generation"]=5.into();assert!(execute_resident_task(id,&request("session.begin",json!({"identity":invalid}))).is_err());assert!(now.elapsed()<std::time::Duration::from_secs(1));
 assert_eq!(execute_resident_task(id,&request("session.generation",json!({}))).unwrap()["generation"],4);close_resident_task(id).unwrap();
}

#[test]
fn v5_workspace_does_not_silently_ignore_unregistered_mutable_parameters(){
 use coupled_kernel::{new_resident_task,execute_resident_task,close_resident_task};
 let identity=json!({"requestId":"closed-fields","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});let id=new_resident_task(identity.clone()).unwrap();
 let result=execute_resident_task(id,&json!({"identity":identity,"operation":"session.generation","payload":{"unknownParameter":"1"}}));
 assert!(result.is_err(),"unregistered fields must reject before running or reading a generation");close_resident_task(id).unwrap();
}

fn v7_annual_sample(execution:Option<serde_json::Value>,places:u32,observe:&(dyn Fn(u64,&serde_json::Value,usize,usize)+Sync))->Result<(serde_json::Value,serde_json::Value),String>{
 use coupled_kernel::{new_resident_task,execute_resident_task,execute_resident_task_observed,close_resident_task};
 let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
 let identity=json!({"requestId":"v7-annual","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":places,"mode":"SP","generation":1});
 let v9=execution.as_ref().is_some_and(|v|v.get("projectionAggregate").is_some());
 let id=new_resident_task(identity.clone())?;let request=|op:&str,payload:serde_json::Value|json!({"identity":identity,"operation":op,"payload":payload});
 let result=(||{
  let axis=[31,28,31,30,31,30,31,31,30,31,30,31].into_iter().enumerate().flat_map(|(m,days)|(1..=days).flat_map(move|d|(0..24).map(move|h|format!("2026-{:02}-{d:02}T{h:02}:00:00",m+1)))).collect::<Vec<_>>();
  let first=json!({"modelCodes":["PV","STORAGE"],"operationMode":"LOAD","storage":null,"bus":{"base":vector(1),"pv":vector(0),"wind":vector(0),"imports":vector(5),"exports":vector(5),"onsite":[false,true],"allocation":"PV_FIRST"}});
  execute_resident_task(id,&request("session.assets",json!({"first":first,"projection":{"axis":axis,"prices":vector(1),"referencePrices":vector(1),"pvSelected":true,"baseMissing":[],"pvMissing":[]}})))?;
  let mut next=identity.clone();next["generation"]=2.into();let mut pv=vector(0);pv[0]=q(2);
  execute_resident_task(id,&request("session.begin",json!({"identity":next,"pv":pv})))?;
  let mut storage=storage_input();storage["available"]["PV"]=json!(vector(2));storage["primary"][0]["charges"]=json!({"PV":q(2)});
  execute_resident_task(id,&request("session.first",json!({"generation":2,"setup":{"storage":storage,"prices":vector(1),"sourcePrices":{"PV":vector(1)}}})))?;
  let policy=json!({"operatingYears":5,"initialSoh":q(1),"cyclesPerPercent":q(255),"cycleLife":q(6000),"sohThreshold":wire::out(&parse("4","5").unwrap()),"replacementMode":"SOH_THRESHOLD","reserve":q(0),"minimumSpread":q(0)});
  let mut payload=json!({"generation":2,"policy":policy,"pvFactors":[q(1),q(1),wire::out(&parse("9","10").unwrap()),wire::out(&parse("4","5").unwrap()),wire::out(&parse("3","4").unwrap())]});
  if let Some(v)=execution{payload["execution"]=v;}
  let reply=match execute_resident_task_observed(id,&request("session.annual",payload),&|stage,index|observe(id,&identity,stage,index)){
   Ok(v)=>v,Err(e)=>{assert!(execute_resident_task(id,&request("session.financial.read",json!({"generation":2}))).is_err(),"no partial financial input after a source failure");if v9{assert!(execute_resident_task(id,&request("session.financial.take",json!({"generation":2}))).is_err());}return Err(e);}
  };
  let facts=execute_resident_task(id,&request("session.annual.read",json!({"generation":2})))?;
  let compact=execute_resident_task(id,&request("session.financial.read",json!({"generation":2})))?;
  if v9{
   for _ in 0..2{assert_eq!(execute_resident_task(id,&request("session.financial.take",json!({"generation":2})))?,compact);}
   assert_eq!(execute_resident_task(id,&request("session.financial.read",json!({"generation":2})))?,compact);
   let metadata=json!({"header":{"requestId":"v7-annual","runId":"v7-annual","inputSha256":"a".repeat(64),"timestamps":axis,"missingIndexes":[]},"models":[{"modelCode":"PV","capacityKw":q(2),"capacityKwh":null,"missingIndexes":[]},{"modelCode":"STORAGE","capacityKw":q(1),"capacityKwh":q(2),"missingIndexes":[]}]});
   let full=execute_resident_task(id,&request("session.full.read",json!({"generation":2,"metadata":metadata})))?;
   assert_eq!(full["financialView"]["projection"]["years"],compact["years"],"take preserves full facts without physics rerun");
   assert!(execute_resident_task(id,&request("session.financial.take",json!({"generation":1}))).is_err());
   assert!(execute_resident_task(id,&request("session.financial.take",json!({"generation":2,"unknown":true}))).is_err());
   execute_resident_task(id,&request("session.interrupt",json!({"generation":2})))?;
   assert!(execute_resident_task(id,&request("session.financial.take",json!({"generation":2}))).is_err(),"cancelled output cannot be taken");
  }
  Ok((json!({"facts":facts,"compact":compact}),reply))
 })();close_resident_task(id)?;result
}

#[test]
fn v7_parallel_source_states_preserve_complete_facts_and_use_distinct_threads(){
 use std::sync::{Mutex,Barrier};use std::collections::HashSet;
 for places in [12,16]{
  let expected=v7_annual_sample(None,places,&|_,_,_,_|{}).unwrap().0;
  for workers in [2,4]{
   let seen=Mutex::new(HashSet::new());let barrier=Barrier::new(2);
   let actual=v7_annual_sample(Some(json!({"stateWorkers":workers,"statePrefetchYears":2})),places,&|_,_,stage,index|{
    if stage==1003{let mut ids=seen.lock().unwrap();let first=ids.insert(std::thread::current().id());let wait=first&&ids.len()<=2;drop(ids);if wait{barrier.wait();}}let _=index;
   });
   assert!(actual.is_ok(),"V7 independent state preparation missing: {actual:?}");let (facts,reply)=actual.unwrap();
   assert_eq!(facts,expected);assert!(seen.lock().unwrap().len()>=2);assert_eq!(reply["stateWorkers"],workers);assert!(reply["statePrefetchPeakYears"].as_u64().unwrap()<=2);
  }
 }
}

#[test]
fn v7_source_preparation_is_cancelled_inside_an_actual_worker(){
 use coupled_kernel::execute_resident_task;use std::sync::atomic::Ordering;
 for workers in [2,4]{let cancelled=AtomicBool::new(false);
  let result=v7_annual_sample(Some(json!({"stateWorkers":workers,"statePrefetchYears":2})),12,&|id,identity,stage,_|{
   if stage==1003&&!cancelled.swap(true,Ordering::AcqRel){execute_resident_task(id,&json!({"identity":identity,"operation":"session.interrupt","payload":{"generation":2}})).unwrap();}
  });assert!(cancelled.load(Ordering::Acquire));assert_eq!(result.unwrap_err(),"FORMAL_CANCELLED");
 }
}

#[test]
fn v7_execution_options_are_closed_and_never_change_business_facts(){
 let plain=v7_annual_sample(None,12,&|_,_,_,_|{}).unwrap().0;
 assert_eq!(v7_annual_sample(Some(json!({"stateWorkers":1,"statePrefetchYears":0})),12,&|_,_,_,_|{}).unwrap().0,plain);
 for option in [json!({"stateWorkers":true,"statePrefetchYears":2}),json!({"stateWorkers":2,"statePrefetchYears":0}),json!({"stateWorkers":1,"statePrefetchYears":2}),json!({"stateWorkers":8,"statePrefetchYears":2}),json!({"stateWorkers":2,"statePrefetchYears":2,"unknown":0})]{
  assert_eq!(v7_annual_sample(Some(option),12,&|_,_,_,_|{}).unwrap_err(),"V7_STATE_EXECUTION_INVALID");
 }
}

#[test]
fn v8_bounded_nodes_share_structure_but_never_answers_or_checks(){
 use coupled_kernel::finite::Finite;
 for slots in [0,1,32768]{
  let f=Finite::with_node_slots(12,slots).unwrap();let a=f.bound(&parse("1","3").unwrap()).unwrap();let b=f.bound(&parse("1","7").unwrap()).unwrap();
  let x=f.bound_add(&a,&b).unwrap();let y=f.bound_add(&a,&b).unwrap();assert_eq!(x.units,y.units);assert!(f.bound_same_reference(&x,&y));
  if slots>0{assert!(f.node_stats().unwrap()[1]>0);}else{assert_eq!(f.node_stats().unwrap()[1],0);}
  let cap=f.bound(&parse("1","4").unwrap()).unwrap();let capped=f.bound_cap_work(&a,&cap).unwrap();let changed=f.bound_add(&capped,&b).unwrap();assert_ne!(changed.units,x.units);assert!(f.bound_same_reference(&changed,&x));
  let other=Finite::new(16).unwrap();let oa=other.bound(&parse("1","3").unwrap()).unwrap();let ob=other.bound(&parse("1","7").unwrap()).unwrap();assert!(f.bound_same_reference(&x,&other.bound_add(&oa,&ob).unwrap()));
  let reverse=f.bound_add(&b,&a).unwrap();assert!(!f.bound_same_reference(&x,&reverse));
  let mut huge=a.clone();huge.units=num_bigint::BigInt::from(1)<<5000usize;assert!(f.bound_add(&huge,&b).is_err());
  drop((x,y,changed,reverse));let _=f.bound_mul(&a,&b).unwrap();let _=f.bound_add(&a,&b).unwrap();assert_eq!(f.node_stats().unwrap()[5],slots);
 }
}
#[test]
fn v8_annual_plan_preserves_sorted_hours_and_duplicate_path_order(){
 use coupled_kernel::annual_plan::AnnualPlan;
 let plan=AnnualPlan::compile(&[(5,9),(1,7),(5,8),(5,9),(1,2)],10).unwrap();
 assert_eq!(plan.groups.iter().map(|g|g.charge).collect::<Vec<_>>(),vec![1,5]);
 assert_eq!(plan.groups[1].destinations.iter().map(|d|d.hour).collect::<Vec<_>>(),vec![8,9]);
 assert_eq!(plan.groups[1].destinations[1].paths,vec![0,3]);assert_eq!(plan.destinations,vec![2,7,8,9]);
 assert!(AnnualPlan::compile(&[(10,0)],10).is_err());assert!(AnnualPlan::compile(&[(0,10)],10).is_err());assert!(AnnualPlan::compile(&[],0).unwrap().groups.is_empty());
}

#[test]
fn v8_fixed_layout_and_nodes_preserve_full_annual_facts(){
 for places in [12,16]{let expected=v7_annual_sample(None,places,&|_,_,_,_|{}).unwrap().0;for slots in [0,1,32768]{
  let (facts,reply)=v7_annual_sample(Some(json!({"stateWorkers":2,"statePrefetchYears":2,"fixedLayout":true,"nodeSlots":slots})),places,&|_,_,_,_|{}).unwrap();
  assert_eq!(facts,expected);assert_eq!(reply["reuseStats"]["fixedLayout"],true);assert_eq!(reply["reuseStats"]["topologyPreparations"],1);
 }}
}

#[test]
fn v8_expired_and_colliding_node_keys_do_not_reuse_dead_or_different_values(){
 use coupled_kernel::finite::Finite;
 let f=Finite::with_node_slots(12,1).unwrap();let a=f.bound(&parse("1","3").unwrap()).unwrap();let b=f.bound(&parse("1","7").unwrap()).unwrap();
 {let _old=f.bound_add(&a,&b).unwrap();}
 let x=f.bound_add(&a,&b).unwrap();assert_eq!(f.node_stats().unwrap()[3],1);
 let product=f.bound_mul(&a,&b).unwrap();let y=f.bound_add(&a,&b).unwrap();assert!(!f.bound_same_reference(&x,&product));assert!(f.bound_same_reference(&x,&y));assert!(f.node_stats().unwrap()[4]>=3);
}

#[test]
fn v8_fixed_workspace_reuses_sorted_duplicate_routes_with_shared_atom_indices(){
 use coupled_kernel::annual_finite::GuardedProgram;
 let q=|n|wire::out(&integer(n));let atom=|pv,base|json!({"windKwh":q(0),"pvKwh":q(pv),"baseLoadKwh":q(base),"chargingInputKwh":q(0),"dieselBaseKwh":q(0),"dieselChargingKwh":q(0),"importLimitKw":q(0),"exportLimitKw":q(0)});
 let common=json!({"atoms":[atom(10,0),atom(0,10)],"indexToAtom":[0,1,1,0],"onsite":[false,true],"operationMode":"LOAD","reserve":q(0),"allocation":"PV_FIRST","etaC":q(1),"etaD":q(1),"minimumSpread":q(0),"prices":[q(0),q(1),q(1),q(0)]});
 let path=|c,d,n|json!({"chargeIndex":c,"dischargeIndex":d,"sourceAcKwh":wire::out(&parse(n,"3").unwrap())});
 let mut input=json!({"dataKey":"duplicate","data":{"chargePowerKw":q(5),"dischargePowerKw":q(10),"gridChargePlan":[],"repeatablePaths":[path(3,2,"2"),path(0,2,"1"),path(3,1,"1"),path(3,2,"1")]},"factor":wire::out(&parse("2","3").unwrap()),"pvFactor":q(1)});
 for places in [12,16]{let mut old=GuardedProgram::new(&common,places).unwrap();let mut new=GuardedProgram::new(&common,places).unwrap();new.execution_options(true,32768).unwrap();
  for factor in ["1","0","1"]{input["pvFactor"]=wire::out(&parse(factor,"1").unwrap());let flag=AtomicBool::new(false);assert_eq!(new.admit(&input,&flag),old.admit(&input,&flag));}
  assert_eq!(new.reuse_stats().unwrap()["topologyPreparations"],1);
  assert_eq!(new.admit(&input,&AtomicBool::new(true)).unwrap_err(),"FORMAL_CANCELLED");
 }
}

#[test]
fn v9_adaptive_sum_preserves_exact_native_large_raw_and_flush_results(){
 use coupled_kernel::projection_sum::ProjectionSum;
 use num_rational::BigRational;
 let mut values=(1..=300).map(|n|parse(&n.to_string(),"10000").unwrap()).collect::<Vec<_>>();
 let huge=BigInt::from(1)<<150usize;
 for n in 1..=300{let d=&huge+BigInt::from(n);values.push(Q::new(BigInt::from(1),d.clone()));values.push(Q::new(BigInt::from(-1),d));}
 values.push(Q::new_raw(BigInt::from(2),BigInt::from(6)));values.push(Q::new_raw(BigInt::from(-4),BigInt::from(12)));
 let mut aggregate=ProjectionSum::new();let mut original=integer(0);let mut oracle=BigRational::from_integer(BigInt::from(0));
 for q in &values{aggregate.add(q);original+=q;oracle+=BigRational::new(q.numer().clone(),q.denom().clone());}
 let actual=aggregate.finish(&AtomicBool::new(false)).unwrap();assert_eq!(wire::out(&actual),wire::out(&original));assert_eq!(actual.numer(),oracle.numer());assert_eq!(actual.denom(),oracle.denom());
 let mut native=ProjectionSum::new();for q in &values[..300]{native.add(q);}assert_eq!(native.stats().large_terms,0);assert_eq!(native.stats().buckets,0);
 assert!(ProjectionSum::new().finish(&AtomicBool::new(true)).is_err());
}

#[test]
fn v9_projection_and_take_preserve_complete_year_facts_and_generation_guards(){
 for places in [12,16]{let expected=v7_annual_sample(None,places,&|_,_,_,_|{}).unwrap().0;
  for aggregate in [false,true]{let(actual,reply)=v7_annual_sample(Some(json!({"stateWorkers":2,"statePrefetchYears":2,"fixedLayout":false,"nodeSlots":0,"projectionAggregate":aggregate,"projectionDiagnostics":true})),places,&|_,_,_,_|{}).unwrap();assert_eq!(actual,expected);assert_eq!(reply["reuseStats"]["projectionProfile"].as_array().unwrap().len(),5);}
 }
}

#[test]
fn v9_take_cannot_publish_after_actual_projection_cancellation(){
 use coupled_kernel::execute_resident_task;use std::sync::atomic::Ordering;
 let cancelled=AtomicBool::new(false);
 let result=v7_annual_sample(Some(json!({"stateWorkers":2,"statePrefetchYears":2,"fixedLayout":false,"nodeSlots":0,"projectionAggregate":true,"projectionDiagnostics":false})),12,&|id,identity,stage,_|{
  if stage==1003&&!cancelled.swap(true,Ordering::AcqRel){execute_resident_task(id,&json!({"identity":identity,"operation":"session.interrupt","payload":{"generation":2}})).unwrap();}
 });assert!(cancelled.load(Ordering::Acquire));assert_eq!(result.unwrap_err(),"FORMAL_CANCELLED");
}

#[test]
fn v9_month_accumulator_preserves_zero_flow_weight_ghosts_missing_and_negative_prices(){
 use coupled_kernel::{projection::{Month},projection_sum::Months};use std::collections::BTreeMap;
 let empty=||Month{name:"2026-11".into(),flows:BTreeMap::new(),weights:BTreeMap::new(),metrics:std::array::from_fn(|_|integer(0)),generation:std::array::from_fn(|_|integer(0))};
 let mut expected=empty();let mut candidate=Months::new(vec![empty()],true);
 for(n,d,price)in [("1","3",Some("-0.1")),("-1","3",None),("1","7",None),("2","7",Some("0.3")),("2","3",None)]{
  let q=parse(n,d).unwrap();let price=price.map(|s|{let negative=s.starts_with('-');let n=if negative{&s[1..]}else{s};let n=n.replace('.',"");parse(&(if negative{"-".to_owned()+&n}else{n}),"10").unwrap()});let key=(1,2);
  let total=expected.flows.entry(key).or_default();*total+=&q;if *total==integer(0){expected.flows.remove(&key);}
  let weights=expected.weights.entry(key).or_insert_with(||[integer(0),integer(0)]);if let Some(p)=&price{weights[0]+=&q*p;}else{weights[1]+=&q;}
  candidate.flow(0,key,&q,price.as_ref());
 }
 let(actual,_)=candidate.finish(&AtomicBool::new(false)).unwrap();assert_eq!(actual[0].flows,expected.flows);assert_eq!(actual[0].weights,expected.weights);
}
#[test]
fn v9_exact_buckets_flush_and_keep_large_cancellation_and_native_overflow_exact(){
 use coupled_kernel::projection_sum::ProjectionSum;
 let big=BigInt::from(1)<<200usize;let mut xs=(1..=300).map(|i|Q::new(BigInt::from(1),&big+BigInt::from(i))).collect::<Vec<_>>();xs.extend(xs.clone().iter().rev().map(|q|-q));
 xs.extend([Q::from_integer(BigInt::from(i128::MAX)),integer(1),Q::from_integer(-BigInt::from(i128::MAX))]);
 let raw=BigInt::from(1)<<4090usize;xs.push(Q::new_raw(raw.clone(),&raw+1));xs.push(Q::new_raw(-raw.clone(),&raw+1));
 let mut original=integer(0);let mut new=ProjectionSum::new();for q in xs{original+=&q;new.add(&q);}assert!(new.stats().flushes>0);assert!(new.stats().buckets<=256);assert_eq!(wire::out(&new.finish(&AtomicBool::new(false)).unwrap()),wire::out(&original));
}


#[test]
fn v12_statistical_projection_uses_first_band_basis_and_no_annual_physical_claims(){
 use coupled_kernel::{new_resident_task,execute_resident_task,close_resident_task};
 let cases:serde_json::Value=serde_json::from_str(include_str!(concat!(env!("CARGO_MANIFEST_DIR"),"/../../../../../contracts/coupled-simulation/v1.2/golden-cases.json"))).unwrap();
 for case in cases["nativeCases"].as_array().unwrap(){
  let identity=json!({"requestId":"v12-statistical-case","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
  let id=new_resident_task(identity.clone()).unwrap();
  let outcome=execute_resident_task(id,&json!({"identity":identity,"operation":"statistics.project","payload":{"basis":case["basis"],"operatingYears":case["years"]}}));
  close_resident_task(id).unwrap();assert!(outcome.is_ok(),"V1.2 statistical operation missing: {:?}",outcome.err());
  let result=outcome.unwrap();assert_eq!(result["methodVersion"],"FIRST_YEAR_BAND_STATISTICS_V1");
  assert_eq!(result["years"][0]["basis"],"FIRST_YEAR_ACTUAL");assert_eq!(result["years"][1]["basis"],"FIRST_YEAR_BAND_STATISTICS");
  let source=result.to_string();assert!(!source.contains("sourceLimited")&&!source.contains("certificate")&&!source.contains("paths"));
  let read=|v:&serde_json::Value|parse(v["numerator"].as_str().unwrap(),v["denominator"].as_str().unwrap()).unwrap();
  if case["id"]=="WIND_PV_FIRST_STATISTICS"{
   assert_eq!(read(&result["years"][1]["months"][0]["generationKwh"]["PV"]),parse("99","10").unwrap());
   assert_eq!(read(&result["years"][1]["months"][0]["generationKwh"]["WIND"]),parse("18","5").unwrap());
  }else{
   let first=&result["years"][0]["storage"];let second=&result["years"][1]["storage"];
   assert_eq!(read(&second["energyFactorExact"]),read(&first["endSohExact"]));
   let expected=parse("35977549019615","100000000000").unwrap();assert_eq!(read(&second["cyclesExact"]),expected);
  }
 }
}


#[test]
fn v12_resident_statistics_project_once_and_keep_full_read_without_repeating_annual_calculation(){
 use coupled_kernel::{new_resident_task,execute_resident_task,close_resident_task};
 let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
 let identity=json!({"requestId":"v12-resident-statistics","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
 let id=new_resident_task(identity.clone()).unwrap();let call=|op:&str,payload:serde_json::Value|execute_resident_task(id,&json!({"identity":identity,"operation":op,"payload":payload}));
 let axis=[31,28,31,30,31,30,31,31,30,31,30,31].into_iter().enumerate().flat_map(|(m,days)|(1..=days).flat_map(move|d|(0..24).map(move|h|format!("2026-{:02}-{d:02}T{h:02}:00:00",m+1)))).collect::<Vec<_>>();
 let prepare=json!({"modelCodes":["PV","STORAGE"],"operationMode":"LOAD","storage":null,"bus":{"base":vector(1),"pv":vector(0),"wind":vector(0),"imports":vector(5),"exports":vector(5),"onsite":[false,true],"allocation":"PV_FIRST"}});
 let projection=json!({"axis":axis,"prices":vector(1),"referencePrices":vector(1),"pvSelected":true,"baseMissing":[],"pvMissing":[]});
 call("session.assets",json!({"first":prepare,"projection":projection})).unwrap();
 let assets=json!({"classification":{"mode":"TOU","sourceReferences":[{"countryCode":"CN","releaseId":"00000000-0000-4000-8000-000000000001"}],"minuteCounts":vec![vec![0,0,60,0,0];8760]},"valuationSourceIdentity":"V12_TEST_ONLY","annualDegradation":wire::out(&parse("1","100").unwrap()),"policy":{"initialSoh":q(1),"cyclesPerPercent":q(255),"cycleLife":q(6000),"sohThreshold":wire::out(&parse("4","5").unwrap()),"replacementMode":"SOH_THRESHOLD"}});
 let prepared=call("session.statistics.assets",assets);assert!(prepared.is_ok(),"V1.2 resident statistics assets unavailable: {:?}",prepared.err());
 let mut next=identity.clone();next["generation"]=2.into();let mut pv=vector(0);pv[0]=q(2);call("session.begin",json!({"identity":next,"pv":pv})).unwrap();
 let mut storage=storage_input();storage["available"]["PV"]=json!(vector(2));storage["primary"][0]["charges"]=json!({"PV":q(2)});
 call("session.first",json!({"generation":2,"setup":{"storage":storage,"prices":vector(1),"sourcePrices":{"PV":vector(1)}}})).unwrap();
 let ready=call("session.statistics.project",json!({"generation":2,"operatingYears":25})).unwrap();assert_eq!(ready["years"],25);assert!(ready.get("constraintsChecked").is_none());
 let compact=call("session.financial.take",json!({"generation":2})).unwrap();assert_eq!(compact["formatVersion"],6);assert_eq!(compact["validationScope"],"FIRST_YEAR_QUALIFIED_STATISTICAL_LIFETIME");
 assert_eq!(compact["annualMethodVersion"],"FIRST_YEAR_BAND_STATISTICS_V1");assert!(compact["years"][1]["months"][0].get("bands").is_none());
 let metadata=json!({"header":{"contractVersion":"1.2.0","methodVersion":"COUPLED_FIRST_YEAR_STATISTICAL_LIFETIME_V1","requestId":"v12-resident-statistics","runId":"v12-resident-statistics","inputSha256":"a".repeat(64),"timestamps":projection["axis"],"missingIndexes":[]},"models":[{"modelCode":"PV","capacityKw":q(2),"capacityKwh":null,"missingIndexes":[]},{"modelCode":"STORAGE","capacityKw":q(1),"capacityKwh":q(2),"missingIndexes":[]}]});
 let full=call("session.full.read",json!({"generation":2,"metadata":metadata})).unwrap();assert_eq!(full["financialView"]["projection"]["years"][1]["basis"],"FIRST_YEAR_BAND_STATISTICS");
 assert!(full["financialView"]["projection"]["years"][1]["months"][0]["bands"].is_array());
 let again=call("session.financial.take",json!({"generation":2})).unwrap();assert_eq!(compact,again);
 let stats=call("session.stats",json!({"generation":2})).unwrap();assert_eq!(stats["statisticalProjectionRuns"],1);assert_eq!(stats["statisticsBuilds"],1);
 assert!(call("session.statistics.project",json!({"generation":1,"operatingYears":25})).is_err());
 call("session.interrupt",json!({"generation":2})).unwrap();assert!(call("session.financial.read",json!({"generation":2})).is_err());
 let mut newer=identity.clone();newer["generation"]=3.into();let mut pv=vector(0);pv[0]=q(2);call("session.begin",json!({"identity":newer,"pv":pv})).unwrap();
 let mut setup=storage_input();setup["available"]["PV"]=json!(vector(2));setup["primary"][0]["charges"]=json!({"PV":q(2)});
 call("session.first",json!({"generation":3,"setup":{"storage":setup,"prices":vector(1),"sourcePrices":{"PV":vector(1)}}})).unwrap();
 let observed=AtomicBool::new(false);let result=coupled_kernel::execute_resident_task_observed(id,&json!({"identity":identity,"operation":"session.statistics.project","payload":{"generation":3,"operatingYears":25}}),&|stage,_|{
  if stage==1200&&!observed.swap(true,std::sync::atomic::Ordering::AcqRel){call("session.interrupt",json!({"generation":3})).unwrap();}
 });assert!(observed.load(std::sync::atomic::Ordering::Acquire));assert_eq!(result.unwrap_err(),"FORMAL_CANCELLED");assert!(call("session.financial.read",json!({"generation":3})).is_err());
 close_resident_task(id).unwrap();
}

#[test]
fn v12_annual_parameter_patch_changes_only_formula_metadata_not_first_statistics(){
 let cases:serde_json::Value=serde_json::from_str(include_str!(concat!(env!("CARGO_MANIFEST_DIR"),"/../../../../../contracts/coupled-simulation/v1.2/golden-cases.json"))).unwrap();
 let basis=cases["nativeCases"].as_array().unwrap().iter().find(|c|!c["basis"]["storage"].is_null()).unwrap();
 let original=coupled_kernel::projection::StatisticalBasis::from_public(&basis["basis"]).unwrap();
 let q=|n|wire::out(&integer(n));let parameters=json!({"annualDegradation":wire::out(&parse("1","100").unwrap()),"cyclesPerPercent":q(260),"cycleLife":q(6000),"sohThreshold":wire::out(&parse("4","5").unwrap()),"replacementMode":"SOH_THRESHOLD"});
 let patched=original.with_parameters(&parameters).unwrap();assert_eq!(patched.months.len(),original.months.len());for(a,b)in patched.months.iter().zip(&original.months){assert_eq!(a.name,b.name);assert_eq!(a.bands.len(),b.bands.len());for(x,y)in a.bands.iter().zip(&b.bands){assert_eq!(x.label,y.label);assert_eq!(x.metrics,y.metrics);assert_eq!(x.generation,y.generation);assert_eq!(x.flows,y.flows);assert_eq!(x.values,y.values);assert_eq!(x.cycles,y.cycles);assert_eq!(x.price,y.price);}}assert_eq!(patched.life.as_ref().unwrap().per_percent,integer(260));
 let mut invalid=parameters.clone();invalid["cyclesPerPercent"]=q(0);assert!(original.with_parameters(&invalid).is_err());
}


#[test]
fn storage_price_priority_known_answers_and_strategy_order(){
 use coupled_kernel::storage_priority::PricePriority;
 let q=|s:&str| parse(s,"10000").unwrap();let flag=AtomicBool::new(false);
 let prices=vec![q("2771"),q("6840"),q("6840"),q("11434"),q("11434"),q("6840")];
 let space=vec![integer(0),q("3088840"),q("4130209"),q("3250735"),q("3115446"),integer(0)];
 let zero=vec![integer(0);6];
 let p=PricePriority::new(&prices,&space,&integer(1000),&integer(1),&integer(1),&q("2000"),&zero,&zero,&integer(1000),&integer(1000),false,&flag).unwrap();
 assert_eq!(p.discharge_limit(1,&q("8316015"),[(2,0,q("8316015"))],&integer(0)),q("1949834"));
 assert_eq!(p.discharge_limit(2,&q("6366181"),[(2,0,q("6366181"))],&integer(0)),integer(0));
 let prices=vec![q("2000"),q("4000"),q("12000"),q("2000")];let space=vec![integer(0),integer(0),integer(100),integer(0)];let re=vec![integer(0),integer(100),integer(0),integer(0)];let zero=vec![integer(0);4];
 for renewable_first in [false,true]{
  let p=PricePriority::new(&prices,&space,&integer(100),&integer(1),&integer(1),&q("2000"),&zero,&re,&integer(100),&integer(100),renewable_first,&flag).unwrap();
  assert_eq!(p.charge_limit(0,&integer(0),true),integer(if renewable_first{0}else{100}));
 }
 flag.store(true,std::sync::atomic::Ordering::Release);
 assert_eq!(PricePriority::new(&prices,&space,&integer(100),&integer(1),&integer(1),&q("2000"),&zero,&re,&integer(100),&integer(100),true,&flag).err().unwrap(),"FORMAL_CANCELLED");
}


#[test]
fn storage_current_compact_plan_enforces_peak_order_source_guard_and_strategy(){
 use coupled_kernel::storage::PreparedStorage;
 let flag=AtomicBool::new(false);let q=|n|wire::out(&integer(n));let zero=vec![q(0);8760];
 let prices=(0..8760).map(|h|integer(match h%24 {0..=7=>1,8..=9=>3,10..=11=>5,_=>1})).collect::<Vec<_>>();
 let mut space=zero.clone();for h in [8,9,10,11]{space[h]=q(100);}
 let value=json!({"planVersion":"REGIONAL_D1_V3","dispatchPolicy":"PRICE_PRIORITY_V1","minimumSpread":q(1),"chargingStrategy":"ARBITRAGE_FIRST","capacity":q(250),"initialUsable":q(0),"initialAbsolute":q(0),"usableCapacity":q(250),"chargePower":q(250),"dischargePower":q(250),"etaC":q(1),"etaD":q(1),"auxiliary":zero,"headroom":vec![q(250);8760],"space":space,"available":{"GRID":vec![q(250);8760]},"gridWindows":[[0,8,8,12]],"allocation":"PV_FIRST"});
 let p=PreparedStorage::fixed(&value,&prices,&flag).unwrap();let result=p.run(&p.primary,&p.secondary,&flag,&|_|{}).unwrap();
 assert_eq!([8,9,10,11].map(|h|result.hours[h].delivered.clone()),[integer(50),integer(0),integer(100),integer(100)]);
 // An all-hour renewable deficit request cannot withdraw GRID at the charging price.
 assert!(result.hours[1..8].iter().all(|h|h.discharged==integer(0)));
 let mut prices=vec![integer(1);8760];prices[1]=integer(2);prices[2]=integer(5);
 let mut v=value;v["capacity"]=q(100);v["usableCapacity"]=q(100);v["gridWindows"]=json!([[0,1,2,3]]);let mut pv=vec![q(0);8760];pv[1]=q(100);v["available"]["PV"]=json!(pv);let mut space=vec![q(0);8760];space[2]=q(100);v["space"]=json!(space);
 for strategy in ["RENEWABLE_FIRST","ARBITRAGE_FIRST","VPP_FIRST"]{
  v["chargingStrategy"]=json!(strategy);let p=PreparedStorage::fixed(&v,&prices,&flag).unwrap();let result=p.run(&p.primary,&p.secondary,&flag,&|_|{}).unwrap();
  assert_eq!(result.hours[0].charges[2],integer(if strategy=="RENEWABLE_FIRST"{0}else{100}));
  assert_eq!(result.hours[1].charges[1],integer(if strategy=="RENEWABLE_FIRST"{100}else{0}));
  assert_eq!(result.hours[2].delivered,integer(100));
 }
 let mut unknown=v.clone();unknown["dispatchPolicy"]=json!("unknown");assert!(PreparedStorage::fixed(&unknown,&prices,&flag).is_err());
 let mut unknown=v;unknown["extra"]=q(1);assert!(PreparedStorage::fixed(&unknown,&prices,&flag).is_err());
}


#[test]
fn storage_renewable_surplus_bridges_midday_drop_without_extra_physical_replay(){
 use coupled_kernel::storage_priority::PricePriority;
 let prices=[1,3,5,3,5,1].map(integer);let space=[0,0,0,0,100,0].map(integer);let zero=[0;6].map(integer);let flag=AtomicBool::new(false);
 let p=PricePriority::new(&prices,&space,&integer(100),&integer(1),&integer(1),&integer(1),&zero,&zero,&integer(100),&integer(100),true,&flag).unwrap();
 assert_eq!(p.charge_limit(0,&integer(0),false),integer(100));assert_eq!(p.charge_limit(0,&integer(0),true),integer(100));
 assert_eq!(p.discharge_limit(4,&integer(100),[(1,0,integer(100))],&integer(0)),integer(100));
}


#[test]
fn storage_high_cost_renewable_does_not_skip_next_cheaper_source(){
 use coupled_kernel::storage_priority::PricePriority;
 let prices=[2,7,10,3,16,2].map(integer);let space=[0,0,0,0,100,0].map(integer);let zero=[0;6].map(integer);let flag=AtomicBool::new(false);
 let p=PricePriority::new(&prices,&space,&integer(100),&integer(1),&integer(1),&integer(1),&zero,&zero,&integer(100),&integer(100),true,&flag).unwrap();
 assert_eq!(p.charge_limit(2,&integer(0),false),integer(0));
 assert_eq!(p.charge_limit(3,&integer(0),false),integer(100));
 assert_eq!(p.charge_limit(0,&integer(0),false),integer(100));
}


#[test]
fn storage_reservations_do_not_seek_next_day_but_inventory_stays_continuous(){
 use coupled_kernel::storage_priority::PricePriority;
 let prices=(0..48).map(|h|integer(if h<24{1}else{6})).collect::<Vec<_>>();let space=(0..48).map(|h|integer(if h<24{0}else{100})).collect::<Vec<_>>();let zero=vec![integer(0);48];let flag=AtomicBool::new(false);
 let p=PricePriority::new(&prices,&space,&integer(100),&integer(1),&integer(1),&integer(1),&zero,&zero,&integer(100),&integer(100),true,&flag).unwrap();
 assert_eq!(p.charge_limit(23,&integer(0),true),integer(0));assert_eq!(p.charge_limit(23,&integer(0),false),integer(0));
 assert_eq!(p.discharge_limit(23,&integer(100),[(3,-1,integer(100))],&integer(0)),integer(100));
 assert_eq!(p.discharge_limit(24,&integer(100),[(2,0,integer(100))],&integer(0)),integer(100));
}


#[test]
fn storage_intraday_raw_spread_and_small_dip_known_answers(){
 use coupled_kernel::storage_priority::PricePriority;
 let flag=AtomicBool::new(false);let zero=vec![integer(0);5];
 let prices=[2,8,7,12,2].map(integer);let space=[0,100,0,100,0].map(integer);
 let p=PricePriority::new(&prices,&space,&integer(100),&integer(1),&integer(1),&integer(4),&zero,&zero,&integer(100),&integer(100),false,&flag).unwrap();
 assert_eq!(p.discharge_limit(1,&integer(100),[(2,0,integer(100))],&integer(0)),integer(0));
 assert_eq!(p.charge_limit(2,&integer(100),true),integer(0));
 assert_eq!(p.discharge_limit(3,&integer(100),[(2,0,integer(100))],&integer(0)),integer(100));
 let prices=[parse("6","10").unwrap(),integer(1)];let space=[integer(0),integer(100)];let zero=[integer(0),integer(0)];let eta=parse("9","10").unwrap();let spread=parse("4","10").unwrap();
 let p=PricePriority::new(&prices,&space,&integer(100),&eta,&eta,&spread,&zero,&zero,&integer(100),&integer(100),false,&flag).unwrap();
 assert!(p.charge_limit(0,&integer(0),true)>integer(0));
 let old=PricePriority::legacy(&prices,&space,&integer(100),&eta,&eta,&spread,&zero,&zero,&integer(100),&integer(100),false,&flag).unwrap();
 assert_eq!(old.charge_limit(0,&integer(0),true),integer(0));
}

#[test]
fn storage_intraday_v2_compact_witness_has_two_cycles_and_closed_policy_identity(){
 use coupled_kernel::storage::PreparedStorage;
 let flag=AtomicBool::new(false);let q=|n|wire::out(&integer(n));let zero=vec![q(0);8760];
 let prices=(0..8760).map(|h|integer(match h%24{0..=7=>2,8..=9|12..=13|19..=23=>7,_=>12})).collect::<Vec<_>>();
 let value=json!({"planVersion":"REGIONAL_D1_V5","dispatchPolicy":"PRICE_PRIORITY_V2","minimumSpread":q(4),"chargingStrategy":"ARBITRAGE_FIRST","capacity":q(100),"initialUsable":q(0),"initialAbsolute":q(0),"usableCapacity":q(100),"chargePower":q(100),"dischargePower":q(100),"etaC":q(1),"etaD":q(1),"auxiliary":zero,"headroom":vec![q(100);8760],"space":vec![q(100);8760],"available":{"GRID":vec![q(100);8760]},"gridWindows":[[0,8,8,12],[12,14,14,19]],"allocation":"PV_FIRST"});
 let p=PreparedStorage::fixed(&value,&prices,&flag).unwrap();let result=p.run(&p.primary,&p.secondary,&flag,&|_|{}).unwrap();
 assert_eq!(result.hours[0].charges[2],integer(100));assert_eq!(result.hours[10].delivered,integer(100));
 assert_eq!(result.hours[12].charges[2],integer(100));assert_eq!(result.hours[14].delivered,integer(100));
 assert!(result.hours[8..10].iter().all(|h|h.discharged==integer(0)));
 let mut bad=value.clone();bad["dispatchPolicy"]=json!("PRICE_PRIORITY_V1");assert!(PreparedStorage::fixed(&bad,&prices,&flag).is_err());
 let mut bad=value;bad["planVersion"]=json!("REGIONAL_D1_V3");assert!(PreparedStorage::fixed(&bad,&prices,&flag).is_err());
}


#[test]
fn storage_phantom_peak_without_load_cannot_split_an_intraday_cycle(){
 use coupled_kernel::storage_priority::PricePriority;
 let flag=AtomicBool::new(false);let prices=[2,7,12,7,12,7].map(integer);let space=[0,100,0,0,100,0].map(integer);let zero=[0;6].map(integer);
 let p=PricePriority::new(&prices,&space,&integer(100),&integer(1),&integer(1),&integer(4),&zero,&zero,&integer(100),&integer(100),false,&flag).unwrap();
 assert_eq!(p.discharge_limit(1,&integer(100),[(2,0,integer(100))],&integer(0)),integer(0));
 assert_eq!(p.charge_limit(3,&integer(100),true),integer(0));
}


#[test]
fn storage_tiny_peak_load_cannot_justify_flat_to_flat_turnover(){
 use coupled_kernel::storage_priority::PricePriority;
 let flag=AtomicBool::new(false);let prices=[2,7,12,7,12,7].map(integer);let space=[0,100,1,0,100,0].map(integer);let zero=[0;6].map(integer);
 let p=PricePriority::new(&prices,&space,&integer(100),&integer(1),&integer(1),&integer(4),&zero,&zero,&integer(100),&integer(100),false,&flag).unwrap();
 assert_eq!(p.discharge_limit(1,&integer(100),[(2,0,integer(100))],&integer(0)),integer(0));
 assert_eq!(p.charge_limit(3,&integer(99),true),integer(1));
}


#[test]
fn source_priced_renewables_charge_daylight_for_same_day_night_load(){
 use coupled_kernel::storage_priority::PricePriority;use std::collections::BTreeMap;
 let flag=AtomicBool::new(false);let prices=(0..48).map(|h|integer(if h%24<16{12}else{7})).collect::<Vec<_>>();
 let space=(0..48).map(|h|integer(if h%24>=19{100}else{0})).collect::<Vec<_>>();let zero=vec![integer(0);48];
 for source in [0,1]{let costs=BTreeMap::from([(source,integer(1))]);
  let p=PricePriority::with_sources(&prices,&space,&integer(100),&integer(1),&integer(1),&integer(2),&zero,&zero,&integer(100),&integer(1000),true,&costs,&flag).unwrap();
  assert_eq!(p.charge_source_limit(10,&integer(0),source),integer(500));
  assert_eq!(p.discharge_limit(19,&integer(500),[(source,10,integer(500))],&integer(0)),integer(500));
  assert_eq!(p.charge_source_limit(23,&integer(0),source),integer(0));
  assert_eq!(p.discharge_limit(19,&integer(500),[(2,10,integer(500))],&integer(0)),integer(0));
 }
}
#[test]
fn v3_compact_source_prices_are_closed_and_bound_to_the_actual_first_year(){
 let q=|n|wire::out(&integer(n));let flag=AtomicBool::new(false);let prices=vec![integer(7);8760];let zero=vec![q(0);8760];
 let v=json!({"planVersion":"REGIONAL_D1_V7","dispatchPolicy":"PRICE_PRIORITY_V3","renewablePrices":{"PV":q(1)},"minimumSpread":q(2),"chargingStrategy":"RENEWABLE_FIRST","capacity":q(100),"initialUsable":q(0),"initialAbsolute":q(0),"usableCapacity":q(100),"chargePower":q(100),"dischargePower":q(100),"etaC":q(1),"etaD":q(1),"auxiliary":zero,"headroom":vec![q(100);8760],"space":vec![q(100);8760],"available":{"GRID":vec![q(100);8760],"PV":vec![q(100);8760]},"gridWindows":[],"allocation":"PV_FIRST"});
 assert!(storage::PreparedStorage::fixed(&v,&prices,&flag).is_ok());
 let mut bad=v.clone();bad["dispatchPolicy"]=json!("PRICE_PRIORITY_V2");assert!(storage::PreparedStorage::fixed(&bad,&prices,&flag).is_err());
 let mut bad=v.clone();bad["renewablePrices"]=json!({"UNKNOWN":q(1)});assert!(storage::PreparedStorage::fixed(&bad,&prices,&flag).is_err());
 let mut bad=v;bad.as_object_mut().unwrap().remove("renewablePrices");assert!(storage::PreparedStorage::fixed(&bad,&prices,&flag).is_err());
}


#[test]
fn cheaper_same_day_renewables_replace_expensive_night_grid_stock(){
 use coupled_kernel::storage::PreparedStorage;
 let flag=AtomicBool::new(false);let q=|n|wire::out(&integer(n));let zero=vec![q(0);8760];
 let prices=(0..8760).map(|h|integer(if h%24<8{3}else if h%24<16{7}else{12})).collect::<Vec<_>>();
 let v=json!({"planVersion":"REGIONAL_D1_V7","dispatchPolicy":"PRICE_PRIORITY_V3","renewablePrices":{"PV":q(1)},"minimumSpread":q(2),"chargingStrategy":"ARBITRAGE_FIRST","capacity":q(100),"initialUsable":q(0),"initialAbsolute":q(0),"usableCapacity":q(100),"chargePower":q(100),"dischargePower":q(100),"etaC":q(1),"etaD":q(1),"auxiliary":zero,"headroom":vec![q(100);8760],"space":(0..8760).map(|h|q(if h%24==16{100}else{0})).collect::<Vec<_>>(),"available":{"GRID":vec![q(100);8760],"PV":(0..8760).map(|h|q(if h%24==12{100}else{0})).collect::<Vec<_>>()},"gridWindows":[[0,8,16,24]],"allocation":"PV_FIRST"});
 let p=PreparedStorage::fixed(&v,&prices,&flag).unwrap();let out=p.run(&p.primary,&p.secondary,&flag,&|_|{}).unwrap();
 assert_eq!(out.hours[0].charges[2],integer(0));assert_eq!(out.hours[12].charges[1],integer(100));assert_eq!(out.hours[16].delivered,integer(100));
}

#[test]
fn source_cost_budgets_use_actual_supply_power_and_business_day_only(){
 use coupled_kernel::storage_priority::PricePriority;use std::collections::BTreeMap;
 let flag=AtomicBool::new(false);let prices=[3,7,12].map(integer);let space=[0,0,100].map(integer);let zero=vec![integer(0);3];let sources=BTreeMap::from([(0,integer(8)),(1,integer(1))]);let supply=[vec![integer(0),integer(60),integer(0)],vec![integer(0),integer(40),integer(0)],zero.clone()];
 let p=PricePriority::with_source_supply(&prices,&space,&integer(100),&integer(1),&integer(1),&integer(2),&zero,&[0,100,0].map(integer),&integer(100),&integer(100),false,&sources,&supply,&flag).unwrap();
 assert_eq!(p.charge_limit(0,&integer(0),true),integer(60));
 let prices=vec![integer(3);48];let space=vec![integer(100);48];let zero=vec![integer(0);48];let supply=[zero.clone(),(0..48).map(|h|integer(if h==24{100}else{0})).collect(),zero.clone()];
 let p=PricePriority::with_source_supply(&prices,&space,&integer(100),&integer(1),&integer(1),&integer(2),&zero,&supply[1],&integer(100),&integer(100),false,&BTreeMap::from([(1,integer(1))]),&supply,&flag).unwrap();assert_eq!(p.charge_limit(23,&integer(0),false),integer(0));
 flag.store(true,std::sync::atomic::Ordering::Release);assert_eq!(PricePriority::with_source_supply(&prices,&space,&integer(100),&integer(1),&integer(1),&integer(2),&zero,&supply[1],&integer(100),&integer(100),false,&sources,&supply,&flag).err().unwrap(),"FORMAL_CANCELLED");
}


#[test]
fn annual_charge_source_public_projection_keeps_original_source_without_degradation(){
 use coupled_kernel::{new_resident_task,execute_resident_task,close_resident_task};
 let cases:serde_json::Value=serde_json::from_str(include_str!(concat!(env!("CARGO_MANIFEST_DIR"),"/../../../../../contracts/coupled-simulation/v1.2/golden-cases.json"))).unwrap();
 let mut basis=cases["nativeCases"].as_array().unwrap().iter().find(|c|!c["basis"]["storage"].is_null()).unwrap()["basis"].clone();
 let q=|n|wire::public_q(&integer(n));
 basis["models"]=json!({"PV":{"annualDegradation":q(0),"consumptionMode":"ONSITE"}});basis["modelCodes"]=json!(["PV","STORAGE"]);
 for(key,n)in [("initialSoh",1),("firstCycles",0),("firstChargeKwh",120),("firstDischargeKwh",0),("initialInventoryDischargeKwh",0),("repeatDischargeKwh",0)]{basis["storage"][key]=q(n);}
 basis["storage"]["repeatChargeBySourceKwh"]=json!({"WIND":q(0),"PV":q(120),"GRID":q(0)});
 let totals=serde_json::Value::Object(coupled_kernel::bus::HOUR_KEYS.iter().chain(std::iter::once(&"dieselFuelLiters")).map(|k|((*k).into(),q(if ["baseLoadKwh","servedBaseKwh","gridImportKwh","storageChargeKwh"].contains(k){10}else{0}))).collect());
 let flows=json!([{"source":"PV","sink":"STORAGE","energyKwhExact":q(10),"purchaseValueCnyExact":q(10)},{"source":"GRID","sink":"BASE_LOAD","energyKwhExact":q(10),"purchaseValueCnyExact":q(10)}]);
 let band=json!({"band":"PEAK","hoursExact":q(2),"totals":totals,"generationKwh":{"PV":q(10),"WIND":q(0),"DIESEL":q(0)},"flows":flows,"storageCyclesExact":q(0),"referencePriceCnyPerKwhExact":q(1)});
 for month in basis["months"].as_array_mut().unwrap(){month["bands"]=json!([band]);}
 let identity=json!({"requestId":"annual-source-case","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
 let id=new_resident_task(identity.clone()).unwrap();let before=basis.clone();
 let outcome=execute_resident_task(id,&json!({"identity":identity,"operation":"statistics.project","payload":{"basis":basis,"operatingYears":25}}));
 close_resident_task(id).unwrap();let output=outcome.unwrap();assert_eq!(basis,before);
 for year in output["years"].as_array().unwrap(){for month in year["months"].as_array().unwrap(){
  let rows=month["flows"].as_array().unwrap();
  assert!(rows.iter().any(|r|r["source"]=="PV"&&r["sink"]=="STORAGE"&&r["energyKwhExact"]==q(10)));
  assert!(!rows.iter().any(|r|r["source"]=="GRID"&&r["sink"]=="STORAGE"));
 }}
 assert_eq!(output["firstYearStatistics"],coupled_kernel::projection::StatisticalBasis::from_public(&basis).unwrap().public());assert_eq!(output["years"].as_array().unwrap().len(),25);
}


#[test]
fn annual_direct_boundaries_public_projection_preserves_pv_and_wind_exports(){
 use coupled_kernel::{new_resident_task,execute_resident_task,close_resident_task};
 let cases:serde_json::Value=serde_json::from_str(include_str!(concat!(env!("CARGO_MANIFEST_DIR"),"/../../../../../contracts/coupled-simulation/v1.2/golden-cases.json"))).unwrap();
 let q=|n|wire::public_q(&integer(n));
 for source in ["PV","WIND"]{
  let mut basis=cases["nativeCases"][0]["basis"].clone();assert!(basis.is_object());
  basis["models"]=json!({source:{"annualDegradation":q(0),"consumptionMode":"ONSITE"}});basis["modelCodes"]=json!([source]);basis["storage"]=serde_json::Value::Null;
  let totals=serde_json::Value::Object(coupled_kernel::bus::HOUR_KEYS.iter().chain(std::iter::once(&"dieselFuelLiters")).map(|k|((*k).into(),q(match *k{"baseLoadKwh"|"servedBaseKwh"=>20,"gridImportKwh"|"gridExportKwh"=>10,_=>0}))).collect());
  let flows=json!([{"source":source,"sink":"BASE_LOAD","energyKwhExact":q(10),"purchaseValueCnyExact":q(10)},{"source":source,"sink":"GRID","energyKwhExact":q(10),"purchaseValueCnyExact":q(10)},{"source":"GRID","sink":"BASE_LOAD","energyKwhExact":q(10),"purchaseValueCnyExact":q(10)}]);
  let mut generation=json!({"PV":q(0),"WIND":q(0),"DIESEL":q(0)});generation[source]=q(20);
  let band=json!({"band":"PEAK","hoursExact":q(2),"totals":totals,"generationKwh":generation,"flows":flows,"storageCyclesExact":q(0),"referencePriceCnyPerKwhExact":q(1)});
  for month in basis["months"].as_array_mut().unwrap(){month["bands"]=json!([band]);}
  let identity=json!({"requestId":format!("annual-direct-{source}"),"inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
  let id=new_resident_task(identity.clone()).unwrap();
  let result=execute_resident_task(id,&json!({"identity":identity,"operation":"statistics.project","payload":{"basis":basis,"operatingYears":25}}));close_resident_task(id).unwrap();let out=result.unwrap();
  for year in out["years"].as_array().unwrap(){for month in year["months"].as_array().unwrap(){assert_eq!(month["flows"],out["years"][0]["months"][0]["flows"]);}}
 }
}


#[test]
fn actual_storage_fixed_plan_has_exact_scope_and_requires_new_capacity_assets(){
 use coupled_kernel::{first_year::{FixedFirstPlan,PreparedFirst},projection::StatisticalPlan};
 let flag=AtomicBool::new(false);let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
 let prices=(0..8760).map(|h|q(if h%24<8{1}else{3})).collect::<Vec<_>>();
 let setup=json!({"planVersion":"REGIONAL_D1_V3","dispatchPolicy":"PRICE_PRIORITY_V1","minimumSpread":q(1),"chargingStrategy":"ARBITRAGE_FIRST","capacity":q(100),"initialUsable":q(0),"initialAbsolute":q(0),"usableCapacity":q(100),"chargePower":q(100),"dischargePower":q(100),"etaC":q(1),"etaD":q(1),"auxiliary":vector(0),"headroom":vector(100),"space":vector(100),"available":{"GRID":vector(100)},"gridWindows":(0..365).map(|d|vec![d*24,d*24+8,d*24+8,d*24+24]).collect::<Vec<_>>(),"allocation":"WIND_FIRST"});
 let first=json!({"modelCodes":["STORAGE"],"operationMode":"LOAD","storage":setup,"prices":prices,"sourcePrices":{},"bus":{"base":vector(100),"pv":vector(0),"wind":vector(0),"imports":vector(200),"exports":vector(200),"onsite":[false,false],"allocation":"WIND_FIRST"}});
 let plan=FixedFirstPlan::new(&json!({"first":first,"seedCapacityKw":q(100),"reserve":q(0),"pvContractVersion":"1.0.0"}),&flag).unwrap();
 assert!(plan.fork(integer(101),&flag).is_err());assert!(plan.baseline("PV",&flag).is_err());
 let mut expected=PreparedFirst::new(&first,&flag).unwrap();let mut actual=plan.fork(integer(100),&flag).unwrap();
 let run=json!({"witness":false,"retain":false});
 let mut actual_result=actual.run(&run,&flag).unwrap();let mut expected_result=expected.run(&run,&flag).unwrap();
 actual_result.as_object_mut().unwrap().remove("roundComputeNanos");expected_result.as_object_mut().unwrap().remove("roundComputeNanos");
 assert!(actual_result==expected_result,"actual STORAGE resident facts differ from the existing first-year engine");
 let axis=[31,28,31,30,31,30,31,31,30,31,30,31].into_iter().enumerate().flat_map(|(m,days)|(1..=days).flat_map(move|d|(0..24).map(move|h|format!("2026-{:02}-{d:02}T{h:02}:00:00",m+1)))).collect::<Vec<_>>();
 let projection=json!({"axis":axis,"prices":prices,"referencePrices":prices,"pvSelected":false,"baseMissing":[],"pvMissing":[]});
 let assets=json!({"modelCodes":["STORAGE"],"classification":null,"valuationSourceIdentity":"TEST_STORAGE","annualDegradation":q(0),"policy":{"initialSoh":q(1),"cyclesPerPercent":q(255),"cycleLife":q(8000),"sohThreshold":wire::out(&parse("4","5").unwrap()),"replacementMode":"SOH_THRESHOLD"}});
 assert!(StatisticalPlan::new(&assets,&projection,&coupled_kernel::bus::prepare(&first["bus"],&flag).unwrap(),&flag).is_ok());
 let mut invalid=assets;invalid["modelCodes"]=json!(["PV"]);assert!(StatisticalPlan::new(&invalid,&projection,&coupled_kernel::bus::prepare(&first["bus"],&flag).unwrap(),&flag).is_err());
}


#[test]
fn operating_years_25_to_26_reuses_qualified_first_year_and_matches_fresh_projection() {
    use coupled_kernel::{new_resident_task, execute_resident_task, execute_resident_task_observed, close_resident_task};
    use std::sync::atomic::{AtomicUsize, Ordering};
    let q = |n| wire::out(&integer(n));
    let vector = |n| vec![q(n); 8760];
    let mut pv = vector(0); pv[0] = q(2);
    let mut available = vector(0); available[0] = q(1);
    let mut space = vector(1); space[0] = q(0);
    let mut head = vector(4); head[0] = q(5);
    let mut prices = vector(1); prices[1] = q(3);
    let mut primary = vec![json!({"charges":{},"discharge":q(1)}); 8760];
    primary[0] = json!({"charges":{"PV":q(1)},"discharge":q(0)});
    let mut storage = storage_input();
    storage["etaC"] = q(1); storage["etaD"] = q(1);
    storage["primary"] = json!(primary); storage["space"] = json!(space);
    storage["headroom"] = json!(head); storage["available"] = json!({"PV":available,"GRID":head});
    let seed = json!({"modelCodes":["PV","STORAGE"],"operationMode":"LOAD",
        "bus":{"base":vector(1),"pv":pv,"wind":vector(0),"imports":vector(5),"exports":vector(5),"onsite":[false,true],"allocation":"PV_FIRST"},
        "storage":storage,"prices":prices,"sourcePrices":{"PV":prices}});
    let identity = json!({"requestId":"horizon-only-25-to-26","inputSha256":"a".repeat(64),
        "adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
    let axis = [31,28,31,30,31,30,31,31,30,31,30,31].into_iter().enumerate()
        .flat_map(|(m,days)| (1..=days).flat_map(move |d| (0..24).map(move |h| format!("2026-{:02}-{d:02}T{h:02}:00:00",m+1))))
        .collect::<Vec<_>>();
    let projection = json!({"axis":axis,"prices":prices,"referencePrices":prices,"pvSelected":true,"baseMissing":[],"pvMissing":[]});
    let statistics = json!({"classification":{"mode":"TOU","sourceReferences":[{"countryCode":"CN","releaseId":"00000000-0000-4000-8000-000000000001"}],"minuteCounts":vec![vec![0,0,60,0,0];8760]},
        "valuationSourceIdentity":"HORIZON_ONLY_TEST","annualDegradation":wire::out(&parse("1","100").unwrap()),
        "policy":{"initialSoh":q(1),"cyclesPerPercent":q(255),"cycleLife":q(6000),"sohThreshold":wire::out(&parse("4","5").unwrap()),"replacementMode":"SOH_THRESHOLD"}});
    let call = |id, op: &str, payload: serde_json::Value| execute_resident_task(id, &json!({"identity":identity,"operation":op,"payload":payload}));
    let make = || {
        let id = new_resident_task(identity.clone()).unwrap();
        call(id,"session.plan.assets",json!({"first":seed,"projection":projection,"seedCapacityKw":q(2),"reserve":q(0),"pvContractVersion":"1.4.0"})).unwrap();
        call(id,"session.statistics.assets",statistics.clone()).unwrap();
        id
    };
    let run_first = |id, generation| {
        let calls = AtomicUsize::new(0);
        execute_resident_task_observed(id, &json!({"identity":identity,"operation":"session.first","payload":{"generation":generation,"setup":null}}),
            &|_,_| { calls.fetch_add(1,Ordering::Relaxed); }).unwrap();
        calls.load(Ordering::Relaxed)
    };
    let reused = make();
    let mut initial = identity.clone(); initial["generation"] = 2.into();
    call(reused,"session.plan.begin",json!({"identity":initial,"capacityKw":q(2)})).unwrap();
    assert!(run_first(reused,2)>0,"the 25-year seed must actually execute first-year physics");
    call(reused,"session.statistics.project",json!({"generation":2,"operatingYears":25})).unwrap();
    let first25 = call(reused,"session.first.read",json!({"generation":2})).unwrap();
    let finance25 = call(reused,"session.financial.take",json!({"generation":2})).unwrap();
    assert_eq!(finance25["years"].as_array().unwrap().len(),25);

    // The public input identity changes for the new horizon. Immutable assets,
    // capacity, adoption and all first-year inputs remain unchanged.
    let mut next = identity.clone(); next["generation"] = 3.into();
    next["requestId"] = json!("horizon-only-26"); next["inputSha256"] = json!("c".repeat(64));
    call(reused,"session.plan.begin",json!({"identity":next,"capacityKw":q(2)})).unwrap();
    assert_eq!(run_first(reused,3),0,"25 to 26 years must not execute first-year physics again");
    assert_eq!(call(reused,"session.first.read",json!({"generation":3})).unwrap(),first25);
    call(reused,"session.statistics.project",json!({"generation":3,"operatingYears":26})).unwrap();
    let finance26 = call(reused,"session.financial.take",json!({"generation":3})).unwrap();
    assert_eq!(finance26["years"].as_array().unwrap().len(),26);
    assert_eq!(&finance26["years"].as_array().unwrap()[..25],finance25["years"].as_array().unwrap().as_slice());
    let stats = call(reused,"session.stats",json!({"generation":3})).unwrap();
    assert_eq!(stats["statisticsBuilds"],0,"qualified first-year statistics must also be reused");
    assert_eq!(stats["statisticalProjectionRuns"],1);
    assert!(call(reused,"session.financial.take",json!({"generation":2})).is_err(),"stale horizon cannot read current financial inputs");

    // Independent owner, no previous results: full 26-year calculation is the
    // oracle for the annual facts and financial inputs of the reused owner.
    let fresh = make();
    call(fresh,"session.plan.begin",json!({"identity":next,"capacityKw":q(2)})).unwrap();
    assert!(run_first(fresh,3)>0);
    call(fresh,"session.statistics.project",json!({"generation":3,"operatingYears":26})).unwrap();
    assert_eq!(finance26,call(fresh,"session.financial.take",json!({"generation":3})).unwrap());
    assert_eq!(call(fresh,"session.stats",json!({"generation":3})).unwrap()["statisticsBuilds"],1);
    close_resident_task(fresh).unwrap(); close_resident_task(reused).unwrap();
}


#[test]
fn actual_renewable_fixed_plan_preserves_exact_first_and_statistical_projection() {
 use coupled_kernel::{first_year::{FixedFirstPlan,PreparedFirst},new_resident_task,execute_resident_task,close_resident_task};
 let flag=AtomicBool::new(false);let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
 let axis=[31,28,31,30,31,30,31,31,30,31,30,31].into_iter().enumerate().flat_map(|(m,days)|(1..=days).flat_map(move|d|(0..24).map(move|h|format!("2026-{:02}-{d:02}T{h:02}:00:00",m+1)))).collect::<Vec<_>>();
 for code in ["PV","WIND"] {
  let seed=json!({"modelCodes":[code],"operationMode":"LOAD","storage":null,"prices":[],"sourcePrices":{},"bus":{"base":vector(1),"pv":vector(if code=="PV"{2}else{0}),"wind":vector(if code=="WIND"{2}else{0}),"imports":vector(5),"exports":vector(5),"onsite":[code=="WIND",code=="PV"],"allocation":"WIND_FIRST"}});
  let assets=json!({"first":seed,"seedCapacityKw":q(2),"reserve":q(0),"pvContractVersion":if code=="PV"{"1.4.0"}else{"1.0.0"}});
  let plan=FixedFirstPlan::new(&assets,&flag).unwrap();assert!(plan.baseline("STORAGE",&flag).is_err());
  let mut retained=plan.fork(integer(2),&flag).unwrap();
  retained.run(&json!({"witness":false,"retain":true}),&flag).unwrap();
  let metrics=retained.key_metrics(&flag).unwrap();
  assert_eq!(metrics["physical"]["firstGenerationKwh"]["status"],"COMPLETE");
  for key in ["dailyCycles","storageChargeKwh","storageDischargeKwh"] {
   assert_eq!(metrics["physical"][key],json!({"value":null,"status":"NOT_APPLICABLE"}),"{code}: {key}");
  }

  let mut fresh=seed.clone();fresh["bus"][if code=="PV"{"pv"}else{"wind"}]=json!(vector(4));
  let run=json!({"witness":false,"retain":false});
  assert_eq!(plan.fork(integer(4),&flag).unwrap().run(&run,&flag).unwrap(),PreparedFirst::new(&fresh,&flag).unwrap().run(&run,&flag).unwrap());
  let projection=json!({"axis":axis,"prices":vector(1),"referencePrices":vector(1),"pvSelected":true,"baseMissing":[],"pvMissing":[]});
  let statistics=json!({"modelCodes":[code],"classification":null,"valuationSourceIdentity":"ACTUAL_RENEWABLE_TEST","annualDegradation":wire::out(&parse("1","100").unwrap()),"policy":null});
  let identity=json!({"requestId":format!("actual-{code}"),"inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
  let id=new_resident_task(identity.clone()).unwrap();
  let call=|op:&str,payload:serde_json::Value|execute_resident_task(id,&json!({"identity":identity,"operation":op,"payload":payload}));
  let mut setup=assets;setup["projection"]=projection;
  call("session.plan.assets",setup).unwrap();call("session.statistics.assets",statistics).unwrap();
  let mut next=identity.clone();next["generation"]=json!(2);
  call("session.plan.begin",json!({"identity":next,"capacityKw":q(2)})).unwrap();
  call("session.first",json!({"generation":2,"setup":null})).unwrap();
  call("session.statistics.project",json!({"generation":2,"operatingYears":25})).unwrap();
  let first=call("session.financial.take",json!({"generation":2})).unwrap();
  next["generation"]=json!(3);
  call("session.plan.begin",json!({"identity":next,"capacityKw":q(2)})).unwrap();
  call("session.first",json!({"generation":3,"setup":null})).unwrap();
  call("session.statistics.project",json!({"generation":3,"operatingYears":26,"parameters":{"annualDegradation":wire::out(&parse("1","100").unwrap())}})).unwrap();
  let extended=call("session.financial.take",json!({"generation":3})).unwrap();
  assert_eq!(&extended["years"].as_array().unwrap()[..25],first["years"].as_array().unwrap().as_slice());
  assert_eq!(extended["years"].as_array().unwrap().len(),26);
  close_resident_task(id).unwrap();
 }
}


#[test]
fn actual_storage_fixed_bus_plan_accepts_no_renewable_and_rejects_unbound_generation() {
 use coupled_kernel::first_year::{FixedFirstPlan,PreparedFirst};
 let flag=AtomicBool::new(false);let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
 let prices=(0..8760).map(|h|q(if h%24<8{1}else{3})).collect::<Vec<_>>();
 let setup=json!({"planVersion":"REGIONAL_BUS_D1_V6","dispatchPolicy":"PRICE_PRIORITY_V2","minimumSpread":q(1),"chargingStrategy":"ARBITRAGE_FIRST","capacity":q(100),"initialUsable":q(0),"initialAbsolute":q(0),"usableCapacity":q(100),"chargePower":q(100),"dischargePower":q(100),"etaC":q(1),"etaD":q(1),"auxiliary":vector(0),"reserve":q(0),"gridWindows":(0..365).map(|d|vec![d*24,d*24+8,d*24+8,d*24+24]).collect::<Vec<_>>(),"allocation":"WIND_FIRST"});
 let first=json!({"modelCodes":["STORAGE"],"operationMode":"LOAD","storage":setup,"prices":prices,"sourcePrices":{},"bus":{"base":vector(100),"pv":vector(0),"wind":vector(0),"imports":vector(200),"exports":vector(200),"onsite":[false,false],"allocation":"WIND_FIRST"}});
 let assets=|value|json!({"first":value,"seedCapacityKw":q(100),"reserve":q(0),"pvContractVersion":"1.0.0"});
 let plan=FixedFirstPlan::new(&assets(first.clone()),&flag).expect("actual STORAGE bus has no renewable source");
 let mut actual=plan.fork(integer(100),&flag).unwrap();
 let mut expected=PreparedFirst::new(&first,&flag).unwrap();
 let run=json!({"witness":false,"retain":false});
 let mut a=actual.run(&run,&flag).unwrap();let mut b=expected.run(&run,&flag).unwrap();
 a.as_object_mut().unwrap().remove("roundComputeNanos");b.as_object_mut().unwrap().remove("roundComputeNanos");
 assert_eq!(a,b);
 assert!(plan.fork(integer(101),&flag).is_err());
 for source in ["pv","wind"] {
  let mut bad=first.clone();bad["bus"][source][0]=q(1);
  assert!(FixedFirstPlan::new(&assets(bad),&flag).is_err(),"unselected source must remain rejected");
 }
 let mut both=first.clone();both["bus"]["onsite"]=json!([true,true]);
 assert!(FixedFirstPlan::new(&assets(both),&flag).is_err());
}
