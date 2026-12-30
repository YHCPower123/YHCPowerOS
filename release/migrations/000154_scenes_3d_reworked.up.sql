BEGIN;
-- The last four old scenes were drawn anew from the models of the library, and three of them got plainer names.
-- A name that the admin chose stays.
CREATE FUNCTION pg_temp.rename_scenes(content jsonb) RETURNS jsonb LANGUAGE sql AS $$
 WITH renamed(id,shipped,name) AS (VALUES
 ('ci-cabinet-interior','一体储能柜内部','储能柜内部'),
 ('ev-vehicle-dc','直流充电与车辆接口','充电桩和汽车'),
 ('pv-grid-guide','中国光伏并网接入导读','光伏怎么并网'))
 SELECT jsonb_build_object('scenes',jsonb_agg(CASE WHEN r.id IS NULL THEN item ELSE jsonb_set(item,'{name}',to_jsonb(r.name)) END ORDER BY place))
 FROM jsonb_array_elements(content->'scenes') WITH ORDINALITY scene(item,place)
 LEFT JOIN renamed r ON r.id=item->>'id' AND r.shipped=item->>'name'
$$;
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
SELECT s.country_code,s.rule_key,(SELECT max(x.published_revision)+1 FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key),
 pg_temp.rename_scenes(r.content),'最后四个旧场景也换成新画的'
FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
WHERE s.rule_key='SCENES_3D';
UPDATE public.calculation_rule_state s SET revision=s.revision+1,updated_at=now(),
 draft=CASE WHEN s.draft IS NULL THEN NULL ELSE pg_temp.rename_scenes(s.draft) END,
 published_revision=(SELECT max(x.published_revision) FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key)
WHERE s.rule_key='SCENES_3D';
INSERT INTO public.schema_migration(version) VALUES('000154_scenes_3d_reworked');
COMMIT;
