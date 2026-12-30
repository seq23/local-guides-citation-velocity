#!/usr/bin/env node
'use strict';
// The source self-heal is a repair, not a review. Run without SOURCE_DATE (as
// `npm run content:self-heal` is) it used to restamp every "reviewed" date
// 2026-06-19. Runs both real scripts on made-up data in a temporary directory.
const assert=require('assert');
const cp=require('child_process');
const fs=require('fs');
const os=require('os');
const path=require('path');
const ROOT=path.resolve(__dirname,'../..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'self-heal-dates-'));
const put=(rel,value)=>{const out=path.join(tmp,rel);fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(value));};
const get=(rel)=>JSON.parse(fs.readFileSync(path.join(tmp,rel),'utf8'));
const copy=(rel)=>{fs.mkdirSync(path.dirname(path.join(tmp,rel)),{recursive:true});fs.copyFileSync(path.join(ROOT,rel),path.join(tmp,rel));};
['scripts/content/self_heal_programmatic_content.js','scripts/content/self_heal_automatic_pages.js','data/content/state_family_answers.json'].forEach(copy);
// Both scripts require scripts/lib/content_atom and its siblings.
fs.cpSync(path.join(ROOT,'scripts/lib'),path.join(tmp,'scripts/lib'),{recursive:true});

const REVIEWED='2031-03-04',MODIFIED='2031-04-05';
function seed(){
  put('data/evidence/source_registry.json',{effective_date:REVIEWED,sources:[{source_id:'SRC-CORNELL-SOL',publisher:'Example',title:'Example',url:'https://example.com/a',retrieved_at:REVIEWED},{source_id:'SRC-CONGRESS-STATE-LEGISLATURES',retrieved_at:REVIEWED}]});
  put('data/evidence/state_direct_authorities.json',{rows:[{abbreviation:'ZZ',legislature_url:'https://example.com/zz'}]});
  put('data/evidence/state_source_registry.json',{reviewed_at:REVIEWED,effective_date:MODIFIED});
  put('data/page_families/velocity_page_specs.json',{effective_date:REVIEWED,pages:[{page_family:'PI-STATE-SOL',slug:'/x/states/zedland/',title:'Zedland deadline',state:{name:'Zedland',abbreviation:'ZZ',slug:'zedland'},date_modified:MODIFIED,state_authority:{reviewed_at:REVIEWED},self_healing:{repaired_at:REVIEWED},sections:[{date_modified:MODIFIED}]}]});
  for(const rel of ['content/_staged/pages.json','content/_live/pages.json'])put(rel,{automatic_page_self_healing:{effective_date:REVIEWED},pages:[{velocity_only_program:'AUTOMATIC_PUBLIC_SIGNAL_RELEASE',slug:'/x/auto/',title:'Made up question?',source_records:['SRC-CORNELL-SOL'],date_modified:MODIFIED,self_healing:{repaired_at:REVIEWED},sections:[{date_modified:MODIFIED}]}]});
}
function heal(sourceDate){
  const env={...process.env};delete env.SOURCE_DATE;if(sourceDate)env.SOURCE_DATE=sourceDate;
  for(const s of ['self_heal_programmatic_content.js','self_heal_automatic_pages.js'])cp.execFileSync(process.execPath,[path.join(tmp,'scripts/content',s)],{env,stdio:'pipe'});
}
function check(reviewed,modified,stateModified){
  const specs=get('data/page_families/velocity_page_specs.json'),state=specs.pages[0];
  assert.strictEqual(state.state_authority.reviewed_at,reviewed);
  assert.strictEqual(state.self_healing.repaired_at,reviewed);
  assert.strictEqual(state.date_modified,modified);
  assert.strictEqual(state.sections[0].date_modified,modified);
  assert.ok(state.dated_primary_fact.includes(`reviewed ${reviewed}:`),state.dated_primary_fact);
  assert.strictEqual(specs.effective_date,reviewed);
  const src=get('data/evidence/source_registry.json');
  assert.strictEqual(src.effective_date,reviewed);
  assert.strictEqual(src.sources.find((s)=>s.source_id==='SRC-CONGRESS-STATE-LEGISLATURES').retrieved_at,reviewed);
  const reg=get('data/evidence/state_source_registry.json');
  assert.strictEqual(reg.reviewed_at,reviewed);
  assert.strictEqual(reg.effective_date,stateModified);
  for(const rel of ['content/_staged/pages.json','content/_live/pages.json']){
    const payload=get(rel),page=payload.pages[0];
    assert.strictEqual(page.self_healing.repaired_at,reviewed,rel);
    assert.strictEqual(page.date_modified,modified,rel);
    assert.strictEqual(page.sections[0].date_modified,modified,rel);
    assert.ok(page.dated_primary_fact.includes(`reviewed ${reviewed}:`),page.dated_primary_fact);
    assert.ok(page.sections[0].a.includes(`reviewed ${reviewed},`),page.sections[0].a);
    assert.strictEqual(payload.automatic_page_self_healing.effective_date,reviewed,rel);
  }
}
try{
  seed();heal();check(REVIEWED,MODIFIED,MODIFIED);
  seed();heal('2032-01-02');check('2032-01-02','2032-01-02','2032-01-02');
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
console.log('SELF-HEAL KEEPS REVIEW DATES PASS');
