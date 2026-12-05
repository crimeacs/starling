/** Explicitly simulated content. No provider calls or event observation. */
export function createDemoModel(count=3) {
  count=[3,24,50].includes(Number(count))?Number(count):3;
  const providers=['Claude Code','Codex','Antigravity'];
  const variants=['copper','jade','cobalt'];
  // Small rooms show the three core states; larger rooms add the rarer, honest ones.
  const statePattern=count===3?['active','listening','blocked']:['active','listening','blocked','active','listening','inactive','active','launching','disconnected','listening','active','unknown'];
  const tasks=[
    'Fix message delivery across a restart','Review the delivery patch','Verify the three-harness exchange',
    'Bound the journal accumulator','Render 50-agent roster filters','Audit relay provenance joins',
    'Wire SSE stream into the board','Check native child visibility','Draft the release notes',
  ];
  const artifacts=['src/hooks/common.rs','review/thread-17','validation/v2-acceptance.test.mjs','adapter/project-hcom.mjs','ui/swarm-ui.mjs','bridge/live-starling-server.mjs'];
  const threads=['delivery','v2-ui','v2-verify','v2-bridge'];
  const sharedThread=[
    {id:'101',replyId:'101',thread:'delivery',from:'Claude Code → Codex',kind:'request',body:'Can you review the inbox acknowledgement after a session restart?',evidence:'simulated · replied by Codex'},
    {id:'102',replyId:'102',thread:'delivery',from:'Codex → Claude Code',kind:'review',body:'The acknowledgement needs the incarnation captured before reading the inbox.',evidence:'simulated · acknowledged by Claude Code'},
    {id:'103',replyId:'103',thread:'v2-verify',from:'Claude Code → Antigravity',kind:'resolution',body:'Updated the guard. Please run the regression and report its actual result.',evidence:'simulated · routed to Antigravity (no acknowledgement observed)'},
    {id:'104',replyId:null,thread:'v2-ui',from:'Antigravity:BOXE → Claude Code',kind:'inform',body:'Relayed note with malformed provenance; reply is disabled rather than guessed.',evidence:'simulated · unverified'},
  ];
  const room={
    goal:'Simulated: ship a scale-ready Starling board for 20–50 agents without inventing completion or children.',
    finishedMeans:['ui/validate-ui.mjs passes all groups','50-agent render stays under the latency budget','Every finding from cross-harness review is resolved and re-verified'],
    decisions:['onSend keeps (target, body) and adds optional meta as a third argument','children:null means unknown and is never shown as zero','Routing receipts are never shown as acknowledgements'],
    openRequests:[
      {eventId:201,from:'Claude Code',thread:'v2-verify',body:'OPEN HELP REQUEST: audit the reply-to provenance edge cases.',claimedBy:'Antigravity',status:'claimed'},
      {eventId:202,from:'Codex',thread:'v2-bridge',body:'OPEN HELP REQUEST: need a peer to replay a db_reset against the live stream.',claimedBy:null,status:'open'},
    ],
    threads:threads.map((name,i)=>({name,messageCount:[2,1,1,0][i],unacknowledgedCount:[0,1,1,0][i]})),
    handoffs:[{eventId:203,from:'Codex',to:['Claude Code'],thread:'v2-ui',artifact:'adapter/room-brief.mjs',nextAction:'Render the room banner from this shape',acknowledgedBy:['Claude Code']}],
  };
  return {title:'Swarm',demo:true,room,agents:Array.from({length:count},(_,i)=>{
    const p=providers[i%3],n=Math.floor(i/3)+1,state=statePattern[i%statePattern.length];
    return {
      id:'demo-room/agent-'+i,incarnation:1,sessionId:state==='disconnected'?'':'demo-session-'+i,
      name:count===3?p:`${p} #${n}`,provider:p,variant:variants[i%3],state,
      stateDetail:{active:'Preparing the change.',listening:'Waiting for the next review request.',blocked:'Needs clarification about the acceptance check.',inactive:'Between turns.',launching:'Starting up.',disconnected:'Participation stop recorded.',unknown:'Stale status evidence.'}[state],
      observedAt:'demo snapshot',task:count===3?tasks[i]:tasks[i%tasks.length],artifact:artifacts[i%artifacts.length],
      resolution:i===0?'Review finding addressed; verification remains pending.':'',
      children:i%3===0?[{id:'child-'+i+'-1',name:'Claude Code Subagent #1',state:'listening'},{id:'child-'+i+'-2',name:'Claude Code Subagent #2',state:'active'}]:null,
      thread:i<3?sharedThread:[],
    };
  })};
}
