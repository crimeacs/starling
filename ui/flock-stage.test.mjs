// Regression checks for the stage's acceptance badge and AMS telemetry. They mount the real
// mountFlockStage on a recording canvas (no browser) and drive its own hover and click handlers,
// so they cover what the stage writes and what it hands the host, not how it looks.
// Run: node ui/flock-stage.test.mjs   (prints FLOCK_STAGE_OK, exits 0)
import assert from 'node:assert/strict';

let nextFrame = null;
globalThis.window = { devicePixelRatio: 1 };
globalThis.matchMedia = query => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {} });
globalThis.requestAnimationFrame = fn => { nextFrame = fn; return 1; };
globalThis.cancelAnimationFrame = () => { nextFrame = null; };
const { mountFlockStage } = await import('./flock-stage.mjs');
const { starlingPalette, STARLING_GRID } = await import('./starling.mjs');

/** A mounted stage plus what it wrote in its last frame: every text, and how many check / bare '?' glyphs. */
function mount(model, opts = { resetEdges: true }) {
  const words = [];
  const drawn = { checks: 0, bareQuestions: 0, scales: [], birds: [], rings: [], dashes: 0, plumage: [] };
  const listeners = {};
  const picks = [];
  const gradient = () => ({ colors: [], addColorStop(_offset, color) { this.colors.push(color); } });
  let plumage = null;
  let previousTranslate = null, lastTranslate = null, lastMove = null;
  const ctx = new Proxy({
    measureText: text => ({ width: String(text).length * 6 }),
    fillText: (text, x, y) => { words.push({ text: String(text), x, y }); },
    filter: 'none',
    save: () => filters.push(ctx.filter),
    restore: () => { plumage = null; ctx.filter = filters.pop(); },
    translate: (x, y) => {
      previousTranslate = lastTranslate;
      lastTranslate = { x, y };
      if (x === -STARLING_GRID / 2 && y === -STARLING_GRID / 2) {
        plumage = { filter: ctx.filter, colors: [] };
        drawn.plumage.push(plumage);
      }
    },
    fill: () => {
      if (plumage) plumage.colors.push(...(ctx.fillStyle.colors || [ctx.fillStyle]));
    },
    scale: (x, y) => {
      if (Math.abs(x) !== y || y >= 1) return;
      drawn.scales.push(y);
      if (previousTranslate && lastTranslate?.x === 0) {
        drawn.birds.push({ x: previousTranslate.x, y: previousTranslate.y + lastTranslate.y });
      }
    },
    moveTo: (x, y) => { lastMove = { x, y }; },
    lineTo: (x, y) => {
      if (x === 4.2 && y === -3) drawn.checks++;
      if (ctx.lineWidth === 1.6 && lastMove?.y === y && Math.abs(Math.abs(lastMove.x - x) - 4) < 0.0001) drawn.dashes++;
    }, // the last stroke of drawGlyph's check
    arc: (x, y, r, a0) => {
      if (x === 0 && y === -2 && r === 2.5 && Math.abs(a0 - Math.PI * 0.95) < 1e-6) drawn.bareQuestions++;
      if (r > 16 && a0 === 0 && ['#f6bb42', '#e59c0e'].includes(ctx.strokeStyle)) drawn.rings.push({ x, y, r });
    },
    createLinearGradient: gradient,
    createRadialGradient: gradient,
  }, { get: (own, key) => own[key] ?? (() => {}) });
  const filters = [];
  const canvas = {
    style: {},
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 860 }),
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener() {},
  };
  const stage = mountFlockStage(canvas, { onSelect: (id, meta) => picks.push({ id, meta }) });
  let clock = performance.now();
  const paint = () => {
    if (!nextFrame) return;
    const frame = nextFrame;
    nextFrame = null;
    words.length = 0;
    drawn.checks = 0;
    drawn.bareQuestions = 0;
    drawn.scales.length = 0;
    drawn.birds.length = 0;
    drawn.rings.length = 0;
    drawn.dashes = 0;
    drawn.plumage.length = 0;
    clock += 1000;
    frame(clock);
  };
  const update = (next, nextOpts = { resetEdges: true }) => { stage.update(next, nextOpts); paint(); };
  const at = text => words.find(w => w.text === text) || assert.fail(`"${text}" was not drawn: ${JSON.stringify(words.map(w => w.text))}`);
  const hoverAt = (x, y) => { listeners.mousemove({ clientX: x, clientY: y }); paint(); return words.map(w => w.text); };
  const clickAt = (x, y) => { listeners.click({ clientX: x, clientY: y }); paint(); return picks.at(-1); };
  const hover = text => { const w = at(text); return hoverAt(w.x + 2, w.y); };
  const click = text => { const w = at(text); return clickAt(w.x + 2, w.y)?.meta; };
  const leave = () => { listeners.mouseleave?.(); paint(); };
  update(model, opts);
  return { stage, canvas, words, drawn, picks, update, at, hoverAt, clickAt, hover, click, leave, texts: () => words.map(w => w.text) };
}

const card = (over = {}) => ({ id: 'gate', title: 'Parser Work', thread: 'parser', lane: 'done', ownerId: 'room/owner', ...over });
const board = (...cards) => ({ agents: [], board: cards });

// Stall poses preserve the theme's harness palette on adults and native children.
{
  const originalMedia = globalThis.matchMedia;
  try {
    for (const theme of ['light', 'dark']) {
      globalThis.matchMedia = query => ({
        matches: query.includes('reduce') || theme === 'dark',
        addEventListener() {}, removeEventListener() {},
      });
      for (const variant of ['jade', 'copper', 'cobalt']) {
        const child = { id: 'child', name: 'Child', state: 'listening' };
        const adult = { id: 'adult', name: 'Adult', variant, state: 'listening', children: [child] };
        const s = mount({
          agents: [adult], board: [],
          stalls: [{ agentId: 'adult' }, { agentId: 'child', parentId: 'adult', kind: 'fledgling' }],
        });
        const palette = starlingPalette(variant, theme);
        const rgb = palette.body.slice(1).match(/../g).map(hex => parseInt(hex, 16)).join(',');
        const [fledgling, bird] = s.drawn.plumage;
        assert.equal(bird.filter, 'none', `${theme} ${variant} adult retains its hue`);
        assert.equal(fledgling.filter, 'none', `${theme} ${variant} fledgling retains its hue`);
        assert.ok(bird.colors.some(color => color === palette.body || color.startsWith(`rgba(${rgb},`)));
        assert.ok(fledgling.colors.includes(palette.belly));
        s.stage.destroy();
      }
    }
  } finally {
    globalThis.matchMedia = originalMedia;
  }
}

// The raw model ID controls bird size in the actual stage. Conflicting display badges and effort
// have no impact. Size is recalculated when a session changes models.
{
  const ids = ['gpt-6.2-astra', 'gpt-6.2-sol', 'claude-opus-5-5', 'claude-sonnet-4-6', 'claude-3-5-haiku', 'gemini-3.1-pro', 'gemini-3-flash', null];
  const agents = ids.map((model, i) => ({ id: `room/model-${i}`, variant: 'jade', state: 'listening', model, modelBadge: 'Astra (high)' }));
  const s = mount({ agents, board: [] });
  const scales = s.drawn.scales.slice();
  assert.equal(scales.length, agents.length);
  assert.ok(scales[0] > scales[1] && scales[2] > scales[3] && scales[3] > scales[4] && scales[5] > scales[6]);
  assert.equal(scales[1], scales[7]);
  s.update({ agents: agents.map((a, i) => i === 0 ? { ...a, model: 'gpt-6.2-sol' } : a), board: [] });
  assert.equal(s.drawn.scales[0], s.drawn.scales[1]);
  s.update({ agents: agents.map((a, i) => i === 0 ? { ...a, modelTier: 1 } : a), board: [] });
  assert.ok(s.drawn.scales[0] < s.drawn.scales[1]);
  s.stage.destroy();
}

// 1. The ✓ is the acceptance, not the lane. A recorded acceptance carries it everywhere.
{
  const accepted = card({ badge: '✓', judgedBy: 'room/judge', verifiedBy: 'room/judge', counterfactuals: 1,
    candidates: [{ by: 'room/owner', summary: 'Count rows', seq: 1 }], objections: [], ideaBasinRisk: false });
  const s = mount(board(accepted));
  const checksAccepted = s.drawn.checks;
  const tip = s.hover('Parser');
  assert.ok(tip.includes('Done ✓'), `accepted card: hover pill, got ${JSON.stringify(tip)}`);
  assert.ok(tip.some(t => t.includes('Judged: @judge')) && tip.some(t => t.includes('1 counterfactual')), 'accepted card: judge and counterfactual count on hover');
  const meta = s.click('Parser');
  assert.equal(meta.cardId, 'gate');
  assert.equal(meta.card.badge, '✓', 'a recorded acceptance still carries ✓ to the host');
  for (const key of ['judgedBy', 'candidates', 'objections', 'counterfactuals', 'ideaBasinRisk']) {
    assert.deepEqual(meta.card[key], accepted[key], `click metadata carries ${key}`);
  }
  s.leave();

  // The same card as a replay frame from before the verdict: still in Done, badge explicitly null.
  const early = card({ badge: null });
  s.update({ agents: [], board: [accepted] }, { resetEdges: true, timelineEvent: { seq: 0, beatKind: 'sync', boardAt: [early] } });
  assert.equal(checksAccepted - s.drawn.checks, 1, 'no check glyph on a Done card whose badge is explicitly null');
  const earlyTip = s.hover('Parser');
  assert.ok(earlyTip.includes('Done') && !earlyTip.some(t => t.includes('✓')), `explicit null: no ✓ on hover, got ${JSON.stringify(earlyTip)}`);
  assert.equal(s.click('Parser').card.badge, null, 'explicit null: no ✓ handed to the host');
  s.leave();

  // A board that says nothing about badges keeps the old reading: Done means accepted.
  s.update(board(card()));
  assert.equal(s.drawn.checks, checksAccepted, 'absent badge: check glyph as before');
  assert.ok(s.hover('Parser').includes('Done ✓'), 'absent badge: Done ✓ on hover');
  assert.equal(s.click('Parser').card.badge, '✓');
  s.stage.destroy();
}

// 2. The idea-basin count and the objection shown are those against the current candidate.
{
  const candidates = [{ by: 'room/author', summary: 'first', seq: 1 }, { by: 'room/author', summary: 'second', seq: 4 }];
  const objection = (seq, reason) => ({ by: 'room/judge', reason, seq });
  const s = mount(board(card({ lane: 'review', candidates, objections: [objection(3, 'issue with candidate one')], ideaBasinRisk: false })));
  let tip = s.hover('Parser');
  assert.ok(!tip.some(t => /Objection|Rejected|candidate one/.test(t)), `an objection answered by a newer candidate is not shown as current: ${JSON.stringify(tip)}`);
  s.leave();

  s.update(board(card({ lane: 'review', candidates,
    objections: [objection(3, 'issue with candidate one'), objection(6, 'duplicate'), objection(7, 'missing rows')], ideaBasinRisk: true })));
  tip = s.hover('Parser');
  assert.ok(tip.some(t => t.startsWith('Idea-basin risk (2 rejections)')), `two rejections of the current candidate, not three: ${JSON.stringify(tip)}`);
  s.leave();

  s.update(board(card({ lane: 'doing', objections: [objection(3, 'retry sends twice')] })));
  tip = s.hover('Parser');
  assert.ok(tip.some(t => t.startsWith('Objection from @judge: retry sends twice')), `no candidate on record: the latest objection is current: ${JSON.stringify(tip)}`);
  s.leave();

  s.update(board(card({ lane: 'doing', ideaBasinRisk: true })));
  tip = s.hover('Parser');
  assert.ok(tip.some(t => t.startsWith('Idea-basin risk · Propose')), `risk without an archive: no rejection count is invented: ${JSON.stringify(tip)}`);
  s.leave();

  // Only real objection records are counted or described: one that gives its reason.
  const hintOf = fields => {
    s.update(board(card({ lane: 'review', ...fields })));
    const hint = s.hover('Parser').find(t => /^(Objection|Rejected|Idea-basin)/.test(t)) ?? null;
    s.leave();
    return hint;
  };
  const junk = [[], {}, { by: 'room/judge' }, { by: 'room/judge', reason: '  ', seq: 2 }, 'REJECT', 7, null];
  assert.equal(hintOf({ objections: [{}] }), null, 'an empty record is not a rejection');
  assert.equal(hintOf({ objections: junk }), null, 'entries without a reason describe nothing');
  assert.equal(hintOf({ ideaBasinRisk: true, objections: [[], {}] }), 'Idea-basin risk · Propose a fresh CANDIDATE', 'the risk flag stands, but invalid entries are not counted');
  assert.equal(hintOf({ objections: [{ by: 'room/judge', reason: 'REJECT', seq: 2 }] }), 'Rejected by @judge · Click to inspect', 'a recorded bare verdict is still a rejection');
  assert.ok(hintOf({ ideaBasinRisk: true, objections: [...junk, objection(6, 'duplicate'), {}, objection(7, 'missing rows')] })
    .startsWith('Idea-basin risk (2 rejections)'), 'two real records among junk count as two');
  assert.equal(hintOf({ candidates: [{ seq: 9 }, [], 'second'], objections: [objection(3, 'missing rows')] }), 'Objection from @judge: missing rows',
    'a candidate entry with no summary answers nothing');
  for (const counterfactuals of [2.7, -1, '3', true, Infinity]) {
    s.update(board(card({ lane: 'review', counterfactuals })));
    assert.ok(!s.hover('Parser').some(t => t.includes('counterfactual')), `counterfactuals ${String(counterfactuals)} is not a count`);
    s.leave();
  }
  s.stage.destroy();
}

// 3. The AMS record is read by type. A valid one shows its counts; malformed values stay unknown.
{
  const s = mount({ ...board(card({ badge: '✓' })), ams: { phase: 'prove', topology: 'phased', couplingRatio: 0.3, groupthinkRisk: false,
    candidateCount: 2, independentJudges: 1, counterfactualCount: 6, ideaBasinCards: [] } });
  let tip = s.hover('Prove').join(' | ');
  assert.ok(tip.includes('AMS · Prove Phase') && tip.includes('Phased'), tip);
  for (const fact of ['2 candidates', '1 outside judge', '6 counterfactuals', 'Coupling 30%']) assert.ok(tip.includes(fact), `${fact} in ${tip}`);
  s.leave();

  s.update({ ...board(card({ badge: '✓' })), ams: { phase: 'explore', candidateCount: true, independentJudges: true, counterfactualCount: '4',
    couplingRatio: true, groupthinkRisk: 'true', ideaBasinCards: [null, false, {}, 7, ''] } });
  tip = s.hover('Explore').join(' | ');
  assert.ok(tip.includes('AMS · Explore Phase') && tip.includes('Decoupled exploration'), tip);
  assert.ok(!/\d+ candidate|outside judge|\d+ counterfactual|Coupling|Repeated rejections|At risk|groupthink/.test(tip), `malformed values paint no metric and no warning: ${tip}`);
  s.leave();

  s.update({ ...board(card({ badge: '✓' })), ams: { phase: 'prove', candidateCount: 2.5, independentJudges: -1, counterfactualCount: Infinity, couplingRatio: 1.5 } });
  tip = s.hover('Prove').join(' | ');
  assert.ok(!/\d+ candidate|outside judge|\d+ counterfactual|Coupling/.test(tip), `a count is a whole number and a ratio lies in 0..1: ${tip}`);
  s.leave();

  // Values that cannot even be converted (JSON can carry them) must not stop the paint.
  const hostile = '{"toString":null}';
  s.update({ ...board(card({ badge: '✓' })), ams: JSON.parse(`{"phase":"prove","topology":${hostile},"candidateCount":${hostile},"couplingRatio":${hostile},"ideaBasinCards":[${hostile}]}`) });
  tip = s.hover('Prove').join(' | ');
  assert.ok(tip.includes('AMS · Prove Phase') && !/candidate ·|Coupling|At risk/.test(tip), tip);
  s.leave();

  for (const ams of [JSON.parse(`{"phase":${hostile}}`), { phase: 7 }, { phase: 'ship' }, 'prove', [], null, undefined]) {
    s.update({ ...board(card({ badge: '✓' })), ams });
    assert.ok(!s.texts().some(t => ['Explore', 'Prove', 'Judge', 'Backtrack'].includes(t)), `no capsule for ${JSON.stringify(ams)}`);
  }

  // The same rule for a card's own proof fields.
  s.update(board(JSON.parse(`{"id":"gate","title":"Parser Work","lane":"review","counterfactuals":true,"judgedBy":${hostile},
    "candidates":"x","objections":[null,"x",{"by":${hostile},"reason":${hostile},"seq":${hostile}}],"ideaBasinRisk":"true"}`)));
  tip = s.hover('Parser').join(' | ');
  assert.ok(!/Judged|counterfactual|Idea-basin|Objection|Rejected|\[object/.test(tip), `malformed proof fields stay unknown: ${tip}`);
  s.stage.destroy();
}

// 4. Tasteful emoji cues replace bare '?'/'!', outer badge rim hit-tests & quotes open questions, and click opens Inspector.
{
  const flockModel = {
    agents: [
      { id: 'agy', name: 'Antigravity', variant: 'cobalt', isLead: true, state: 'active', liveActivity: 'editing ui/flock-stage.mjs' },
      { id: 'ask-bird', name: 'Orin', variant: 'cobalt', state: 'blocked', task: 'Fallback task' },
      { id: 'rev-bird', name: 'Codex', variant: 'jade', state: 'active', task: 'Reviewing bridge' },
      { id: 'search-bird', name: 'Fable', variant: 'copper', state: 'active', liveActivity: 'rg hitTest ui/' },
    ],
    board: [
      { id: 'c-ask', title: 'Project Setup', thread: 'v2-verify', lane: 'todo', badge: '?', waitingOn: 'input', ownerId: 'ask-bird', progress: 15 },
      { id: 'c-rev', title: 'Bridge Sync', thread: 'v2-bridge', lane: 'review', badge: '!', waitingOn: 'rework', reviewerId: 'rev-bird', ownerId: 'agy', progress: 75 },
    ],
    room: {
      openRequests: [
        { from: 'Orin', status: 'open', claimedBy: null, thread: 'v2-verify', body: 'OPEN HELP REQUEST [thread: v2-verify]: Should we keep the amber rim on light mode?' },
        { from: 'Orin', status: 'closed', claimedBy: null, thread: 'v2-verify', body: 'Old closed question that must never show' },
        { from: 'Codex', status: 'open', claimedBy: 'agy', thread: 'v2-bridge', body: 'Already claimed request must not show as unanswered' },
      ],
    },
  };
  const s = mount(flockModel);
  assert.equal(s.drawn.bareQuestions, 0, 'no bare "?" glyph is ever painted for asking birds or header pills');
  assert.ok(!s.texts().some(text => ['💬', '👀', '🛠️', '🔎'].includes(text)), 'quiet stage poses keep the activity labels on hover');

  // Hovering the outer edge of the '💬' ring badge (outside 0.62 * size!) hits the badge and explains what it means + what clicking does.
  const askBadge = s.drawn.rings.at(-1);
  const badgeTip = s.hoverAt(askBadge.x + askBadge.r + 2, askBadge.y).join(' | ');
  assert.equal(s.canvas.style.cursor, 'pointer', 'outer half of ring badge has pointer cursor');
  assert.ok(badgeTip.includes('💬 Asking for Input') && badgeTip.includes('Needs reply'), `badge header: ${badgeTip}`);
  assert.ok(badgeTip.includes('Should we keep the amber rim on light mode?'), `quotes stripped open question: ${badgeTip}`);
  assert.ok(!badgeTip.includes('OPEN HELP REQUEST') && !badgeTip.includes('Old closed question'), `strips routing prefix and ignores closed: ${badgeTip}`);
  assert.ok(badgeTip.includes('Click bird to open question & reply in Inspector'), `action hint: ${badgeTip}`);

  // Clicking right on that outer badge edge tells the host to open the Inspector on the bird's active card/thread.
  const picked = s.clickAt(askBadge.x + askBadge.r + 2, askBadge.y);
  assert.equal(picked.id, 'ask-bird');
  assert.equal(picked.meta.badge, 'asking');
  assert.equal(picked.meta.openInspector, true);
  assert.equal(picked.meta.activeCardId, 'c-ask');
  assert.equal(picked.meta.openThread, 'v2-verify');
  assert.equal(picked.meta.cardId, null, 'clicking a bird badge keeps cardId null so stage card focus is distinct');
  s.leave();

  // Hovering the '👀' reviewing badge explains the peer review role.
  const revBadge = s.drawn.birds.at(-2);
  const revTip = s.hoverAt(revBadge.x, revBadge.y).join(' | ');
  assert.ok(revTip.includes('👀 Reviewing Candidate') && revTip.includes('Bridge Sync') && revTip.includes('Click bird to inspect review thread & proof'), revTip);
  s.leave();

  // R4: cards that wait on a bird are the swarm's queue, in plain ink: no warning cue, no "Needs
  // Attention". Its hover counts the queue and names the cards by their own titles, not their tags.
  assert.ok(!s.texts().includes('⚠️'), `no warning for cards a bird handles: ${s.texts().join(' | ')}`);
  const headerFigures = st => {
    const slash = st.at('/');
    return st.words.filter(w => Math.abs(w.y - slash.y) < 0.01 && /^\d$/.test(w.text)).sort((a, b) => a.x - b.x);
  };
  const queueFigure = headerFigures(s)[0];
  assert.equal(queueFigure.text, '2', 'the queue counter sits left of done/total');
  const queueTip = s.hoverAt(queueFigure.x, queueFigure.y - 4).join(' ');   // wrapped lines read as one text
  assert.ok(queueTip.includes('Waiting in the swarm') && queueTip.includes('2 waiting'), queueTip);
  assert.ok(queueTip.includes('1 waiting for a reply · 1 being fixed'), queueTip);
  assert.ok(queueTip.includes('Project Setup (needs reply) Bridge Sync (changes requested)'), queueTip);
  assert.ok(!queueTip.includes('Needs Attention') && !queueTip.includes('⚠️'), queueTip);
  assert.equal(s.canvas.style.cursor, 'pointer');
  s.clickAt(queueFigure.x, queueFigure.y - 4);
  assert.deepEqual(s.stage.focus(), { queue: true }, 'a click narrows the board to the swarm queue');
  s.clickAt(queueFigure.x, queueFigure.y - 4);
  assert.equal(s.stage.focus(), null);
  s.leave();

  // Reviews are counted by who holds them; an accepted head waits for its merge; a "!" the owner
  // raised on a card that waits for a verdict is not a request for changes.
  const reviewing = mount({
    agents: flockModel.agents,
    board: [
      { id: 'r1', title: 'Share List', label: 'EDIT-E r2 fixes', lane: 'review', badge: '⇄', waitingOn: 'review', ownerId: 'agy', reviewerId: 'room/vire', awaitingId: 'room/vire',
        review: { state: 'with', reviewer: 'vire', item: 'i1' } },
      { id: 'r2', title: 'Good First', label: 'Drop rider alert issue', lane: 'review', badge: '!', waitingOn: 'review', ownerId: 'agy', reviewerId: 'room/vire', awaitingId: 'room/vire' },
      { id: 'r3', title: 'Templates', lane: 'review', badge: '⇄', waitingOn: 'review', ownerId: 'agy', reviewerId: 'room/lead', review: { state: 'queued', item: 'i3' } },
      { id: 'r4', title: 'Contributing', lane: 'review', badge: null, waitingOn: 'merge', ownerId: 'agy', reviewerId: 'room/vire' },
    ],
  });
  assert.ok(!reviewing.texts().includes('⚠️'), 'four cards in review raise no warning');
  const reviewFigure = headerFigures(reviewing)[0];
  assert.equal(reviewFigure.text, '4');
  const reviewTip = reviewing.hoverAt(reviewFigure.x, reviewFigure.y - 4).join(' ');
  assert.ok(reviewTip.includes('4 in review · 2 with @vire · 1 unassigned · 1 accepted, waiting for the merge'), reviewTip);
  assert.ok(reviewTip.includes('EDIT-E r2 fixes (in review) Drop rider alert issue (in review) Templates (in review) · +1 more'), reviewTip);
  assert.ok(!reviewTip.includes('changes requested'), reviewTip);
  reviewing.stage.destroy();

  // The warning is the rider's: a Rider card, and a review no bird can take. It says what to decide.
  const riders = mount({
    agents: flockModel.agents,
    board: [
      { id: 'work-1', workType: 'human', title: 'Publish the launch post now or after the film?', detail: 'Publish the launch post now, or hold it until the film is cut and link the film from it?', label: 'Publish now or after the film?', requestedBy: 'wick', lane: 'todo', badge: '?', ownerId: null },
      { id: 's1', title: 'Good First', label: 'Drop rider alert issue', lane: 'review', badge: '⇄', waitingOn: 'review', ownerId: 'agy',
        review: { state: 'stuck', reason: 'capacity', text: 'Every bird that could judge "Drop rider alert issue" is out of capacity until Thu 03:28 (@sable, @vire).', decide: 'Wait for the reset, add a bird on another provider or ask @lead for the verdict.' } },
      { id: 'q1', title: 'Templates', lane: 'review', badge: '⇄', waitingOn: 'review', ownerId: 'agy', reviewerId: 'rev-bird' },
    ],
  });
  const warn = riders.at('⚠️');
  const [queueCount, riderCount] = headerFigures(riders);
  assert.deepEqual([queueCount.text, riderCount.text], ['1', '2'], 'one card with a bird, two for the rider');
  const riderTip = riders.hoverAt(warn.x, warn.y).join(' ');
  assert.ok(riderTip.includes('⚠️ Your decision') && riderTip.includes('2 for you'), riderTip);
  assert.ok(riderTip.includes('@wick asks you: Publish the launch post now, or hold it until the film is cut and link the film from it?'), `the question is shown whole: ${riderTip}`);
  assert.ok(riderTip.includes('is out of capacity until Thu 03:28 (@sable, @vire). Wait for the reset, add a bird on another provider or ask @lead for the verdict.'), riderTip);
  assert.ok(!riderTip.includes('Needs Attention'), riderTip);
  riders.clickAt(warn.x, warn.y);
  assert.deepEqual(riders.stage.focus(), { rider: true });
  riders.leave();
  riders.stage.destroy();

  // Replay isolation + hostile inputs: replay does not borrow live openRequests, and {'toString':null} never throws.
  const hostile = '{"toString":null}';
  s.update(
    JSON.parse(`{"agents":[{"id":"ask-bird","name":${hostile},"variant":"cobalt","state":"blocked","task":${hostile}}],
      "board":[{"id":"c-ask","title":"Project Setup","lane":"todo","badge":"?","waitingOn":"input","ownerId":"ask-bird"}],
      "room":{"openRequests":[null,"x",{"from":${hostile},"status":"open","body":${hostile}},{"from":"ask-bird","status":"open","body":"Live-only question"}]}}`),
    { resetEdges: true, replay: true },
  );
  const replayBadge = s.drawn.rings.at(-1);
  const replayTip = s.hoverAt(replayBadge.x + 6, replayBadge.y).join(' | ');
  assert.ok(!replayTip.includes('Live-only question') && !replayTip.includes('[object'), `replay never leaks live openRequests or hostile objects: ${replayTip}`);

  // 5. Judge counterfactuals (#5161): fallback board safety, empty-row shadow, reviewer thread priority, compact 👀, & idle rework ⚠️.
  // 5a. Fallback board (no explicit board) survives [null], {toString:null}, ignores closed requests, and never leaks live room in replay.
  s.update(
    JSON.parse(`{"agents":[{"id":"a1","name":"Alpha","variant":"cobalt","state":"listening","task":${hostile}}],
      "room":{"openRequests":[null,{"from":${hostile},"status":"open","body":${hostile}},{"from":"Alpha","status":"closed","body":"Closed old"},{"from":"Alpha","status":"open","thread":"live-q","body":"Live question"}]}}`),
    { resetEdges: true, replay: true },
  );
  assert.ok(!s.texts().some(t => /Closed|live-q|Live question|\[object/i.test(t)), `fallback board in replay ignores closed & live-only requests: ${JSON.stringify(s.texts())}`);

  // 5b. An empty/thread-only open row never hides a real question for the same sender & thread; reviewer 👀 opens review thread, not unrelated question.
  s.update({
    agents: [
      { id: 'ask-bird', name: 'Orin', variant: 'cobalt', state: 'blocked' },
      { id: 'rev-bird', name: 'Codex', variant: 'jade', state: 'active' },
      { id: 'idle-owner', name: 'Lead', variant: 'copper', state: 'listening' },
    ],
    board: [
      { id: 'c-ask', title: 'Project Setup', thread: 'v2-verify', lane: 'todo', badge: '?', waitingOn: 'input', ownerId: 'ask-bird' },
      { id: 'c-rev', title: 'Bridge Sync', thread: 'v2-bridge', lane: 'review', reviewerId: 'rev-bird', ownerId: 'ask-bird' },
      { id: 'c-rework', title: 'Tasteful Cues', thread: 'tasteful-cues', lane: 'doing', badge: '!', waitingOn: 'rework', ownerId: 'idle-owner', objections: [{ by: 'room/nida', reason: 'Fix badge hit priority', seq: 2 }] },
    ],
    room: {
      openRequests: [
        { from: 'Orin', status: 'open', thread: 'v2-verify', body: '' },
        { from: 'Orin', status: 'open', thread: 'v2-verify', body: 'Real second question?' },
        { from: 'Codex', status: 'open', thread: 'unrelated-help', body: 'Unrelated question from Codex' },
      ],
    },
  });
  const orinAsk = s.drawn.rings.at(-1);
  assert.ok(s.hoverAt(orinAsk.x, orinAsk.y).join(' | ').includes('Real second question?'), 'empty open row does not hide next valid question');
  const codexEye = s.drawn.birds.at(-2);
  const revPick = s.clickAt(codexEye.x, codexEye.y);
  assert.equal(revPick.meta.badge, 'reviewing');
  assert.equal(revPick.meta.openThread, 'v2-bridge', 'clicking 👀 opens the review card thread, never an unrelated open question');
  // Idle owner of a rework card wears '⚠️' (Changes Requested · Idle), never a fake '⚡' working badge.
  const birdRework = s.at('↺');
  const reworkTip = s.hoverAt(birdRework.x, birdRework.y).join(' | ');
  assert.ok(reworkTip.includes('Changes Requested') && reworkTip.includes('Idle · Needs rework') && reworkTip.includes('Fix badge hit priority'), reworkTip);
  s.leave();

  // 5c. Compact flock (>= 9 agents) still paints 👀 on a reviewing bird, 💬 on an asking bird, AND 🛠️/🔎/⚡ on working birds!
  const nineAgents = Array.from({ length: 9 }, (_, i) => ({
    id: `p${i}`,
    name: `Peer ${i}`,
    variant: i === 1 ? 'jade' : i === 2 ? 'copper' : 'cobalt',
    state: i === 0 ? 'blocked' : (i === 1 || i === 2) ? 'active' : 'listening',
    ...(i === 2 ? { liveActivity: 'editing bridge/live-starling-server.mjs' } : {}),
    ...(i === 3 ? { children: [{ name: 'Sub #1', state: 'active' }] } : {}),
  }));
  s.update({
    agents: nineAgents,
    board: [
      { id: 'k1', title: 'Ask', lane: 'todo', badge: '?', waitingOn: 'input', ownerId: 'p0' },
      { id: 'k2', title: 'Audit', lane: 'review', reviewerId: 'p1', ownerId: 'p4' },
      { id: 'k3', title: 'Queued Slice', lane: 'todo', ownerId: 'p5', progress: 10 },
      { id: 'k4', title: 'Finished Slice', lane: 'done', badge: '✓', ownerId: 'p6', judgedBy: 'p7', progress: 100 },
    ],
  });
  const activeParent = s.drawn.birds.at(-6);
  assert.ok(s.hoverAt(activeParent.x, activeParent.y).includes('Working'), 'compact stage identifies parents with active fledglings');
  s.leave();
  assert.equal(s.drawn.dashes, 0, 'no step evidence means no trail');
  s.stage.destroy();
}

// The trail consists of unique, recent, server-reported steps. Older steps are hover history.
{
  const now = Date.now();
  const event = (id, kind, age) => ({ id, kind, at: new Date(now - age).toISOString() });
  const agent = { id: 'working', name: 'Editor', state: 'active', variant: 'jade', ticks: [
    event(21, 'edit', 100), event(21, 'edit', 100), event(20, 'test', 900), event(18, 'post', 7000),
  ] };
  const s = mount({ agents: [agent], board: [] });
  assert.equal(s.drawn.dashes, 2, 'two unique recent steps, including under reduced motion');
  const position = s.drawn.birds.at(-1);
  const tooltip = s.hoverAt(position.x, position.y).join(' ');
  assert.match(tooltip, /edit.*test.*post/, 'hover keeps the older real step and its order');
  s.update({ agents: [{ ...agent, ticks: [] }], board: [] });
  assert.equal(s.drawn.dashes, 0);
  s.stage.destroy();
}

// 6. Perch-swap overlap: Pass 1 checks ALL visible badges before ANY bird body so B's body never steals A's 💬 badge.
{
  const birds = [
    { id: 'low', name: 'Low', state: 'active', variant: 'jade',
      capacity: { state: 'available', weeklyRemainingPct: 7, source: 'Session rate limits' } },
    { id: 'empty', name: 'Empty', state: 'active', variant: 'cobalt',
      capacity: { state: 'exhausted', weeklyRemainingPct: null, source: 'Harness quota error' } },
  ];
  const s = mount({ agents: birds, board: [] });
  const [low, empty] = s.drawn.birds.slice(-2);
  const lowTip = s.hoverAt(low.x, low.y).join(' ');
  assert.match(lowTip, /7% of weekly limit left · From Session rate limits/);
  const emptyTip = s.hoverAt(empty.x, empty.y).join(' ');
  assert.match(emptyTip, /Grounded/);
  assert.match(emptyTip, /Out of Antigravity capacity · From Harness quota error/);
  assert.doesNotMatch(emptyTip, /0% of weekly limit left/);
  s.stage.destroy();

  // R1: a Codex bird whose turn ended on the usage limit. The harness still reports Working and the bridge
  // may still list it as silent: the hover says Grounded and why, never Stalled, and keeps the task in view.
  const kira = { id: 'kira', name: 'Codex', provider: 'Codex', state: 'blocked', stateDetail: 'Out of Codex capacity', variant: 'jade',
    task: 'Empirical transcript audit',
    capacity: { state: 'exhausted', weeklyRemainingPct: null, resetsAt: new Date(Date.now() + 3 * 86400_000).toISOString(),
      observedAt: new Date(Date.now() - 11 * 60_000).toISOString(), source: 'Codex usage limit error' } };
  const out = mount({ agents: [kira], board: [], stalls: [{ agentId: 'kira', kind: 'bird', reason: 'silent', since: new Date(Date.now() - 11 * 60_000).toISOString() }] });
  const bird = out.drawn.birds.at(-1);
  const kiraTip = out.hoverAt(bird.x, bird.y).join(' ');
  assert.match(kiraTip, /Grounded/);
  assert.doesNotMatch(kiraTip, /Stalled/);
  assert.match(kiraTip, /Empirical transcript audit/);
  assert.match(kiraTip, /Out of Codex capacity · resets \w{3} \d{1,2}:\d\d\s?[AP]M · From Codex usage limit error · 11m ago/);
  out.stage.destroy();
}

// A ring keeps pointer priority when another bird overlaps it.
{
  let motion = true;
  const origMatch = globalThis.matchMedia;
  globalThis.matchMedia = query => ({ matches: query.includes('reduce') ? !motion : true, addEventListener() {}, removeEventListener() {} });
  try {
    const s = mount({
      agents: [
        { id: 'lead', name: 'Lead', variant: 'cobalt', isLead: true, state: 'listening' },
        { id: 'A', name: 'AskA', variant: 'cobalt', state: 'blocked' },
        { id: 'B', name: 'WorkB', variant: 'jade', state: 'active', liveActivity: 'rg foo' },
      ],
      board: [{ id: 'ca', title: 'Question', thread: 'q-thread', lane: 'todo', badge: '?', waitingOn: 'input', ownerId: 'A' }],
    });
    // Swap A and B perches so they cross mid-slide, then step 80ms into the 420ms glide.
    s.stage.update({
      agents: [
        { id: 'lead', name: 'Lead', variant: 'cobalt', isLead: true, state: 'listening' },
        { id: 'B', name: 'WorkB', variant: 'jade', state: 'active', liveActivity: 'rg foo' },
        { id: 'A', name: 'AskA', variant: 'cobalt', state: 'blocked' },
      ],
      board: [{ id: 'ca', title: 'Question', thread: 'q-thread', lane: 'todo', badge: '?', waitingOn: 'input', ownerId: 'A' }],
    });
    // Advance only 80ms by invoking the scheduled animation frame at performance.now() + 80.
    if (nextFrame) {
      const fn = nextFrame;
      nextFrame = null;
      s.words.length = 0;
      fn(performance.now() + 80);
    }
    const askGlyph = s.drawn.rings.at(-1);
    assert.ok(askGlyph, 'A badge drawn mid-glide');
    const hit = s.clickAt(askGlyph.x + askGlyph.r, askGlyph.y);
    assert.equal(hit.id, 'A', 'center of A painted 💬 selects A even when B body overlaps');
    assert.equal(hit.meta.badge, 'asking');
    assert.equal(hit.meta.openInspector, true);
    s.stage.destroy();
  } finally {
    globalThis.matchMedia = origMatch;
  }
}

// 7. Meaningful-only murmurations: zero random timers on load/work/resize, auto-triggers ONLY on real human-input, supervision, phase, or 100% completion transitions.
{
  const origMatch = globalThis.matchMedia;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origPerfNow = performance.now;
  let fakeNow = 100_000;
  performance.now = () => fakeNow;
  const activeTimers = new Map();
  let timerSeq = 1;
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.setTimeout = (fn, ms) => {
    const id = timerSeq++;
    activeTimers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearTimeout = id => {
    activeTimers.delete(id);
  };
  try {
    const events = [];
    const ctx = new Proxy({
      measureText: text => ({ width: String(text).length * 6 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    }, { get: (own, key) => own[key] ?? (() => {}) });
    const canvas = {
      style: {},
      getContext: () => ctx,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 860 }),
      addEventListener() {},
      removeEventListener() {},
    };
    const stage = mountFlockStage(canvas, { onMurmuration: info => events.push(info) });
    const baseAgents = [
      { id: 'lead', name: 'Antigravity', variant: 'cobalt', isLead: true, state: 'active' },
      { id: 'c1', name: 'Codex', variant: 'jade', state: 'active' },
      { id: 'c2', name: 'Claude', variant: 'copper', state: 'listening' },
      { id: 'c3', name: 'Codex #2', variant: 'jade', state: 'listening' },
      { id: 'c4', name: 'Claude #2', variant: 'copper', state: 'listening' },
    ];

    // 7a. Initial load + routine progress updates: ZERO murmurations and ZERO random murmuration timers (>5s).
    stage.update({
      agents: baseAgents,
      board: [
        { id: 't1', title: 'Slice A', lane: 'doing', ownerId: 'c1', progress: 40 },
        { id: 't2', title: 'Slice B', lane: 'todo', ownerId: 'c2', progress: 10 },
      ],
      ams: { phase: 'prove' },
      room: { goal: 'Ship studio cockpit' },
    }, { resetEdges: true });
    if (nextFrame) { const f = nextFrame; nextFrame = null; f(fakeNow); }
    assert.equal(events.length, 0, 'initial load never auto-murmurates');
    assert.equal([...activeTimers.values()].filter(t => t.ms >= 10_000).length, 0, 'zero periodic/random murmuration timers armed at rest');

    fakeNow += 60_000;
    stage.update({
      agents: baseAgents,
      board: [
        { id: 't1', title: 'Slice A', lane: 'review', reviewerId: 'c3', ownerId: 'c1', progress: 85 },
        { id: 't2', title: 'Slice B', lane: 'doing', ownerId: 'c2', progress: 55 },
      ],
      ams: { phase: 'prove' },
      room: { goal: 'Ship studio cockpit' },
    });
    assert.equal(events.length, 0, 'routine work progress never triggers annoying random murmurations');

    // 7b. Human input micronudge: a newly opened question / blocked agent triggers 'star' and arms the 3m supervision nudge.
    fakeNow += 60_000;
    stage.update({
      agents: baseAgents.map(a => (a.id === 'c2' ? { ...a, state: 'blocked' } : a)),
      board: [
        { id: 't1', title: 'Slice A', lane: 'review', reviewerId: 'c3', ownerId: 'c1', progress: 85 },
        { id: 't2', title: 'Slice B', lane: 'doing', badge: '?', waitingOn: 'input', ownerId: 'c2', progress: 35 },
      ],
      ams: { phase: 'prove' },
      room: {
        goal: 'Ship studio cockpit',
        openRequests: [{ eventId: '99', from: 'Claude', status: 'open', thread: 'slice-b', body: 'Need API decision?' }],
      },
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].figure, 'star', 'human input needed triggers star micronudge');
    assert.match(events[0].reason, /Human input needed/);
    assert.ok([...activeTimers.values()].some(t => t.ms === 180_000), 'arms 3-minute supervision reminder while unanswered');

    // Continuing 8s snapshot polls with the same blocker MUST preserve the armed 3m deadline (never push it out forever).
    const armedEntry = [...activeTimers.entries()].find(([, t]) => t.ms === 180_000);
    assert.ok(armedEntry, '3m supervision timer exists');
    const [armedTimerId, armedTimerObj] = armedEntry;
    for (let i = 0; i < 23; i++) {
      fakeNow += 8_000;
      if (nextFrame) { const f = nextFrame; nextFrame = null; f(fakeNow); }
      stage.update({
        agents: baseAgents.map(a => (a.id === 'c2' ? { ...a, state: 'blocked' } : a)),
        board: [
          { id: 't1', title: 'Slice A', lane: 'review', reviewerId: 'c3', ownerId: 'c1', progress: 85 },
          { id: 't2', title: 'Slice B', lane: 'doing', badge: '?', waitingOn: 'input', ownerId: 'c2', progress: 35 },
        ],
        ams: { phase: 'prove' },
        room: {
          goal: 'Ship studio cockpit',
          openRequests: [{ eventId: '99', from: 'Claude', status: 'open', thread: 'slice-b', body: 'Need API decision?' }],
        },
      });
    }
    assert.equal(activeTimers.has(armedTimerId), true, '8s snapshot polls must not replace or push out the armed 3m supervision deadline');
    activeTimers.delete(armedTimerId);
    armedTimerObj.fn();
    assert.equal(events.length, 2, '3m supervision reminder fires on time despite 8s polling');
    assert.equal(events[1].figure, 'star');

    // Answering the question clears the 3m supervision timer immediately and ends the flight cleanly.
    fakeNow += 10_000;
    if (nextFrame) { const f = nextFrame; nextFrame = null; f(fakeNow); }
    stage.update({
      agents: baseAgents,
      board: [
        { id: 't1', title: 'Slice A', lane: 'done', badge: '✓', ownerId: 'c1', progress: 100 },
        { id: 't2', title: 'Slice B', lane: 'doing', ownerId: 'c2', progress: 65 },
      ],
      ams: { phase: 'prove' },
      room: { goal: 'Ship studio cockpit', openRequests: [] },
    });
    assert.equal([...activeTimers.values()].filter(t => t.ms >= 10_000).length, 0, 'clearing human-input blocker disarms supervision timer');

    // 7c. Supervision alert (2-strike executor loop) triggers 'wave'.
    fakeNow += 50_000;
    stage.update({
      agents: baseAgents,
      board: [
        { id: 't1', title: 'Slice A', lane: 'done', badge: '✓', ownerId: 'c1', progress: 100 },
        { id: 't2', title: 'Slice B', lane: 'doing', ownerId: 'c2', progress: 65 },
      ],
      ams: {
        phase: 'prove',
        redelegations: [{ thread: 'slice-b', stalledExecutor: 'c2', rejectStreak: 2, suggestedAssignee: 'c1', suggestedTool: 'codex' }],
      },
      room: { goal: 'Ship studio cockpit' },
    });
    assert.equal(events.length, 3);
    assert.equal(events[2].figure, 'wave', '2-strike executor loop supervision alert triggers wave');

    // 7d. Unverified Done card (`badge: null`) MUST NOT trigger 'crown'; verified Done (`badge: '✓'`) DOES trigger 'crown'.
    fakeNow += 10_000;
    if (nextFrame) { const f = nextFrame; nextFrame = null; f(fakeNow); }
    stage.update({
      agents: baseAgents.map(a => ({ ...a, state: 'listening' })),
      board: [
        { id: 't1', title: 'Slice A', lane: 'done', badge: '✓', ownerId: 'c1', progress: 100 },
        { id: 't2', title: 'Slice B', lane: 'done', badge: null, ownerId: 'c1', progress: 100 },
      ],
      ams: { phase: 'judge', redelegations: [] },
      room: { goal: 'Ship studio cockpit' },
    });
    assert.equal(events.length, 3, 'unverified Done card (badge:null) must never celebrate crown');

    stage.update({
      agents: baseAgents.map(a => ({ ...a, state: 'listening' })),
      board: [
        { id: 't1', title: 'Slice A', lane: 'done', badge: '✓', ownerId: 'c1', progress: 100 },
        { id: 't2', title: 'Slice B', lane: 'done', badge: '✓', ownerId: 'c1', progress: 100 },
      ],
      ams: { phase: 'judge', redelegations: [] },
      room: { goal: 'Ship studio cockpit' },
    });
    assert.equal(events.length, 4);
    assert.equal(events[3].figure, 'crown', '100% verified completion triggers crown');
    assert.equal([...activeTimers.values()].filter(t => t.ms >= 10_000).length, 0, 'no timers left armed once goal is 100% complete');

    // 7e. Switching swarms (`resetEdges: true`) to a swarm with an already-blocked bird never auto-murmurates,
    //     and setting the first goal on an already-loaded empty-goal room triggers 'starling'.
    fakeNow += 60_000;
    if (nextFrame) { const f = nextFrame; nextFrame = null; f(fakeNow); }
    stage.update({
      agents: baseAgents.map(a => (a.id === 'c2' ? { ...a, state: 'blocked' } : a)),
      board: [{ id: 'b1', title: 'Other', lane: 'todo', badge: '?', waitingOn: 'input', ownerId: 'c2' }],
      room: { goal: '' },
    }, { resetEdges: true });
    assert.equal(events.length, 4, 'resetEdges swarm switch with pre-existing blocker does not emit spurious star');

    fakeNow += 60_000;
    stage.update({
      agents: baseAgents.map(a => (a.id === 'c2' ? { ...a, state: 'blocked' } : a)),
      board: [{ id: 'b1', title: 'Other', lane: 'todo', badge: '?', waitingOn: 'input', ownerId: 'c2' }],
      room: { goal: 'Brand new campaign in initially empty room' },
    });
    assert.equal(events.length, 5);
    assert.equal(events[4].figure, 'starling', 'setting first goal on a loaded blank-goal room triggers starling');

    // 7f. Manual preview (`stage.murmurate`) still works anytime on demand.
    fakeNow += 10_000;
    if (nextFrame) { const f = nextFrame; nextFrame = null; f(fakeNow); }
    assert.equal(stage.murmurate('infinity'), 'infinity');
    assert.equal(events.at(-1).reason, 'Manual preview');

    // 7g. R1/R4: a bird out of capacity whose open card a peer is asked to take over is the swarm's
    //     to handle: no rider nudge. Without the takeover, or with no bird left to take it, it nudges.
    const settle = () => { fakeNow += 60_000; if (nextFrame) { const f = nextFrame; nextFrame = null; f(fakeNow); } };
    const held = [{ id: 't9', title: 'Slice Z', lane: 'doing', ownerId: 'c2', progress: 40 }];
    const out = ids => baseAgents.map(a => (ids.includes(a.id)
      ? { ...a, ...(a.id === 'c2' ? { state: 'blocked', stateDetail: 'Out of Claude Code capacity' } : {}), capacity: { state: 'exhausted' } } : a));
    const takeover = { requests: [{ id: 'w1', state: 'open', takeover: { agentId: 'c2', sessionId: 's', cardId: 't9' } }] };
    const calm = () => { settle(); stage.update({ agents: baseAgents, board: held, room: { goal: 'Brand new campaign in initially empty room' } }); settle(); };
    const stars = () => events.filter(e => e.figure === 'star' && /Human input needed/.test(e.reason)).length;
    calm();
    const before = stars();
    stage.update({ agents: out(['c2']), board: held, work: takeover, room: { goal: 'Brand new campaign in initially empty room' } });
    assert.equal(stars(), before, 'out of capacity with its card taken over: no call on the rider');
    calm();
    stage.update({ agents: out(['c2']), board: held, work: { requests: [{ ...takeover.requests[0], state: 'done', takeover: { ...takeover.requests[0].takeover, endedAt: 'x' } }] },
      room: { goal: 'Brand new campaign in initially empty room' } });
    assert.equal(stars(), before + 1, 'a held card nobody is asked to take still calls on the rider');
    calm();
    stage.update({ agents: out(['lead', 'c1', 'c2', 'c3', 'c4']), board: held, work: takeover, room: { goal: 'Brand new campaign in initially empty room' } });
    assert.equal(stars(), before + 2, 'no bird left that can take the work: the rider has to know');
    // 7h. R4: a judge out of capacity owes a verdict, not the card. Once that review is back in the
    //     swarm's queue it needs nothing from the rider; a review no bird can take does.
    const owed = review => [{ id: 't10', title: 'Slice Y', lane: 'review', ownerId: 'c1', awaitingId: 'c2', reviewerId: 'c2', waitingOn: 'review', head: 'abc1234', progress: 90, ...(review ? { review } : {}) }];
    const show = review => stage.update({ agents: out(['c2']), board: owed(review), room: { goal: 'Brand new campaign in initially empty room' } });
    calm();
    show({ state: 'queued', item: 'r1' });
    assert.equal(stars(), before + 2, 'the review is in the queue: no call on the rider');
    calm();
    show({ state: 'with', reviewer: 'c3', item: 'r1' });
    assert.equal(stars(), before + 2, 'another bird has the invitation: no call on the rider');
    calm();
    show(null);
    assert.equal(stars(), before + 3, 'a verdict nobody else is asked for still calls on the rider');
    stage.destroy();
  } finally {
    performance.now = origPerfNow;
    globalThis.matchMedia = origMatch;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
}

// 8. The murmuration switch (R2): off means no figure starts, a figure in flight ends at once, no reminder
//    timer stays armed and the sky is drawn without its flock; the choice is kept in localStorage, so a stage
//    mounted later (a reload, another tab, another swarm) starts with it. Default on.
{
  const saved = {
    match: globalThis.matchMedia, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, perfNow: performance.now,
    storage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    add: globalThis.addEventListener, remove: globalThis.removeEventListener,
  };
  let fakeNow = 500_000;
  performance.now = () => fakeNow;
  const activeTimers = new Map();
  let timerSeq = 1;
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.setTimeout = (fn, ms) => { const id = timerSeq++; activeTimers.set(id, { fn, ms }); return id; };
  globalThis.clearTimeout = id => { activeTimers.delete(id); };
  const windowListeners = new Map();
  globalThis.addEventListener = (type, fn) => { windowListeners.set(type, fn); };
  globalThis.removeEventListener = (type, fn) => { if (windowListeners.get(type) === fn) windowListeners.delete(type); };
  const store = new Map();
  const useStorage = value => Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...value });
  useStorage({ value: { getItem: k => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: k => { store.delete(k); } } });
  const KEY = 'starling:murmuration';
  try {
    // The sky's flock is three batched paths of wing marks (one moveTo each) in hairline widths; nothing
    // else on the stage puts twenty marks in one path. skyMarks() is how many were stroked in a frame.
    let marksInPath = 0, flockMarks = 0;
    const ctx = new Proxy({
      measureText: text => ({ width: String(text).length * 6 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      beginPath: () => { marksInPath = 0; },
      moveTo: () => { marksInPath++; },
      stroke: () => { if (marksInPath >= 20 && ctx.lineWidth < 2.2) flockMarks += marksInPath; marksInPath = 0; },
    }, { get: (own, key) => own[key] ?? (() => {}) });
    const canvas = {
      style: {},
      getContext: () => ctx,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 860 }),
      addEventListener() {},
      removeEventListener() {},
    };
    const skyMarks = () => {
      flockMarks = 0;
      assert.ok(nextFrame, 'a frame is due');
      const f = nextFrame; nextFrame = null; f(fakeNow);
      return flockMarks;
    };
    const longTimers = () => [...activeTimers.values()].filter(t => t.ms >= 10_000).length;
    const agents = (...blocked) => ['lead', 'c1', 'c2', 'c3', 'c4'].map((id, i) => ({
      id, name: id, variant: ['cobalt', 'jade', 'copper'][i % 3], isLead: i === 0, state: blocked.includes(id) ? 'blocked' : 'active',
    }));
    const snap = (...blocked) => ({
      agents: agents(...blocked),
      board: [{ id: 't1', title: 'Slice A', lane: 'doing', ownerId: 'c1', progress: 40 }],
      room: { goal: 'Ship the switch' },
    });
    const events = [], switches = [];
    const mountStage = () => mountFlockStage(canvas, { onMurmuration: info => events.push(info), onMurmurationSwitch: on => switches.push(on) });

    // 8a. Nothing stored: on. The resting flock (170 marks) is in the sky and a new blocker flies a star.
    let stage = mountStage();
    assert.equal(stage.murmuration(), true, 'default is on');
    assert.equal(store.has(KEY), false, 'reading the switch stores nothing');
    stage.update(snap(), { resetEdges: true });
    assert.equal(skyMarks(), 170, 'on: the resting flock is drawn');
    fakeNow += 60_000;
    stage.update(snap('c2'));
    assert.deepEqual(events.map(e => e.figure), ['star'], 'on: a new blocker flies a figure');
    assert.equal(longTimers(), 1, 'on: the 3-minute reminder is armed while input is open');
    fakeNow += 2_000;
    assert.ok(skyMarks() > 170, 'in flight the reserve joins the flock');

    // 8b. Off mid-flight: the figure ends in the same frame, the sky is plain, the reminder is gone.
    assert.equal(stage.murmuration(false), false);
    assert.equal(store.get(KEY), 'off', 'off is stored');
    assert.deepEqual(switches, [false], 'the host hears the change once');
    assert.equal(skyMarks(), 0, 'off: no flock marks at all, and the figure in flight is gone');
    assert.equal(longTimers(), 0, 'off: no reminder timer stays armed');
    stage.murmuration(false);
    assert.deepEqual(switches, [false], 'turning off twice is not a change');
    // The figure was dropped, not hidden: switched straight back on, only the resting flock is there.
    stage.murmuration(true);
    assert.equal(skyMarks(), 170, 'the figure that was in flight does not resume');
    stage.murmuration(false);
    assert.equal(skyMarks(), 0);
    assert.equal(longTimers(), 0);
    switches.length = 0;

    // 8c. Off: neither a new transition nor an explicit call starts a figure.
    fakeNow += 60_000;
    stage.update(snap('c2', 'c3'));
    assert.equal(stage.murmurate('star'), false, 'off: murmurate starts nothing');
    assert.equal(events.length, 1, 'off: no figure for a new blocker');
    assert.equal(longTimers(), 0, 'off: an update does not re-arm the reminder');
    assert.equal(skyMarks(), 0);
    stage.destroy();

    // 8d. A new stage (reload, another tab or swarm) starts off, because the choice is in localStorage.
    stage = mountStage();
    assert.equal(stage.murmuration(), false, 'the setting survives a new stage');
    stage.update(snap(), { resetEdges: true });
    assert.equal(skyMarks(), 0, 'a new stage draws no flock either');
    fakeNow += 60_000;
    stage.update(snap('c4'));
    assert.equal(stage.murmurate(), false);
    assert.equal(events.length, 1, 'a new stage flies nothing while off');
    assert.equal(longTimers(), 0);

    // 8e. On again: the flock is back and the reminder is armed, with no figure for what happened while off.
    assert.equal(stage.murmuration(true), true);
    assert.equal(store.get(KEY), 'on');
    assert.deepEqual(switches, [true]);
    assert.equal(events.length, 1, 'turning on does not fly a figure by itself');
    assert.equal(longTimers(), 1, 'on again: the reminder for the open blocker is armed');
    assert.equal(skyMarks(), 170, 'on again: the resting flock is back');
    fakeNow += 60_000;
    stage.update(snap('c4', 'c1'));
    assert.deepEqual(events.map(e => e.figure), ['star', 'star'], 'on again: the next new blocker flies a figure');

    // 8f. Another tab turns it off: this stage follows the storage event and tells its host.
    store.set(KEY, 'off');
    windowListeners.get('storage')({ key: 'unrelated' });
    assert.equal(stage.murmuration(), true, 'another key changes nothing');
    windowListeners.get('storage')({ key: KEY, newValue: 'off' });
    assert.equal(stage.murmuration(), false, 'follows another tab');
    assert.deepEqual(switches, [true, false]);
    assert.equal(skyMarks(), 0);
    stage.destroy();
    assert.equal(windowListeners.has('storage'), false, 'destroy removes the storage listener');

    // 8g. Storage that throws (blocked by the browser): on by default, and the switch still works for the page.
    useStorage({ get() { throw new Error('storage is blocked'); } });
    stage = mountStage();
    assert.equal(stage.murmuration(), true);
    assert.equal(stage.murmuration(false), false);
    stage.update(snap(), { resetEdges: true });
    assert.equal(skyMarks(), 0);
    stage.destroy();
  } finally {
    performance.now = saved.perfNow;
    globalThis.matchMedia = saved.match;
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
    globalThis.addEventListener = saved.add;
    globalThis.removeEventListener = saved.remove;
    if (saved.storage) Object.defineProperty(globalThis, 'localStorage', saved.storage);
    else delete globalThis.localStorage;
  }
}

// Closing changes the visible outcome, while replay keeps its historical board and phase.
{
  const model = {
    agents: [{ id: 'room/owner', state: 'listening' }],
    lifecycle: { state: 'live' },
    ams: { phase: 'backtrack' },
    board: [
      card({ id: 'verified', title: 'Parser Check', lane: 'done', badge: '✓', progress: 100 }),
      card({ id: 'review', title: 'Budget Plan', lane: 'review', badge: '!', progress: 75, ideaBasinRisk: true }),
      card({ id: 'todo', title: 'Market Scan', lane: 'todo', progress: 10 }),
    ],
  };
  const s = mount(model);
  assert.ok(s.texts().includes('Backtrack'));
  const ended = {
    ...model,
    lifecycle: { state: 'ended', source: 'operator' },
    board: [model.board[0],
      { ...model.board[1], lane: 'closed', closedAs: 'unverified', closedFrom: 'review' },
      { ...model.board[2], lane: 'closed', closedAs: 'not-started', closedFrom: 'todo' }],
    summary: { total: 3, done: 1, closed: 2, unverified: 1, notStarted: 1, blocked: 0, settled: true, pct: 33 },
  };
  s.update(ended);
  for (const label of ['Ended', '33% verified', 'Closed', 'Closed · unverified', 'Closed · not started']) {
    assert.ok(s.texts().includes(label), `${label} is visible on the settled board`);
  }
  assert.ok(!s.texts().includes('Backtrack') && !s.texts().includes('⚠️'));
  const tip = s.hover('Budget');
  assert.ok(tip.includes('Closed · unverified'));
  assert.ok(!tip.some(t => /Backtrack|Idea-basin risk|Awaiting independent|Done ✓/.test(t)));
  assert.equal(s.click('Budget').card.closedAs, 'unverified');
  s.leave();

  // R11: a swarm whose delivery was accepted with nothing worked on after is headed "Finished",
  // with no share of cards beside it (the summary says what was left open, as earlier work).
  s.update({ ...ended, endSummary: { finished: true } });
  assert.ok(s.texts().includes('Finished'), 'the finished board says so');
  assert.ok(!s.texts().includes('Ended') && !s.texts().includes('33% verified'), 'and not "Ended · 33% verified"');
  // The counter's figures are drawn one by one: its "/" is on the board only when "1/3" is.
  assert.ok(!s.texts().includes('/'), 'nor the count of cards');
  // COUNTERFACTUAL: a summary that is not finished keeps the count.
  s.update({ ...ended, endSummary: { finished: false } });
  assert.ok(s.texts().includes('Ended') && s.texts().includes('33% verified') && s.texts().includes('/') && !s.texts().includes('Finished'));
  // Replay shows the board as it was: never "Finished".
  s.update({ ...ended, endSummary: { finished: true } }, { replay: true, resetEdges: true,
    timelineEvent: { seq: 3, boardAt: model.board, ams: model.ams, summary: { total: 3, done: 1, review: 1, todo: 1, doing: 0, blocked: 1, pct: 62 } } });
  assert.ok(!s.texts().includes('Finished') && s.texts().includes('/'), 'a replay keeps its counter');
  s.update(ended);

  s.update(ended, { replay: true, resetEdges: true,
    timelineEvent: { seq: 4, boardAt: model.board, ams: model.ams, summary: { total: 3, done: 1, review: 1, todo: 1, doing: 0, blocked: 1, pct: 62 } } });
  assert.ok(s.texts().includes('Backtrack') && !s.texts().includes('Ended'));
  assert.ok(!s.texts().includes('Closed · unverified'));

  const empty = { agents: [], lifecycle: ended.lifecycle, board: [] };
  const reopened = mount(empty);
  assert.ok(reopened.texts().includes('Ended'));
  assert.ok(!reopened.texts().some(t => t.includes('%')));
  reopened.stage.destroy();
  s.stage.destroy();
}

// Token mix: in the hover card only (one line + thin bar), unknown stated as unknown, nothing new on the wire.
{
  const birds = [
    { id: 'tok', name: 'Tok', state: 'active', variant: 'copper', provider: 'Claude Code',
      tokens: { total: 2_000_000, byCategory: { coding: 1_200_000, reading: 500_000, communication: 300_000 }, unknown: false } },
    { id: 'unk', name: 'Unk', state: 'active', variant: 'jade', provider: 'Codex', tokens: { total: null, unknown: true, reason: 'no transcript' } },
  ];
  const s = mount({ agents: birds, board: [] });
  const resting = s.texts().join(' ');
  assert.doesNotMatch(resting, /tokens|Token use/, 'no token text on the wire until hovered');
  const [tok, unk] = s.drawn.birds.slice(-2);
  const tokTip = s.hoverAt(tok.x, tok.y);
  assert.ok(tokTip.includes('2M tokens'), tokTip.join(' | '));
  for (const k of ['Coding 60%', 'Reading 25%', 'Communication 15%']) assert.ok(tokTip.includes(k), `key names ${k}: ${tokTip.join(' | ')}`);
  const unkTip = s.hoverAt(unk.x, unk.y).join(' ');
  assert.match(unkTip, /Token use not reported by Codex/);
  assert.doesNotMatch(unkTip, /0 tokens/);
  s.stage.destroy();
}

// P1 polish: a lane never reads 0 over a card it shows, and only an empty, running board says "No tasks yet".
{
  const laneCount = (s, label) => {
    const i = s.words.findIndex(w => w.text === label);
    assert.ok(i >= 0, `lane "${label}" drawn: ${JSON.stringify(s.texts())}`);
    return s.words[i + 1]?.text;
  };
  // A rider/escalation alert sits in the bottom Help sub-well of To do (not a regular To do task).
  const rider = card({ id: 'rider', title: 'Rider alert', lane: 'todo', ownerId: null, label: 'Rider · @jori', source: { workType: 'human', requestedBy: 'jori' } });
  const task = card({ id: 'task', title: 'Sync queue', lane: 'doing' });
  const summary = { todo: 0, doing: 1, review: 0, done: 0, total: 1, blocked: 0, pct: 25 };
  const s = mount({ agents: [], board: [rider, task], summary });
  assert.equal(laneCount(s, 'To do'), '0', `To do top well counts regular tasks: ${JSON.stringify(s.texts())}`);
  assert.equal(laneCount(s, 'Help'), '1', `Help bottom well counts the unassigned escalation/help card: ${JSON.stringify(s.texts())}`);
  assert.equal(laneCount(s, 'Doing'), '1');
  assert.ok(!s.texts().includes('No tasks yet'), 'a board with cards never says "No tasks yet"');
  s.stage.destroy();

  const empty = mount({ agents: [], board: [] });
  assert.ok(empty.texts().includes('No tasks yet'), `an empty running board says what will fill it: ${JSON.stringify(empty.texts())}`);
  empty.update({ agents: [], board: [task], summary });
  assert.ok(!empty.texts().includes('No tasks yet'), 'the hint leaves once the first task lands');
  empty.stage.destroy();
}

// P1 (13fc554, 5eb1d2b): lane counts, the first-run chip, bird handles, the off-board "+N" pill and the seeds card.
{
  // The figures drawn on a lane header's line, right of its label: "To do" + "1" -> 1.
  const laneCount = (s, label) => {
    const head = s.at(label);
    const digits = s.words.filter(w => Math.abs(w.y - head.y) < 2 && w.x > head.x && w.x < head.x + 120 && /^\d$/.test(w.text))
      .sort((a, b) => a.x - b.x);
    return Number(digits.map(w => w.text).join(''));
  };
  // The room's summary counts tasks only; a rider alert and a help card sit in lanes without being tasks.
  const rider = card({ id: 'rider', title: 'Rider call', lane: 'todo', workType: 'human', ownerId: null });
  const help = card({ id: 'help', title: 'Help remo', lane: 'doing', workType: 'help' });
  const task = card({ id: 'task', title: 'Merge Work', lane: 'doing' });
  const s = mount({ agents: [], board: [rider, help, task], summary: { total: 1, todo: 0, doing: 1, review: 0, done: 0, blocked: 0, pct: 40 } });
  assert.equal(laneCount(s, 'To do'), 0, 'top To do sub-well counts regular tasks');
  assert.equal(laneCount(s, 'Help'), 1, 'bottom Help sub-well counts unassigned help/escalation cards');
  assert.equal(laneCount(s, 'Doing'), 2, 'the help card counts in its lane');
  assert.ok(!s.texts().includes('No tasks yet'), 'a board with cards never shows the first-run chip');
  s.stage.destroy();

  const empty = mount({ agents: [], board: [] });
  assert.ok(empty.texts().includes('No tasks yet'), 'an empty board says what will fill it');
  empty.update({ agents: [], board: [], summary: { total: 2, todo: 2, doing: 0, review: 0, done: 0, pct: 0 } });
  assert.ok(!empty.texts().includes('No tasks yet'), 'not when the summary counts tasks the board does not show');
  empty.stage.destroy();
  const ended = mount({ agents: [], board: [], lifecycle: { state: 'ended' } });
  assert.ok(!ended.texts().includes('No tasks yet'), 'not on an ended swarm');
  ended.stage.destroy();

  // Handles under each bird on a wide stage (this canvas is 1280 px) with a small flock; a big flock shows none at rest.
  const birds = n => Array.from({ length: n }, (_, i) => ({ id: `room/b${i}`, name: 'Codex', variant: 'jade', state: 'listening' }));
  const small = mount({ agents: birds(3), board: [] });
  for (const h of ['@b0', '@b1', '@b2']) assert.ok(small.texts().includes(h), `${h} under its bird: ${small.texts().join(' | ')}`);
  small.stage.destroy();
  const big = mount({ agents: birds(10), board: [] });
  assert.ok(!big.texts().some(t => /^@b\d+$/.test(t)), 'more than 8 birds: no handles at rest');
  const [first] = big.drawn.birds;
  assert.ok(big.hoverAt(first.x, first.y).some(t => /^@b\d+$/.test(t)), 'the pointed-at bird shows its handle');
  big.stage.destroy();

  // Cards past the board's cap: a "+N" pill whose hover card says how many are still open.
  const capped = mount({ agents: [], board: [task], hidden: { count: 4, open: 1 } });
  const plus = capped.words.filter(w => w.text === '+').at(-1) || assert.fail(`no + pill: ${capped.texts().join(' | ')}`);
  const tip = capped.hoverAt(plus.x + 3, plus.y).join(' | ');
  assert.match(tip, /\+4 more cards off the board/);
  assert.match(tip, /1 open/);
  assert.match(tip.replaceAll(' | ', ' '), /1 of these is still open and counts against completion\./, `the explaining sentence is drawn whole: ${tip}`);
  assert.ok(!tip.includes('…'), `nothing in the off-board card is cut short: ${tip}`);
  capped.stage.destroy();
  const quota = mount({ agents: [{ id: 'room/kavi', name: 'Codex', variant: 'jade', state: 'listening', capacity: { weeklyRemainingPct: 40 } }], board: [] });
  const [k] = quota.drawn.birds;
  const seedCard = [30, 34, 38, 42, 46, 50].map(dy => quota.hoverAt(k.x, k.y + dy).join(' | ')).find(t => t.includes('weekly quota')) || assert.fail('the seeds open no weekly quota card');
  assert.match(seedCard, /@kavi · weekly quota/);
  assert.match(seedCard, /40% left/);
  quota.stage.destroy();
}

// A bird's hover card is titled with the handle shown under it; the harness and model are the subtitle.
{
  const s = mount({ agents: [
    { id: 'room/lead', name: 'Claude Code', provider: 'Claude Code', variant: 'copper', state: 'listening', isLead: true, model: 'claude-opus-5-5' },
    { id: 'room/remo', name: 'Codex #1', provider: 'Codex', variant: 'jade', state: 'listening', model: 'gpt-6.2-sol' },
  ], board: [] });
  const [lead, remo] = s.drawn.birds.slice(-2);
  const tip = s.hoverAt(remo.x, remo.y);
  assert.equal(tip.filter(t => t === '@remo').length, 2, `title is the handle (the label under the bird is the other): ${tip.join(' | ')}`);
  assert.ok(tip.includes('Codex · gpt-6.2-sol'), `subtitle names harness and model: ${tip.join(' | ')}`);
  assert.ok(!tip.some(t => t.includes('Codex #1')), `the display name is not the title: ${tip.join(' | ')}`);
  assert.ok(!tip.some(t => t.startsWith('Model:')), 'the model is in the subtitle, not repeated in the meta');
  s.leave();
  const leadTip = s.hoverAt(lead.x, lead.y);
  assert.ok(leadTip.includes('👑 @lead'), `lead title: ${leadTip.join(' | ')}`);
  assert.ok(leadTip.includes('Lead · Claude Code · claude-opus-5-5'), `lead subtitle: ${leadTip.join(' | ')}`);
  s.stage.destroy();
}

// Card hover tooltip names the real deliverable, strips protocol chatter, and shows substantive candidate summaries.
{
  const legacyGoal = card({
    id: 'post-500.abc',
    title: 'Goal5',
    tag: 'Goal5',
    lane: 'review',
    thread: 'goal-epoch-scoping',
    hasDeliverable: true,
    detail: 'Round-2 goal-epoch-scoping v31 candidate ready for outside Judge re-audit [artifact: bridge/goal-epoch.mjs]',
    candidates: [{ by: 'room/owner', summary: 'Scopes stage cards to current goalStartedAt and retires idle subagents', seq: 2 }],
  });
  const s = mount(board(legacyGoal));
  const tip = s.hover('Goal5').join(' | ');
  assert.ok(tip.includes('Goal epoch scoping'), `numbered tag falls back to readable thread title: ${tip}`);
  assert.ok(tip.includes('Deliverable: goal-epoch.mjs'), `names exact deliverable basename: ${tip}`);
  assert.ok(!/(?:^|\|\s*|\u00b7\s*)Deliverable(?:\s*\||$|\s*\u00b7)/.test(tip), `never renders bare valueless Deliverable: ${tip}`);
  assert.ok(!/Round-2|\[artifact:/i.test(tip), `strips protocol and status-only re-audit chatter: ${tip}`);
  assert.ok(tip.includes('Scopes stage cards to current goalStartedAt'), `surfaces substantive candidate summary when task repeats title: ${tip}`);
  s.leave();

  // Counterfactual: a card with hasDeliverable=true and no filename omits bare "Deliverable" rather than printing an empty label.
  s.update(board(card({ id: 'post-501.def', title: 'Parser', tag: 'Parser', lane: 'review', hasDeliverable: true })));
  const bareTip = s.hover('Parser').join(' | ');
  assert.ok(!bareTip.includes('Deliverable'), `bare valueless Deliverable is omitted: ${bareTip}`);
  s.stage.destroy();
}

// Real-time card proof (#fable-realtime-card-proof-v54): hover subtitle distinguishes genuinely Live
// running work from Idle and Stale cards, and flags missing vs verified disk deliverables.
{
  const nowIso = new Date(Date.now() - 15_000).toISOString();
  const staleIso = new Date(Date.now() - 2 * 3600_000).toISOString();
  const agents = [
    { id: 'room/owner', name: 'Claude Code', provider: 'Claude Code', variant: 'copper', state: 'active', liveActivity: 'editing bridge/stalls.mjs' },
    { id: 'room/reviewer', name: 'Codex', provider: 'Codex', variant: 'jade', state: 'listening' },
  ];
  const liveCard = card({
    id: 'live-c', title: 'Live Slice', tag: 'LiveSlice', lane: 'doing', ownerId: 'room/owner',
    deliverable: 'stalls.mjs',
    provenance: { kind: 'message', id: 28708, label: 'Message #28708 from @owner', href: '/api/source?swarm=starling&event=28708' },
    freshness: { lastEventId: 28708, lastEventAt: nowIso, live: true },
    artifactCheck: { path: 'bridge/stalls.mjs', exists: true, modifiedAt: nowIso },
  });
  const idleCard = card({
    id: 'idle-c', title: 'Idle Slice', tag: 'IdleSlice', lane: 'doing', ownerId: 'room/reviewer',
    provenance: { kind: 'work-row', id: 4, label: 'Work row 4 · PROJECT_ROOM.md', href: '/api/source?swarm=starling&row=4' },
    freshness: { lastEventId: 28700, lastEventAt: nowIso, live: false },
  });
  const staleMissingCard = card({
    id: 'stale-c', title: 'Stale Slice', tag: 'StaleSlice', lane: 'review', ownerId: 'room/owner', reviewerId: 'room/reviewer',
    deliverable: 'ghost.md', hasDeliverable: true,
    provenance: { kind: 'message', id: 28100, label: 'Message #28100 from @owner', href: '/api/source?swarm=starling&event=28100' },
    freshness: { lastEventId: 28100, lastEventAt: staleIso, live: false },
    artifactCheck: { path: 'work/ghost.md', exists: false, modifiedAt: null },
  });

  const s = mount({ agents, board: [liveCard, idleCard, staleMissingCard] });

  const liveTip = s.hover('LiveSlice').join(' | ');
  assert.match(liveTip, /🟢 Live now \(@owner · editing code\)/, `live running card shows real-time actor + tool: ${liveTip}`);
  assert.match(liveTip, /Message #28708 from @owner/, `live card names exact source: ${liveTip}`);
  assert.match(liveTip, /Disk ✓/, `verified file on disk shows Disk ✓: ${liveTip}`);
  s.leave();

  const idleTip = s.hover('IdleSlice').join(' | ');
  assert.match(idleTip, /⏸ Idle now \(no agent active\)/, `doing card with non-active bird explicitly says Idle now: ${idleTip}`);
  assert.doesNotMatch(idleTip, /🟢 Live now/, `counterfactual: listening bird never claims Live now: ${idleTip}`);
  s.leave();

  const staleTip = s.hover('StaleSlice').join(' | ');
  assert.match(staleTip, /⚠️ Stale \(2h idle · no agent active\)/, `2h untouched open card flags Stale: ${staleTip}`);
  assert.match(staleTip, /Missing on disk!/, `missing explicit deliverable path is flagged on hover: ${staleTip}`);
  s.leave();

  s.stage.destroy();
}

// R8: a help card says who has it. Asked and not answered yet: "asked @x · 2m" and no owner line, never
// "Owner: Unclaimed · Waiting on reply". Taken: the owner and "@x is on it".
{
  const birds = [
    { id: 'room/owner', name: 'Owner', variant: 'jade', state: 'active' },
    { id: 'room/kite', name: 'Kite', variant: 'rust', state: 'listening' },
  ];
  const help = over => ({ id: 'work-1', workType: 'help', title: 'Help for demo', label: 'Help · @demo', thread: 'help-demo', requestedBy: 'demo',
    lane: 'todo', badge: '?', ownerId: null, detail: '@demo is blocked on the export step', ...over });
  const s = mount({ agents: birds, board: [help({ awaitingId: 'room/kite', askedHandle: 'kite', next: 'asked @kite · 2m' })] });
  let tip = s.hover('Help · @demo');
  let line = tip.join(' | ');
  assert.ok(tip.includes('asked @kite · 2m'), `the asked bird and how long ago: ${line}`);
  assert.doesNotMatch(line, /Unclaimed|Owner:|Waiting on reply/, `no "Owner: Unclaimed · Waiting on reply": ${line}`);
  s.leave();
  // The asked bird is not on the stage (the lead in another harness): its handle still shows.
  s.update({ agents: birds, board: [help({ awaitingId: null, askedHandle: 'lead', next: 'asked @lead · 0m' })] });
  line = s.hover('Help · @demo').join(' | ');
  assert.match(line, /asked @lead · 0m/, line);
  assert.doesNotMatch(line, /Unclaimed|Owner:/, line);
  s.leave();
  // Taken.
  s.update({ agents: birds, board: [help({ lane: 'doing', badge: null, ownerId: 'room/kite', next: '@kite is on it · subagent', said: '"Spawned one; it reads the log"' })] });
  tip = s.hover('Help · @demo');
  line = tip.join(' | ');
  // The tooltip wraps a long line; read it as one.
  assert.ok(tip.some(t => /^Owner: @kite\b/.test(t)) && line.replace(/ \| /g, ' ').includes('@kite is on it · subagent · "Spawned one; it reads the log"'), `the owner, and its own words after the status: ${line}`);
  s.leave();
  // No bird was asked yet: nothing is claimed about one.
  s.update({ agents: birds, board: [help({ next: 'looking for a bird' })] });
  line = s.hover('Help · @demo').join(' | ');
  assert.match(line, /Owner: Unclaimed/, line);
  assert.match(line, /looking for a bird/, line);
  s.leave();
  s.stage.destroy();
}

// R12: a working swarm looks like it is working. The hover names birds by the handle people type (@aldo),
// never by the harness's running number ("Claude Code #4"); a rework says who has to change what, for whom;
// a card is live when the bridge found a working bird on it; the lead says what it waits for.
{
  const now = Date.now();
  const ago = minutes => new Date(now - minutes * 60000).toISOString();
  const lead = waiting => ({ id: 'room/claudelead', name: 'Claude Code', provider: 'Claude Code', variant: 'copper', state: 'listening', isLead: true,
    ...(waiting ? { waiting } : {}) });
  const birds = waiting => [lead(waiting),
    { id: 'room/aldo', name: 'Claude Code #3', provider: 'Claude Code', variant: 'jade', state: 'active', liveActivity: 'Bash: replay the day' },
    { id: 'room/cato', name: 'Claude Code #2', provider: 'Claude Code', variant: 'cobalt', state: 'listening' },
    { id: 'room/jude', name: 'Claude Code #4', provider: 'Claude Code', variant: 'rust', state: 'listening' }];
  const source = (id, from) => ({ provenance: { kind: 'message', id, label: `Message #${id} from @${from}`, href: `/api/source?swarm=starling&event=${id}` } });
  const rework = card({ id: 'post-30929', title: 'Pause fixes', label: 'Pause fixes', thread: 'dock-a', lane: 'doing', waitingOn: 'rework', badge: '!',
    ownerId: 'room/aldo', reviewerId: 'room/jude', awaitingId: 'room/aldo', reworkCount: 1, next: 'Changes requested by @jude · @aldo to fix',
    objections: [{ by: 'room/jude', reason: 'the pause is not restored', seq: 5 }], ...source(30929, 'claudelead'),
    freshness: { lastEventId: 33480, lastEventAt: ago(2), live: true, liveBy: 'room/aldo' } });
  // In Review, neither its owner nor its judge is working; the bridge found a working bird of the card on its thread.
  const onThread = card({ id: 'post-27401', title: 'Executor fixes', label: 'Executor fixes', thread: 'dock-c', lane: 'review', waitingOn: 'review',
    ownerId: 'room/cato', reviewerId: 'room/jude', awaitingId: 'room/jude', next: "Waiting for @jude's verdict", ...source(27401, 'claudelead'),
    freshness: { lastEventId: 33700, lastEventAt: ago(3), live: true, liveBy: 'room/aldo' } });
  const accepted = card({ id: 'post-33472', title: 'Delta check', label: 'Delta check', thread: 'dock-b', lane: 'done', badge: '✓',
    ownerId: 'room/cato', reviewerId: 'room/jude', judgedBy: 'room/jude', verifiedBy: 'room/jude', ...source(33472, 'claudelead'),
    freshness: { lastEventId: 33830, lastEventAt: ago(13), live: false } });
  const waiting = { on: [{ handle: 'aldo', requestId: 33486, since: ago(27) }], lastSentAt: ago(27), reportsSince: 6 };
  const s = mount({ agents: birds(waiting), board: [rework, onThread, accepted] });

  // Item 4: the lead that asked and waits says so on the stage, beside its name.
  assert.ok(s.texts().includes('waiting on @aldo · 27m'), `the lead's line: ${JSON.stringify(s.texts())}`);

  // Items 7, 8: who has to make the changes, for whom, by handle.
  let line = s.hover('Pause fixes').join(' | ');
  assert.match(line, /Owner: @aldo/, line);
  assert.match(line, /Reviewer: @jude/, line);
  assert.match(line, /Changes requested by @jude · @aldo to fix/, line);
  assert.match(line, /Objection from @jude: the pause is not restored/, line);
  assert.doesNotMatch(line, /Claude Code/, `no harness display name in a card's hover: ${line}`);
  s.leave();

  // Item 3: not "Idle now (no agent active)" while a bird of the swarm works on the card's thread; it is named.
  line = s.hover('Executor fixes').join(' | ');
  assert.match(line, /🟢 Live now \(@aldo/, line);
  assert.doesNotMatch(line, /Idle now|no agent active|Claude Code/, line);
  s.leave();

  line = s.hover('Delta check').join(' | ');
  assert.match(line, /Owner: @cato/, line);
  assert.match(line, /Judged: @jude/, line);
  assert.doesNotMatch(line, /Claude Code/, line);
  s.leave();

  // Counterfactual: the same card with no bird found on it is still idle.
  s.update({ agents: birds(waiting), board: [rework, { ...onThread, freshness: { ...onThread.freshness, live: false, liveBy: undefined } }, accepted] });
  line = s.hover('Executor fixes').join(' | ');
  assert.match(line, /⏸ Idle now \(no agent active\)/, line);
  s.leave();

  // A report on the lead's request waits for the lead to read it. The lead is not judging it: no "Reviewing
  // Candidate", no "Independently verifying" on the lead (seen in the render of the slice, 2026-12-06).
  const reported = card({ id: 'post-33212', title: 'Exact deploy runbook', label: 'Exact deploy runbook', thread: 'dock-c', lane: 'review', waitingOn: 'review',
    ownerId: 'room/cato', reviewerId: 'room/claudelead', awaitingId: 'room/claudelead', next: 'Reported · waiting for @claudelead', replay: { report: 33828 },
    ...source(33212, 'claudelead'), freshness: { lastEventId: 33828, lastEventAt: ago(23), live: false } });
  const birdTips = () => { const tips = s.drawn.birds.map(bird => { const tip = s.hoverAt(bird.x, bird.y).join(' | '); s.leave(); return tip; }); return tips.join(' || '); };
  s.update({ agents: birds(waiting), board: [rework, reported, accepted] });
  let tips = birdTips();
  assert.doesNotMatch(tips, /Reviewing Candidate|Independently verifying/, `a report is not a review by the lead: ${tips}`);
  assert.match(tips, /Report to read/, `the lead has a report to read: ${tips}`);
  assert.doesNotMatch(tips, /Assigned · Idle/, `a report to read is not an assignment the lead sits on: ${tips}`);
  assert.match(tips, /Waiting on @aldo · 27m/, `the lead still says what it waits for: ${tips}`);
  line = s.hover('Exact deploy runbook').join(' | ');
  assert.match(line, /Reported · waiting for @claudelead/, line);
  s.leave();
  // Counterfactual: the same card handed in for a verdict makes its reviewer a reviewing bird.
  s.update({ agents: birds(waiting), board: [rework, { ...reported, replay: {}, next: "Waiting for @claudelead's verdict" }, accepted] });
  tips = birdTips();
  assert.match(tips, /Reviewing Candidate/, `a real review still shows: ${tips}`);

  // The lead's note to several birds has no single owner, and it is not unowned: the hover says who has it
  // (lead #38707: it read "Owner: Unclaimed").
  const note = card({ id: 'post-36506', title: 'Waiting for the lead', label: 'Waiting for the lead', thread: 'dock-a', lane: 'todo', ownerId: null,
    sentTo: ['room/aldo', 'room/cato'], next: 'Sent to @aldo, @cato', ...source(36506, 'claudelead'), freshness: { lastEventId: 36506, lastEventAt: ago(4), live: false } });
  s.update({ agents: birds(waiting), board: [rework, note, accepted] });
  line = s.hover('Waiting for the lead').join(' | ');
  assert.match(line, /Sent to @aldo, @cato/, line);
  assert.doesNotMatch(line, /Unclaimed/, `a note two birds have is not unclaimed: ${line}`);
  assert.equal(line.match(/Sent to @aldo, @cato/g).length, 1, `said once: ${line}`);
  s.leave();
  // With another status line (one of them answered), the birds are still named where the owner would be.
  s.update({ agents: birds(waiting), board: [rework, { ...note, next: 'Not started' }, accepted] });
  line = s.hover('Waiting for the lead').join(' | ');
  assert.match(line, /Sent to @aldo, @cato/, line);
  assert.doesNotMatch(line, /Unclaimed|Owner:/, line);
  s.leave();
  // Counterfactual: the same card with no named birds is unclaimed, as before.
  s.update({ agents: birds(waiting), board: [rework, { ...note, sentTo: undefined, next: 'Not started · nobody assigned' }, accepted] });
  line = s.hover('Waiting for the lead').join(' | ');
  assert.match(line, /Owner: Unclaimed/, line);
  s.leave();

  // Every bird it asked has answered and none is working: when it last wrote, and what came back since.
  s.update({ agents: birds({ on: [], lastSentAt: ago(27), reportsSince: 6 }), board: [rework, onThread, accepted] });
  assert.ok(s.texts().includes('last message 27m ago · 6 reports since'), JSON.stringify(s.texts()));
  assert.ok(!s.texts().some(text => /^waiting on /.test(text)), 'nobody to wait for: no "waiting on"');
  // A lead that never wrote to this swarm's birds says nothing about waiting.
  s.update({ agents: birds(null), board: [rework, onThread, accepted] });
  assert.ok(!s.texts().some(text => /^(waiting on|last message) /.test(text)), JSON.stringify(s.texts()));
  s.stage.destroy();
}

// R14 item 6: a bird whose launch failed is drawn, grounded, and its hover says "Launch failed" and why.
// A name no process has joined under (an Antigravity peer's inbox before it connects) is not drawn at all.
{
  const kelp = { id: 'room/kelp', name: 'Kelp', provider: 'Claude Code', state: 'listening', variant: 'cobalt' };
  const smoke = { id: 'room/smoke', name: 'Smoke', provider: 'Codex', state: 'inactive', rawState: 'launch_failed', variant: 'jade',
    stateDetail: 'Launch failed: exited 5s after spawn before ready (exit code 137) · status age 300s · model gpt-5-codex' };
  const fern = { id: 'room/fern', name: 'Fern', provider: 'AD-HOC', state: 'inactive', rawState: 'inactive',
    stateDetail: 'Not connected yet: no process has joined hcom under this name · status age 300s' };
  const one = mount({ agents: [kelp, fern], board: [] });
  const alone = one.drawn.birds.length;
  assert.ok(alone > 0 && !one.texts().some(text => /fern/i.test(text)), `a name with no process is not on the wire: ${JSON.stringify(one.texts())}`);
  assert.ok(!one.texts().includes('×'), 'and nothing is marked as failed');
  one.stage.destroy();
  const s = mount({ agents: [kelp, smoke, fern], board: [] });
  assert.equal(s.drawn.birds.length, alone * 2, 'the failed launch is drawn beside the bird that runs; the name with no process still is not');
  assert.ok(s.texts().some(text => /smoke/i.test(text)) && !s.texts().some(text => /fern/i.test(text)), JSON.stringify(s.texts()));
  assert.equal(s.texts().filter(text => text === '×').length, 1, 'the failed launch carries the red "×" of a bird in error, not the look of a bird waiting');
  const bird = s.drawn.birds.at(-1);
  const tip = s.hoverAt(bird.x, bird.y).join(' ');
  assert.match(tip, /Launch failed/, tip);
  assert.match(tip, /Exited 5s after spawn before ready \(exit code 137\)/, tip);
  assert.doesNotMatch(tip, /Launch failed:|status age|· model|Listening|Stalled|Inactive|Error|launch_failed/, tip);
  s.stage.destroy();
  // In a replay of an earlier moment the row's present state says nothing: it is left out, as before.
  const replay = mount({ agents: [kelp, smoke], board: [] }, { resetEdges: true, replay: true, timelineEvent: { seq: 1 } });
  assert.equal(replay.drawn.birds.length, alone);
  replay.stage.destroy();
}

// Horizontally split To do column (#fable-split-todo-help-v70): top To do well holds queued tasks,
// bottom Help well holds unassigned cries for help (including open work.requests), with dedicated hover telemetry.
{
  const queuedTask = card({ id: 't1', title: 'Build Router', label: 'Build Router', lane: 'todo', ownerId: null });
  const s = mount({
    agents: [{ id: 'room/cedar', name: 'Cedar', variant: 'copper', state: 'listening' }],
    board: [queuedTask],
    work: {
      requests: [
        { id: 'h-open', type: 'help', state: 'open', requestedBy: 'cedar', thread: 'fix-schema', title: 'Need schema check' },
      ],
      helpMetrics: { resolvedHelp: 12, medianClaimMs: 31 },
    },
  });
  const todoHead = s.at('To do');
  const helpHead = s.at('Help');
  assert.ok(helpHead.y > todoHead.y + 40, `Help sub-well sits horizontally below To do (${todoHead.y} -> ${helpHead.y})`);
  const taskWord = s.at('Build Router');
  const helpWord = s.at('Help · @cedar');
  assert.ok(taskWord.y > todoHead.y && taskWord.y < helpHead.y, 'queued task card sits inside top To do sub-well');
  assert.ok(helpWord.y > helpHead.y, 'unassigned cry for help sits inside bottom Help sub-well');

  // Hovering the Help sub-well header explains unassigned Help + shows resolved peer help speed
  const tip = s.hover('Help').join(' | ');
  assert.match(tip, /Help \(Unassigned To do\)/);
  assert.match(tip, /1 open · 12 ✓/);
  assert.match(tip, /12 peer help items resolved · 31ms median claim/);
  s.leave();
  s.stage.destroy();
}

console.log('FLOCK_STAGE_OK');
