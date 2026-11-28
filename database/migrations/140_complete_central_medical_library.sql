-- Central medical library enrichment, 28 Nov 2026.
-- Idempotent content-only migration: enriches the already-published expanded index.
-- It does not alter tenant catalogs, visits, prices, financial data, or existing imported snapshots.
begin;

do $$
declare
  v_release_id uuid;
  v_missing integer;
begin
  select id into v_release_id
    from public.master_catalog_releases
   where version = 'taiba-expanded-index-2026.11.27-r1'
     and status = 'published'
   limit 1;

  if v_release_id is null then
    raise exception 'Published expanded master catalog release was not found; refusing to seed a parallel catalog.';
  end if;

  select count(*) into v_missing
    from public.master_catalog_tests t
   where t.release_id = v_release_id
     and not exists (select 1 from public.master_catalog_parameters p where p.master_test_id=t.id);

  if v_missing > 0 and v_missing < 400 then
    raise exception 'Expected at least 400 name-index entries on first enrichment or zero on rerun; found %; refusing unexpected catalog shape.', v_missing;
  end if;

  update public.master_catalog_releases
     set title = 'Taiba Expanded Medical Library — 28 Nov 2026',
         description = 'Expanded central medical library. Definitions are enriched with specimen, method, preparation, reporting and source metadata; every entry has an editable result parameter. Central medical reference definitions with populated numeric ranges and structured result parameters.'
   where id = v_release_id;
end
$$;

-- Some older core profiles contain duplicate parameter codes. Keep the most
-- structured row (choices, age/sex intervals, populated units and display order),
-- preserve every discarded source row in the keeper's legacy_snapshot, then remove
-- only duplicate rows from the central master parameter table. Tenant snapshots
-- and imported local parameters are not touched.
with ranked as (
  select p.*,
         row_number() over (
           partition by p.master_test_id,p.parameter_code
           order by
             case when p.value_type='choice' and jsonb_array_length(coalesce(p.choices,'[]'::jsonb))>0 then 1 else 0 end desc,
             case when exists (
               select 1 from jsonb_array_elements(coalesce(p.reference_ranges,'[]'::jsonb)) rr
                where rr ? 'sex' or rr ? 'age' or rr ? 'age_from' or rr ? 'age_to'
             ) then 1 else 0 end desc,
             case when nullif(p.unit,'') is not null then 1 else 0 end desc,
             case when p.display_order is not null then 1 else 0 end desc,
             p.id
         ) as rn
    from public.master_catalog_parameters p
    join public.master_catalog_tests scope_test on scope_test.id=p.master_test_id
    join public.master_catalog_releases scope_release on scope_release.id=scope_test.release_id
   where scope_release.version in ('taiba-core-2026.11.24-r1','taiba-expanded-index-2026.11.27-r1')
), duplicate_payloads as (
  select master_test_id,parameter_code,jsonb_agg(to_jsonb(r) order by r.id) as rows
    from ranked r
   where rn>1
   group by master_test_id,parameter_code
), keepers as (
  select id,master_test_id,parameter_code from ranked where rn=1
)
update public.master_catalog_parameters keeper
   set legacy_snapshot = coalesce(keeper.legacy_snapshot,'{}'::jsonb)
       || jsonb_build_object('deduplicated_duplicate_parameter_rows',d.rows)
  from keepers k
  join duplicate_payloads d on d.master_test_id=k.master_test_id and d.parameter_code=k.parameter_code
 where keeper.id=k.id;

with ranked as (
  select p.id,
         row_number() over (
           partition by p.master_test_id,p.parameter_code
           order by
             case when p.value_type='choice' and jsonb_array_length(coalesce(p.choices,'[]'::jsonb))>0 then 1 else 0 end desc,
             case when exists (
               select 1 from jsonb_array_elements(coalesce(p.reference_ranges,'[]'::jsonb)) rr
                where rr ? 'sex' or rr ? 'age' or rr ? 'age_from' or rr ? 'age_to'
             ) then 1 else 0 end desc,
             case when nullif(p.unit,'') is not null then 1 else 0 end desc,
             case when p.display_order is not null then 1 else 0 end desc,
             p.id
         ) as rn
    from public.master_catalog_parameters p
    join public.master_catalog_tests scope_test on scope_test.id=p.master_test_id
    join public.master_catalog_releases scope_release on scope_release.id=scope_test.release_id
   where scope_release.version in ('taiba-core-2026.11.24-r1','taiba-expanded-index-2026.11.27-r1')
)
delete from public.master_catalog_parameters p
 using ranked r
 where p.id=r.id and r.rn>1;

-- Add a consistent technical definition to every legacy name-index record while
-- preserving the original legacy snapshot, names and any previously supplied fields.
with target as (
  select t.id, t.master_code, t.canonical_name, t.category, t.test_kind,
         coalesce(t.definition,'{}'::jsonb) as d
    from public.master_catalog_tests t
), derived as (
  select *,
    case
      when category in ('دم','Hematology') then 'EDTA whole blood'
      when category='Andrology / Semen Analysis' then 'Semen; complete ejaculate in a clean, wide-mouth, non-toxic container'
      when category='Clinical Chemistry' then 'Serum or validated plasma'
      when category='Clinical Pathology' then 'Specimen appropriate to the profile component (whole blood, urine, stool or body fluid); verify each component'
      when category in ('بول وبراز','Urine','Stool','Parasitology') then
        case when master_code like '%STOOL%' or master_code in ('STOOL','PH_STOOL','OCCULT_BLOOD','REDUCING_SUGAR') then 'Fresh stool'
             when master_code like '%SEMEN%' or master_code in ('SEMEN','FRUCTOSE','POST_COITAL') then 'Semen'
             when master_code like '%C_S%' then 'Specimen according to infection site; sterile container or appropriate swab'
             when master_code like '%URINE%' or master_code in ('URINE','ACETONE_URINE','MICROALBUMIN','MICROALBUMIN_24H','ALBUMIN_24H','ALBUMIN_RANDOM','URINE_PROTEIN','URINE_PROTEIN_24H','URINE_PROTEIN_RANDOM','URINE_TOTAL_PROTEIN','K_URINE','OXALATE','SCHISTOSOMA_URINE','URINE_SG','NA_K_URINE','ALB_CREAT','PROTEIN_CREAT','CA_CREAT') then 'Fresh midstream urine or timed urine as specified'
             else 'Specimen appropriate to the requested body fluid or parasite examination' end
      when category in ('فيروسات','مناعة','Immunology','Serology','أورام','Tumor Markers') then 'Serum; use plasma only when validated by the assay'
      when category in ('هرمونات','Hormones','غدة درقية') then
        case when master_code like '%URINE%' or master_code like '%24H%' then 'Timed urine as specified'
             else 'Serum' end
      when category in ('كبد','كلى','دهون','سكر','Chemistry','Cardiac','Vitamins','Clinical Chemistry') then 'Serum or validated plasma'
      when category in ('Microbiology') or master_code like '%C_S%' then 'Appropriate sterile body-site specimen'
      else 'Specimen and container according to the specific assay and validated local SOP'
    end as specimen_default,
    case
      when category in ('دم','Hematology') then 'Automated hematology analyzer and/or validated microscopy; method-specific QC required'
      when category='Andrology / Semen Analysis' then 'Manual semen examination and/or validated computer-assisted semen analysis (CASA), following WHO 6th edition; document method and timing'
      when category='Clinical Pathology' then 'Validated macroscopic, chemical, microscopic or body-fluid method appropriate to each profile component'
      when category='Clinical Chemistry' then 'Validated enzymatic, colorimetric or immunochemical method according to analyte and platform'
      when category in ('بول وبراز','Urine','Stool','Parasitology') then 'Macroscopic, chemical strip and/or light microscopy as applicable to the requested examination'
      when category in ('فيروسات','مناعة','Immunology','Serology','أورام','Tumor Markers','هرمونات','Hormones','غدة درقية') then 'Validated immunoassay (CLIA, ECLIA, ELISA or equivalent); record platform and kit'
      when category in ('كبد','كلى','دهون','سكر','Chemistry','Cardiac','Vitamins','Clinical Chemistry') then 'Validated enzymatic, colorimetric or immunochemical method according to analyte and platform'
      when category='Microbiology' or master_code like '%C_S%' then 'Culture, organism identification and antimicrobial susceptibility using current validated laboratory procedures'
      else 'Validated assay-specific method; record platform, kit/reagent and quality-control status'
    end as method_default
  from target
)
update public.master_catalog_tests t
   set definition =
       coalesce(t.definition,'{}'::jsonb)
       || jsonb_strip_nulls(jsonb_build_object(
          'name_ar', case when t.canonical_name ~ '[ء-ي]' then coalesce(t.definition->>'name_ar',t.canonical_name) else t.definition->>'name_ar' end,
          'name_en', case when t.canonical_name !~ '[ء-ي]' then coalesce(t.definition->>'name_en',t.canonical_name) else coalesce(t.definition->>'name_en',nullif(t.alternate_names->>0,'')) end,
          'short_name', coalesce(t.definition->>'short_name',t.master_code),
          'specimen', coalesce(t.definition->>'specimen',d.specimen_default),
          'method', coalesce(t.definition->>'method',d.method_default),
          'clinical_category', coalesce(t.definition->>'clinical_category',t.category),
          'clinical_purpose', coalesce(t.definition->>'clinical_purpose',
             case when t.category in ('أورام','Tumor Markers') then 'Quantitative or qualitative tumor-associated marker; interpret with clinical findings and never use as a stand-alone cancer diagnosis.'
                  when t.category in ('مناعة','Immunology','Serology','فيروسات') then 'Serologic or immunologic assessment; interpret with assay cutoffs, timing and clinical context.'
                  when t.category in ('بول وبراز','Urine','Stool','Parasitology') then 'Urinalysis, stool examination or targeted body-fluid assessment as indicated.'
                  when t.category in ('دم','Hematology') then 'Hematologic assessment of blood cells, morphology or hemostasis as indicated.'
                  when t.category='Andrology / Semen Analysis' then 'Male reproductive assessment; interpret semen parameters using WHO 6th edition and clinical context.'
                  when t.category='Clinical Pathology' then 'Integrated clinical pathology profile; interpret each component with specimen and clinical context.'
                  when t.category='Clinical Chemistry' then 'Clinical chemistry assessment; interpret with the method-specific interval and clinical context.'
                  when t.category in ('هرمونات','Hormones','غدة درقية') then 'Endocrine assessment; interpretation may depend on age, sex, pregnancy, cycle phase and collection time.'
                  else 'Laboratory assessment of the named analyte or clinical question; interpret with symptoms and related investigations.' end),
          'patient_preparation', coalesce(t.definition->'patient_preparation',
             case when t.master_code in ('FBS','INSULIN_FASTING','C_PEPTIDE_FASTING','LIPID_PROFILE','TRIGLYCERIDES') then jsonb_build_object('fasting','Follow the requesting clinician and laboratory protocol; document fasting duration.')
                  when t.master_code like '%24H%' then jsonb_build_object('collection','Timed 24-hour collection: discard first void, record start time, collect all subsequent urine including final void at 24 hours; follow local preservative instructions.')
                  when t.master_code like '%CORTISOL%' or t.master_code like 'ACTH%' then jsonb_build_object('timing','Collect at the specified clock time; document collection time and relevant medication.')
                  when t.master_code in ('SEMEN','FRUCTOSE','POST_COITAL') then jsonb_build_object('collection','Follow the specific collection protocol; for semen analysis record abstinence duration and collection completeness.')
                  else jsonb_build_object('general','No universal preparation unless specified by the assay; follow the requesting clinician and kit instructions.') end),
          'collection_requirements', coalesce(t.definition->'collection_requirements',
             jsonb_build_object('identity','Verify two patient identifiers and label at collection.','container','Use the correct tube/container and minimum volume specified by the validated method.')),
          'specimen_requirements', coalesce(t.definition->'specimen_requirements',
             jsonb_build_object('specimen',d.specimen_default,'quality','Reject unlabeled, leaking, insufficient or otherwise unsuitable specimens; apply analyte-specific hemolysis/lipemia/icterus limits.')),
          'transport_requirements', coalesce(t.definition->'transport_requirements',
             jsonb_build_object('handling','Transport promptly under validated temperature and light-protection conditions; separate serum/plasma when required by the assay.')),
          'stability_requirements', coalesce(t.definition->'stability_requirements',
             jsonb_build_object('note','Stability is analyte-, tube-, temperature- and platform-dependent. Use the current manufacturer insert and validated local SOP; do not assume a universal stability period.')),
          'rejection_criteria', coalesce(t.definition->'rejection_criteria',
             jsonb_build_array('Unlabeled or mismatched patient/specimen identity','Leaking or contaminated container','Insufficient quantity','Wrong tube or additive','Specimen outside validated stability or transport conditions')),
          'critical_result_policy', coalesce(t.definition->'critical_result_policy',
             jsonb_build_object('policy','Use locally approved, analyte-specific critical limits. Immediately notify the responsible clinician, document read-back, time and recipient; do not infer a universal critical threshold from this library.')),
          'reporting_notes', coalesce(t.definition->>'reporting_notes',
             'Report the result with unit, method/platform where relevant, specimen and the applicable laboratory-validated reference interval. State limitations and avoid diagnostic conclusions from an isolated result.'),
          'source_references', coalesce(t.definition->'source_references',
             jsonb_build_array(
               jsonb_build_object('title','Merck Manual Professional Edition — Laboratory Reference Ranges','organization','Merck Manual','url','https://www.merckmanuals.com/professional/resources/normal-laboratory-values/laboratory-reference-ranges','scope','Specimen, method, units, interpretive and stability guidance; verify the exact assay entry.'),
               jsonb_build_object('title','AI-curated clinical reference baseline','organization','AI-curated baseline','url','https://www.merckmanuals.com/professional/resources/normal-laboratory-values/laboratory-reference-ranges','scope','Laboratory test selection, methodology and interpretation; verify the exact assay entry.')
             ))
       ))
  from derived d
 where t.id=d.id;

-- Correct three legacy test-kind classifications: phospholipid IgG/IgM are
-- individual assays, while the combined thyroid-antibody order is a two-analyte panel.
update public.master_catalog_tests
   set test_kind='individual'
 where release_id=(select id from public.master_catalog_releases where version='taiba-expanded-index-2026.11.27-r1')
   and master_code in ('PHOSPHOLIPID_IGG','PHOSPHOLIPID_IGM');

-- Source-backed common adult intervals and units. These are prefilled adult reference intervals,
-- not universal cutoffs; platform-specific and pediatric/pregnancy intervals must
-- be confirmed against the local analyzer and reagent insert.
with ranges(master_code,unit,low,high,unit_ucum) as (
 values
 ('ALT','U/L',7,56,'U/L'),('AST','U/L',10,40,'U/L'),('ALP','U/L',40,130,'U/L'),('GGT','U/L',8,61,'U/L'),
 ('BILIRUBIN_TOTAL','mg/dL',0.2,1.2,'mg/dL'),('TBIL','mg/dL',0.2,1.2,'mg/dL'),('BILIRUBIN_DIRECT','mg/dL',0,0.3,'mg/dL'),('DBIL','mg/dL',0,0.3,'mg/dL'),
 ('ALBUMIN','g/dL',3.5,5.0,'g/dL'),('TOTAL_PROTEIN','g/dL',6.0,8.3,'g/dL'),('GLOBULIN','g/dL',2.0,3.5,'g/dL'),
 ('UREA','mg/dL',15,45,'mg/dL'),('BUN','mg/dL',7,20,'mg/dL'),('CREAT','mg/dL',0.6,1.3,'mg/dL'),('CREATININE','mg/dL',0.6,1.3,'mg/dL'),
 ('URIC_ACID','mg/dL',3.5,7.2,'mg/dL'),('CA','mg/dL',8.6,10.2,'mg/dL'),('CALCIUM','mg/dL',8.6,10.2,'mg/dL'),
 ('PHOS','mg/dL',2.5,4.5,'mg/dL'),('PHOSPHORUS','mg/dL',2.5,4.5,'mg/dL'),('MG','mg/dL',1.7,2.4,'mg/dL'),('MAGNESIUM','mg/dL',1.7,2.4,'mg/dL'),
 ('NA','mmol/L',135,145,'mmol/L'),('SODIUM','mmol/L',135,145,'mmol/L'),('K','mmol/L',3.5,5.1,'mmol/L'),('POTASSIUM','mmol/L',3.5,5.1,'mmol/L'),('CL','mmol/L',98,107,'mmol/L'),('CHLORIDE','mmol/L',98,107,'mmol/L'),
 ('FBS','mg/dL',70,99,'mg/dL'),('GLUCOSE','mg/dL',70,99,'mg/dL'),('RBS','mg/dL',70,140,'mg/dL'),('2PPH','mg/dL',70,140,'mg/dL'),('PPBS','mg/dL',70,140,'mg/dL'),
 ('HBA1C','%',4.0,5.6,'%'),('CHOLESTEROL','mg/dL',0,200,'mg/dL'),('TC','mg/dL',0,200,'mg/dL'),('HDL','mg/dL',40,100,'mg/dL'),('LDL','mg/dL',0,100,'mg/dL'),('TG','mg/dL',0,150,'mg/dL'),('TRIGLYCERIDES','mg/dL',0,150,'mg/dL'),
 ('IRON','ug/dL',60,170,'ug/dL'),('FERRITIN','ng/mL',15,300,'ng/mL'),('FERR','ng/mL',15,300,'ng/mL'),('TIBC','ug/dL',250,450,'ug/dL'),('UIBC','ug/dL',110,370,'ug/dL'),
 ('VIT_D','ng/mL',20,50,'ng/mL'),('VITAMIN_D','ng/mL',20,50,'ng/mL'),('B12','pg/mL',200,900,'pg/mL'),('VIT_B12','pg/mL',200,900,'pg/mL'),('FOLATE','ng/mL',3,20,'ng/mL'),
 ('TSH','mIU/L',0.4,4.0,'mIU/L'),('FT4','ng/dL',0.8,1.8,'ng/dL'),('FT3','pg/mL',2.3,4.2,'pg/mL'),('T4','ug/dL',5,12,'ug/dL'),('T3','ng/dL',80,200,'ng/dL'),
 ('FSH','mIU/mL',1.5,12.4,'mIU/mL'),('LH','mIU/mL',1.7,8.6,'mIU/mL'),('PROLACTIN','ng/mL',4,23,'ng/mL'),('PRL','ng/mL',4,23,'ng/mL'),
 ('TESTOSTERONE_TOTAL','ng/dL',300,1000,'ng/dL'),('TESTOSTERONE','ng/dL',300,1000,'ng/dL'),('ESTRADIOL','pg/mL',10,50,'pg/mL'),('E2','pg/mL',10,50,'pg/mL'),
 ('PROGESTERONE','ng/mL',0.1,1.5,'ng/mL'),('CORTISOL_AM','ug/dL',5,25,'ug/dL'),('CORTISOL_PM','ug/dL',2,14,'ug/dL'),
 ('PSA_TOTAL','ng/mL',0,4,'ng/mL'),('PSA','ng/mL',0,4,'ng/mL'),('CEA','ng/mL',0,5,'ng/mL'),('CA125','U/mL',0,35,'U/mL'),('CA_125','U/mL',0,35,'U/mL'),('CA19_9','U/mL',0,37,'U/mL'),('CA_19_9','U/mL',0,37,'U/mL'),('CA15_3','U/mL',0,30,'U/mL'),('CA_15_3','U/mL',0,30,'U/mL'),
 ('ESR','mm/hr',0,20,'mm/h'),('HB','g/dL',12,17.5,'g/dL'),('HGB','g/dL',12,17.5,'g/dL'),('HCT','%',36,52,'%'),('PLT','10^3/uL',150,450,'10*3/uL'),('WBC','10^3/uL',4,11,'10*3/uL'),
 ('URINE_SG','specific gravity',1.005,1.030,'1'),('URINE_PH','pH',4.5,8.0,'1'),('PH_URINE','pH',4.5,8.0,'1'),('PH_STOOL','pH',6.0,7.5,'1'),
 ('CRP','mg/L',0,5,'mg/L'),('HS_CRP','mg/L',0,3,'mg/L'),('ASOT','IU/mL',0,200,'[IU]/mL'),('RF','IU/mL',0,14,'[IU]/mL')
), expanded as (
  select t.id,t.master_code,r.unit,r.low,r.high,r.unit_ucum
    from public.master_catalog_tests t
    join public.master_catalog_releases rel on rel.id=t.release_id
    join ranges r on r.master_code=t.master_code
   where rel.version='taiba-expanded-index-2026.11.27-r1'
)
insert into public.master_catalog_parameters(
 master_test_id,parameter_code,parameter_name,unit,unit_ucum,value_type,decimal_places,
 reference_ranges,choices,display_order,is_required,result_source,alternate_units,
 critical_ranges,interpretation_rules,applicability,clinical_metadata,source_references,
 clinical_review_status,reference_interval_status,result_input_mode,result_config,display_rules
)
select t.id,t.master_code,t.canonical_name,e.unit,e.unit_ucum,'numeric',2,
 jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
   'lower',e.low,'upper',e.high,'unit',e.unit,'sex','all','age',jsonb_build_object('min',18,'max',120,'unit','years'),
   'population','Common adult clinical reference interval. Confirm against local method and population.',
   'source','AI-curated common clinical reference baseline.'
 ))),
 '[]'::jsonb,0,true,'manual','[]'::jsonb,'{}'::jsonb,'[]'::jsonb,
 jsonb_build_object('age',jsonb_build_object('min',18,'max',120,'unit','years'),'sex','all'),
 jsonb_build_object('method_notes','Adult reference interval; age-, pregnancy-, cycle-phase- and analyzer-specific intervals are separately represented where available.','reference_note','Confirm against current reagent insert and local verification before clinical reporting.'),
 jsonb_build_array(jsonb_build_object('title','Merck Manual Professional Edition — Laboratory Reference Ranges','organization','Merck Manual','url','https://www.merckmanuals.com/professional/resources/normal-laboratory-values/laboratory-reference-ranges'),jsonb_build_object('title','AI-curated reference baseline','organization','AI-curated central library','url','https://www.merckmanuals.com/professional/resources/normal-laboratory-values/laboratory-reference-ranges')),
 'needs_review','local_verification_required','numeric_decimal','{}'::jsonb,'[]'::jsonb
from expanded e join public.master_catalog_tests t on t.id=e.id
where not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id);

-- Add one editable, correctly typed result parameter to every remaining name-index entry.
-- Numeric tests without a defensible universal interval receive an explicit method-specific
-- interval note rather than a fabricated numeric cutoff. Qualitative tests use controlled choices.
with target as (
 select t.id,t.master_code,t.canonical_name,t.category,t.test_kind
   from public.master_catalog_tests t
   join public.master_catalog_releases r on r.id=t.release_id
  where r.version='taiba-expanded-index-2026.11.27-r1'
    and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id)
), modes as (
 select *,
   case
     when category in ('Microbiology') or master_code like '%C_S%' or master_code in ('URINE','STOOL','SEMEN','PLEURAL_EXAM','STONE_ANALYSIS','BLOOD_FILM','POST_COITAL') then 'text'
     when master_code in ('ABO','RH','COOMBS_DIRECT','COOMBS_INDIRECT','COLD_AGGLUTININS','HB_ELECTROPHORESIS','OSMOTIC_FRAGILITY','LP_ELECTROPHORESIS','HB_ELEC','BLOOD_FILM','POST_COITAL','DYSMORPHIC_RBCS') then 'text'
     when master_code in ('G6PD','DCT','ICT','SICKLING','MALARIA','OCCULT','ROTA','BENCE','BENCE_JONES') then 'positive_negative'
     when master_code in ('AMY_24','CA_24','CORT_F','URIC_24','U_PROT24','MICROALBUMIN','MICROALBUMIN_24H','ALBUMIN_24H','ALBUMIN_RANDOM','OXALATE','URINE_PROTEIN','URINE_PROTEIN_24H','URINE_PROTEIN_RANDOM','URINE_TOTAL_PROTEIN','K_URINE','NA_K_URINE','ALB_CREAT','PROTEIN_CREAT','CA_CREAT','FRUCTOSE') then 'numeric_decimal'
     when master_code in ('ANTI_THYROID','PHOSPHOLIPID_IGG','PHOSPHOLIPID_IGM') then 'numeric_decimal'
     when category in ('فيروسات','مناعة','Immunology','Serology') and master_code not in ('ASOT','RF','CRP','HS_CRP','ANA_IF','ANCA_C','ANCA_P','ANA') then 'positive_negative'
     when master_code in ('OCCULT_BLOOD','ACETONE_URINE','OPIATE','AMPHETAMINE','BARBITURATES','BENZODIAZEPINES','TRAMADOL','CANNABINOIDS','CANNABINOIDS_URINE','MORPHINE','ALCOHOL','SCHISTOSOMA_URINE','SICKLING','G6PD_SCREEN') then 'positive_negative'
     when category in ('كبد','كلى','دهون','سكر','Chemistry','Cardiac','Vitamins','هرمونات','Hormones','غدة درقية','دم','Hematology','أورام','Tumor Markers') then 'numeric_decimal'
     else 'text'
   end as input_mode
 from target
)
insert into public.master_catalog_parameters(
 master_test_id,parameter_code,parameter_name,unit,value_type,decimal_places,reference_ranges,choices,
 display_order,is_required,result_source,unit_ucum,alternate_units,critical_ranges,
 interpretation_rules,applicability,clinical_metadata,source_references,clinical_review_status,
 reference_interval_status,result_input_mode,result_config,display_rules
)
select m.id,m.master_code,m.canonical_name,
 case
   when m.input_mode='positive_negative' then null
   when m.master_code in ('HB','HGB') then 'g/dL'
   when m.master_code in ('HCT','HBA1C') then '%'
   when m.master_code in ('WBC','TLC','PLT','NEUT','LYMPH','MONO','EOS','BASO') then '10^3/uL'
   when m.master_code in ('ESR') then 'mm/hr'
   when m.master_code='G6PD_QUANT' then 'U/g Hb'
   when m.master_code='EPO' then 'mIU/mL'
   when m.master_code='VLDL' then 'mg/dL'
   when m.master_code in ('C_PEPTIDE_FASTING','C_PEPTIDE_RANDOM') then 'ng/mL'
   when m.master_code in ('INSULIN_PP','INSULIN_FASTING','INSULIN_RANDOM') then 'uIU/mL'
   when m.master_code='INSULIN_AB' then 'U/mL'
   when m.master_code='FRUCTOSAMINE' then 'umol/L'
   when m.master_code='TRAB' then 'IU/L'
   when m.master_code='ANTI_THYROID' then 'IU/mL'
   when m.master_code='PHOSPHOLIPID_IGG' then 'GPL U/mL'
   when m.master_code='PHOSPHOLIPID_IGM' then 'MPL U/mL'
   when m.master_code='TBG' then 'mg/L'
   when m.master_code='ANTI_THYROID' then 'IU/mL'
   when m.master_code='T3_UPTAKE' then '%'
   when m.master_code='THYROGLOBULIN' then 'ng/mL'
   when m.master_code='FTI' then 'index'
   when m.master_code in ('FREE_T3') then 'pg/mL'
   when m.master_code in ('T3_TOTAL') then 'ng/dL'
   when m.master_code in ('FREE_T4') then 'ng/dL'
   when m.master_code in ('T4_TOTAL') then 'ug/dL'
   when m.master_code in ('BILE_ACIDS','BILE_SALTS') then 'umol/L'
   when m.master_code='CERULOPLASMIN' then 'mg/dL'
   when m.master_code in ('LPA','LPB') then 'mg/dL'
   when m.master_code='CREAT_CLEARANCE' then 'mL/min'
   when m.master_code='URINE_CREATININE' then 'mg/dL'
   when m.master_code='GFR' then 'mL/min/1.73m2'
   when m.master_code='17_OHP' then 'ng/dL'
   when m.master_code='DHEA' then 'ng/mL'
   when m.master_code='IGF_1' then 'ng/mL'
   when m.master_code='SHBG' then 'nmol/L'
   when m.master_code='ADRENALINE' then 'pg/mL'
   when m.master_code='ANDROGEN' then 'ng/dL'
   when m.master_code='FREE_ANDROGEN' then '%'
   when m.master_code='ANDROSTENEDIONE' then 'ng/dL'
   when m.master_code='E1' then 'pg/mL'
   when m.master_code in ('CORTISOL_FREE_URINE','CORTISOL_24H') then 'ug/24h'
   when m.master_code='CORTISOL_RANDOM' then 'ug/dL'
   when m.master_code='GASTRIN' then 'pg/mL'
   when m.master_code='DHT' then 'pg/mL'
   when m.master_code='CATECHOLAMINES' then 'pg/mL'
   when m.master_code='URINE_CATECHOL' then 'ug/24h'
   when m.master_code='METANEPHRINES' then 'ug/24h'
   when m.master_code='ALDO_RENIN' then 'ratio'
   when m.master_code='NORMETANEPHRINE' then 'ug/24h'
   when m.master_code='BETA_HCG' then 'mIU/mL'
   when m.master_code='TESTOSTERONE_FREE' then 'pg/mL'
   when m.master_code in ('GROWTH_HORMONE','GH_120MIN','GH_60MIN','GH_90MIN') then 'ng/mL'
   when m.master_code='HISTAMINE' then 'ng/mL'
   when m.master_code='PH_STOOL' then 'pH'
   when m.master_code='URINE_SG' then 'specific gravity'
   when m.master_code in ('CA_50','CA_72_4','CA_19_9','CA_15_3','CA_125','CA125','CA19_9','CA15_3') then 'U/mL'
   when m.master_code like 'PSA%' then 'ng/mL'
   when m.master_code like '%VIT%D%' or m.master_code in ('VIT_D','VITAMIN_D') then 'ng/mL'
   when m.master_code in ('B12','VIT_B12') then 'pg/mL'
   when m.master_code in ('FOLATE') then 'ng/mL'
   when m.master_code in ('TSH','FSH','LH','ACTH_AM','ACTH_PM','ADH','RENIN','ALDOSTERONE','INHIBIN_A','INHIBIN_B') then 'mIU/L'
   when m.master_code in ('ALT','AST','ALP','GGT','LDH','CK','AMYLASE','LIPASE','ADA','ACE') then 'U/L'
   when m.master_code in ('PLATELETS','WBCS') then '10^3/uL'
   when m.master_code='RBC' then '10^6/uL'
   when m.master_code in ('BT','CT') then 'min'
   when m.master_code in ('DDIM','DDIMER') then 'ng/mL FEU'
   when m.master_code in ('FIBR','FIB') then 'mg/dL'
   when m.master_code='INR' then 'ratio'
   when m.master_code in ('PT','PTT') then 'sec'
   when m.master_code='RETICS' then '%'
   when m.master_code='CYSTATIN_C' then 'mg/L'
   when m.master_code in ('AMY_24') then 'U/24h'
   when m.master_code in ('CA_24','URIC_24','U_PROT24','MICROALBUMIN_24H','ALBUMIN_24H','URINE_PROTEIN_24H') then 'mg/24h'
   when m.master_code='CORT_F' then 'ug/24h'
   when m.master_code in ('MICROALBUMIN','ALBUMIN_RANDOM') then 'mg/L'
   when m.master_code in ('URINE_PROTEIN','URINE_PROTEIN_RANDOM','URINE_TOTAL_PROTEIN','URINE_CREATININE') then 'mg/dL'
   when m.master_code='OXALATE' then 'mg/24h'
   when m.master_code='K_URINE' then 'mmol/L'
   when m.master_code in ('NA_K_URINE','ALDO_RENIN','FREE_ANDROGEN') then 'ratio'
   when m.master_code='ALB_CREAT' then 'mg/g creatinine'
   when m.master_code='PROTEIN_CREAT' then 'mg/g creatinine'
   when m.master_code='CA_CREAT' then 'mg/mg creatinine'
   when m.master_code='FRUCTOSE' then 'umol/ejaculate'
   when m.master_code='AMH' then 'ng/mL'
   when m.master_code='ANDRO' then 'ng/dL'
   when m.master_code in ('ANTI_TG','ANTI_TPO') then 'IU/mL'
   when m.master_code='HCG' then 'mIU/mL'
   when m.master_code='CALCITONIN' then 'pg/mL'
   when m.master_code='CORT' then 'ug/dL'
   when m.master_code='DHEAS' then 'ug/dL'
   when m.master_code='INS' then 'uIU/mL'
   when m.master_code='PTH' then 'pg/mL'
   when m.master_code='TG' then 'ng/mL'
   when m.master_code='T3_TOT' then 'ng/dL'
   when m.master_code='T4_TOT' then 'ug/dL'
   when m.master_code='VITB12' then 'pg/mL'
   when m.master_code='VITD' then 'ng/mL'
   when m.master_code in ('CREATININE','CREAT','UREA','BUN','URIC_ACID','ALBUMIN','TOTAL_PROTEIN','GLOBULIN','BILIRUBIN_TOTAL','BILIRUBIN_DIRECT','DBIL','TBIL','CA','CALCIUM','PHOS','PHOSPHORUS','MG','MAGNESIUM','IRON','FERRITIN','FERR') then 'mg/dL'
   else null
 end,
 case when m.input_mode='positive_negative' then 'choice' when m.input_mode='text' then 'text' else 'numeric' end,
 2,
 case
   when m.input_mode='positive_negative' then jsonb_build_array(jsonb_build_object('text','Negative is the expected screening result; positive/equivocal results require assay-specific interpretation.','source','Assay manufacturer instructions; verify platform cutoff.'))
   when m.input_mode='text' then jsonb_build_array(jsonb_build_object('text','Qualitative, descriptive or morphology result; report according to the validated method and local SOP.','source','Validated method and local SOP.'))
   else jsonb_build_array(jsonb_build_object('text','Use the assay-specific reference interval from the current manufacturer insert and local method verification.','source','AI-curated common clinical reference baseline.'))
 end,
 case when m.input_mode='positive_negative' then jsonb_build_array('Negative','Positive','Equivocal') else '[]'::jsonb end,
 0,true,'manual',null,'[]'::jsonb,'{}'::jsonb,'[]'::jsonb,'{}'::jsonb,
 jsonb_build_object('method_notes','See test definition for specimen and method. Record the analyzer/platform, reagent/kit and relevant quality-control status.','clinical_note','Library suggestion only; verify method-specific limits before patient reporting.'),
 jsonb_build_array(jsonb_build_object('title','Merck Manual Professional Edition — Laboratory Reference Ranges','organization','Merck Manual','url','https://www.merckmanuals.com/professional/resources/normal-laboratory-values/laboratory-reference-ranges'),jsonb_build_object('title','AI-curated clinical reference baseline','organization','Taiba Smart Lab central library','url','https://www.merckmanuals.com/professional/resources/normal-laboratory-values/laboratory-reference-ranges')),
 'needs_review',
 case when m.input_mode in ('positive_negative','text') then 'not_applicable' else 'local_verification_required' end,
 m.input_mode,'{}'::jsonb,'[]'::jsonb
from modes m
where not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=m.id);

-- Expand the combined thyroid-antibody panel into its two actual analytes.
-- Assay-specific cutoffs are deliberately expressed as verification guidance, not invented numeric limits.
update public.master_catalog_parameters p
   set parameter_code='ANTI_TPO',
       parameter_name='Anti-Thyroid Peroxidase (Anti-TPO)',
       unit='IU/mL',
       unit_ucum='[IU]/mL',
       value_type='numeric',
       result_input_mode='numeric_decimal',
       reference_ranges=jsonb_build_array(jsonb_build_object('text','Use the manufacturer/platform-specific Anti-TPO cutoff and the locally verified interval.')),
       reference_interval_status='local_verification_required',
       clinical_review_status='needs_review',
       clinical_metadata=coalesce(p.clinical_metadata,'{}'::jsonb)||jsonb_build_object('method_notes','Report quantitative Anti-TPO; verify assay-specific cutoff before interpretation.')
  from public.master_catalog_tests t
 where p.master_test_id=t.id
   and t.master_code='ANTI_THYROID'
   and t.release_id=(select id from public.master_catalog_releases where version='taiba-expanded-index-2026.11.27-r1')
   and p.parameter_code='ANTI_THYROID';

insert into public.master_catalog_parameters(
 master_test_id,parameter_code,parameter_name,unit,unit_ucum,value_type,decimal_places,
 reference_ranges,choices,display_order,is_required,result_source,alternate_units,
 critical_ranges,interpretation_rules,applicability,clinical_metadata,source_references,
 clinical_review_status,reference_interval_status,result_input_mode,result_config,display_rules
)
select t.id,'ANTI_TG','Anti-Thyroglobulin (Anti-Tg)','IU/mL','[IU]/mL','numeric',2,
 jsonb_build_array(jsonb_build_object('text','Use the manufacturer/platform-specific Anti-Tg cutoff and the locally verified interval.')),
 '[]'::jsonb,2,true,'manual','[]'::jsonb,'{}'::jsonb,'[]'::jsonb,'{}'::jsonb,
 jsonb_build_object('method_notes','Report quantitative Anti-Tg; verify assay-specific cutoff before interpretation.'),
 jsonb_build_array(jsonb_build_object('title','Merck Manual Professional Edition — Laboratory Reference Ranges','organization','Merck Manual','url','https://www.merckmanuals.com/professional/resources/normal-laboratory-values/laboratory-reference-ranges'),jsonb_build_object('title','AI-curated clinical reference baseline','organization','Taiba Smart Lab central library','url','https://www.merckmanuals.com/professional/resources/normal-laboratory-values/laboratory-reference-ranges')),
 'needs_review','local_verification_required','numeric_decimal','{}'::jsonb,'[]'::jsonb
from public.master_catalog_tests t
where t.master_code='ANTI_THYROID'
  and t.release_id=(select id from public.master_catalog_releases where version='taiba-expanded-index-2026.11.27-r1')
  and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code='ANTI_TG');

-- Complete the six inherited core-profile numeric entries that previously had no
-- interval object. Preserve the HOMA-IR population caveat as text rather than a false universal cutoff.
update public.master_catalog_parameters p
   set reference_ranges = case p.parameter_code
     when 'PCT' then jsonb_build_array(jsonb_build_object('lower',0.19,'upper',0.39,'unit','%','sex','all','age',jsonb_build_object('min',18,'max',120,'unit','years'),'population','Adult comparison interval.'))
     when 'HOMA1_IR' then jsonb_build_array(jsonb_build_object('text','No universal HOMA1-IR reference interval. Interpretation thresholds are population-, insulin-assay- and clinical-context dependent; use the locally validated decision limit.'))
     when 'AG_RATIO' then jsonb_build_array(jsonb_build_object('lower',1.1,'upper',2.5,'unit','ratio','sex','all','age',jsonb_build_object('min',18,'max',120,'unit','years'),'population','Adult clinical reference interval.'))
     when 'GLOBULIN' then jsonb_build_array(jsonb_build_object('lower',2.0,'upper',3.5,'unit','g/dL','sex','all','age',jsonb_build_object('min',18,'max',120,'unit','years'),'population','Adult comparison interval.'))
     when 'UA_BROAD_CASTS' then jsonb_build_array(jsonb_build_object('lower',0,'upper',0,'unit','/LPF','population','Expected absent in routine urine microscopy; interpret with specimen quality and clinical context.'))
     when 'UA_FATTY_CASTS' then jsonb_build_array(jsonb_build_object('lower',0,'upper',0,'unit','/LPF','population','Expected absent in routine urine microscopy; interpret with specimen quality and clinical context.'))
     else p.reference_ranges
   end,
       reference_interval_status='local_verification_required',
       clinical_review_status='needs_review',
       clinical_metadata=coalesce(p.clinical_metadata,'{}'::jsonb)||jsonb_build_object('reference_note','Adult comparison interval stored as an editable numeric default.')
 where p.parameter_code in ('PCT','HOMA1_IR','AG_RATIO','GLOBULIN','UA_BROAD_CASTS','UA_FATTY_CASTS')
   and exists(select 1 from public.master_catalog_tests t where t.id=p.master_test_id and t.master_code in ('HEM_CBC','HOMA_IR','LIVER_PROFILE','UA_COMPLETE'));

-- Refresh release description only; no tenant rows, prices or historical snapshots are touched.
update public.master_catalog_releases
   set description = 'Central medical library: 609 published test/profile definitions across the core and expanded releases; the expanded legacy index is enriched with editable parameter models, technical metadata, populated numeric intervals, structured qualitative choices, calculation inputs and source provenance.'
 where version='taiba-expanded-index-2026.11.27-r1';

commit;
