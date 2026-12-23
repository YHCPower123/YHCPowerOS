import {describe,it,expect} from "vitest";
import access from "../../../../../tests/fixtures/catalog-access-behavior.json";
import { requireCatalogDecision, sameContentScope, editionConfiguration } from "./catalogAccess";

describe("trusted adapter decision consumption (not authentication or membership policy)", () => {
  for(const c of access.cases) it(c.caseId, async () => {
    const {context,request} = c.input;
    const expected = c.expected.decision;
    const provider = async () => ({request,decision: expected}); // TEST transport only
    if(expected.allowed) await expect(requireCatalogDecision(request,provider)).resolves.toEqual(expected);
    else await expect(requireCatalogDecision(request,provider)).rejects.toThrow(expected.reason);
    expect(context.trustKind).toBe("TEST");
  });
  it("rejects absent adapter and a reused decision for another country", async () => {
    const c = access.cases[0]!;
    await expect(requireCatalogDecision(c.input.request)).rejects.toThrow("CATALOG_AUTH_NOT_CONFIGURED");
    await expect(requireCatalogDecision({...c.input.request,countryCode:"ZZ"}, async () =>
      ({request:c.input.request,decision:c.expected.decision}))).rejects.toThrow("CATALOG_AUTH_REQUEST_MISMATCH");
  });
  it("binds content identity to country, owner and the complete feature set", () => {
    const scope = {countryCode:"CN",scopeType:"GLOBAL" as const,ownerOemId:null,featureCodes:["TOU_PERIOD","GEO_GRID"]};
    expect(sameContentScope(scope,{...scope,featureCodes:["GEO_GRID","TOU_PERIOD"]})).toBe(true);
    for(const other of [{...scope,countryCode:"VN"},{...scope,featureCodes:["GEO_GRID"]},{...scope,ownerOemId:"other"}])
      expect(sameContentScope(scope,other)).toBe(false);
  });
  it("keeps the free country bound to the edition, independent of UI selection", () => {
    expect(editionConfiguration("cn").defaultCountry).toBe("CN");
    expect(editionConfiguration("vn").defaultCountry).toBe("VN");
    expect(()=>editionConfiguration("arbitrary")).toThrow();
  });
});

import {readAcceptanceCatalogScope} from './catalogAccess';
it('waits for Native scopes and chooses the exact resident scope for the current country',async()=>{
 let finish!:(value:any)=>void;const pending=readAcceptanceCatalogScope('VN',()=>new Promise(resolve=>{finish=resolve;}));
 let done=false;void pending.then(()=>{done=true;});await Promise.resolve();expect(done).toBe(false);
 const scopes=['CN','VN'].map(countryCode=>({countryCode,scopeType:'GLOBAL' as const,ownerOemId:null,featureCodes:['GEO_GRID','RETAIL_TOU_TARIFF']}));
 finish(scopes);expect(await pending).toEqual({scopes,scope:scopes[1]});
 await expect(readAcceptanceCatalogScope('VN',async()=>[scopes[0]!])).rejects.toThrow('ACCEPTANCE_SCOPE_UNAVAILABLE');
 await expect(readAcceptanceCatalogScope('CN',async()=>[{...scopes[0]!,featureCodes:['GEO_GRID','PROXY_TARIFF']}])).rejects.toThrow();
});
