use super::*;
fn record()->Value{let c:Value=serde_json::from_str(r#"{"category": "FINANCIAL_CALCULATION_PLUGIN", "countryCode": "CN", "presetKey": "COUNTRY_FINANCE_DEFAULT", "name": "中国税率", "projectTypes": ["RESIDENTIAL", "COMMERCIAL_INDUSTRIAL", "UTILITY_SCALE"], "contractVersion": "1.0.0", "methodVersion": "MODEL_FINANCIAL_STATEMENTS_V1", "sourceRefs": [{"sourceId": "00000000-0000-4000-8000-000000000001", "sourceTypeCode": "TEST_SOURCE", "locator": "SYNTHETIC_TEST_ONLY", "version": "1", "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}], "parameters": {"pluginCode": "COUNTRY_FINANCE_DEFAULT", "taxMethodVersion": "CN_FIRST_YEAR_PROFIT_TIERS_V1", "tiers": {"LOW": {"vatRatio": "0.13", "localEducationRatio": "0.07", "cityConstructionRatio": "0.03", "educationRatio": "0.02", "propertyRatio": "0.012", "landUseRatio": "0", "incomeTaxRatio": "0.25"}, "MIDDLE": {"vatRatio": "0.13", "localEducationRatio": "0.07", "cityConstructionRatio": "0.03", "educationRatio": "0.02", "propertyRatio": "0.012", "landUseRatio": "0", "incomeTaxRatio": "0.25"}, "HIGH": {"vatRatio": "0.13", "localEducationRatio": "0.07", "cityConstructionRatio": "0.03", "educationRatio": "0.02", "propertyRatio": "0.012", "landUseRatio": "0", "incomeTaxRatio": "0.25"}}}}"#).unwrap();json!({"objectId":"00000000-0000-4000-8000-000000000002","releaseId":"00000000-0000-4000-8000-000000000003","version":1,"countryCode":"CN","category":CATEGORY,"presetKey":KEY,"status":"PUBLISHED","contentSha256":digest(&c).unwrap(),"configuration":c,"updatedBy":"00000000-0000-4000-8000-000000000009"})}
#[test]fn country_install_preserves_exact_history_and_rejects_tampering(){let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let row=record();let current=json!({"countryCode":"CN","category":CATEGORY,"revision":1,"status":"PUBLISHED","items":[row]});install(&db,"CN",None,&current).unwrap();assert_eq!(read(&db,"CN").unwrap().unwrap(),current);let stop=json!({"countryCode":"CN","category":CATEGORY,"revision":2,"status":"STOPPED","items":[]});install(&db,"CN",Some(&current),&stop).unwrap();assert_eq!(read_release(&db,"CN",row["releaseId"].as_str().unwrap()).unwrap(),row);let mut bad=row.clone();bad["configuration"]["parameters"]["tiers"]["LOW"]["vatRatio"]=json!("0.99");assert!(validate_record("CN",&bad,true).is_err());assert!(validate_record("US",&row,true).is_err());}
#[test]fn incomplete_country_rate_is_never_fabricated_as_zero(){let mut row=record();row["configuration"]["parameters"]["tiers"]["LOW"]["vatRatio"]=Value::Null;assert!(validate_configuration(&row["configuration"]).is_err());}

#[test]fn exact_rule_is_bound_to_all_financial_accounts_and_the_saved_input(){
 let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let r=record();let current=json!({"countryCode":"CN","category":CATEGORY,"revision":1,"status":"PUBLISHED","items":[r]});install(&db,"CN",None,&current).unwrap();
 let b=json!({"schemaVersion":1,"countryCode":"CN","reference":{"objectId":r["objectId"],"releaseId":r["releaseId"],"version":1,"countryCode":"CN","presetKey":KEY,"name":"中国税率","contractVersion":"1.0.0","methodVersion":"MODEL_FINANCIAL_STATEMENTS_V1","contentSha256":r["contentSha256"]},"taxMethodVersion":"CN_FIRST_YEAR_PROFIT_TIERS_V1","financeMethodVersion":"MODEL_FINANCIAL_STATEMENTS_V1","runtimeIdentity":"a".repeat(64),"adoptionRevision":1});
 let mut request=json!({"operation":"MODEL_FINANCIAL_STATEMENTS_V1","financialBinding":b,"payload":{"context":{"countryCode":"CN"},"ledger":{"accounts":[{"taxes":{"tiers":r["configuration"]["parameters"]["tiers"]}}]}}});assert!(verify_request(&db,&request).is_ok());
 request["payload"]["ledger"]["accounts"][0]["taxes"]["tiers"]["HIGH"]["incomeTaxRatio"]=json!("0.24");assert_eq!(verify_request(&db,&request).unwrap_err(),"FINANCIAL_CAPABILITY_TAX_MISMATCH");
 request["payload"]["ledger"]["accounts"][0]["taxes"]["projectTierOverride"]=json!(true);assert!(verify_request(&db,&request).is_ok());request["payload"]["ledger"]["accounts"][0]["taxes"]["projectTierOverride"]=json!("true");assert!(verify_request(&db,&request).is_err());
 let mut w=json!({"input":{"financial":{"binding":b,"rule":r}}});assert!(verify_workspace(&db,"CN",&w).is_ok());w["input"]["financial"]["rule"]["configuration"]["name"]=json!("tampered");assert!(verify_workspace(&db,"CN",&w).is_err());
}

#[test]
fn server_release_can_replace_equivalent_packaged_rule_without_losing_bound_history() {
 let mut db=Connection::open_in_memory().unwrap();
 crate::working_draft::apply_migrations(&mut db).unwrap();
 let mut bundled=record();
 bundled["version"]=json!(2);
 let mut released=bundled.clone();
 released["objectId"]=json!("00000000-0000-4000-8000-000000000005");
 released["version"]=json!(1);
 released["releaseId"]=json!("00000000-0000-4000-8000-000000000004");
 let snapshot=|revision,row|json!({"countryCode":"CN","category":CATEGORY,"revision":revision,"status":"PUBLISHED","items":[row]});
 let seed=snapshot(4,bundled.clone());
 let server=snapshot(2,released.clone());
 install(&db,"CN",None,&seed).unwrap();
 assert!(install(&db,"CN",Some(&seed),&server).is_err());
 install_from_server(&db,"CN",Some(&seed),&server,Some(&seed)).unwrap();
 assert_eq!(read(&db,"CN").unwrap(),Some(server.clone()));
 assert_eq!(read_release(&db,"CN",bundled["releaseId"].as_str().unwrap()).unwrap(),bundled);
 assert!(install_from_server(&db,"CN",Some(&server),&snapshot(1,released.clone()),Some(&seed)).is_err());

 released["version"]=json!(2);
 released["releaseId"]=json!("00000000-0000-4000-8000-000000000006");
 let updated=snapshot(3,released);
 install_from_server(&db,"CN",Some(&server),&updated,Some(&seed)).unwrap();
 assert_eq!(read(&db,"CN").unwrap(),Some(updated));
 assert_eq!(read_release(&db,"CN",bundled["releaseId"].as_str().unwrap()).unwrap(),bundled);
 let first_server_release=&server["items"][0];
 assert_eq!(read_release(&db,"CN",first_server_release["releaseId"].as_str().unwrap()).unwrap(),*first_server_release);
}
