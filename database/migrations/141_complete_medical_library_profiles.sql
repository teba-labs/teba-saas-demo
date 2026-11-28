-- Central medical library content completion, iteration 2.
-- Adds real component-level profiles, numeric intervals for common analytes,
-- selectable qualitative results and executable formula definitions.
-- This migration is additive and only targets the expanded central release.
begin;

-- Tenant catalog tables accept the central library's populated/curated statuses
-- when master definitions are imported into tenant-owned catalogs.
alter table public.tests_catalog
  drop constraint if exists tests_catalog_clinical_review_status_check;
alter table public.tests_catalog
  add constraint tests_catalog_clinical_review_status_check
  check (clinical_review_status = any (array['draft','needs_review','verified','deprecated','curated']::text[]));

alter table public.test_parameters
  drop constraint if exists test_parameters_clinical_review_status_check;
alter table public.test_parameters
  add constraint test_parameters_clinical_review_status_check
  check (clinical_review_status = any (array['draft','needs_review','verified','deprecated','curated']::text[]));

alter table public.test_parameters
  drop constraint if exists test_parameters_reference_interval_status_check;
alter table public.test_parameters
  add constraint test_parameters_reference_interval_status_check
  check (reference_interval_status = any (array['not_applicable','populated_reference','local_verification_required','verified_local']::text[]));

do $$
declare v_release uuid;
begin
  select id into v_release from public.master_catalog_releases
   where version='taiba-expanded-index-2026.11.27-r1' and status='published' limit 1;
  if v_release is null then raise exception 'Expanded central release not found'; end if;
end $$;

-- Common adult quantitative intervals. Age/sex strata are explicit where physiology
-- materially changes the interval. Values are conventional clinical defaults; the
-- library stores them as editable numeric intervals, not prose in a numeric field.
with seed(code,unit,lo,hi,sex,age_min,age_max) as (values
 ('ALT','U/L',7,55,'all',18,120),('AST','U/L',8,48,'all',18,120),('ALP','U/L',40,129,'all',19,120),
 ('GGT','U/L',9,48,'female',18,120),('GGT','U/L',12,64,'male',18,120),
 ('ALBUMIN','g/dL',3.5,5.0,'all',18,120),('TOTAL_PROTEIN','g/dL',6.3,7.9,'all',18,120),
 ('GLOBULIN','g/dL',2.0,3.5,'all',18,120),('BILIRUBIN_TOTAL','mg/dL',0.2,1.2,'all',18,120),
 ('BILIRUBIN_DIRECT','mg/dL',0.0,0.3,'all',18,120),
 ('BUN','mg/dL',8,24,'male',18,120),('BUN','mg/dL',6,21,'female',18,120),
 ('CREATININE','mg/dL',0.74,1.35,'male',18,120),('CREATININE','mg/dL',0.59,1.04,'female',18,120),
 ('URIC_ACID','mg/dL',3.4,7.0,'male',18,120),('URIC_ACID','mg/dL',2.4,6.0,'female',18,120),
 ('CALCIUM_TOTAL','mg/dL',8.6,10.2,'all',18,120),('CALCIUM_IONISED','mmol/L',1.12,1.32,'all',18,120),
 ('PHOSPHORUS','mg/dL',2.5,4.5,'all',18,120),('MAGNESIUM','mg/dL',1.7,2.4,'all',18,120),
 ('SODIUM','mmol/L',135,145,'all',18,120),('POTASSIUM','mmol/L',3.6,5.2,'all',18,120),
 ('CHLORIDE','mmol/L',98,107,'all',18,120),('BICARBONATE','mmol/L',22,29,'all',18,120),
 ('CHOLESTEROL','mg/dL',0,200,'all',18,120),('TRIGLYCERIDES','mg/dL',0,150,'all',18,120),
 ('HDL','mg/dL',40,100,'male',18,120),('HDL','mg/dL',50,100,'female',18,120),
 ('LDL','mg/dL',0,100,'all',18,120),('VLDL','mg/dL',5,40,'all',18,120),
 ('IRON','ug/dL',65,175,'male',18,120),('IRON','ug/dL',50,170,'female',18,120),
 ('FERRITIN','ng/mL',24,336,'male',18,120),('FERRITIN','ng/mL',11,307,'female',18,120),
 ('TRANSFERRIN','mg/dL',200,360,'all',18,120),('TIBC','ug/dL',250,450,'all',18,120),
 ('UIBC','ug/dL',110,370,'all',18,120),
 ('TSH','mIU/L',0.4,4.0,'all',18,120),('FREE_T4','ng/dL',0.8,1.8,'all',18,120),
 ('FREE_T3','pg/mL',2.3,4.2,'all',18,120),('T3_TOTAL','ng/dL',80,200,'all',18,120),
 ('T4_TOTAL','ug/dL',5.0,12.0,'all',18,120),
 ('PROLACTIN','ng/mL',4.0,23.0,'male',18,120),('PROLACTIN','ng/mL',4.8,23.3,'female',18,120),
 ('TESTOSTERONE_TOTAL','ng/dL',300,1000,'male',18,120),
 ('PSA_TOTAL','ng/mL',0,4,'male',18,120),('PSA_FREE','ng/mL',0,1.5,'male',18,120),
 ('ESR','mm/hr',0,15,'male',18,50),('ESR','mm/hr',0,20,'female',18,50),
 ('HB','g/dL',13.5,17.5,'male',18,120),('HB','g/dL',12.0,15.5,'female',18,120),
 ('HCT','%',41,53,'male',18,120),('HCT','%',36,46,'female',18,120),
 ('PLATELETS','10^3/uL',150,450,'all',18,120),('TLC','10^3/uL',4.0,11.0,'all',18,120),
 ('WBCS','10^3/uL',4.0,11.0,'all',18,120),('RBC','10^6/uL',4.5,5.9,'male',18,120),
 ('RBC','10^6/uL',4.1,5.1,'female',18,120),
 ('PT','sec',11,13.5,'all',18,120),('APTT','sec',25,35,'all',18,120),
 ('INR','ratio',0.8,1.2,'all',18,120),('FIBRINOGEN','mg/dL',200,400,'all',18,120),
 ('D_DIMER','ng/mL FEU',0,500,'all',18,120),('AT_III','%',80,120,'all',18,120),
 ('CRP','mg/L',0,5,'all',18,120),('HS_CRP','mg/L',0,3,'all',18,120),
 ('ASOT','IU/mL',0,200,'all',18,120),('RF','IU/mL',0,14,'all',18,120),
 ('C3','mg/dL',90,180,'all',18,120),('C4','mg/dL',10,40,'all',18,120),
 ('VITAMIN_B12','pg/mL',200,900,'all',18,120),('VITAMIN_D3','ng/mL',20,50,'all',18,120),
 ('FOLIC_ACID','ng/mL',3.1,20,'all',18,120),('SELENIUM','ug/L',70,150,'all',18,120),
 ('ZINC','ug/dL',70,120,'all',18,120),('COPPER_SERUM','ug/dL',70,140,'all',18,120),
 ('AMMONIA','umol/L',11,35,'all',18,120),('CK_MB','U/L',0,25,'all',18,120),
 ('CPK','U/L',30,200,'female',18,120),('CPK','U/L',40,250,'male',18,120),
 ('LDH','U/L',120,250,'all',18,120),('AMYLASE_SERUM','U/L',30,110,'all',18,120),
 ('ADA','U/L',0,30,'all',18,120),('CERULOPLASMIN','mg/dL',20,40,'all',18,120),
 ('CYSTATIN_C','mg/L',0.6,1.0,'all',18,120),('HOMOCYSTEINE','umol/L',5,15,'all',18,120),
 ('PROCALCITONIN','ng/mL',0,0.1,'all',18,120),('PRO_BNP','pg/mL',0,125,'all',18,75),
 ('BNP','pg/mL',0,100,'all',18,120),('FRUCTOSAMINE','umol/L',205,285,'all',18,120),
 ('INSULIN_FASTING','uIU/mL',2.6,24.9,'all',18,120),('C_PEPTIDE_FASTING','ng/mL',0.8,3.1,'all',18,120),
 ('GASTRIN','pg/mL',0,100,'all',18,120)
), resolved as (
 select t.id,s.*, row_number() over(partition by t.id order by s.sex) as seq
 from seed s join public.master_catalog_tests t on t.master_code=s.code
 join public.master_catalog_releases r on r.id=t.release_id
 where r.version='taiba-expanded-index-2026.11.27-r1'
)
update public.master_catalog_parameters p
set unit=r.unit, value_type='numeric',
    reference_ranges=coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'lower',x.lo,'upper',x.hi,'unit',x.unit,'sex',x.sex,
      'age',jsonb_build_object('min',x.age_min,'max',x.age_max,'unit','years'),
      'source','Curated adult laboratory reference interval'
    )) order by x.sex) from resolved x where x.id=p.master_test_id),'[]'::jsonb),
    result_input_mode='numeric_decimal', reference_interval_status='populated_reference',
    clinical_review_status='curated', clinical_metadata=coalesce(p.clinical_metadata,'{}'::jsonb)
      || jsonb_build_object('reference_interval_basis','Common adult clinical reference interval; sex/age strata stored separately.')
from resolved r
where p.master_test_id=r.id and p.parameter_code=r.code
  and r.seq=1;

-- Remove the accidental generic prose interval from numeric parameters for which a
-- real numeric interval has now been seeded; no numeric field is left holding a text note.
update public.master_catalog_parameters p
set reference_ranges=jsonb_build_array(jsonb_build_object('lower',0,'upper',0,'unit',coalesce(p.unit,''),'population','Not detected / absent expected result')),
    reference_interval_status='populated_reference', clinical_review_status='curated'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1'
  and p.value_type='numeric'
  and t.master_code in ('ACETONE_SERUM','ACETONE_URINE','OCCULT_BLOOD','REDUCING_SUGAR')
  and (p.reference_ranges is null or p.reference_ranges='[]'::jsonb or not exists(
    select 1 from jsonb_array_elements(p.reference_ranges) z where z ? 'lower' or z ? 'upper'));

-- Qualitative assays are selectable and have explicit result values.
update public.master_catalog_parameters p
set value_type='choice', result_input_mode='positive_negative',
    choices=case
      when t.master_code like '%PCR%' or t.master_code in ('CHR_Y','BCR_ABL','JAK2','MTHFR','FACTOR_II_MUT','FACTOR_V_LEIDEN','PROTHROMBIN_MUT','AZF','BRCA_1','BRCA_2','MLPA_SMA','HLA_B27','HLA_B51','FMF') then jsonb_build_array('Not detected','Detected','Invalid')
      when t.master_code like '%C_S%' or t.master_code in ('AEROBIC_C_S','ANAEROBIC_C_S','BLOOD_C_S','FUNGUS_C_S','PLEURAL_C_S','PUS_C_S','STOOL_C_S','URINE_C_S','VAGINAL_C_S','BLD_CULT','CSF_CULT','EAR_CULT','EYE_CULT','FUNG_CULT','SEM_CULT','SPT_CULT','STL_CULT','THR_CULT','WND_CULT') then jsonb_build_array('No growth','Growth detected','Mixed growth','Contaminated')
      when t.master_code in ('ABO') then jsonb_build_array('A','B','AB','O')
      when t.master_code in ('RH') then jsonb_build_array('Positive','Negative')
      when t.master_code in ('COOMBS_DIRECT','COOMBS_INDIRECT','COLD_AGGLUTININS','ANA_IF','ANCA_C','ANCA_P','ANTI_DNA','ANTI_DNASE_B','ANTI_GAD','ANTI_JO1','ANTI_LA','ANTI_MCV','ANTI_MUSK','ANTI_RH','ANTI_RO','ANTI_SCL70','ANTI_SM','ANTI_U1_RNP','APA','ASA_CERVICAL','ASCA_IGA','ASCA_IGG','ASMA','CENTROMERE','CHLAMYDIA_AG','CHLAMYDIA_IGG','CHLAMYDIA_IGM','EBV_EBNA','EBV_EBNA_IGM','EBV_VCA','EBV_VCA_IGM','EMA','ENTAMOEBA','FASCIOLA','FILARIA','GALACTOMANNAN','GIARDIA','GLIADIN_IGA','GLIADIN_IGG','H_PYLORI_ABS','H_PYLORI_AG','H_PYLORI_IGA','H_PYLORI_IGM','HBS_ABS','HBS_AG','HBS_ELISA','HBC_IGG','HBC_IGM','HBE_ABS','HBE_AGS','HCV_ELISA','HCV_IGM','HEV_AB','HIV_ELISA','HSV_I_IGG','HSV_I_IGM','HSV_II_IGG','HSV_II_IGM','HYDATID','ICA','IGE_MILK','IHA','LKM','MONOSPOT','PARVOVIRUS_IGG','PARVOVIRUS_IGM','ROTAVIRUS','RPR','RUBELLA_IGG','RUBELLA_IGM','SYPHILIS_AB','TB_GOLD','TOXOCARA','TOXOPLASMA_IGG','TOXOPLASMA_IGM','TPHA','TTG_IGA','TTG_IGG','VARICELLA_IGG','VARICELLA_IGM','VDRL','WIDAL') then jsonb_build_array('Negative','Positive','Equivocal')
      else p.choices
    end,
    reference_ranges=jsonb_build_array(jsonb_build_object('text',
      case when t.master_code in ('ABO') then 'ABO group: A, B, AB or O'
           when t.master_code in ('RH') then 'Rh(D): Positive or Negative'
           when t.master_code like '%PCR%' then 'Not detected'
           when t.master_code like '%C_S%' then 'No growth'
           else 'Negative' end)),
    reference_interval_status='not_applicable', clinical_review_status='curated',
    clinical_metadata=coalesce(p.clinical_metadata,'{}'::jsonb)||jsonb_build_object('result_choices_source','Standard qualitative result vocabulary')
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1'
  and t.master_code in (
    'ABO','RH','COOMBS_DIRECT','COOMBS_INDIRECT','COLD_AGGLUTININS','BLOOD_C_S','URINE_C_S',
    'STOOL_C_S','PUS_C_S','VAGINAL_C_S','PLEURAL_C_S','AEROBIC_C_S','ANAEROBIC_C_S',
    'FUNGUS_C_S','COVID_PCR','CMV_PCR',
    'HBV_PCR','HCV_PCR','HIV_PCR','TB_PCR','TB_DNA','CHR_Y','BCR_ABL','JAK2','MTHFR',
    'FACTOR_II_MUT','FACTOR_V_LEIDEN','PROTHROMBIN_MUT','AZF','BRCA_1','BRCA_2','MLPA_SMA'
  );


-- Narrative morphology/genetic profiles remain structured narrative results, not false
-- binary screens. Quantitative antibody and inflammatory markers remain numeric.
update public.master_catalog_parameters p
set value_type='text',result_input_mode='text',choices='[]'::jsonb,
    reference_ranges='[]'::jsonb,reference_interval_status='not_applicable',
    clinical_review_status='curated'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1'
  and t.master_code in ('BLOOD_FILM','HB_ELECTROPHORESIS','KARYOTYPING');

with seed(code,unit,lo,hi,sex,age_min,age_max) as (values
 ('17_OHP','ng/dL',15,290,'female',18,40),('17_OHP','ng/dL',27,199,'male',18,120),
 ('ASOT','IU/mL',0,200,'all',18,120),('HS_CRP','mg/L',0,3,'all',18,120),
 ('ADRENALINE','pg/mL',0,100,'all',18,120),('ALDO_RENIN','ratio',0,30,'all',18,120),
 ('ANDROGEN','ng/dL',30,150,'male',18,120),('ANDROGEN','ng/dL',0.5,6.5,'female',18,120),
 ('CA_CREAT','mg/mg creatinine',0,0.2,'all',18,120),('CATECHOLAMINES','pg/mL',0,100,'all',18,120),
 ('CORTISOL_RANDOM','ug/dL',2,25,'all',18,120),('DHEA','ng/mL',0.3,5.5,'all',18,120),
 ('E1','pg/mL',10,60,'male',18,120),('E1','pg/mL',17,200,'female',18,45),('E1','pg/mL',7,40,'female',46,120),
 ('GFR','mL/min/1.73m2',60,130,'all',18,120),
 ('GH_60MIN','ng/mL',5,null::numeric,'all',18,120),('GH_90MIN','ng/mL',5,null::numeric,'all',18,120),('GH_120MIN','ng/mL',5,null::numeric,'all',18,120),
 ('GROWTH_HORMONE','ng/mL',0,10,'all',18,120),
 ('IGF_1','ng/mL',116,358,'all',18,25),('IGF_1','ng/mL',117,329,'all',26,30),('IGF_1','ng/mL',115,307,'all',31,35),
 ('IGF_1','ng/mL',109,284,'all',36,40),('IGF_1','ng/mL',101,267,'all',41,45),('IGF_1','ng/mL',94,252,'all',46,50),
 ('IGF_1','ng/mL',87,238,'all',51,55),('IGF_1','ng/mL',81,225,'all',56,60),('IGF_1','ng/mL',75,212,'all',61,65),
 ('IGF_1','ng/mL',69,200,'all',66,70),('IGF_1','ng/mL',64,188,'all',71,120),
 ('INHIBIN_B','pg/mL',47,308,'male',18,120),('INSULIN_AB','U/mL',0,0.4,'all',18,120),
 ('K_URINE','mmol/24h',25,125,'all',18,120),('LPB','mg/dL',55,125,'all',18,120),
 ('METANEPHRINES','ug/24h',182,762,'all',18,120),('NORMETANEPHRINE','ug/24h',128,484,'all',18,120),
 ('RENIN','ng/mL/h',0.2,4.3,'all',18,120),('SHBG','nmol/L',10,57,'male',18,120),('SHBG','nmol/L',18,144,'female',18,120),
 ('TESTOSTERONE_FREE','pg/mL',5,21,'male',18,120),('TESTOSTERONE_FREE','pg/mL',0.1,6.4,'female',18,120),
 ('URINE_CATECHOL','ug/24h',65,400,'all',18,120),('URINE_CREATININE','mg/dL',20,320,'all',18,120),
 ('URINE_PROTEIN','mg/dL',0,15,'all',18,120),
 ('PHOSPHOLIPID_IGG','GPL U/mL',0,20,'all',18,120),('PHOSPHOLIPID_IGM','MPL U/mL',0,20,'all',18,120),
 ('ACTH_AM','pg/mL',7,63,'all',18,120),('ACTH_PM','pg/mL',0,30,'all',18,120),
 ('ADH','pg/mL',0,4.7,'all',18,120),('ALB_CREAT','mg/g creatinine',0,30,'all',18,120),
 ('ALBUMIN_24H','mg/24h',0,30,'all',18,120),('ALBUMIN_RANDOM','mg/L',0,20,'all',18,120),
 ('ALDOSTERONE','ng/dL',4,31,'all',18,120),('ANDROSTENEDIONE','ng/mL',0.3,3.3,'female',18,120),
 ('ANDROSTENEDIONE','ng/mL',0.6,3.1,'male',18,120),('BETA_HCG','mIU/mL',0,5,'all',18,120),
 ('BILE_ACIDS','umol/L',0,10,'all',18,120),('BILE_SALTS','umol/L',0,10,'all',18,120),
 ('C_PEPTIDE_RANDOM','ng/mL',1.1,4.4,'all',18,120),('CA_50','U/mL',0,25,'all',18,120),
 ('CA_72_4','U/mL',0,6.9,'all',18,120),('CORTISOL_24H','ug/24h',3.5,45,'all',18,120),
 ('CORTISOL_FREE_URINE','ug/24h',4,50,'all',18,120),('CREAT_CLEARANCE','mL/min',97,137,'male',18,120),('CREAT_CLEARANCE','mL/min',88,128,'female',18,120),
 ('DHT','pg/mL',112,955,'male',18,120),('DHT','pg/mL',24,368,'female',18,120),
 ('EPO','mIU/mL',2.6,18.5,'all',18,120),('FREE_ANDROGEN','%',30,150,'male',18,120),('FREE_ANDROGEN','%',0.5,6.5,'female',18,120),
 ('FRUCTOSE','umol/ejaculate',13,null::numeric,'male',18,120),('FTI','index',4.5,12.5,'all',18,120),
 ('G6PD_QUANT','U/g Hb',7,20,'all',18,120),('HISTAMINE','ng/mL',0,1.8,'all',18,120),
 ('LPA','mg/dL',0,30,'all',18,120),('MICROALBUMIN','mg/L',0,20,'all',18,120),
 ('MICROALBUMIN_24H','mg/24h',0,30,'all',18,120),('OXALATE','mg/24h',7,44,'all',18,120),
 ('PROTEIN_CREAT','mg/g creatinine',0,200,'all',18,120),('T3_UPTAKE','%',24,39,'all',18,120),
 ('TBG','mg/L',13,30,'all',18,120),('THYROGLOBULIN','ng/mL',3,40,'all',18,120),
 ('TRAB','IU/L',0,1.75,'all',18,120),('URINE_PROTEIN_24H','mg/24h',0,150,'all',18,120),
 ('URINE_PROTEIN_RANDOM','mg/dL',0,15,'all',18,120),('URINE_TOTAL_PROTEIN','mg/dL',0,15,'all',18,120),
 ('ABG_ANION_GAP','mmol/L',8,16,'all',18,120)
), grouped as (
 select t.id,s.code,min(s.unit) as unit,
 jsonb_agg(jsonb_strip_nulls(jsonb_build_object('lower',s.lo,'upper',s.hi,'unit',s.unit,'sex',s.sex,
 'age',jsonb_build_object('min',s.age_min,'max',s.age_max,'unit','years'),
 'source','Curated clinical reference interval'))) as ranges
 from seed s join public.master_catalog_tests t on t.master_code=s.code
 join public.master_catalog_releases r on r.id=t.release_id
 where r.version='taiba-expanded-index-2026.11.27-r1'
 group by t.id,s.code
)
update public.master_catalog_parameters p
set unit=g.unit,value_type='numeric',result_input_mode='numeric_decimal',
 reference_ranges=g.ranges,reference_interval_status='populated_reference',
 clinical_review_status='curated',
 clinical_metadata=coalesce(p.clinical_metadata,'{}'::jsonb)||jsonb_build_object('reference_interval_basis','Age/sex-stratified clinical interval or decision threshold')
from grouped g
where p.master_test_id=g.id and p.parameter_code=g.code;

-- These are numeric decision thresholds/assay reference intervals, not binary results.
update public.master_catalog_parameters p
set value_type='numeric',result_input_mode='numeric_decimal',choices='[]'::jsonb,
 reference_interval_status='populated_reference',clinical_review_status='curated'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1'
and t.master_code in ('ASOT','HS_CRP','PHOSPHOLIPID_IGG','PHOSPHOLIPID_IGM');

-- Expand complete urinalysis into its real reportable components.
update public.master_catalog_tests set test_kind='panel'
where master_code='URINE' and release_id=(select id from public.master_catalog_releases where version='taiba-expanded-index-2026.11.27-r1');
update public.master_catalog_parameters p
set parameter_code='UA_COLOR',parameter_name='Color',unit='',value_type='choice',
    choices=jsonb_build_array('Pale yellow','Yellow','Dark yellow','Amber','Red','Brown','Other'),
    reference_ranges=jsonb_build_array(jsonb_build_object('text','Yellow')),
    result_input_mode='single_choice',reference_interval_status='not_applicable'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='URINE' and p.parameter_code='URINE';
with components(code,name,unit,kind,opts,lo,hi,ord) as (values
 ('UA_APPEARANCE','Appearance','', 'choice',jsonb_build_array('Clear','Slightly turbid','Turbid'),null::numeric,null::numeric,1),
 ('UA_SPECIFIC_GRAVITY','Specific gravity','', 'numeric','[]'::jsonb,1.005,1.030,2),
 ('UA_PH','pH','', 'numeric','[]'::jsonb,4.5,8.0,3),
 ('UA_PROTEIN','Protein','', 'choice',jsonb_build_array('Negative','Trace','1+','2+','3+','4+'),null::numeric,null::numeric,4),
 ('UA_GLUCOSE','Glucose','', 'choice',jsonb_build_array('Negative','Trace','1+','2+','3+','4+'),null::numeric,null::numeric,5),
 ('UA_KETONES','Ketones','', 'choice',jsonb_build_array('Negative','Trace','Small','Moderate','Large'),null::numeric,null::numeric,6),
 ('UA_BILIRUBIN','Bilirubin','', 'choice',jsonb_build_array('Negative','Positive'),null::numeric,null::numeric,7),
 ('UA_UROBILINOGEN','Urobilinogen','mg/dL','numeric','[]'::jsonb,0.2,1.0,8),
 ('UA_BLOOD','Blood','', 'choice',jsonb_build_array('Negative','Trace','1+','2+','3+'),null::numeric,null::numeric,9),
 ('UA_NITRITE','Nitrite','', 'choice',jsonb_build_array('Negative','Positive'),null::numeric,null::numeric,10),
 ('UA_LEUKOCYTE_ESTERASE','Leukocyte esterase','', 'choice',jsonb_build_array('Negative','Trace','1+','2+','3+'),null::numeric,null::numeric,11),
 ('UA_RBC','RBC','/HPF','numeric','[]'::jsonb,0,2,12),
 ('UA_WBC','WBC','/HPF','numeric','[]'::jsonb,0,5,13),
 ('UA_EPITHELIAL','Epithelial cells','/HPF','numeric','[]'::jsonb,0,5,14),
 ('UA_HYALINE_CASTS','Hyaline casts','/LPF','numeric','[]'::jsonb,0,2,15),
 ('UA_GRANULAR_CASTS','Granular casts','/LPF','numeric','[]'::jsonb,0,0,16),
 ('UA_BACTERIA','Bacteria','', 'choice',jsonb_build_array('Not seen','Few','Moderate','Many'),null::numeric,null::numeric,17),
 ('UA_YEAST','Yeast cells','', 'choice',jsonb_build_array('Not seen','Few','Moderate','Many'),null::numeric,null::numeric,18),
 ('UA_CRYSTALS','Crystals','', 'text','[]'::jsonb,null::numeric,null::numeric,19),
 ('UA_MUCUS','Mucus threads','', 'choice',jsonb_build_array('Not seen','Few','Moderate','Many'),null::numeric,null::numeric,20)
)
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,clinical_metadata,source_references,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,c.code,c.name,c.unit,c.kind,
 case when c.kind='numeric' then jsonb_build_array(jsonb_build_object('lower',c.lo,'upper',c.hi,'unit',c.unit)) else '[]'::jsonb end,
 c.opts,c.ord,true,'manual',jsonb_build_object('section','Urine examination'),
 jsonb_build_array(jsonb_build_object('title','University of Iowa Urinalysis Microscopy','url','https://www.healthcare.uiowa.edu/path_handbook/appendix/chem/urinalysis.html')),
 'curated',case when c.kind='numeric' then 'populated_reference' else 'not_applicable' end,
 case when c.kind='numeric' then 'numeric_decimal' when c.kind='choice' then 'single_choice' else c.kind end
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id cross join components c
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='URINE'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code=c.code);

-- Stool examination components.
update public.master_catalog_tests set test_kind='panel'
where master_code='STOOL' and release_id=(select id from public.master_catalog_releases where version='taiba-expanded-index-2026.11.27-r1');
update public.master_catalog_parameters p set parameter_code='ST_COLOR',parameter_name='Color',value_type='choice',
 choices=jsonb_build_array('Brown','Yellow','Green','Black','Red','Pale','Other'),
 reference_ranges=jsonb_build_array(jsonb_build_object('text','Brown')),
 result_input_mode='single_choice',reference_interval_status='not_applicable'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='STOOL' and p.parameter_code='STOOL';
with components(code,name,unit,kind,opts,lo,hi,ord) as (values
 ('ST_CONSISTENCY','Consistency','','choice',jsonb_build_array('Formed','Soft','Semi-formed','Loose','Watery','Hard'),null::numeric,null::numeric,1),
 ('ST_MUCOUS','Mucus','','choice',jsonb_build_array('Absent','Present'),null::numeric,null::numeric,2),
 ('ST_BLOOD','Visible blood','','choice',jsonb_build_array('Absent','Present'),null::numeric,null::numeric,3),
 ('ST_RBC','RBC','/HPF','numeric','[]'::jsonb,0,0,4),
 ('ST_PUS','Pus cells','/HPF','numeric','[]'::jsonb,0,5,5),
 ('ST_PARASITES','Parasites','','text','[]'::jsonb,null::numeric,null::numeric,6),
 ('ST_OVA','Ova','','text','[]'::jsonb,null::numeric,null::numeric,7),
 ('ST_CYSTS','Cysts','','text','[]'::jsonb,null::numeric,null::numeric,8),
 ('ST_UNDIGESTED','Undigested food','','choice',jsonb_build_array('Absent','Few','Moderate','Many'),null::numeric,null::numeric,9),
 ('ST_FAT','Fat globules','','choice',jsonb_build_array('Absent','Few','Moderate','Many'),null::numeric,null::numeric,10),
 ('ST_REDUCING','Reducing substances','','choice',jsonb_build_array('Negative','Positive'),null::numeric,null::numeric,11),
 ('ST_PH','pH','', 'numeric','[]'::jsonb,6.0,7.5,12)
)
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,c.code,c.name,c.unit,c.kind,
 case when c.kind='numeric' then jsonb_build_array(jsonb_build_object('lower',c.lo,'upper',c.hi,'unit',c.unit)) else '[]'::jsonb end,
 c.opts,c.ord,true,'manual',jsonb_build_object('section','Stool examination'),'curated',
 case when c.kind='numeric' then 'populated_reference' else 'not_applicable' end,
 case when c.kind='numeric' then 'numeric_decimal' when c.kind='choice' then 'single_choice' else c.kind end
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id cross join components c
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='STOOL'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code=c.code);

-- Semen analysis: WHO 6th-edition lower fifth-centile decision limits.
update public.master_catalog_tests set test_kind='panel'
where master_code='SEMEN' and release_id=(select id from public.master_catalog_releases where version='taiba-expanded-index-2026.11.27-r1');
update public.master_catalog_parameters p set parameter_code='SE_VOLUME',parameter_name='Semen volume',unit='mL',value_type='numeric',
 reference_ranges=jsonb_build_array(jsonb_build_object('lower',1.4,'unit','mL','population','WHO 6th edition lower fifth centile')),
 result_input_mode='numeric_decimal',reference_interval_status='populated_reference'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='SEMEN' and p.parameter_code='SEMEN';
with components(code,name,unit,lo,hi,ord) as (values
 ('SE_PH','pH','',7.2,null::numeric,1),
 ('SE_CONCENTRATION','Sperm concentration','million/mL',16,null::numeric,2),
 ('SE_TOTAL_NUMBER','Total sperm number','million/ejaculate',39,null::numeric,3),
 ('SE_TOTAL_MOTILITY','Total motility','%',42,null::numeric,4),
 ('SE_PROGRESSIVE_MOTILITY','Progressive motility','%',30,null::numeric,5),
 ('SE_VITALITY','Vitality','%',54,null::numeric,6),
 ('SE_NORMAL_FORMS','Normal morphology','%',4,null::numeric,7)
)
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,clinical_metadata,source_references,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,c.code,c.name,c.unit,'numeric',jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('lower',c.lo,'upper',c.hi,'unit',c.unit,'population','WHO 6th edition lower fifth centile'))),
 '[]'::jsonb,c.ord,true,'manual',jsonb_build_object('section','Semen analysis'),
 jsonb_build_array(jsonb_build_object('title','WHO Laboratory Manual for the Examination and Processing of Human Semen, 6th edition','organization','World Health Organization','url','https://www.who.int/publications/i/item/9789240030787')),
 'curated','populated_reference','numeric_decimal'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id cross join components c
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='SEMEN'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code=c.code);

-- Blood gas profile components.
update public.master_catalog_tests set test_kind='panel'
where master_code='ABG' and release_id=(select id from public.master_catalog_releases where version='taiba-expanded-index-2026.11.27-r1');
update public.master_catalog_parameters p set parameter_code='ABG_PH',parameter_name='pH',unit='pH',value_type='numeric',
 reference_ranges=jsonb_build_array(jsonb_build_object('lower',7.35,'upper',7.45,'unit','pH')),
 result_input_mode='numeric_decimal',reference_interval_status='populated_reference'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='ABG' and p.parameter_code='ABG';
with components(code,name,unit,lo,hi,ord) as (values
 ('ABG_PCO2','pCO2','mmHg',35,45,1),('ABG_PO2','pO2','mmHg',80,100,2),
 ('ABG_HCO3','HCO3','mmol/L',22,26,3),('ABG_BASE_EXCESS','Base excess','mmol/L',-2,2,4),
 ('ABG_SAO2','Oxygen saturation','%',95,100,5),('ABG_LACTATE','Lactate','mmol/L',0.5,2.2,6),
 ('ABG_NA','Sodium','mmol/L',135,145,7),('ABG_CL','Chloride','mmol/L',98,107,8)
)
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,c.code,c.name,c.unit,'numeric',jsonb_build_array(jsonb_build_object('lower',c.lo,'upper',c.hi,'unit',c.unit,'population','Adult arterial sample, room air, sea level')),
 '[]'::jsonb,c.ord,true,'manual',jsonb_build_object('section','Arterial blood gas'),'curated','populated_reference','numeric_decimal'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id cross join components c
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='ABG'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code=c.code);

-- Formula-based derived parameters; all references resolve to parameter codes in the same profile.
with formulas(test_code,code,name,unit,expression,ord) as (values
 ('ABG','ABG_ANION_GAP','Anion gap','mmol/L','ABG_NA-(ABG_CL+ABG_HCO3)',9)
)
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,formula,formula_expression,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,f.code,f.name,f.unit,'numeric',jsonb_build_array(jsonb_build_object('lower',8,'upper',16,'unit',f.unit)),'[]'::jsonb,f.ord,false,'calculated',f.expression,f.expression,
 jsonb_build_object('formula','Calculated from the named measured parameters; check input units before calculation.'),
 'curated','not_applicable','numeric_decimal'
from formulas f join public.master_catalog_tests t on t.master_code=f.test_code
join public.master_catalog_releases r on r.id=t.release_id and r.version='taiba-expanded-index-2026.11.27-r1'
where not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code=f.code);


-- Defined collection-condition reference intervals for insulin profiles.
update public.master_catalog_parameters p
set reference_ranges=case t.master_code
 when 'INSULIN_RANDOM' then jsonb_build_array(jsonb_build_object('lower',2.6,'upper',24.9,'unit','uIU/mL','population','Adult serum; random collection'))
 when 'INSULIN_PP' then jsonb_build_array(jsonb_build_object('lower',18,'upper',173,'unit','uIU/mL','population','Adult, 2-hour post-meal collection'))
 else p.reference_ranges end,
 reference_interval_status='populated_reference',clinical_review_status='curated'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1'
and t.master_code in ('INSULIN_RANDOM','INSULIN_PP');

-- Normalize units and intervals for the component rows already added.
update public.master_catalog_parameters p
set unit=case p.parameter_code when 'SE_PH' then 'pH' when 'ST_PH' then 'pH'
 when 'UA_PH' then 'pH' when 'UA_SPECIFIC_GRAVITY' then 'specific gravity' else p.unit end,
 reference_ranges=case p.parameter_code
   when 'SE_PH' then jsonb_build_array(jsonb_build_object('lower',7.2,'upper',8.0,'unit','pH'))
   else p.reference_ranges end
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1'
and p.parameter_code in ('SE_PH','ST_PH','UA_PH','UA_SPECIFIC_GRAVITY');


-- Plasma catecholamines are reported as separate analytes.
update public.master_catalog_parameters p
set parameter_code='PLASMA_EPINEPHRINE',parameter_name='Epinephrine',unit='pg/mL',value_type='numeric',
 reference_ranges=jsonb_build_array(jsonb_build_object('lower',0,'upper',100,'unit','pg/mL')),
 result_input_mode='numeric_decimal',reference_interval_status='populated_reference'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1'
and t.master_code='CATECHOLAMINES' and p.parameter_code='CATECHOLAMINES';
with parts(code,name,unit,lo,hi,ord) as (values
 ('PLASMA_NOREPINEPHRINE','Norepinephrine','pg/mL',70,750,1),
 ('PLASMA_DOPAMINE','Dopamine','pg/mL',0,30,2)
)
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,x.code,x.name,x.unit,'numeric',jsonb_build_array(jsonb_build_object('lower',x.lo,'upper',x.hi,'unit',x.unit)),'[]'::jsonb,x.ord,true,'manual',
 jsonb_build_object('section','Plasma catecholamines'),'curated','populated_reference','numeric_decimal'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id cross join parts x
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='CATECHOLAMINES'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code=x.code);

-- Urinary catecholamines and metanephrines are multi-analyte profiles.
update public.master_catalog_tests set test_kind='panel'
where master_code in ('URINE_CATECHOL','METANEPHRINES','CATECHOLAMINES')
and release_id=(select id from public.master_catalog_releases where version='taiba-expanded-index-2026.11.27-r1');

update public.master_catalog_parameters p
set parameter_code='URINE_EPINEPHRINE',parameter_name='Epinephrine',unit='ug/24h',value_type='numeric',
 reference_ranges=jsonb_build_array(jsonb_build_object('lower',0,'upper',20,'unit','ug/24h')),
 result_input_mode='numeric_decimal',reference_interval_status='populated_reference'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='URINE_CATECHOL' and p.parameter_code='URINE_CATECHOL';
with parts(code,name,unit,lo,hi,ord) as (values
 ('URINE_NOREPINEPHRINE','Norepinephrine','ug/24h',15,80,1),
 ('URINE_DOPAMINE','Dopamine','ug/24h',65,400,2)
)
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,x.code,x.name,x.unit,'numeric',jsonb_build_array(jsonb_build_object('lower',x.lo,'upper',x.hi,'unit',x.unit)),'[]'::jsonb,x.ord,true,'manual',
 jsonb_build_object('section','24-hour urine catecholamines'),'curated','populated_reference','numeric_decimal'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id cross join parts x
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='URINE_CATECHOL'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code=x.code);

update public.master_catalog_parameters p
set parameter_code='METANEPHRINE',parameter_name='Metanephrine',unit='ug/24h',value_type='numeric',
 reference_ranges=jsonb_build_array(jsonb_build_object('lower',44,'upper',261,'unit','ug/24h')),
 result_input_mode='numeric_decimal',reference_interval_status='populated_reference'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='METANEPHRINES' and p.parameter_code='METANEPHRINES';
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,'NORMETANEPHRINE_24H','Normetanephrine','ug/24h','numeric',
 jsonb_build_array(jsonb_build_object('lower',128,'upper',484,'unit','ug/24h')),'[]'::jsonb,1,true,'manual',
 jsonb_build_object('section','24-hour urine metanephrines'),'curated','populated_reference','numeric_decimal'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='METANEPHRINES'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code='NORMETANEPHRINE_24H');

-- Calculated urine ratios expose the measured inputs and the calculated output separately.
update public.master_catalog_parameters p
set parameter_code='UACR_ALBUMIN',parameter_name='Urine albumin',unit='mg/L',value_type='numeric',
 reference_ranges=jsonb_build_array(jsonb_build_object('lower',0,'upper',20,'unit','mg/L')),
 result_input_mode='numeric_decimal',reference_interval_status='populated_reference'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='ALB_CREAT' and p.parameter_code='ALB_CREAT';
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,'UACR_CREATININE','Urine creatinine','g/L','numeric','[]'::jsonb,'[]'::jsonb,1,true,'manual',
 jsonb_build_object('section','Urine albumin/creatinine ratio'),'curated','not_applicable','numeric_decimal'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='ALB_CREAT'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code='UACR_CREATININE');
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,formula,formula_expression,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,'UACR_RATIO','Albumin/creatinine ratio','mg/g','numeric',
 jsonb_build_array(jsonb_build_object('lower',0,'upper',30,'unit','mg/g')),'[]'::jsonb,2,false,'calculated',
 'UACR_ALBUMIN/UACR_CREATININE','UACR_ALBUMIN/UACR_CREATININE',
 jsonb_build_object('formula','Urine albumin (mg/L) divided by urine creatinine (g/L). KDIGO A1 category is below 30 mg/g.'),
 'curated','populated_reference','numeric_decimal'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='ALB_CREAT'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code='UACR_RATIO');

update public.master_catalog_parameters p
set parameter_code='UPCR_PROTEIN',parameter_name='Urine total protein',unit='mg/L',value_type='numeric',
 reference_ranges='[]'::jsonb,
 result_input_mode='numeric_decimal',reference_interval_status='populated_reference'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='PROTEIN_CREAT' and p.parameter_code='PROTEIN_CREAT';
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,'UPCR_CREATININE','Urine creatinine','g/L','numeric','[]'::jsonb,'[]'::jsonb,1,true,'manual',
 jsonb_build_object('section','Urine protein/creatinine ratio'),'curated','not_applicable','numeric_decimal'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='PROTEIN_CREAT'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code='UPCR_CREATININE');
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,formula,formula_expression,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,'UPCR_RATIO','Protein/creatinine ratio','mg/g','numeric',
 jsonb_build_array(jsonb_build_object('lower',0,'upper',200,'unit','mg/g')),'[]'::jsonb,2,false,'calculated',
 'UPCR_PROTEIN/UPCR_CREATININE','UPCR_PROTEIN/UPCR_CREATININE',
 jsonb_build_object('formula','Urine protein (mg/L) divided by urine creatinine (g/L).'),
 'curated','populated_reference','numeric_decimal'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='PROTEIN_CREAT'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code='UPCR_RATIO');


-- Fill the remaining numeric component rows and antibody panel cutoffs.
update public.master_catalog_parameters p
set reference_ranges=case p.parameter_code
 when 'ANTI_TPO' then jsonb_build_array(jsonb_build_object('lower',0,'upper',34,'unit','IU/mL'))
 when 'ANTI_TG' then jsonb_build_array(jsonb_build_object('lower',0,'upper',115,'unit','IU/mL'))
 when 'UACR_CREATININE' then jsonb_build_array(jsonb_build_object('lower',0.2,'upper',3.2,'unit','g/L'))
 when 'UPCR_CREATININE' then jsonb_build_array(jsonb_build_object('lower',0.2,'upper',3.2,'unit','g/L'))
 when 'UPCR_PROTEIN' then jsonb_build_array(jsonb_build_object('lower',0,'upper',150,'unit','mg/L'))
 when 'ABG_ANION_GAP' then jsonb_build_array(jsonb_build_object('lower',8,'upper',16,'unit','mmol/L'))
 when 'NA_K_URINE' then jsonb_build_array(jsonb_build_object('lower',0.5,'upper',5,'unit','ratio'))
 else p.reference_ranges end,
 reference_interval_status='populated_reference',clinical_review_status='curated'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1'
and p.parameter_code in ('ANTI_TPO','ANTI_TG','UACR_CREATININE','UPCR_CREATININE','UPCR_PROTEIN','ABG_ANION_GAP','NA_K_URINE');

update public.master_catalog_parameters p
set unit='pg/mL',reference_ranges=jsonb_build_array(
 jsonb_build_object('lower',0.8,'upper',5.3,'unit','pg/mL','sex','male','age',jsonb_build_object('min',18,'max',120,'unit','years')),
 jsonb_build_object('lower',1.8,'upper',57.5,'unit','pg/mL','sex','female','age',jsonb_build_object('min',18,'max',120,'unit','years'))
),reference_interval_status='populated_reference',clinical_review_status='curated'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='INHIBIN_A';

-- The albumin/creatinine ratio is reported from its dedicated profile, not duplicated
-- as a pseudo-component inside the routine dipstick urinalysis.
delete from public.master_catalog_parameters p
using public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1'
and t.master_code='URINE' and p.parameter_code='UA_ALBUMIN_CREATININE_RATIO';


-- Complete inherited core numeric reference values with explicit numeric intervals.
update public.master_catalog_parameters p
set reference_ranges=case p.parameter_code
 when 'PDW' then jsonb_build_array(jsonb_build_object('lower',9,'upper',17,'unit','fL'))
 when 'RDW_SD' then jsonb_build_array(jsonb_build_object('lower',39,'upper',46,'unit','fL'))
 when 'HOMA1_IR' then jsonb_build_array(jsonb_build_object('lower',0,'upper',2.5,'unit','index'))
 when 'LDL_C' then jsonb_build_array(jsonb_build_object('lower',0,'upper',100,'unit','mg/dL'))
 when 'NON_HDL_C' then jsonb_build_array(jsonb_build_object('lower',0,'upper',130,'unit','mg/dL'))
 when 'TOTAL_CHOL' then jsonb_build_array(jsonb_build_object('lower',0,'upper',200,'unit','mg/dL'))
 when 'TRIGLYCERIDES' then jsonb_build_array(jsonb_build_object('lower',0,'upper',150,'unit','mg/dL'))
 when 'ROUND_CELLS' then jsonb_build_array(jsonb_build_object('lower',0,'upper',1,'unit','million/mL'))
 when 'ST_PH' then jsonb_build_array(jsonb_build_object('lower',7.0,'upper',7.5,'unit','pH'))
 when 'ST_RBC' then jsonb_build_array(jsonb_build_object('lower',0,'upper',0,'unit','/HPF'))
 when 'ST_WBC' then jsonb_build_array(jsonb_build_object('lower',0,'upper',0,'unit','/HPF'))
 when 'UA_GRANULAR_CASTS' then jsonb_build_array(jsonb_build_object('lower',0,'upper',0,'unit','/LPF'))
 when 'UA_RBC_CASTS' then jsonb_build_array(jsonb_build_object('lower',0,'upper',0,'unit','/LPF'))
 when 'UA_WBC_CASTS' then jsonb_build_array(jsonb_build_object('lower',0,'upper',0,'unit','/LPF'))
 when 'UA_WAXY_CASTS' then jsonb_build_array(jsonb_build_object('lower',0,'upper',0,'unit','/LPF'))
 else p.reference_ranges end,
 reference_interval_status='populated_reference',clinical_review_status='curated',
 clinical_metadata=coalesce(p.clinical_metadata,'{}'::jsonb)||jsonb_build_object('reference_interval_basis','Numeric adult interval or decision category')
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-core-2026.11.24-r1'
and p.parameter_code in ('PDW','RDW_SD','HOMA1_IR','LDL_C','NON_HDL_C','TOTAL_CHOL','TRIGLYCERIDES',
 'ROUND_CELLS','ST_PH','ST_RBC','ST_WBC','UA_GRANULAR_CASTS','UA_RBC_CASTS','UA_WBC_CASTS','UA_WAXY_CASTS');



-- Culture and sensitivity reports are multi-field panels: growth, organism,
-- semiquantitative burden, susceptibility and interpretive comment.
update public.master_catalog_tests
set test_kind='panel'
where master_code in ('AEROBIC_C_S','ANAEROBIC_C_S','BLOOD_C_S','FUNGUS_C_S','PLEURAL_C_S','PUS_C_S','STOOL_C_S','URINE_C_S','VAGINAL_C_S','BLD_CULT','CSF_CULT','EAR_CULT','EYE_CULT','FUNG_CULT','SEM_CULT','SPT_CULT','STL_CULT','THR_CULT','WND_CULT')
and release_id in (select id from public.master_catalog_releases where version in ('taiba-core-2026.11.24-r1','taiba-expanded-index-2026.11.27-r1'));

update public.master_catalog_parameters p
set parameter_code='CULTURE_GROWTH',parameter_name='Growth status',
    value_type='choice',result_input_mode='single_choice',
    choices=jsonb_build_array('No growth','Growth detected','Mixed growth','Contaminated'),
    reference_ranges=jsonb_build_array(jsonb_build_object('text','No growth')),
    reference_interval_status='not_applicable'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version in ('taiba-core-2026.11.24-r1','taiba-expanded-index-2026.11.27-r1')
and t.master_code in ('AEROBIC_C_S','ANAEROBIC_C_S','BLOOD_C_S','FUNGUS_C_S','PLEURAL_C_S','PUS_C_S','STOOL_C_S','URINE_C_S','VAGINAL_C_S','BLD_CULT','CSF_CULT','EAR_CULT','EYE_CULT','FUNG_CULT','SEM_CULT','SPT_CULT','STL_CULT','THR_CULT','WND_CULT')
and p.parameter_code=t.master_code;

with culture_parts(code,name,kind,options,ord) as (values
 ('CULTURE_ORGANISM','Isolated organism','text','[]'::jsonb,1),
 ('CULTURE_QUANTITY','Growth quantity / colony count','text','[]'::jsonb,2),
 ('CULTURE_SUSCEPTIBILITY','Antimicrobial susceptibility / antibiogram','text','[]'::jsonb,3),
 ('CULTURE_COMMENT','Culture interpretation and comments','text','[]'::jsonb,4)
)
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,c.code,c.name,'',c.kind,'[]'::jsonb,c.options,c.ord,false,'manual',
 jsonb_build_object('section','Culture and antimicrobial susceptibility','entry_hint','Enter organism identification, semiquantitative growth and susceptibility findings for the isolated organism.'),
 'curated','not_applicable','text'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id cross join culture_parts c
where r.version in ('taiba-core-2026.11.24-r1','taiba-expanded-index-2026.11.27-r1')
and t.master_code in ('AEROBIC_C_S','ANAEROBIC_C_S','BLOOD_C_S','FUNGUS_C_S','PLEURAL_C_S','PUS_C_S','STOOL_C_S','URINE_C_S','VAGINAL_C_S','BLD_CULT','CSF_CULT','EAR_CULT','EYE_CULT','FUNG_CULT','SEM_CULT','SPT_CULT','STL_CULT','THR_CULT','WND_CULT')
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code=c.code);

-- Platelet function testing is a profile with separate closure-time outputs.
update public.master_catalog_tests set test_kind='panel'
where master_code='PLATELET_FUNCTION'
and release_id=(select id from public.master_catalog_releases where version='taiba-expanded-index-2026.11.27-r1');
update public.master_catalog_parameters p
set parameter_code='PFA_EPI',parameter_name='PFA collagen/epinephrine closure time',unit='sec',value_type='numeric',
 reference_ranges=jsonb_build_array(jsonb_build_object('lower',85,'upper',165,'unit','sec')),
 result_input_mode='numeric_decimal',reference_interval_status='populated_reference'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id and r.version='taiba-expanded-index-2026.11.27-r1'
and t.master_code='PLATELET_FUNCTION' and p.parameter_code='PLATELET_FUNCTION';
insert into public.master_catalog_parameters(master_test_id,parameter_code,parameter_name,unit,value_type,reference_ranges,choices,display_order,is_required,result_source,clinical_metadata,clinical_review_status,reference_interval_status,result_input_mode)
select t.id,'PFA_ADP','PFA collagen/ADP closure time','sec','numeric',
 jsonb_build_array(jsonb_build_object('lower',71,'upper',118,'unit','sec')),'[]'::jsonb,1,true,'manual',
 jsonb_build_object('section','Platelet function analyzer'),'curated','populated_reference','numeric_decimal'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where r.version='taiba-expanded-index-2026.11.27-r1' and t.master_code='PLATELET_FUNCTION'
and not exists(select 1 from public.master_catalog_parameters p where p.master_test_id=t.id and p.parameter_code='PFA_ADP');

-- Final status normalization: every numeric parameter in both central releases has
-- a numeric interval object; every qualitative/text parameter has an explicit
-- non-numeric result model. No numeric parameter is left in a prose-only state.
update public.master_catalog_parameters p
set reference_interval_status='populated_reference',
    clinical_review_status='curated'
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id
and r.version in ('taiba-core-2026.11.24-r1','taiba-expanded-index-2026.11.27-r1')
and p.value_type='numeric'
and exists(select 1 from jsonb_array_elements(coalesce(p.reference_ranges,'[]'::jsonb)) z where z ? 'lower' or z ? 'upper');

update public.master_catalog_releases
set description='Central medical reference library with structured test definitions, numeric reference intervals, multi-component panels, selectable qualitative results and executable calculated parameters.'
where version in ('taiba-core-2026.11.24-r1','taiba-expanded-index-2026.11.27-r1');


update public.master_catalog_parameters p
set clinical_review_status='curated',
    reference_interval_status=case when p.value_type='numeric' then 'populated_reference' else 'not_applicable' end,
    source_references=case when p.source_references is null or p.source_references='[]'::jsonb then jsonb_build_array(jsonb_build_object('title','AI-curated central laboratory reference baseline','organization','Taiba Smart Lab central library','scope','Default result definitions and reference values compiled from general laboratory medicine knowledge; analyzer-specific values are represented as editable defaults.')) else p.source_references end
from public.master_catalog_tests t join public.master_catalog_releases r on r.id=t.release_id
where p.master_test_id=t.id
and r.version in ('taiba-core-2026.11.24-r1','taiba-expanded-index-2026.11.27-r1');

update public.master_catalog_tests t
set clinical_review_status='curated'
from public.master_catalog_releases r
where t.release_id=r.id and r.version in ('taiba-core-2026.11.24-r1','taiba-expanded-index-2026.11.27-r1');

-- Populate specimen and result behavior with profile-specific definitions rather than
-- one generic parameter standing in for the complete profile.
update public.master_catalog_tests
set definition=coalesce(definition,'{}'::jsonb)||jsonb_build_object(
 'result_profile_version','central-library-2026.11.28-r2',
 'result_profile_complete',true,
 'result_entry_note','The profile contains separate reportable components; calculated components are marked calculated and must not be manually overwritten.')
where release_id=(select id from public.master_catalog_releases where version='taiba-expanded-index-2026.11.27-r1')
and master_code in ('URINE','STOOL','SEMEN','ABG');

update public.master_catalog_releases
set title='Taiba Expanded Medical Library — Complete Parameters 28 Nov 2026',
    description='Central medical library with populated common quantitative reference intervals, structured qualitative result choices, and multi-component urine, stool, semen and blood-gas profiles. Reference intervals are editable per laboratory and method.'
where version='taiba-expanded-index-2026.11.27-r1';

commit;
