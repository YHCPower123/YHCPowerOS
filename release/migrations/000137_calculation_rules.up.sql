BEGIN;
-- Numbers behind small calculation rules. Every published version is kept.
CREATE TABLE public.calculation_rule_release (
 country_code text NOT NULL CHECK(country_code ~ '^[A-Z]{2}$'),
 rule_key text NOT NULL CHECK(rule_key ~ '^[A-Z][A-Z0-9_]{0,63}$'),
 published_revision integer NOT NULL CHECK(published_revision>0),
 content jsonb NOT NULL CHECK(jsonb_typeof(content)='object'),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=500),
 published_by uuid,
 published_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(country_code,rule_key,published_revision)
);
CREATE TABLE public.calculation_rule_state (
 country_code text NOT NULL,
 rule_key text NOT NULL,
 revision bigint NOT NULL CHECK(revision>0),
 draft jsonb CHECK(draft IS NULL OR jsonb_typeof(draft)='object'),
 published_revision integer,
 updated_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(country_code,rule_key),
 FOREIGN KEY(country_code,rule_key,published_revision)
  REFERENCES public.calculation_rule_release(country_code,rule_key,published_revision)
);
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
VALUES('CN','GRID_CAPACITY',1,$rule${
 "COMMERCIAL_INDUSTRIAL": {
  "enabled": true,
  "safetyRatio": "0.9",
  "factor": "3.5",
  "tiers": [
   "315",
   "500",
   "630",
   "800",
   "1000",
   "1200",
   "1250",
   "1600",
   "2000",
   "2500",
   "3000"
  ],
  "step": "1000"
 },
 "RESIDENTIAL": {
  "enabled": true,
  "safetyRatio": "1",
  "factor": "12",
  "tiers": [
   "8",
   "12",
   "16",
   "20",
   "25",
   "30",
   "40",
   "50"
  ],
  "step": "10"
 },
 "UTILITY_SCALE": {
  "enabled": true,
  "safetyRatio": "0.9",
  "lines": [
   {
    "upperMw": "50",
    "upperIncluded": false,
    "voltageKv": "10",
    "alternativeVoltageKv": null,
    "tiers": [
     "1000",
     "1250",
     "1600",
     "2000",
     "2500",
     "3150",
     "4000",
     "5000",
     "6300",
     "8000",
     "10000",
     "12500",
     "16000",
     "20000",
     "25000",
     "31500",
     "40000",
     "50000",
     "63000"
    ],
    "step": "10000"
   },
   {
    "upperMw": "100",
    "upperIncluded": true,
    "voltageKv": "35",
    "alternativeVoltageKv": null,
    "tiers": [
     "63000",
     "80000",
     "100000",
     "120000"
    ],
    "step": "20000"
   },
   {
    "upperMw": null,
    "upperIncluded": false,
    "voltageKv": "110",
    "alternativeVoltageKv": "220",
    "tiers": [
     "120000",
     "150000",
     "180000",
     "240000",
     "300000",
     "360000"
    ],
    "step": "60000"
   }
  ]
 }
}$rule$::jsonb,'初始规则');
INSERT INTO public.calculation_rule_state(country_code,rule_key,revision,published_revision)
VALUES('CN','GRID_CAPACITY',1,1);
REVOKE ALL ON public.calculation_rule_release,public.calculation_rule_state FROM PUBLIC;
GRANT SELECT,INSERT ON public.calculation_rule_release TO yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE ON public.calculation_rule_state TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000137_calculation_rules');
COMMIT;
