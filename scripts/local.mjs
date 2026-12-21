#!/usr/bin/env node
/**
 * Runs the whole software on this computer for testing, on SQLite (no
 * database server needed). Works on Windows, Mac and Linux.
 *
 *   node scripts/local.mjs          first time: set up, then start
 *   node scripts/local.mjs start    start (sets up first if needed)
 *   node scripts/local.mjs setup    install, create the database and demo data
 *   node scripts/local.mjs reset    delete the local database and set up again
 *
 * Admin panel: http://localhost:3000  ·  API: http://localhost:4000/api
 * The admin login made on first setup is printed and saved in LOCAL-LOGIN.txt.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const api = join(root, 'apps', 'api');
const web = join(root, 'apps', 'web');
const dbFile = join(api, 'local.db').replace(/\\/g, '/');
const loginFile = join(root, 'LOCAL-LOGIN.txt');
const API_PORT = 4000;
const WEB_PORT = 3000;
const win = process.platform === 'win32';

const say = (m) => console.log(`\n=== ${m}`);
function run(cmd, cwd, env = {}) {
  const r = spawnSync(cmd, { cwd, stdio: 'inherit', shell: true, env: { ...process.env, ...env } });
  if (r.status !== 0) {
    console.error(`\nFailed: ${cmd} (in ${cwd})`);
    process.exit(r.status ?? 1);
  }
}

function checkNode() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) {
    console.error(`Node.js 20 or newer is needed (this is ${process.versions.node}). Install the LTS version from https://nodejs.org`);
    process.exit(1);
  }
}

/** apps/api/.env for local SQLite. An existing .env is kept as it is. */
function apiEnv() {
  const file = join(api, '.env');
  if (existsSync(file)) {
    const cur = readFileSync(file, 'utf8');
    if (!/^DATABASE_URL\s*=\s*"?file:/m.test(cur)) {
      console.log(`apps/api/.env already exists and does not point at SQLite. Using it as it is.`);
      return;
    }
    // settings added in later versions: append only the ones that are missing
    const added = [
      ['PUBLIC_WEB_URL', `http://localhost:${WEB_PORT}`],
      ['PUBLIC_API_URL', `http://localhost:${API_PORT}/api`],
    ].filter(([k]) => !new RegExp(`^${k}\\s*=`, 'm').test(cur));
    if (added.length) {
      const tail = added.map(([k, v]) => `${k}=${v}`).join('\n');
      writeFileSync(file, cur.replace(/\n?$/, '\n') + tail + '\n');
      console.log(`Added to apps/api/.env: ${added.map(([k]) => k).join(', ')}`);
    }
    return;
  }
  const lines = [
    '# Local testing on this computer (made by scripts/local.mjs). Never commit this file.',
    `DATABASE_URL="file:${dbFile}"`,
    `PORT=${API_PORT}`,
    `JWT_SECRET=${randomBytes(48).toString('hex')}`,
    'JWT_EXPIRES_IN=12h',
    `CORS_ORIGINS=http://localhost:${WEB_PORT}`,
    'GST_RATE=18',
    'TRACKING_POLL_MINUTES=0',
    'UPLOAD_DIR=./uploads',
    // test modes: nothing leaves this computer
    'CARRIER_MOCK_ENABLED=true',
    'NOTIFY_EMAIL_DRIVER=log',
    'NOTIFY_SMS_DRIVER=log',
    'NOTIFY_WHATSAPP_DRIVER=log',
    `PUBLIC_WEB_URL=http://localhost:${WEB_PORT}`,
    `PUBLIC_API_URL=http://localhost:${API_PORT}/api`,
    'PAYMENT_TEST_MODE=true',
    'EINVOICE_MODE=sandbox',
  ];
  writeFileSync(file, lines.join('\n') + '\n');
  console.log('Wrote apps/api/.env (SQLite, test modes)');
}

function webEnv() {
  const file = join(web, '.env.local');
  if (!existsSync(file)) writeFileSync(file, `NEXT_PUBLIC_API_URL=http://localhost:${API_PORT}/api\n`);
}

function setup() {
  checkNode();
  say('1/5 Settings');
  apiEnv();
  webEnv();
  say('2/5 Installing the API (takes a few minutes the first time)');
  run('node prisma/sqlite-schema.mjs', api);
  run('npm install --no-audit --no-fund', api);
  run('npx prisma generate', api);
  say('3/5 Creating the local database');
  run('npx prisma db push', api);
  let login = existsSync(loginFile) ? null : { email: 'admin@local.test', password: randomBytes(9).toString('base64url') };
  run(`npx tsx prisma/seed.ts --demo`, api, login ? { SEED_ADMIN_EMAIL: login.email, SEED_ADMIN_PASSWORD: login.password } : {});
  if (login) {
    writeFileSync(loginFile, `Local admin login (this computer only)\nURL:      http://localhost:${WEB_PORT}\nEmail:    ${login.email}\nPassword: ${login.password}\n`);
  }
  say('4/5 Building the API');
  run('npm run build', api);
  say('5/5 Installing and building the admin panel');
  run('npm install --no-audit --no-fund', web);
  run('npx next build', web, { NEXT_PUBLIC_API_URL: `http://localhost:${API_PORT}/api` });
  writeFileSync(join(api, '.local-ready'), new Date().toISOString());
}

function start() {
  if (!existsSync(join(api, '.local-ready'))) setup();
  say('Starting. Keep this window open; press Ctrl+C to stop.');
  const procs = [
    spawn('node dist/main.js', { cwd: api, stdio: 'inherit', shell: true }),
    spawn(`npx next start -p ${WEB_PORT}`, { cwd: web, stdio: 'inherit', shell: true }),
  ];
  const stop = () => procs.forEach((p) => p.kill());
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  setTimeout(() => {
    console.log(`\nOpen http://localhost:${WEB_PORT} in your browser.`);
    if (existsSync(loginFile)) console.log(readFileSync(loginFile, 'utf8'));
    const open = win ? `start "" http://localhost:${WEB_PORT}` : process.platform === 'darwin' ? `open http://localhost:${WEB_PORT}` : null;
    if (open && !process.env.NO_BROWSER) spawn(open, { shell: true, stdio: 'ignore' });
  }, 6000);
}

const cmd = process.argv[2] ?? 'start';
if (cmd === 'setup') setup();
else if (cmd === 'start') start();
else if (cmd === 'reset') {
  for (const f of [dbFile, `${dbFile}-journal`, join(api, '.local-ready')]) rmSync(f, { force: true });
  setup();
} else {
  console.log('Use: node scripts/local.mjs [start|setup|reset]');
  process.exit(1);
}
