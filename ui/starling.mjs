/**
 * Code-drawn European starling (Sturnus vulgaris) and downy fledgling. No assets, fonts,
 * dependencies or internal clock.
 *
 * A bird is a list of plain primitives (`path` / `circle`) on a 128-unit grid, facing right, with
 * its toes gripping a perch at y = STARLING_PERCH. The same list renders as SVG, on Canvas 2D, or
 * through a native drawing API. A fill is a colour string or a gradient ({ g: 'l' | 'r', ..., s: stops });
 * the eyeball and pupil carry `role: 'eye' | 'pupil'` so callers and tests can find them.
 *
 * This file is the bird at icon sizes, in flat harness colours with no speckles or hairlines:
 * 'mini' is the bold icon (silhouette, crest, one wing bar, bill, ringed eye), 'mid' adds the feet,
 * a covert cap and the lore. The shaded plumage of the 'full' detail level is registered from
 * outside with setStarlingPlumage (flock-stage.mjs does). Keep this file small and free of imports:
 * it is also inlined whole into size-capped frames that only draw icons.
 */
export const VARIANTS = Object.freeze(['copper', 'cobalt', 'jade']);
export const EXPRESSIONS = Object.freeze(['idle', 'focused', 'waiting', 'asking', 'done', 'error']);
export const STARLING_GRID = 128;
export const STARLING_PERCH = 116.2;

// Hue = harness. body/shade/belly/tint: the public identity colours (rings, tethers, chips, fledglings).
// Adult plumage: d deep, m mid, h gloss highlight, v second iridescence, c covert gloss,
// f flight feathers, e pale feather edge, k breast spangle.
const pal = (body, shade, belly, tint, d, m, h, v, c, f, e, k) => ({ body, shade, belly, tint, d, m, h, v, c, f, e, k });
const PALETTES = {
  // Claude Code: espresso-plum with copper-rose and bronze gloss, cinnamon edges, cream-gold spangles
  copper: {
    light: pal('#d9623f', '#a64424', '#ee9374', '#ffdccf', '#27121c', '#5c2a2b', '#ffb089', '#b34f78', '#a9742c', '#26141a', '#dba057', '#fce8ba'),
    dark: pal('#ee8160', '#b8502f', '#f9ab8f', '#ffe6dc', '#3a1b27', '#803a33', '#ffc9ad', '#d96b96', '#c9944a', '#31181f', '#ebb574', '#fff1cf'),
  },
  // Antigravity: midnight indigo with sapphire and violet gloss, silver-buff edges, pearl spangles
  cobalt: {
    light: pal('#3f6ae0', '#2a49ad', '#7b98ef', '#d9e3ff', '#0f1437', '#1d2a72', '#8fb2ff', '#7448d8', '#4a3fc4', '#11152f', '#c7cede', '#eef2ff'),
    dark: pal('#6b93fb', '#4064d0', '#9fb9ff', '#e3eaff', '#1a2460', '#2c44ab', '#bcd0ff', '#9a7bff', '#6a5fe6', '#161c48', '#d6dcee', '#f4f6ff'),
  },
  // Codex: obsidian forest with emerald and viridian gloss, bronze-green coverts, sage edges, mint spangles
  jade: {
    light: pal('#109070', '#096a52', '#4bb898', '#c9f3e5', '#082820', '#0e5642', '#5fe0b6', '#0c7c8c', '#6b7f2c', '#0c2620', '#c9d7b2', '#dff8ea'),
    dark: pal('#2cba92', '#168466', '#72d8b8', '#d6f8ec', '#0d3a2e', '#147a62', '#8af5d2', '#22a3b6', '#93a548', '#0f3329', '#d6e4c0', '#e6fcf1'),
  },
};
const INK = '#0b0810', GOLD = '#f2c343', GOLD_D = '#a8740c', IVORY = '#fff6d8';
const VARIANT_ALIASES = { claude: 'copper', antigravity: 'cobalt', codex: 'jade' };

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(n)) ? Number(n) : lo));
const escapeXml = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' }[c]));
const resolveVariant = variant => VARIANT_ALIASES[variant] || (VARIANTS.includes(variant) ? variant : 'copper');
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => '#' + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
const lin = (x1, y1, x2, y2, ...s) => ({ g: 'l', x1, y1, x2, y2, s });
const rad = (cx, cy, r, ...s) => ({ g: 'r', cx, cy, r, s });

export function variantForId(id) {
  let hash = 2166136261;
  for (const ch of String(id)) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619) >>> 0;
  return VARIANTS[hash % VARIANTS.length];
}

export function variantForProvider(provider, fallbackId = '') {
  const text = String(provider || '').toLowerCase();
  if (text.includes('claude')) return 'copper';
  if (text.includes('codex') || text.includes('openai')) return 'jade';
  if (text.includes('antigravity') || text.includes('agy') || text.includes('gemini') || text.includes('google')) return 'cobalt';
  return variantForId(fallbackId || text);
}

/** A harness's colours, for callers that draw rings, tethers or chips to match (`body` is the identity hue). */
export function starlingPalette(variant = 'copper', theme = 'light') {
  return { ...PALETTES[resolveVariant(variant)][theme === 'dark' ? 'dark' : 'light'] };
}

// ── Geometry helpers ────────────────────────────────────────────────────────────────────────
function parsePath(d) {
  const cmds = [];
  for (const m of d.matchAll(/([MLCQZ])([^MLCQZ]*)/g)) cmds.push([m[1], ...(m[2].match(/-?\d*\.?\d+/g) || []).map(Number)]);
  return cmds;
}
const mapPoints = (cmds, f) => cmds.map(c => {
  const out = [c[0]];
  for (let i = 1; i < c.length; i += 2) out.push(...f(c[i], c[i + 1]));
  return out;
});
const rotation = (px, py, angle) => {
  const cs = Math.cos(angle), sn = Math.sin(angle);
  return (x, y) => [px + (x - px) * cs - (y - py) * sn, py + (x - px) * sn + (y - py) * cs];
};
/** A plume: a lens between two arcs that share their ends. */
function plume(x0, y0, cx, cy, x1, y1, w) {
  const L = Math.hypot(x1 - x0, y1 - y0) || 1, ox = -(y1 - y0) / L * w, oy = (x1 - x0) / L * w;
  return [['M', x0, y0], ['Q', cx + ox, cy + oy, x1, y1], ['Q', cx - ox, cy - oy, x0, y0], ['Z']];
}
function kit() {
  const shapes = [];
  const add = (cmds, fill, extra) => shapes.push({ type: 'path', cmds, ...(fill ? { fill } : {}), ...extra });
  return {
    shapes,
    fill: add,
    line: (cmds, stroke, width, extra) => add(cmds, null, { stroke, width, ...extra }),
    dot: (cx, cy, r, fill, extra) => shapes.push({ type: 'circle', cx, cy, r, fill, ...extra }),
  };
}

// ── Shared art ──────────────────────────────────────────────────────────────────────────────
// Foot seen from the side of the perch: three anterior toes and the hallux wrap it.
const TOES = parsePath('M0 0C3.5 -.6 7.5 .2 9.6 2.6M0 0C2.2 .2 5 1 5.6 3.4M0 0C.3 .8 .6 2.2 .4 3.8M0 0C-2.6 -.2 -5.4 .6 -6.4 2.8');

function leg(k, hx, hy, jx, jy, skin, s = 1, w = 1) {
  k.line([['M', hx, hy], ['L', jx, jy]], skin, 3 * s * w);
  k.line(mapPoints(TOES, (x, y) => [jx + x * s, jy + y * s]), skin, 2.3 * s * w);
}

/** Eye: orbital ring (`ring`, where there is one), amber iris, pupil clamped inside it, catchlights, a lid for blinks. */
function eye(k, o, cx, cy, r, pr, lid, full, ring) {
  const ex = o.expression, blink = clamp(o.blink, 0, 1);
  if (blink > 0.88 || ex === 'done') {
    // Closed: a content arc for `done`, a soft lash line for a blink.
    k.dot(cx, cy, r * 1.12, lid);
    const bend = ex === 'done' ? -0.9 : 0.35;
    k.line([['M', cx - r * 0.82, cy + r * 0.15], ['Q', cx, cy + r * 0.15 + r * bend, cx + r * 0.82, cy + r * 0.15]], INK, r * (full ? 0.26 : 0.45), { opacity: 0.85 });
    return;
  }
  if (ring) k.dot(cx, cy, r + 1, ring, { opacity: 0.8 });
  k.dot(cx, cy, r, full ? rad(cx - r * 0.2, cy - r * 0.25, r * 1.25, [0, '#c97a22'], [0.6, '#7d4416'], [1, '#2b1508']) : '#4a2710', { role: 'eye' });
  // The pupil can never leave the eyeball, whatever the gaze or expression. It stays 0.16 clear of the rim:
  // the SVG rounds both centres to one decimal, which can move them 0.1414 apart.
  const room = r - pr - 0.16, gaze = clamp(clamp(o.look, -1, 1) + (ex === 'focused' ? 0.7 : 0), -1, 1);
  const gazeY = clamp(o.lookY || 0, -1, 1);
  let ux = gaze * room * 0.9, uy = ((ex === 'asking' ? -0.6 : ex === 'waiting' ? 0.4 : 0) + gazeY * 0.72) * room;
  const reach = Math.hypot(ux, uy);
  if (reach > room) { ux *= room / reach; uy *= room / reach; }
  k.dot(cx + ux, cy + uy, pr, INK, { role: 'pupil' });
  k.dot(cx + ux * 0.5 - r * 0.3, cy + uy * 0.5 - r * 0.34, r * (full ? 0.21 : 0.28), '#ffffff');
  if (full) k.dot(cx + ux * 0.5 + r * 0.3, cy + uy * 0.5 + r * 0.3, r * 0.1, '#ffffff', { opacity: 0.7 });
  // Upper lid: the slice of the eyeball above the lid line.
  const open = (ex === 'waiting' ? 0.6 : ex === 'error' ? 0.78 : ex === 'focused' ? 0.86 : 1) * (1 - clamp(blink, 0, 0.88));
  if (open < 0.99) {
    const half = Math.acos(clamp(1 - 2 * (1 - open), -1, 1)), R = r * 1.1, cmds = [];
    for (let i = 0; i <= 10; i++) {
      const a = -Math.PI / 2 - half + (2 * half * i) / 10;
      cmds.push([i ? 'L' : 'M', cx + Math.cos(a) * R, cy + Math.sin(a) * R]);
    }
    k.fill([...cmds, ['Z']], lid);
    if (full) k.line([cmds[0], ['L', ...cmds[10].slice(1)]], INK, r * 0.16, { opacity: 0.7 });
  }
}

// ── Adult ───────────────────────────────────────────────────────────────────────────────────
// Silhouette, clockwise from the forehead: flat crown, nape, mantle, rump, vent, belly, breast, throat.
const BODY = parsePath('M99 39.6C94.6 35 90 30.6 84.5 28.4C78 26.6 71.6 29.4 68.4 35.4C65.5 40.6 61 44.8 56 49.5C48 57.5 38.5 68 31 78.5C27.5 83.5 24.5 88 23.5 92C23 95 26 97.4 31 98.4C36 99.4 41 101.6 47 103C53 104.4 59 104.8 64 104.4C75 103.4 84 98.5 90.5 90.5C98 81.5 101.6 72 100.8 63C100.2 57 99.4 52 98.6 47.6Z');
const BREAST = parsePath('M98.8 50C100.6 58 100.6 70 96 80C92 89 85 95.6 77 99.6C83 92 86.5 84 87.5 74C88.5 64 91.5 55 98.8 50Z');
const CROWN_GLOSS = parsePath('M97 38C93.6 33.6 89.6 30.6 84.5 29.6C79 28.4 73.6 30.6 70.6 35.6C75 32.8 80.6 32.6 85.6 34.4C89.6 35.8 93.6 37 97 38Z');
const LORE = parsePath('M94.4 37.2C96.2 37.6 98 38.8 99.1 39.8L97.7 44.8C95.6 43.8 94 41.8 93.4 40Z');
const BILL_U = parsePath('M99 39.8Q112 40.4 123.5 47Q110 46 97.6 44.8Z');
const BILL_L = parsePath('M97.6 44.8Q110 46 123.5 47Q111 49.5 98.6 47.8Z');
// Folded wing in wing space: u runs wrist -> tip, v < 0 is the back edge, v > 0 the leading edge.
const WING = parsePath('M8 -13.3C20 -13.8 30 -12.4 37 -10.6L44.5 -8.5L51.5 -5.9L79.1 2.6C70 6.6 56 8.8 40 9.6C28 10.2 16 10.5 8 10.2Z');
const SHOULDER = parsePath('M-4 -1C-4.5 -8 2 -13 10 -13.4C19 -13.8 26 -12.4 29 -9.4C31 -3 30 4.6 25 9.9C12 10.6 3 9.8 -1 8.4C-3.4 6 -4 2 -4 -1Z');
const CROWN = parsePath('M-9.4 -3L-10.8 -10.6L-6.7 -6.3L-4.7 -12.2L-2.3 -6.7L0 -14.8L2.3 -6.7L4.7 -12.2L6.7 -6.3L10.8 -10.6L9.4 -3Z');
const BAND = parsePath('M-9.2 .2Q0 2.4 9.2 .2L9.6 -3.2Q0 -1.2 -9.6 -3.2Z');

// `X` is the registered plumage; it paints the tail, body, wing, head and crown detail when `lod` is full.
function adult(o, P, lod, X) {
  const k = kit(), { fill, line, dot } = k;
  const full = lod > 1, mini = lod < 1, G = (g, flat) => (full ? g : flat);
  const ex = o.expression, asking = ex === 'asking', dark = o.theme === 'dark';
  const lift = clamp(o.flap, -1, 1), hp = clamp(o.headPitch || 0, -1, 1) * 0.13, tpOff = clamp(o.tailPitch || 0, -1, 1) * 0.11;
  const ink = mix(P.d, '#000000', 0.5);
  const skin = dark ? '#e0a184' : '#c5805f';
  // Tail space (s along, t across), wing space, and cervical head space about the atlanto-occipital pivot (88, 42).
  const tr = rotation(30, 90, -lift * 0.07 + tpOff), tp = (s, t) => tr(28 - s * 0.891 + t * 0.455, 93 + s * 0.455 + t * 0.891);
  const wr = rotation(80, 54, o.flying ? 0.15 + lift * 0.94 : asking ? 0.5 : lift >= 0 ? lift * 0.7 : lift * 0.1);
  const sp = (u, v) => [84.5 - u * 0.86 + v * 0.589, 55.4 + u * 0.545 + v * 0.929];
  const wp = (u, v) => wr(...sp(u, v * (o.strong ? 1.16 : 1)));
  const broadenChest = (x, y) => [x + 5 * clamp((x - 74) / 22, 0, 1) * Math.max(0, 1 - Math.abs(y - 75) / 25), y];
  const body = o.strong ? mapPoints(BODY, broadenChest) : BODY;
  const hr = hp ? rotation(88, 42, hp) : null, hm = p => (hr ? mapPoints(p, hr) : p), hpPt = (x, y) => (hr ? hr(x, y) : [x, y]);
  const c = { fill, line, dot, o, P, ink, dark, tp, sp, wp, hm, hpPt, body };

  // Tail: stepped rectrices, the outer ones longer, so the tip is notched.
  if (full) X.tail(c);
  else fill(mapPoints(parsePath('M-6 3.6L27 9.4L28.8 5.6L26.6 2L25.4 -1.8L23.6 -5.6L-6 -3.6Z'), tp), P.shade);

  // Legs come out of the belly: tarsus, three toes forward and the hallux back around the perch.
  if (o.flying) line(parsePath('M54 102L51 106L46 105M68 102L64 107L59 106'), skin, mini ? 3.5 : 2.5);
  else if (mini) line(parsePath('M54.6 103L56.6 114.6L62.6 116.2M68.6 103L72.4 114.6L79 116.2'), skin, 4.6);
  else {
    leg(k, 54.6, 100, 56.6, 113.3, mix(skin, P.d, 0.45), 0.88, full ? 1 : 1.25);
    leg(k, 68.6, 100, 72.4, 113.3, skin, 0.88, full ? 1 : 1.25);
  }

  // Crown plumes: Claude an open fan of three, Antigravity a forward-curling pair, Codex two swept-back streamers.
  const cr = rotation(82, 30, (asking ? 0.14 : ex === 'error' ? -0.26 : 0) + hp * 0.35), crm = p => hm(mapPoints(p, cr));
  const crestFill = ex === 'error' ? mix(P.m, P.body, 0.35) : G(lin(80, 31, 84, 8, [0, P.m], [0.45, P.body], [1, P.h]), mix(P.body, P.h, 0.25));
  const crest = o.variant === 'copper' ? [plume(79.6, 30.5, 74.6, 23, 71.5, 14.5, 5.8), plume(82, 30, 82, 19.5, 82, 9.5, 6.4), plume(84.6, 30.5, 89.5, 22.8, 92.5, 14, 5.8)]
    : o.variant === 'jade' ? [plume(78, 29.5, 64, 15.5, 49, 18.5, 5.4), plume(74, 31, 62, 24.5, 50, 29.5, 4.6)]
      : [plume(81.5, 30.5, 76.5, 8, 95.5, 7.5, 5), plume(85, 31, 84, 18.5, 95.5, 17.5, 3.6)];
  for (const p of crest) fill(crm(p), crestFill);

  // Body: one silhouette in the harness hue with a lighter breast; the flat art carries no speckles.
  if (full) X.body(c);
  else {
    fill(body, P.body);
    fill(o.strong ? mapPoints(BREAST, broadenChest) : BREAST, P.belly);
    if (!mini) fill(CROWN_GLOSS, P.h, { opacity: 0.7 });
  }

  // Folded wing: darker flight feathers with one bold pale bar; 'mid' adds a glossy covert cap and a second bar.
  if (full) X.wing(c);
  else {
    fill(mapPoints(WING, wp), P.shade);
    if (!mini) fill(mapPoints(SHOULDER, wp), mix(P.body, P.h, 0.3));
    line(mapPoints(parsePath(mini ? 'M32 1L66 .6' : 'M31 2.6L70 1.2'), wp), P.tint, mini ? 4.4 : 3.6, { opacity: 0.9 });
  }

  // Head: dark lore, conical bill (the lower mandible drops to speak), eye — articulated through hm/hpPt.
  // The icon's bill is deeper and its eye larger, ringed and set back, so both survive at 16 pixels.
  if (!mini) fill(hm(LORE), INK, { opacity: 0.6 });
  const jaw = rotation(97.6, 44.8, o.speaking ? 0.3 : asking ? 0.15 : 0), horn = full ? { stroke: '#7a4a14', width: 0.6 } : {};
  const bill = p => (mini ? mapPoints(p, (x, y) => [x, 45.6 + (y - 45.6) * 1.5]) : p);
  if (o.speaking || asking) fill(hm([['M', 97.6, 44.8], ['L', 119.5, 46.7], ['L', ...jaw(119.5, 46.7)], ['Z']]), '#6b1f2a');
  fill(hm(mapPoints(bill(BILL_L), jaw)), G(lin(...hpPt(98, 46), ...hpPt(123, 47), [0, '#a9a48e'], [0.3, '#dba23d'], [1, '#f3cf74']), '#e0a53c'), horn);
  fill(hm(bill(BILL_U)), G(lin(...hpPt(99, 41), ...hpPt(122, 46.5), [0, '#b06d1c'], [0.5, '#ecb040'], [1, '#f9de88']), '#efb23f'), horn);
  const [ex0, ey0] = mini ? hpPt(86.6, 41.2) : hpPt(89, 40.2);
  if (mini) dot(ex0, ey0, 8.8, P.k);
  eye(k, o, ex0, ey0, mini ? 6.4 : full ? 5.2 : 5.6, mini ? 4.1 : full ? 2.9 : 3.4, full ? mix(P.d, P.e, 0.3) : mix(P.body, P.shade, 0.4), full, full && P.e);
  if (full) X.head(c);

  // Lead: a gold crown, set on the slope of the head.
  if (o.lead) {
    const set = rotation(0, 0, 0.16), cw = (x, y) => { const [a, b] = set(x, y); return hpPt(82.8 + a, 29.4 + b); };
    const gold = G(lin(...cw(-9, -14), ...cw(8, 1), [0, '#fff3b0'], [0.45, GOLD], [1, GOLD_D]), GOLD), rim = full ? { stroke: GOLD_D, width: 0.5 } : {};
    fill(mapPoints(CROWN, cw), gold, rim);
    fill(mapPoints(BAND, cw), gold, rim);
    if (full) X.crown(c, cw);
  }
  return k.shapes;
}

// ── Fledgling: a juvenile starling still in down; used for native subagents ───────────────────
// Big head, short bill with the pale swollen gape of a nestling, budding wing, stubby tail.
const CHICK = parsePath('M100.7 39.6C97.6 31.5 91.1 24.8 82.7 23.1C74.3 21.6 66.4 25.5 62.3 32.7C58.7 38.7 52.7 42.8 46.7 48.3C38.8 55.5 31.6 65.6 28.5 76.4C26.3 84.3 26.8 90.8 30.4 96C34.7 101.6 42.4 104.7 50.8 105.6C59.2 106.6 67.6 106.4 74.8 104.4C85.1 101.6 93.3 93.9 97.1 83.6C100.7 74 101.9 63.2 100.7 54.3C100.5 51.9 100.2 50 100 48.8Z');
const BIB = parsePath('M100 49C101.6 56 101.6 65 100 72.6C98 81 93 88.6 86 93.6C89.6 85 90.6 76 89.6 67C88.8 59 92 52.6 100 49Z');
const CHICK_WING = parsePath('M-4 -1C-4 -8 3 -12 11 -12C20 -12 28 -10 35 -7L58 2.4C50 7.6 38 9.6 26 10C14 10.2 4 9.6 -1 8C-3.4 6 -4 2 -4 -1Z');
const TUFTS = [[75, 25, 70.5, 18.5, 72, 12, 2.8], [79.5, 24, 79, 16.5, 82.5, 10.5, 3], [84, 24.6, 86, 18.5, 91, 14.5, 2.6], [69.5, 27, 64.5, 22, 63.5, 17, 2.4],
  [58, 38, 51, 35.5, 46.5, 30.5, 2.6], [50, 45.5, 43, 44.5, 38, 40.5, 2.4], [30.5, 74, 24, 73, 20, 68.5, 2.4]].map(t => plume(...t));

function chick(o, P, lod, X) {
  const k = kit(), { fill, line, dot } = k;
  const full = lod > 1, mini = lod < 1, G = (g, flat) => (full ? g : flat);
  const dark = o.theme === 'dark', lift = clamp(o.flap, -1, 1);
  const hp = clamp(o.headPitch || 0, -1, 1) * 0.14, tpOff = clamp(o.tailPitch || 0, -1, 1) * 0.12;
  const deep = mix(P.shade, P.d, 0.4), down = mix(P.belly, P.tint, 0.55);
  const skin = dark ? '#e0a184' : '#c5805f';
  const tr = rotation(34, 92, -lift * 0.1 + tpOff), tp = (s, t) => tr(33 - s * 0.89 + t * 0.455, 93 + s * 0.455 + t * 0.89);
  const wr = rotation(76, 59, lift >= 0 ? lift * 0.75 : lift * 0.12), wp = (u, v) => wr(80 - u * 0.845 + v * 0.534, 61 + u * 0.534 + v * 0.845);
  const hr = hp ? rotation(88, 42, hp) : null, hm = p => (hr ? mapPoints(p, hr) : p), hpPt = (x, y) => (hr ? hr(x, y) : [x, y]);
  const c = { fill, line, dot, o, P, deep, down, dark, tp, wp, hm, hpPt };

  // Stubby notched tail.
  if (full) X.tail(c);
  else fill(mapPoints(parsePath('M-5 5.2Q7 9 17 4.6L14.2 3.2L14.6 1.8L13.2 .4L14.2 -1L13.8 -2.4L16.4 -3.8Q7 -8.6 -5 -4.8Z'), tp), P.body);

  if (o.flying) line(parsePath('M54 102L51 106L46 105M66 102L62 107L57 106'), skin, mini ? 3.5 : 2.5);
  else if (mini) line(parsePath('M54 102L55.6 114.6L61 116.2M66 102L69.4 114.6L75.4 116.2'), skin, 4.6);
  else {
    leg(k, 54, 100, 55.6, 113.6, mix(skin, P.shade, 0.4), 0.8, full ? 1 : 1.4);
    leg(k, 66, 100, 69.4, 113.6, skin, 0.8, full ? 1 : 1.4);
  }

  // Down: wispy tufts stand off the crown (articulated with head), nape and rump.
  (mini ? TUFTS.slice(0, 3) : TUFTS).forEach((t, idx) => fill(idx < 4 ? hm(t) : t, mini ? P.belly : down));
  if (full) X.body(c);
  else {
    fill(CHICK, P.belly);
    fill(BIB, P.tint, { opacity: 0.85 });
  }

  // Budding wing: a darker wing with one bold pale bar (two at 'mid').
  fill(mapPoints(CHICK_WING, wp), mix(P.body, P.shade, 0.5));
  if (full) X.wing(c);
  else line(mapPoints(parsePath(mini ? 'M23 .6L50 1.4' : 'M21 2.4L52 2.2'), wp), P.tint, mini ? 4.4 : 3.6, { opacity: 0.9 });

  // Head: dark lore, short horn-coloured bill with a pale gape flange, large dark eye — articulated through hm/hpPt.
  if (!mini) fill(hm(parsePath('M94.8 37.4C97 37.6 99.2 38.8 100.6 39.8L99 45C96.6 44 94.8 42 94 40.2Z')), INK, { opacity: 0.38 });
  const jaw = rotation(99, 45.2, o.speaking ? 0.36 : 0), horn = full ? { stroke: '#6d4514', width: 0.6 } : {};
  if (o.speaking) fill(hm([['M', 99, 45.2], ['L', 114, 46.6], ['L', ...jaw(114, 46.6)], ['Z']]), '#8a2a34');
  fill(hm(mapPoints(parsePath('M99 45.2Q108 46.4 116.4 46.8Q108.6 49.8 99.8 48.6Z'), jaw)), G(lin(...hpPt(99, 47), ...hpPt(116, 47), [0, '#b98a3c'], [1, '#e2bb62']), '#cf9f48'), horn);
  fill(hm(parsePath('M100.4 39.8Q109 40.6 116.4 46.8Q108 46.4 99 45.2Z')), G(lin(...hpPt(100, 41), ...hpPt(116, 46.6), [0, '#8e5c20'], [0.6, '#c99236'], [1, '#ecc866']), '#c08a30'), horn);
  fill(hm(mapPoints(parsePath('M96.4 44.3C98.6 42.8 103.6 43.6 107.6 46C103.8 47.7 99 47.9 96.8 46.9C95.6 46.3 95.6 45 96.4 44.3Z'), rotation(99, 45.2, o.speaking ? 0.16 : 0))), '#ffe27c', full ? { stroke: '#cf9a2a', width: 0.5 } : {});
  const [cex, cey] = hpPt(90.2, 39.4);
  if (mini) dot(cex, cey, 8.8, '#fffaf0');
  eye(k, o, cex, cey, mini ? 6.6 : full ? 5.5 : 5.8, mini ? 4.2 : full ? 3.2 : 3.5, mix(P.belly, P.shade, 0.5), full, full && mix(P.shade, INK, 0.5));
  if (full) X.head(c);
  return k.shapes;
}

// ── Plumage ─────────────────────────────────────────────────────────────────────────────────
/** What a plumage is built from: the path tools, gradients, and the outlines it paints over. */
export const STARLING_ART = { parsePath, mapPoints, mix, lin, rad, BODY, WING, CHICK, IVORY, GOLD_D };
let plumage = null;

/**
 * Register the shaded art for detail 'full': { adult, chick }, each with tail, body, wing
 * and head painters (the adult also crown) that take the bird's context: kit, palette, tail and
 * wing frames. Without one, 'full' falls back to the 'mid' art. Returns the art it replaced.
 */
export function setStarlingPlumage(art) {
  const was = plumage;
  plumage = art || null;
  return was;
}

/**
 * The primitive list for one bird. Options: variant, expression, blink 0..1, look -1..1, theme,
 * and stage poses: flap -1..1 (wing lift), speaking (bill open), lead (crown), chick (fledgling),
 * detail 'full' | 'mid' | 'mini' (shaded plumage, flat sculpted art, bold icon).
 */
export function starlingShapes({
  variant = 'copper', expression = 'idle', blink = 0, look = 0, lookY = 0, theme = 'light',
  flap = 0, headPitch = 0, tailPitch = 0, strong = false, flying = false, speaking = false, lead = false, chick: fledgling = false, detail = 'full',
} = {}) {
  variant = resolveVariant(variant);
  theme = theme === 'dark' ? 'dark' : 'light';
  const o = {
    variant, theme, blink, look, lookY, flap, headPitch, tailPitch,
    strong, flying, speaking, lead, expression: EXPRESSIONS.includes(expression) ? expression : 'idle',
  };
  const lod = detail === 'mini' ? 0 : detail === 'mid' || !plumage ? 1 : 2;
  return fledgling ? chick(o, PALETTES[variant][theme], lod, plumage?.chick) : adult(o, PALETTES[variant][theme], lod, plumage?.adult);
}

/** Detail level a bird of this pixel size can actually show: icon below 30, flat art below 56, plumage from there. */
export function starlingDetail(size) {
  return size < 30 ? 'mini' : size < 56 ? 'mid' : 'full';
}

const r1 = n => Math.round(n * 10) / 10;
const pathData = cmds => cmds.map(c => c[0] + c.slice(1).map(r1).join(' ')).join('');
let svgSeq = 0;

export function renderStarlingSvg(options = {}) {
  const size = clamp(options.size ?? 32, 16, 256);
  const shapes = starlingShapes({ ...options, detail: options.detail || starlingDetail(size) });
  // Gradient ids are unique per render, so any number of inline SVGs can share a document.
  const defs = new Map(), prefix = options.idPrefix || `sg${(++svgSeq).toString(36)}-`;
  const paint = f => {
    if (typeof f === 'string') return f;
    if (!defs.has(f)) defs.set(f, prefix + defs.size);
    return `url(#${defs.get(f)})`;
  };
  const body = shapes.map(s => {
    const fill = s.fill ? `fill="${paint(s.fill)}"` : 'fill="none"';
    const stroke = s.stroke ? ` stroke="${s.stroke}" stroke-width="${r1(s.width * 10) / 10}" stroke-linecap="round" stroke-linejoin="round"` : '';
    const alpha = s.opacity !== undefined ? ` opacity="${s.opacity}"` : '';
    return s.type === 'circle'
      ? `<circle cx="${r1(s.cx)}" cy="${r1(s.cy)}" r="${r1(s.r * 10) / 10}" ${fill}${stroke}${alpha}/>`
      : `<path d="${pathData(s.cmds)}" ${fill}${stroke}${alpha}/>`;
  }).join('');
  const stops = g => g.s.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`).join('');
  const grads = [...defs].map(([g, id]) => g.g === 'l'
    ? `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${r1(g.x1)}" y1="${r1(g.y1)}" x2="${r1(g.x2)}" y2="${r1(g.y2)}">${stops(g)}</linearGradient>`
    : `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${r1(g.cx)}" cy="${r1(g.cy)}" r="${r1(g.r)}">${stops(g)}</radialGradient>`).join('');
  const a11y = options.decorative ? 'aria-hidden="true"' : `role="img" aria-label="${escapeXml(options.label ?? 'Starling character')}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128" ${a11y} focusable="false">${grads ? `<defs>${grads}</defs>` : ''}${body}</svg>`;
}

/** Paint a shape list in the current Canvas 2D transform. Balanced: never leaves alpha changed. */
export function paintStarling(ctx, shapes) {
  const baseAlpha = Number.isFinite(ctx.globalAlpha) ? ctx.globalAlpha : 1, made = new Map();
  const paint = f => {
    if (typeof f === 'string') return f;
    let grad = made.get(f);
    if (!grad) {
      grad = f.g === 'l' ? ctx.createLinearGradient(f.x1, f.y1, f.x2, f.y2) : ctx.createRadialGradient(f.cx, f.cy, 0, f.cx, f.cy, f.r);
      for (const [o, c, a] of f.s) grad.addColorStop(o, a === undefined ? c : `rgba(${rgb(c).join(',')},${a})`);
      made.set(f, grad);
    }
    return grad;
  };
  for (const s of shapes) {
    ctx.beginPath();
    if (s.type === 'circle') ctx.arc(s.cx, s.cy, s.r, 0, Math.PI * 2);
    else {
      for (const c of s.cmds) {
        if (c[0] === 'M') ctx.moveTo(c[1], c[2]);
        else if (c[0] === 'L') ctx.lineTo(c[1], c[2]);
        else if (c[0] === 'Q') ctx.quadraticCurveTo(c[1], c[2], c[3], c[4]);
        else if (c[0] === 'C') ctx.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]);
        else ctx.closePath();
      }
    }
    if (s.opacity !== undefined) ctx.globalAlpha = baseAlpha * s.opacity;
    if (s.fill) { ctx.fillStyle = paint(s.fill); ctx.fill(); }
    if (s.stroke) { ctx.strokeStyle = s.stroke; ctx.lineWidth = s.width; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(); }
    if (s.opacity !== undefined) ctx.globalAlpha = baseAlpha;
  }
}

/** Draw into caller-owned Canvas 2D coordinates. Caller owns timing and device-pixel ratio. */
export function drawStarling(ctx, x, y, size = 32, options = {}) {
  ctx.save();
  try {
    const px = clamp(size, 16, 256);
    ctx.translate(Number(x) || 0, Number(y) || 0);
    ctx.scale(px / STARLING_GRID, px / STARLING_GRID);
    paintStarling(ctx, starlingShapes({ ...options, detail: options.detail || starlingDetail(px) }));
  } finally { ctx.restore(); }
}
