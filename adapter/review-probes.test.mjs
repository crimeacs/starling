import assert from 'node:assert/strict';
import { normalizeModel } from '../ui/swarm-ui.mjs';
import { projectHcomState, JournalAccumulator } from './project-hcom.mjs';
const P=(roster,events,o={})=>{const raw=projectHcomState({room:'r',roster,events,...o});return {raw,m:normalizeModel(raw)};};
const msg=(id,inst,data)=>({id,type:'message',instance:inst,data});
const ev=(m,n,body)=>m.agents.find(a=>a.name===n).thread.find(t=>t.body===body)?.evidence;
// F1 tagged names: join on base_name
{const roster=[{name:'team-nova',base_name:'nova',tool:'claude',created_at:1,session_id:'s',status:'active'},{name:'nova-sub',base_name:'nova-sub',parent_name:'nova',tool:'claude',created_at:2,status:'listening'}];
 const {m}=P(roster,[msg(1,'nova',{from:'nova',text:'hi',delivered_to:['x']}),msg(2,'x',{from:'x',text:'yo',delivered_to:['nova']}),{id:3,type:'life',instance:'nova',data:{action:'stopped',snapshot:{created_at:1}}}]);
 assert.equal(m.agents.length,1); const a=m.agents[0];
 assert.equal(a.id,'r/nova'); assert.equal(a.name,'team-nova'); assert.equal(a.children.length,1); assert.equal(a.thread.length,2); assert.equal(a.state,'disconnected');}
// F2 stop superseded by later activity
{const roster=[{name:'vega',base_name:'vega',tool:'antigravity',created_at:5,session_id:'s',status:'active'}];
 const {m}=P(roster,[{id:1,type:'life',instance:'vega',data:{action:'stopped',snapshot:{created_at:5}}},{id:2,type:'status',instance:'vega',data:{status:'active',session:'s'}}]); // R3: bound rows need the matching session
 assert.equal(m.agents[0].state,'active');}
// F3 reply paths
{const roster=[{name:'nova',base_name:'nova',tool:'claude',created_at:1,status:'active'}];
 const orig=msg(100,'atlas:BOXE',{from:'atlas:BOXE',text:'orig',delivered_to:['nova'],_relay:{id:42,short:'BOXE',device:'d'}});
 let {m}=P(roster,[orig,msg(101,'nova',{from:'nova',text:'a',delivered_to:['atlas:BOXE'],intent:'ack',reply_to:'100',reply_to_local:100})]);
 assert.match(ev(m,'nova','orig'),/acknowledged by nova/);
 ({m}=P(roster,[orig,msg(101,'vega:BOXE',{from:'vega:BOXE',text:'b',delivered_to:['nova'],intent:'ack',reply_to:'42',_relay:{id:43,short:'BOXE',device:'d'}})]));
 assert.match(ev(m,'nova','orig'),/acknowledged by vega:BOXE/);
 // bare imported ref from a DIFFERENT device must not match
 ({m}=P(roster,[orig,msg(101,'z:QQQQ',{from:'z:QQQQ',text:'c',delivered_to:['nova'],intent:'ack',reply_to:'42',_relay:{id:7,short:'QQQQ',device:'e'}})]));
 assert.match(ev(m,'nova','orig'),/routed/);
 // (c) local request + imported ack 41:HOME: unverified without trusted short, linked with it
 const ev41=[msg(41,'nova',{from:'nova',text:'req',delivered_to:['atlas:BOXE']}),msg(50,'atlas:BOXE',{from:'atlas:BOXE',text:'k',delivered_to:['nova'],intent:'ack',reply_to:'41:HOME',_relay:{id:9,short:'BOXE',device:'d'}})];
 assert.match(ev(P(roster,ev41).m,'nova','req'),/routed/);
 assert.match(ev(P(roster,ev41,{localDeviceShort:'HOME'}).m,'nova','req'),/acknowledged by atlas:BOXE/);}
// F4 partial _relay fails closed
{const roster=[{name:'nova',base_name:'nova',tool:'claude',created_at:1,status:'active'}];
 const {m}=P(roster,[msg(41,'nova',{from:'nova',text:'req',delivered_to:['b']}),msg(42,'b:BOXE',{from:'b:BOXE',text:'x',delivered_to:['nova'],intent:'ack',reply_to:'41',_relay:{device:'B',short:'BOXE'}})]);
 assert.match(ev(m,'nova','req'),/routed/);}
// F5 stale
{const {m}=P([{name:'a',base_name:'a',tool:'codex',created_at:1,status:'inactive',status_context:'stale:listening',description:'inactive: stale',status_age_seconds:900}],[]);
 assert.equal(m.agents[0].state,'unknown'); assert.match(m.agents[0].stateDetail,/stale.*900s/);}
// F6 orphan off board
{const {m,raw}=P([{name:'k',base_name:'k',parent_name:'ghost',tool:'claude',created_at:1,session_id:'s',status:'active'}],[]);
 assert.equal(m.agents.length,0); assert.equal(raw.diagnostics.orphanChildren[0].parent_name,'ghost');}
// F7 external namesake
{const roster=[{name:'nova',base_name:'nova',tool:'claude',created_at:1,status:'active'},{name:'atlas',base_name:'atlas',tool:'codex',created_at:2,status:'listening'}];
 const {m}=P(roster,[msg(1,'nova',{from:'nova',sender_kind:'instance',text:'req',delivered_to:['atlas']}),msg(2,'ext_atlas',{from:'atlas',sender_kind:'external',text:'ext',delivered_to:['nova'],intent:'ack',reply_to:'1'})]);
 assert.match(ev(m,'nova','req'),/acknowledged by atlas \(external\)/);
 assert.equal(m.agents.find(a=>a.name==='atlas').thread.some(t=>t.body==='ext'),false);
 assert.equal(m.agents.find(a=>a.name==='nova').thread.find(t=>t.body==='ext').from,'atlas (external)');}
// reset + dedup still
{const acc=new JournalAccumulator();acc.ingestLine(JSON.stringify({id:5,type:'x'}));acc.ingestLine('{"db_reset":true}');acc.ingestLine(JSON.stringify({id:5,type:'x'}));acc.ingestLine(JSON.stringify({id:5,type:'x'}));assert.equal(acc.events.length,1);assert.equal(acc.cursor,5);}
console.log('REVIEW_PROBES_OK');

// ---- Round 2 (nida #109) ----
const novaRow={name:'nova',base_name:'nova',tool:'claude',created_at:1,session_id:'s1',status:'active'};
const stop={id:10,type:'life',instance:'nova',data:{action:'stopped',snapshot:{created_at:1}}};
// R2.1 replacement session / negative evidence must not revive; compatible renewal does
assert.equal(P([novaRow],[stop,{id:11,type:'status',instance:'nova',data:{status:'active',session:'s2'}}]).m.agents[0].state,'disconnected');
assert.equal(P([novaRow],[stop,{id:11,type:'life',instance:'nova',data:{action:'launch_failed',status:'inactive'}}]).m.agents[0].state,'disconnected');
assert.equal(P([novaRow],[stop,{id:11,type:'life',instance:'nova',data:{action:'created'}},{id:12,type:'status',instance:'nova',data:{status:'active'}}]).m.agents[0].state,'disconnected');
assert.equal(P([novaRow],[stop,{id:11,type:'status',instance:'nova',data:{status:'listening',session:'s1'}}]).m.agents[0].state,'active'); // stop cleared; roster row state applies
// R2.2 backfilled same-device parent arrives after its reply
{const roster=[{name:'nova',base_name:'nova',tool:'claude',created_at:1,status:'active'}];
 const {m}=P(roster,[msg(101,'b:BOXE',{from:'b:BOXE',text:'ack',delivered_to:['a:BOXE'],intent:'ack',reply_to:'41',_relay:{id:42,short:'BOXE',device:'D1'}}),
                      msg(102,'a:BOXE',{from:'a:BOXE',text:'req',delivered_to:['nova'],_relay:{id:41,short:'BOXE',device:'D1'}})]);
 assert.match(ev(m,'nova','req'),/acknowledged by b:BOXE/);
 // conflicting full device ids under the same short: no link
 const {m:m2}=P(roster,[msg(101,'a:BOXE',{from:'a:BOXE',text:'req',delivered_to:['nova'],_relay:{id:41,short:'BOXE',device:'D1'}}),
                       msg(102,'b:BOXE',{from:'b:BOXE',text:'ack',delivered_to:['nova'],intent:'ack',reply_to:'41',_relay:{id:42,short:'BOXE',device:'D2'}})]);
 assert.match(ev(m2,'nova','req'),/routed/);
 // local forward reference still rejected
 const {m:m3}=P(roster,[msg(5,'x',{from:'x',text:'early',delivered_to:['nova'],intent:'ack',reply_to:'6'}),msg(6,'nova',{from:'nova',text:'later',delivered_to:['x']})]);
 assert.match(ev(m3,'nova','later'),/routed/);}
// R2.3 malformed shorts fail closed
{const roster=[{name:'nova',base_name:'nova',tool:'claude',created_at:1,status:'active'}];
 const evs=[msg(41,'nova',{from:'nova',text:'req',delivered_to:['b']}),msg(50,'b:X',{from:'b:X',text:'k',delivered_to:['nova'],intent:'ack',reply_to:'41:HOME',_relay:{id:42,short:'notAShort',device:'B'}})];
 assert.match(ev(P(roster,evs,{localDeviceShort:'HOME'}).m,'nova','req'),/routed/);
 const evs2=[msg(41,'nova',{from:'nova',text:'req',delivered_to:['b']}),msg(50,'b:BOXE',{from:'b:BOXE',text:'k',delivered_to:['nova'],intent:'ack',reply_to:'41:home',_relay:{id:42,short:'BOXE',device:'B'}})];
 assert.match(ev(P(roster,evs2,{localDeviceShort:'home'}).m,'nova','req'),/routed/);}
// R2.4 participant named "stale"
assert.equal(P([{name:'a',base_name:'a',tool:'codex',created_at:1,status:'active',status_context:'deliver:stale',description:'active: msg from stale'}],[]).m.agents[0].state,'active');
assert.equal(P([{name:'h',base_name:'h',tool:'adhoc',created_at:1,status:'inactive',status_context:'',description:'stale'}],[]).m.agents[0].state,'unknown');
console.log('REVIEW_PROBES_R2_OK');

// ---- Round 3 (vega #211, nida #224) ----
{const row={name:'nova',base_name:'nova',tool:'antigravity',created_at:1,session_id:'agy-s1',status:'active'};
 const st={id:10,type:'life',instance:'nova',data:{action:'stopped',snapshot:{created_at:1,session_id:'agy-s1'}}};
 // vega's minimal failing input
 assert.equal(P([row],[st,{id:11,type:'life',instance:'user',data:{action:'batch_launched',instances:['nova'],tool:'antigravity'}},{id:12,type:'status',instance:'nova',data:{status:'blocked',context:'pty:approval'}}]).m.agents[0].state,'disconnected');
 // sessionless status cannot revive a session-bound row
 assert.equal(P([row],[st,{id:11,type:'status',instance:'nova',data:{status:'active'}}]).m.agents[0].state,'disconnected');
 // batch_launched boundary blocks even a matching-session status
 assert.equal(P([row],[st,{id:11,type:'life',instance:'user',data:{action:'batch_launched',instances:['nova']}},{id:12,type:'status',instance:'nova',data:{status:'active',session:'agy-s1'}}]).m.agents[0].state,'disconnected');
 // bare `started` (session bind to existing row) is not a boundary
 assert.equal(P([row],[st,{id:11,type:'life',instance:'nova',data:{action:'started',tool:'antigravity',name:'nova'}},{id:12,type:'status',instance:'nova',data:{status:'active',session:'agy-s1'}}]).m.agents[0].state,'active');
 // unbound row may be revived by a sessionless status
 assert.equal(P([{...row,session_id:''}],[st,{id:11,type:'status',instance:'nova',data:{status:'listening'}}]).m.agents[0].state,'active');}
// B: placeholder created_at 0
{const {m}=P([{name:'p',base_name:'p',tool:'claude',created_at:0,status:'launching'}],[{id:1,type:'life',instance:'p',data:{action:'stopped',snapshot:{created_at:0}}}]);
 assert.equal(m.agents[0].incarnation,null); assert.equal(m.agents[0].state,'launching');}
// notes: adhoc label; launch_blocked remediation detail
{const {m}=P([{name:'v',base_name:'v',tool:'adhoc',created_at:3,status:'inactive'},{name:'polo',base_name:'polo',tool:'antigravity',created_at:4,status:'blocked',status_context:'launch_blocked',status_detail:''}],
   [{id:1,type:'life',instance:'polo',data:{action:'launch_blocked',status:'blocked',detail:'needs OAuth\n login'}}]);
 assert.equal(m.agents[0].provider,'AD-HOC'); assert.match(m.agents[1].stateDetail,/launch_blocked · needs OAuth login/);}
console.log('REVIEW_PROBES_R3_OK');

// ---- Round 4 (nida #264) ----
{const row={name:'nova',base_name:'nova',tool:'antigravity',created_at:1,session_id:'s',status:'active'};
 const st={id:10,type:'life',instance:'nova',data:{action:'stopped',snapshot:{created_at:1}}};
 const resume={id:12,type:'status',instance:'nova',data:{status:'active',session:'s'}};
 const foreignBatch={id:11,type:'life',instance:'user:BOXE',data:{action:'batch_launched',instances:['nova'],_relay:{id:101,short:'BOXE',device:'B'}}};
 assert.equal(P([row],[st,foreignBatch,resume]).m.agents[0].state,'active');
 const badBatch={id:11,type:'life',instance:'user:X',data:{action:'batch_launched',instances:['nova'],_relay:{short:'bad'}}};
 assert.equal(P([row],[st,badBatch,resume]).m.agents[0].state,'active');
 // a foreign member namespaced to its device is still a boundary for that device's row
 const remote={...row,name:'nova:BOXE',base_name:'nova:BOXE'};
 const rst={id:10,type:'life',instance:'nova:BOXE',data:{action:'stopped',snapshot:{created_at:1}}};
 assert.equal(P([remote],[rst,foreignBatch,{id:12,type:'status',instance:'nova:BOXE',data:{status:'active',session:'s'}}]).m.agents[0].state,'disconnected');}
{const polo={name:'polo',base_name:'polo',tool:'antigravity',created_at:1730000002,status:'blocked',status_context:'launch_blocked',status_detail:''};
 const old={id:1,type:'life',instance:'polo',ts:new Date(1730000001*1000).toISOString(),data:{action:'launch_blocked',detail:'old prompt'}};
 assert.doesNotMatch(P([polo],[old]).m.agents[0].stateDetail,/old prompt/);
 const cur={id:2,type:'life',instance:'polo',ts:new Date(1730000003*1000).toISOString(),data:{action:'launch_blocked',detail:'current prompt'}};
 assert.match(P([polo],[old,cur]).m.agents[0].stateDetail,/launch_blocked · current prompt/);
 const failed={id:3,type:'life',instance:'polo',ts:new Date(1730000004*1000).toISOString(),data:{action:'launch_failed',status:'inactive'}};
 const d=P([polo],[old,cur,failed]).m.agents[0].stateDetail;
 assert.doesNotMatch(d,/prompt/); assert.match(d,/launch_blocked/);}
console.log('REVIEW_PROBES_R4_OK');

// ---- Round 5 (nida #281): backfilled relay lifecycle order ----
{const polo={name:'polo:BOXE',base_name:'polo:BOXE',tool:'antigravity',created_at:1730000000,status:'blocked',status_context:'launch_blocked',status_detail:''};
 const ts=n=>new Date(n*1000).toISOString();
 const failed={id:100,type:'life',instance:'polo:BOXE',ts:ts(1730000005),data:{action:'launch_failed',batch_id:'b',_relay:{id:43,short:'BOXE',device:'B'}}};
 const blocked={id:101,type:'life',instance:'polo:BOXE',ts:ts(1730000004),data:{action:'launch_blocked',batch_id:'b',detail:'old prompt',_relay:{id:42,short:'BOXE',device:'B'}}};
 assert.doesNotMatch(P([polo],[failed]).m.agents[0].stateDetail,/prompt/);
 assert.doesNotMatch(P([polo],[failed,blocked]).m.agents[0].stateDetail,/prompt/, 'backfilled older origin event must not reappear');
 assert.match(P([polo],[failed,blocked]).m.agents[0].stateDetail,/launch_blocked/);
 // mirrored row: origin ts earlier than import-time created_at must not hide a current prompt
 const mirrored={...polo,created_at:1730009999};
 assert.match(P([mirrored],[{...blocked,id:100}]).m.agents[0].stateDetail,/old prompt/);}
console.log('REVIEW_PROBES_R5_OK');

// ---- Round 5b (nida #295): short collision across distinct devices falls back to observer order ----
{const polo={name:'polo:BOXE',base_name:'polo:BOXE',tool:'antigravity',created_at:1730000000,status:'blocked',status_context:'launch_blocked',status_detail:''};
 const blocked={id:100,type:'life',instance:'polo:BOXE',data:{action:'launch_blocked',detail:'prompt A',_relay:{id:50,short:'BOXE',device:'B1'}}};
 const failed={id:101,type:'life',instance:'polo:BOXE',data:{action:'launch_failed',_relay:{id:7,short:'BOXE',device:'B2'}}};
 assert.doesNotMatch(P([polo],[blocked,failed]).m.agents[0].stateDetail,/prompt A/);}
console.log('REVIEW_PROBES_R5B_OK');
// interactive leads join ad hoc; label them by their real harness, keep other ad-hoc peers as AD-HOC
{const {m}=P([{name:'claudelead',base_name:'claudelead',tool:'adhoc',created_at:5,status:'active'},{name:'codexlead',base_name:'codexlead',tool:'adhoc',created_at:6,status:'active'},{name:'v',base_name:'v',tool:'adhoc',created_at:7,status:'active'}],[]);
 const by=Object.fromEntries(m.agents.map(a=>[a.id.split('/').pop(),a.provider]));
 assert.equal(by.claudelead,'Claude Code'); assert.equal(by.codexlead,'Codex'); assert.equal(by.v,'AD-HOC');}
console.log('REVIEW_PROBES_LEAD_LABEL_OK');
// Work-table owners: "lead" maps to the crowned bird; a multi-owner cell goes to the first named participant
{const {distillBoardCards}=await import('./visual-beats.mjs');
 const agents=[{id:'s/claudelead',isLead:true},{id:'s/hone'},{id:'s/riko'}];
 const work=[{task:'Assembly',owner:'lead',state:'to do',artifact:'out/a.mp4'},{task:'Drafts',owner:'@hone, @riko',state:'doing',artifact:'d.md'},{task:'Prompts',owner:'@hone prompts, lead generation',state:'doing',artifact:'p.md'}];
 const by=Object.fromEntries(distillBoardCards({room:{work},agents,events:[],maxCards:10}).map(c=>[c.title.split(' ')[0],c.ownerId]));
 assert.equal(by.Assembly,'s/claudelead'); assert.equal(by.Drafts,'s/hone'); assert.equal(by.Prompts,'s/hone');}
console.log('REVIEW_PROBES_WORK_OWNER_OK');
