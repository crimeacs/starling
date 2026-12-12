// Which tab opens first. Release, heron #40302 item 5: on a fresh clone the first tab of the board was Starling's
// own finished swarm, read from the room file that ships with Starling, and plain "starling board" opened it.

/**
 * A home swarm nobody has worked in: no bird on its roster, no Antigravity peer, no message of its own. All its
 * tab can show is the room file in the checkout. (On the machine that builds Starling the home swarm has birds
 * and thousands of messages, and nothing here applies.)
 */
export function untouchedHome(desc) {
  return Boolean(desc) && !(desc.roster || []).length && !Object.keys(desc.sessions || {}).length
    && !(desc.events || []).some(event => event?.type === 'message');
}

const ended = swarm => Boolean(swarm?.ended || swarm?.stage?.lifecycle?.state === 'ended');

/**
 * The swarm a page or a command opens when none is named: the home swarm, unless nobody has worked in it and
 * there is another swarm whose tab is open; then the first of those that runs, else the first that ended.
 * `swarms` are snapshot entries; `order` / `hidden` follow the rider's tab preferences, and the home entry
 * carries `homeUntouched`.
 */
export function openingSwarm(swarms, defaultId, { hidden = [], order = [] } = {}) {
  const rank = new Map();
  if (Array.isArray(order)) {
    for (const id of order) if (typeof id === 'string' && !rank.has(id)) rank.set(id, rank.size);
  }
  const list = (Array.isArray(swarms) ? swarms.filter(swarm => swarm?.id) : [])
    .slice()
    .sort((a, b) => ((rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)) || 0);
  const closed = new Set(hidden);
  const visible = list.filter(swarm => !closed.has(swarm.id));
  const home = visible.find(swarm => swarm.id === defaultId);
  if (!home) return visible[0]?.id ?? (list.length ? null : defaultId);
  if (!home.homeUntouched) return home.id;
  const others = visible.filter(swarm => swarm !== home);
  return (others.find(swarm => !ended(swarm)) || others[0] || home).id;
}
