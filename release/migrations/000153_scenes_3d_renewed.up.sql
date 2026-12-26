BEGIN;
-- The teaching scenes were drawn anew from the models of the library: household, off-grid and large storage sites are new,
-- and scenes that showed the same site twice became one. Names and hidden scenes that the admin chose stay.
CREATE FUNCTION pg_temp.renew_scenes(content jsonb) RETURNS jsonb LANGUAGE sql AS $$
 WITH scene(place,id,shipped,name) AS (VALUES
 (1,'typical-house','','户用屋顶光伏'),
 (2,'typical-house-storage','','户用光储'),
 (3,'commercial-lv','工商业光伏并网','工商业屋顶光伏'),
 (4,'storage-ci-cabinet','工商业储能接入','工商业储能'),
 (5,'charge-depot','工商业充电场站','光储充电站'),
 (6,'pv-assets','光伏资产导览','集中式光伏电站'),
 (7,'storage-flow','储能层级与系统','集中式储能电站'),
 (8,'wind-farm','风电场集电与升压送出','风电场'),
 (9,'microgrid-grid-pv-storage-ev','并网微电网 · 光储充','光储充微电网'),
 (10,'microgrid-grid-wind-pv-storage','并网微电网 · 风光储','风光储微电网'),
 (11,'typical-island','','离网微电网（海岛）'),
 (12,'microgrid-grid-wind-pv-storage-ev','并网微电网 · 风光储充','智能微电网'),
 (13,'ci-cabinet-interior','','一体储能柜内部'),
 (14,'ev-vehicle-dc','','直流充电与车辆接口'),
 (15,'wind-exterior','','风机结构'),
 (16,'pv-grid-guide','','中国光伏并网接入导读')),
 chosen AS (SELECT item->>'id' AS id,item->>'name' AS name,(item->>'hidden')::boolean AS hidden FROM jsonb_array_elements(content->'scenes') item)
 SELECT jsonb_build_object('scenes',jsonb_agg(jsonb_build_object('id',s.id,
  'name',CASE WHEN c.name IS NULL OR c.name=s.shipped THEN s.name ELSE c.name END,'hidden',COALESCE(c.hidden,false)) ORDER BY s.place))
 FROM scene s LEFT JOIN chosen c USING(id)
$$;
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
SELECT s.country_code,s.rule_key,(SELECT max(x.published_revision)+1 FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key),
 pg_temp.renew_scenes(r.content),'换成新画的场景'
FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
WHERE s.rule_key='SCENES_3D';
UPDATE public.calculation_rule_state s SET revision=s.revision+1,updated_at=now(),
 draft=CASE WHEN s.draft IS NULL THEN NULL ELSE pg_temp.renew_scenes(s.draft) END,
 published_revision=(SELECT max(x.published_revision) FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key)
WHERE s.rule_key='SCENES_3D';
INSERT INTO public.schema_migration(version) VALUES('000153_scenes_3d_renewed');
COMMIT;
