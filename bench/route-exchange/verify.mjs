// Independent scorer. Read the original CVRPLIB X file and never use solver distances.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function integer(token) {
  check(/^-?\d+$/.test(token) && Number.isSafeInteger(Number(token)), 'Invalid integer ' + token);
  return Number(token);
}

export function parseVrp(text) {
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  const header = new Map();
  let pos = 0;
  while (pos < lines.length && lines[pos] !== 'NODE_COORD_SECTION') {
    const pair = /^([A-Z_]+)\s*:\s*(.+)$/.exec(lines[pos++]);
    check(pair && !header.has(pair[1]), 'Invalid or duplicate VRP header');
    header.set(pair[1], pair[2]);
  }
  const instance = header.get('NAME');
  const name = /^X-n([1-9]\d*)-k([1-9]\d*)$/.exec(instance);
  const n = integer(header.get('DIMENSION'));
  const capacity = integer(header.get('CAPACITY'));
  check(name && Number(name[1]) === n && Number(name[2]) < n, 'Invalid instance name or dimension');
  check(header.get('TYPE') === 'CVRP' && header.get('EDGE_WEIGHT_TYPE') === 'EUC_2D',
    'Expected CVRP with EUC_2D edges');
  check(capacity > 0, 'Invalid capacity');

  function section(label, width) {
    check(lines[pos++] === label, 'Expected ' + label);
    check(n <= lines.length - pos, 'Truncated ' + label);
    const rows = new Array(n);
    for (let i = 0; i < n; i++) {
      const fields = lines[pos++].split(/\s+/);
      check(fields.length === width, 'Invalid row in ' + label);
      const [id, ...values] = fields.map(integer);
      check(id >= 1 && id <= n && !rows[id - 1], 'Invalid or duplicate node in ' + label);
      rows[id - 1] = values;
    }
    return rows;
  }
  const coordinates = section('NODE_COORD_SECTION', 3);
  const demands = section('DEMAND_SECTION', 2).flat();
  check(demands[0] === 0 && demands.every(d => d >= 0 && d <= capacity), 'Invalid demand');
  check(lines.slice(pos).join(' ') === 'DEPOT_SECTION 1 -1 EOF', 'Expected depot 1, -1 and EOF');
  return { instance, capacity, coordinates, demands };
}

function distance([x, y], [u, v]) {
  const squared = (x - u) ** 2 + (y - v) ** 2;
  check(Number.isSafeInteger(squared), 'Squared distance exceeds exact integer range');
  const lower = Math.floor(Math.sqrt(squared));
  // For integer squared distance, the first integer above (lower + 0.5)^2 is lower² + lower + 1.
  return squared > lower * lower + lower ? lower + 1 : lower;
}

export function verify({ coordinates, demands, capacity }, routes) {
  check(Array.isArray(routes) && routes.length > 0, 'Expected nonempty routes');
  const visited = new Set();
  let cost = 0;
  // The k suffix is descriptive. CVRPLIB X permits any number of nonempty routes.
  for (const route of routes) {
    check(Array.isArray(route) && route.length > 0, 'Empty or invalid route');
    let previous = 0, load = 0;
    for (const id of route) {
      check(Number.isSafeInteger(id) && id > 0 && id < coordinates.length, 'Invalid customer ID');
      check(!visited.has(id), 'Duplicate customer ' + id);
      visited.add(id);
      load += demands[id];
      check(load <= capacity, 'Capacity exceeded at customer ' + id);
      cost += distance(coordinates[previous], coordinates[id]);
      previous = id;
    }
    cost += distance(coordinates[previous], coordinates[0]);
  }
  check(visited.size === coordinates.length - 1, 'Missing customers');
  check(Number.isSafeInteger(cost), 'Total exceeds exact integer range');
  return cost;
}

const armNames = ['solo', 'independent', 'pooled', 'exchange', 'homogeneous'];
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function audit(dataDir, resultsDir, frozen) {
  const files = readdirSync(resultsDir).filter(f => f.startsWith('X-') && f.endsWith('.json')).sort();
  check(files.length, 'No X-*.json trials found');
  const instances = new Map(), trials = new Set();
  let routesChecked = 0;
  for (const file of files) {
    try {
      const { instance, seed, optimum, arms } = JSON.parse(readFileSync(join(resultsDir, file), 'utf8'));
      check(typeof instance === 'string' && /^X-n\d+-k\d+$/.test(instance), 'Invalid instance');
      check(Number.isSafeInteger(seed) && seed >= 0, 'Invalid seed');
      const expected = frozen[instance];
      check(expected && Number.isSafeInteger(optimum) && optimum > 0 && optimum === expected.optimum,
        'Unknown instance or incorrect optimum');
      const key = instance + '-' + seed;
      check(!trials.has(key), 'Duplicate trial ' + key);
      trials.add(key);
      check(file === key + '.json', 'Trial filename disagrees with metadata');
      if (!instances.has(instance)) {
        const bytes = readFileSync(join(dataDir, instance + '.vrp'));
        check(createHash('sha256').update(bytes).digest('hex') === expected.sha256, 'VRP digest mismatch');
        const data = parseVrp(bytes.toString('utf8'));
        check(data.instance === instance, 'VRP name mismatch');
        instances.set(instance, data);
      }
      const data = instances.get(instance);
      check(record(arms) && Object.keys(arms).length === armNames.length &&
        armNames.every(name => Object.hasOwn(arms, name)), 'Wrong arm set');
      for (const name of armNames) {
        const arm = arms[name];
        check(record(arm), 'Invalid arm ' + name);
        const { routes, cost, origins } = arm;
        const actual = verify(data, routes);
        check(origins === undefined || (Array.isArray(origins) && origins.length === routes.length &&
          origins.every(s => typeof s === 'string' && s.trim())), 'Invalid origins for ' + name);
        check(cost === actual, name + ' cost mismatch, expected ' + actual);
        routesChecked += routes.length;
      }
    } catch (error) {
      throw new Error(file + ': ' + error.message);
    }
  }
  return { instances: instances.size, trials: trials.size, solutions: trials.size * armNames.length, routesChecked };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    check(process.argv.length === 4, 'Usage: node verify.mjs DATA_DIR RESULTS_DIR');
    const frozen = JSON.parse(readFileSync(join(import.meta.dirname, 'instances.json'), 'utf8'));
    console.log(JSON.stringify(audit(process.argv[2], process.argv[3], frozen)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
