// Treat the proposed settings as data. Never load candidate files as modules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = readFileSync(join(process.argv[2], 'settings.json'), 'utf8');
let settings;
try { settings = JSON.parse(source); } catch { settings = null; }
const checks = [
  { id: 'channel', passed: settings?.channel === 'inbox', detail: 'Keep channel set to inbox.' },
  { id: 'digest', passed: settings?.digest === true, detail: 'Use the boolean true.' },
  { id: 'day', passed: settings?.day === 'monday', detail: 'Delivery must be on monday.' },
];
console.log(JSON.stringify({ checks }));
