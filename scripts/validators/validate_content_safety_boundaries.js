#!/usr/bin/env node
'use strict';
const fs=require('fs'),path=require('path'); const ROOT=path.resolve(__dirname,'../..');
const pages=JSON.parse(fs.readFileSync(path.join(ROOT,'content/_staged/pages.json'),'utf8')).pages;
const governed=pages.filter(p=>p.monitor_governed);
const errors=[];
for(const p of governed){
 if(!p.disclaimer)errors.push(`missing-disclaimer:${p.slug}`);
 const text=JSON.stringify(p);
 if(p.sensitivity_profile==='legal'&&!/not legal advice/i.test(p.disclaimer))errors.push(`legal-boundary:${p.slug}`);
 if(p.sensitivity_profile==='medical'&&!/not medical advice/i.test(p.disclaimer))errors.push(`medical-boundary:${p.slug}`);
 if(p.sensitivity_profile==='legal-medical'&&(!/not legal/i.test(p.disclaimer)||!/medical advice/i.test(p.disclaimer)))errors.push(`legal-medical-boundary:${p.slug}`);
 if(/(?:we|this guide|the industry guides)\s+guarantee(?:s|d)?\s+(?:a\s+)?(?:cure|settlement|result|outcome)|(?:the|our)\s+best\s+dentist\s+is|top-rated\s+provider\s+is|we\s+(?:rank|recommend|endorse)\s+(?:the\s+)?(?:best|top)/i.test(text))errors.push(`unsupported-ranking-or-guarantee:${p.slug}`);
}
// Built pages: no heading, link, list item or title opens with a lawyer superlative (R-ADV-03).
const {lawyerClaims,neutral}=require('../lib/lawyer_wording');
if(neutral('Best Car Accident Lawyer Near Me')===('Best Car Accident Lawyer Near Me'))errors.push('self-test:lawyer-claim-not-caught');
if(neutral('How do I find the best lawyer')!=='How do I find the best lawyer')errors.push('self-test:question-flagged');
// Served pages: no heading, link, list item or title opens
// with a lawyer superlative. The build rewrites them (writeUtf8, build_pages_dist.js copy).
const skipTop=new Set(['data','docs','scripts','artifacts','reports','.build','dist','node_modules','templates','.github','tests','content','admin','.git']);
let builtRead=0;
function scan(d,top){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory()){if(!(top&&skipTop.has(e.name)))scan(p,false);}else if(e.name.endsWith('.html')){builtRead++;for(const c of lawyerClaims(fs.readFileSync(p,'utf8')))errors.push(`lawyer-superlative:${path.relative(ROOT,p)}:${c}`);}}}
// What is served is dist/ (build_pages_dist.js rewrites claims on the way out); committed pages
// are restored byte for byte from the frozen cache, so they are judged only when no dist/ exists.
if(fs.existsSync(path.join(ROOT,'dist')))scan(path.join(ROOT,'dist'),false);else scan(ROOT,true);
if(builtRead<20)errors.push(`lawyer-superlative:read only ${builtRead} pages`);
const report={validator:'content-safety-boundaries',ok:!errors.length,governed_pages:governed.length,errors};
fs.mkdirSync(path.join(ROOT,'artifacts/validation'),{recursive:true});fs.writeFileSync(path.join(ROOT,'artifacts/validation/safety.json'),JSON.stringify(report,null,2)+'\n');
if(errors.length){console.error(errors.join('\n'));process.exit(1);}console.log('CONTENT SAFETY BOUNDARIES PASS');
