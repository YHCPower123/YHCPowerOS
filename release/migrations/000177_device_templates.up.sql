BEGIN;
-- Device types with their standard readings and brand templates, drafted and published like the other rules.
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
VALUES('CN','DEVICE_TEMPLATES',1,$rule${
 "types": [
  {
   "id": "PV",
   "name": "光伏逆变器",
   "readings": [
    {
     "code": "power",
     "name": "交流功率",
     "unit": "kW",
     "mode": "rate"
    },
    {
     "code": "dc_power",
     "name": "直流功率",
     "unit": "kW",
     "mode": "rate"
    },
    {
     "code": "energy_today",
     "name": "今日发电量",
     "unit": "kWh",
     "mode": "counter"
    },
    {
     "code": "energy_total",
     "name": "累计发电量",
     "unit": "kWh",
     "mode": "counter"
    },
    {
     "code": "temperature",
     "name": "机内温度",
     "unit": "℃",
     "mode": "gauge"
    },
    {
     "code": "status",
     "name": "运行状态",
     "unit": "状态",
     "mode": "gauge"
    }
   ]
  },
  {
   "id": "STORAGE",
   "name": "储能",
   "readings": [
    {
     "code": "power",
     "name": "净放电功率",
     "unit": "kW",
     "mode": "rate"
    },
    {
     "code": "soc",
     "name": "剩余电量",
     "unit": "%",
     "mode": "gauge"
    },
    {
     "code": "energy_charge",
     "name": "累计充电量",
     "unit": "kWh",
     "mode": "counter"
    },
    {
     "code": "energy_discharge",
     "name": "累计放电量",
     "unit": "kWh",
     "mode": "counter"
    },
    {
     "code": "temperature",
     "name": "电池最高温度",
     "unit": "℃",
     "mode": "gauge"
    },
    {
     "code": "status",
     "name": "运行状态",
     "unit": "状态",
     "mode": "gauge"
    }
   ]
  },
  {
   "id": "CHARGER",
   "name": "充电桩",
   "readings": [
    {
     "code": "power",
     "name": "充电功率",
     "unit": "kW",
     "mode": "rate"
    },
    {
     "code": "energy_total",
     "name": "累计充电量",
     "unit": "kWh",
     "mode": "counter"
    },
    {
     "code": "temperature",
     "name": "枪头温度",
     "unit": "℃",
     "mode": "gauge"
    },
    {
     "code": "status",
     "name": "运行状态",
     "unit": "状态",
     "mode": "gauge"
    }
   ]
  },
  {
   "id": "METER",
   "name": "电表",
   "readings": [
    {
     "code": "power",
     "name": "有功功率",
     "unit": "kW",
     "mode": "rate"
    },
    {
     "code": "energy_import",
     "name": "正向有功电量",
     "unit": "kWh",
     "mode": "counter"
    },
    {
     "code": "energy_export",
     "name": "反向有功电量",
     "unit": "kWh",
     "mode": "counter"
    }
   ]
  },
  {
   "id": "WIND",
   "name": "风机",
   "readings": [
    {
     "code": "power",
     "name": "有功功率",
     "unit": "kW",
     "mode": "rate"
    },
    {
     "code": "energy_total",
     "name": "累计发电量",
     "unit": "kWh",
     "mode": "counter"
    },
    {
     "code": "wind_speed",
     "name": "风速",
     "unit": "m/s",
     "mode": "gauge"
    },
    {
     "code": "status",
     "name": "运行状态",
     "unit": "状态",
     "mode": "gauge"
    }
   ]
  },
  {
   "id": "WATER",
   "name": "水表",
   "readings": [
    {
     "code": "flow",
     "name": "瞬时流量",
     "unit": "m³/h",
     "mode": "rate"
    },
    {
     "code": "volume_total",
     "name": "累计水量",
     "unit": "m³",
     "mode": "counter"
    }
   ]
  },
  {
   "id": "GAS",
   "name": "燃气表",
   "readings": [
    {
     "code": "flow",
     "name": "瞬时流量",
     "unit": "Nm³/h",
     "mode": "rate"
    },
    {
     "code": "volume_total",
     "name": "累计气量",
     "unit": "Nm³",
     "mode": "counter"
    }
   ]
  },
  {
   "id": "HEAT",
   "name": "冷热量表",
   "readings": [
    {
     "code": "power",
     "name": "瞬时热量",
     "unit": "kW热",
     "mode": "rate"
    },
    {
     "code": "energy_total",
     "name": "累计热量",
     "unit": "kWh热",
     "mode": "counter"
    }
   ]
  }
 ],
 "templates": [
  {
   "id": "huawei-sun2000",
   "type": "PV",
   "brand": "华为",
   "model": "SUN2000 系列",
   "protocol": "Modbus TCP",
   "note": "按华为光伏逆变器接口说明整理，用前请与设备说明书核对。",
   "hidden": false,
   "points": [
    {
     "code": "power",
     "address": 32080,
     "fc": 3,
     "format": "int32",
     "order": "ABCD",
     "scale": 0.001,
     "offset": 0
    },
    {
     "code": "dc_power",
     "address": 32064,
     "fc": 3,
     "format": "int32",
     "order": "ABCD",
     "scale": 0.001,
     "offset": 0
    },
    {
     "code": "energy_today",
     "address": 32114,
     "fc": 3,
     "format": "uint32",
     "order": "ABCD",
     "scale": 0.01,
     "offset": 0
    },
    {
     "code": "energy_total",
     "address": 32106,
     "fc": 3,
     "format": "uint32",
     "order": "ABCD",
     "scale": 0.01,
     "offset": 0
    },
    {
     "code": "temperature",
     "address": 32087,
     "fc": 3,
     "format": "int16",
     "order": "ABCD",
     "scale": 0.1,
     "offset": 0
    },
    {
     "code": "status",
     "address": 32089,
     "fc": 3,
     "format": "uint16",
     "order": "ABCD",
     "scale": 1,
     "offset": 0
    }
   ]
  },
  {
   "id": "sungrow-sg",
   "type": "PV",
   "brand": "阳光电源",
   "model": "SG 组串式系列",
   "protocol": "Modbus TCP",
   "note": "按阳光电源组串式逆变器通讯协议整理，地址已减 1。用前请与设备说明书核对。",
   "hidden": false,
   "points": [
    {
     "code": "power",
     "address": 5030,
     "fc": 4,
     "format": "uint32",
     "order": "CDAB",
     "scale": 0.001,
     "offset": 0
    },
    {
     "code": "dc_power",
     "address": 5016,
     "fc": 4,
     "format": "uint32",
     "order": "CDAB",
     "scale": 0.001,
     "offset": 0
    },
    {
     "code": "energy_today",
     "address": 5002,
     "fc": 4,
     "format": "uint16",
     "order": "ABCD",
     "scale": 0.1,
     "offset": 0
    },
    {
     "code": "energy_total",
     "address": 5003,
     "fc": 4,
     "format": "uint32",
     "order": "CDAB",
     "scale": 1,
     "offset": 0
    },
    {
     "code": "temperature",
     "address": 5007,
     "fc": 4,
     "format": "int16",
     "order": "ABCD",
     "scale": 0.1,
     "offset": 0
    },
    {
     "code": "status",
     "address": 5037,
     "fc": 4,
     "format": "uint16",
     "order": "ABCD",
     "scale": 1,
     "offset": 0
    }
   ]
  },
  {
   "id": "huawei-ess",
   "type": "STORAGE",
   "brand": "华为",
   "model": "经 SUN2000 接入的储能",
   "protocol": "Modbus TCP",
   "note": "按华为光伏逆变器接口说明整理，充电为正已换成放电为正。用前请与设备说明书核对。",
   "hidden": false,
   "points": [
    {
     "code": "power",
     "address": 37001,
     "fc": 3,
     "format": "int32",
     "order": "ABCD",
     "scale": -0.001,
     "offset": 0
    },
    {
     "code": "soc",
     "address": 37004,
     "fc": 3,
     "format": "uint16",
     "order": "ABCD",
     "scale": 0.1,
     "offset": 0
    }
   ]
  },
  {
   "id": "general-pv",
   "type": "PV",
   "brand": "通用",
   "model": "光伏逆变器",
   "protocol": "Modbus TCP",
   "note": "只带读数名称和单位，寄存器地址按设备说明书填写。",
   "hidden": false,
   "points": []
  },
  {
   "id": "general-storage",
   "type": "STORAGE",
   "brand": "通用",
   "model": "储能",
   "protocol": "Modbus TCP",
   "note": "只带读数名称和单位，寄存器地址按设备说明书填写。",
   "hidden": false,
   "points": []
  },
  {
   "id": "general-charger",
   "type": "CHARGER",
   "brand": "通用",
   "model": "充电桩",
   "protocol": "Modbus TCP",
   "note": "只带读数名称和单位，寄存器地址按设备说明书填写。",
   "hidden": false,
   "points": []
  },
  {
   "id": "general-meter",
   "type": "METER",
   "brand": "通用",
   "model": "电表",
   "protocol": "Modbus TCP",
   "note": "只带读数名称和单位，寄存器地址按设备说明书填写。",
   "hidden": false,
   "points": []
  },
  {
   "id": "general-wind",
   "type": "WIND",
   "brand": "通用",
   "model": "风机",
   "protocol": "Modbus TCP",
   "note": "只带读数名称和单位，寄存器地址按设备说明书填写。",
   "hidden": false,
   "points": []
  },
  {
   "id": "general-water",
   "type": "WATER",
   "brand": "通用",
   "model": "水表",
   "protocol": "Modbus TCP",
   "note": "只带读数名称和单位，寄存器地址按设备说明书填写。",
   "hidden": false,
   "points": []
  },
  {
   "id": "general-gas",
   "type": "GAS",
   "brand": "通用",
   "model": "燃气表",
   "protocol": "Modbus TCP",
   "note": "只带读数名称和单位，寄存器地址按设备说明书填写。",
   "hidden": false,
   "points": []
  },
  {
   "id": "general-heat",
   "type": "HEAT",
   "brand": "通用",
   "model": "冷热量表",
   "protocol": "Modbus TCP",
   "note": "只带读数名称和单位，寄存器地址按设备说明书填写。",
   "hidden": false,
   "points": []
  }
 ]
}$rule$::jsonb,'随系统提供');
INSERT INTO public.calculation_rule_state(country_code,rule_key,revision,published_revision) VALUES('CN','DEVICE_TEMPLATES',1,1);

CREATE OR REPLACE FUNCTION public.publication_touch_calculation_rule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE changed text := CASE TG_OP WHEN 'DELETE' THEN OLD.rule_key ELSE NEW.rule_key END;
BEGIN
 PERFORM public.publication_touch(ARRAY[CASE WHEN changed='ACCOUNT_ACCESS' THEN 'ACCOUNT_ACCESS' WHEN changed IN ('MODELS_3D','SCENES_3D','VISUAL_3D') THEN 'MODELS_3D' WHEN changed='DEVICE_TEMPLATES' THEN 'DEVICE_TEMPLATES' ELSE 'CALCULATION_RULE' END]);
 RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION public.admin_waiting_drafts()
RETURNS TABLE(page text, waiting bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT * FROM (
 SELECT CASE rule_key WHEN 'GRID_CAPACITY' THEN 'rule-capacity' WHEN 'REGION_DATA' THEN 'region-rule' WHEN 'ACCOUNT_ACCESS' THEN 'account-access'
  WHEN 'MODELS_3D' THEN 'models-3d' WHEN 'SCENES_3D' THEN 'scenes-3d' WHEN 'VISUAL_3D' THEN 'visual-3d' WHEN 'DEVICE_TEMPLATES' THEN 'device-templates' ELSE 'rule-measures' END AS page,
  count(*) AS waiting FROM public.calculation_rule_state WHERE draft IS NOT NULL GROUP BY 1
 UNION ALL SELECT 'load',count(*) FROM public.load_policy_state WHERE draft_payload IS NOT NULL
 UNION ALL SELECT 'products',count(*) FROM public.product_catalog_state WHERE draft_record->>'status'='DRAFT'
 UNION ALL SELECT 'scenes',count(*) FROM public.product_scene_state WHERE draft_record->>'status'='DRAFT'
 UNION ALL SELECT CASE o.category_code WHEN 'PV_FORMAL_DEFAULTS' THEN 'params-pv' WHEN 'CABLE_LOSS_PROFILE' THEN 'params-cable'
   ELSE 'params-coupled' END,count(*) FROM public.simulation_preset_key k JOIN public.catalog_object o USING(object_id)
   WHERE k.draft_release_id IS NOT NULL AND k.removed_at IS NULL GROUP BY 1
 UNION ALL SELECT CASE catalog_type WHEN 'tou-plans' THEN 'tou' ELSE 'proxy-tariffs' END,count(*)
   FROM public.catalog_maintenance_draft_group GROUP BY 1
 UNION ALL SELECT CASE kind WHEN 'TEMPLATE' THEN 'proposal-templates' ELSE 'companies' END,count(*)
  FROM public.proposal_catalog_entry WHERE lifecycle='DRAFT' AND deleted_at IS NULL AND catalog_scope='PLATFORM' GROUP BY 1
 ) counted(page,waiting) WHERE waiting>0
$$;
CREATE OR REPLACE FUNCTION public.publication_status()
RETURNS TABLE(kind text, published bigint, last_published timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT o.category_code,count(*) FILTER (WHERE r.status='PUBLISHED'),max(r.published_at)
 FROM public.catalog_release r JOIN public.catalog_object o USING(object_id) WHERE r.status<>'DRAFT' GROUP BY 1
 UNION ALL SELECT 'PRODUCT',count(*),max(updated_at) FROM public.product_catalog_state WHERE current_record IS NOT NULL
 UNION ALL SELECT 'PRODUCT_SCENE',(SELECT count(*) FROM public.product_scene_state WHERE current_record IS NOT NULL)
  +(SELECT count(*) FROM public.product_scene_configuration_state WHERE current_record IS NOT NULL),NULL
 UNION ALL SELECT 'SCENE_METHOD',count(*),max(updated_at) FROM public.scene_method_state WHERE current_record IS NOT NULL
 UNION ALL SELECT 'WIND_PARAMETER',count(*),max(updated_at) FROM public.wind_parameter_state WHERE published_revision IS NOT NULL
 UNION ALL SELECT 'WEATHER_RESOURCE',count(*),max(updated_at) FROM public.weather_resource_current
 UNION ALL SELECT 'KNOWLEDGE',(SELECT count(*) FROM public.platform_knowledge_article WHERE active_version IS NOT NULL),
  (SELECT max(published_at) FROM public.platform_knowledge_version)
 UNION ALL SELECT 'CALCULATION_RULE',count(DISTINCT (country_code,rule_key)),max(published_at) FROM public.calculation_rule_release WHERE rule_key NOT IN ('ACCOUNT_ACCESS','MODELS_3D','SCENES_3D','VISUAL_3D','DEVICE_TEMPLATES')
 UNION ALL SELECT 'ACCOUNT_ACCESS',count(DISTINCT country_code),max(published_at) FROM public.calculation_rule_release WHERE rule_key='ACCOUNT_ACCESS' HAVING count(*)>0
 UNION ALL SELECT 'MODELS_3D',count(DISTINCT rule_key),max(published_at) FROM public.calculation_rule_release WHERE rule_key IN ('MODELS_3D','SCENES_3D','VISUAL_3D') HAVING count(*)>0
 UNION ALL SELECT 'DEVICE_TEMPLATES',count(DISTINCT rule_key),max(published_at) FROM public.calculation_rule_release WHERE rule_key='DEVICE_TEMPLATES' HAVING count(*)>0
 UNION ALL SELECT 'PROPOSAL_CATALOG',count(DISTINCT (country_code,kind,entry_id)),max(published_at) FROM public.proposal_catalog_release
 UNION ALL SELECT 'LOAD_POLICY',count(*),max(updated_at) FROM public.load_policy_state WHERE published_payload IS NOT NULL
 UNION ALL SELECT 'STORAGE_THRESHOLD',count(*),max(updated_at) FROM public.storage_threshold_settings
 UNION ALL SELECT 'SIMULATION_PREVIEW_DEFAULTS',count(*),max(updated_at) FROM public.simulation_preview_defaults
$$;
INSERT INTO public.schema_migration(version) VALUES('000177_device_templates');
COMMIT;
