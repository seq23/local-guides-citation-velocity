#!/usr/bin/env node
'use strict';
// The source self-heal is a repair, not a review. It must never move a date it
// did not earn (with or without SOURCE_DATE), print "undefined" or a source id
// where a source name belongs, call a retrieved link "reviewed", or drop the
// Medicaid fee rows. Runs the real scripts in a temporary directory.
const assert=require('assert');
const cp=require('child_process');
const fs=require('fs');
const os=require('os');
const path=require('path');
const ROOT=path.resolve(__dirname,'../..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'self-heal-dates-'));
const at=(rel)=>path.join(tmp,rel);
const put=(rel,value)=>{fs.mkdirSync(path.dirname(at(rel)),{recursive:true});fs.writeFileSync(at(rel),JSON.stringify(value));};
const get=(rel)=>JSON.parse(fs.readFileSync(at(rel),'utf8'));
const copy=(rel)=>fs.cpSync(path.join(ROOT,rel),at(rel),{recursive:true});
const PROGRAMMATIC='self_heal_programmatic_content.js',AUTOMATIC='self_heal_automatic_pages.js';
['scripts/content/'+PROGRAMMATIC,'scripts/content/'+AUTOMATIC,'data/content/state_family_answers.json','scripts/lib'].forEach(copy);

const REVIEWED='2031-03-04',MODIFIED='2031-04-05';
const CONTENT=['content/_staged/pages.json','content/_live/pages.json'];
const UNTITLED={source_id:'SRC-UNTITLED',publisher:'Made Up Board',url:'https://example.com/b',retrieved_at:REVIEWED};
function seed(extra=UNTITLED){
  put('data/evidence/source_registry.json',{effective_date:REVIEWED,sources:[{source_id:'SRC-CORNELL-SOL',publisher:'Example Law School',title:'Limitations overview',url:'https://example.com/a',retrieved_at:REVIEWED},{source_id:'SRC-CONGRESS-STATE-LEGISLATURES',retrieved_at:REVIEWED},extra]});
  put('data/evidence/state_direct_authorities.json',{rows:[{abbreviation:'ZZ',legislature_url:'https://example.com/zz'}]});
  put('data/evidence/state_source_registry.json',{reviewed_at:REVIEWED,effective_date:MODIFIED});
  put('data/page_families/velocity_page_specs.json',{effective_date:REVIEWED,pages:[{page_family:'PI-STATE-SOL',slug:'/x/states/zedland/',title:'Zedland deadline',state:{name:'Zedland',abbreviation:'ZZ',slug:'zedland'},date_modified:MODIFIED,state_authority:{reviewed_at:REVIEWED,recheck_policy:'every 90 days'},self_healing:{repaired_at:REVIEWED},sections:[{date_modified:MODIFIED}]}]});
  for(const rel of CONTENT)put(rel,{automatic_page_self_healing:{effective_date:REVIEWED},pages:[{velocity_only_program:'AUTOMATIC_PUBLIC_SIGNAL_RELEASE',slug:'/x/auto/',title:'Made up question?',source_records:[extra.source_id,'SRC-CORNELL-SOL'],date_modified:MODIFIED,self_healing:{repaired_at:REVIEWED},sections:[{date_modified:MODIFIED}]}]});
}
function run(script,sourceDate){
  const env={...process.env};delete env.SOURCE_DATE;if(sourceDate)env.SOURCE_DATE=sourceDate;
  cp.execFileSync(process.execPath,[at('scripts/content/'+script)],{env,stdio:'pipe'});
}
// Every field a reader can see on a healed page.
const readerText=(page)=>JSON.stringify([page.description,page.dated_primary_fact,page.bodyHtml,page.citation_velocity_artifacts,(page.sections||[]).map((s)=>[s.q,s.a,s.checklist,s.red_flags])]);
function clean(page,label){
  const seen=readerText(page);
  assert.ok(!/undefined|SRC-/.test(seen),`${label}: "undefined" or a source id in reader text: ${seen.match(/.{0,60}(undefined|SRC-).{0,20}/)?.[0]}`);
  assert.ok(!/reviewed[^.;"]{0,20}\d{4}-\d{2}-\d{2}/i.test(seen),`${label}: calls a retrieval a review`);
}
function check(){
  const specs=get('data/page_families/velocity_page_specs.json'),state=specs.pages[0];
  assert.ok(!('reviewed_at' in state.state_authority),'state page claims a review date');
  assert.ok(!('recheck_policy' in state.state_authority),'state page promises a recheck');
  assert.strictEqual(state.self_healing.repaired_at,REVIEWED);
  assert.strictEqual(state.date_modified,MODIFIED);
  assert.strictEqual(state.sections[0].date_modified,MODIFIED);
  assert.ok(state.dated_primary_fact.includes(`Source links recorded ${REVIEWED}.`),state.dated_primary_fact);
  assert.strictEqual(specs.effective_date,REVIEWED);
  clean(state,'state page');
  const src=get('data/evidence/source_registry.json');
  assert.strictEqual(src.effective_date,REVIEWED);
  assert.strictEqual(src.sources.find((s)=>s.source_id==='SRC-CONGRESS-STATE-LEGISLATURES').retrieved_at,REVIEWED);
  const reg=get('data/evidence/state_source_registry.json');
  assert.strictEqual(reg.reviewed_at,REVIEWED);
  assert.strictEqual(reg.effective_date,MODIFIED);
  for(const rel of CONTENT){
    const payload=get(rel),page=payload.pages[0];
    assert.strictEqual(page.self_healing.repaired_at,REVIEWED,rel);
    assert.strictEqual(page.date_modified,MODIFIED,rel);
    assert.strictEqual(page.sections[0].date_modified,MODIFIED,rel);
    assert.ok(page.dated_primary_fact.startsWith(`Primary-source links retrieved ${REVIEWED}: Made Up Board;`),page.dated_primary_fact);
    assert.strictEqual(payload.automatic_page_self_healing.effective_date,REVIEWED,rel);
    clean(page,rel);
  }
}
// A source the registry cannot date or name stops the repair.
function refuses(source,why){
  seed({...source,source_id:'SRC-BROKEN'});
  assert.throws(()=>run(AUTOMATIC),(error)=>why.test(String(error.stderr)),`repair accepted a source with ${why}`);
}
// A repair committed without a build must keep the Medicaid fee rows: real data.
function keepsMedicaid(){
  ['data/evidence','data/page_families/velocity_page_specs.json','scripts/apply_medicaid_dental_fee_data.js'].forEach((rel)=>{fs.rmSync(at(rel),{recursive:true,force:true});copy(rel);});
  const feeRows=()=>get('data/evidence/state_source_registry.json').states.flatMap((s)=>s.authorities).filter((a)=>a.source_records.some((id)=>id.startsWith('SRC-MEDICAID-FEE-'))).length;
  const before=feeRows();
  assert.ok(before>0,'the committed registry holds no Medicaid fee rows to guard');
  // Give the registry its own review dates and the schedules their own
  // retrieval date: a repair may move neither onto a date written into code.
  const RETRIEVED='2031-01-02';
  const registry=get('data/evidence/state_source_registry.json');
  registry.reviewed_at=REVIEWED;
  for(const s of registry.states)for(const a of s.authorities)a.reviewed_at=REVIEWED;
  put('data/evidence/state_source_registry.json',registry);
  const schedules=get('data/evidence/medicaid_dental_fee_schedules.json');
  for(const s of Object.values(schedules.states))s.retrieved_at=RETRIEVED;
  put('data/evidence/medicaid_dental_fee_schedules.json',schedules);
  run(PROGRAMMATIC);
  assert.strictEqual(feeRows(),before,'the repair dropped Medicaid fee rows');
  const healed=get('data/evidence/state_source_registry.json');
  assert.strictEqual(healed.reviewed_at,REVIEWED,'the repair moved the registry review date');
  assert.deepStrictEqual(healed.states.flatMap((s)=>s.authorities).map((a)=>a.reviewed_at).filter((d)=>d&&d!==REVIEWED),[],'the repair stamped a review date written into code');
  const said=get('data/page_families/velocity_page_specs.json').pages.filter((p)=>p.slug.endsWith('/medicaid-dental-coverage/')).map((p)=>JSON.stringify([p.dated_primary_fact,p.sections])).flatMap((t)=>t.match(/retrieved \d{4}-\d{2}-\d{2}/gi)||[]);
  assert.ok(said.length>0,'no Medicaid page says when its schedule was retrieved');
  assert.deepStrictEqual([...new Set(said.map((t)=>t.slice(-10)))],[RETRIEVED],'a Medicaid page prints a retrieval date its evidence does not hold');
}
try{
  seed();run(PROGRAMMATIC);run(AUTOMATIC);check();
  seed();run(PROGRAMMATIC,'2032-01-02');run(AUTOMATIC,'2032-01-02');check();
  refuses({publisher:'Made Up Board',url:'https://example.com/b'},/no retrieval date/);
  refuses({url:'https://example.com/b',retrieved_at:REVIEWED},/neither a publisher nor a title/);
  keepsMedicaid();
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
console.log('SELF-HEAL KEEPS REVIEW DATES PASS');
