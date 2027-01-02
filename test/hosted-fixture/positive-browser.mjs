import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer as httpsServer } from 'node:https';
import { request as httpRequest } from 'node:http';
import { connect as netConnect } from 'node:net';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import pg from 'pg';
import { chromium } from 'playwright';
import { authAdapterCore } from '../../src/neonAuthCore.ts';
import { hostedNode } from '../../src/hostedNode.ts';
import { nodePostgresTransaction } from '../../src/nodePostgresTransaction.ts';
import { postgresQuizPrototype } from '../../src/postgresQuizPrototype.ts';
import { postgresLiveReports } from '../../src/postgresLiveReports.ts';
import { composeIdentity } from '../../src/identity.ts';
import { draft, question } from '../evening.ts';

const loopback = '127.0.0.1';

async function listenLoopback(server) {
  const listening = once(server, 'listening');
  server.listen(0, loopback);
  await listening;
  return server.address().port;
}

function makeProxy(tls, upstreamPort) {
  const server = httpsServer(tls, (req, res) => {
    const port = upstreamPort();
    if (port === undefined) {
      res.writeHead(503).end();
      return;
    }
    const forward = httpRequest({ host: loopback, port, path: req.url, method: req.method, headers: req.headers }, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    forward.on('error', error => res.destroy(error));
    req.pipe(forward);
  });
  server.on('upgrade', (req, socket, head) => {
    const port = upstreamPort();
    if (port === undefined) {
      socket.destroy();
      return;
    }
    const upstream = netConnect(port, loopback, () => {
      const headers = req.rawHeaders.reduce((lines, value, index, raw) =>
        index % 2 ? lines : `${lines}${value}: ${raw[index + 1]}\r\n`, '');
      upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${headers}\r\n`);
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    upstream.once('close', () => socket.destroy());
    socket.once('close', () => upstream.destroy());
  });
  return server;
}

let dir, db, sql, pool, node, proxy, browser, upstreamPort;
const proxySockets = new Set();
const errors = [];
const transports = [];
const mark = (name, details = '') => console.log('PASS', name, details);
try {
  dir = await mkdtemp(join(tmpdir(), 'quiz-hosted-positive-'));
  const keyPath = join(dir, 'key.pem');
  const certPath = join(dir, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-addext', `subjectAltName=DNS:localhost,IP:${loopback}`,
    '-keyout', keyPath, '-out', certPath,
  ]);
  proxy = makeProxy({ key: await readFile(keyPath), cert: await readFile(certPath) }, () => upstreamPort);
  proxy.on('connection', socket => {
    proxySockets.add(socket);
    socket.once('close', () => proxySockets.delete(socket));
  });
  const origin = `https://localhost:${await listenLoopback(proxy)}`;

  db = await PGlite.create(join(dir, 'database'));
  await db.exec(await readFile('migrations/0001_hosted_quiz_prototype.sql', 'utf8'));
  await db.exec(await readFile('migrations/0002_hosted_live_reports.sql', 'utf8'));
  sql = new PGLiteSocketServer({ db, path: join(dir, '.s.PGSQL.5432'), maxConnections: 1 });
  await sql.start();
  // An absolute directory selects this fixture's private Unix socket.
  pool = new pg.Pool({
    host: dir, port: 5432, user: 'fixture', password: 'fixture', database: 'fixture',
    ssl: false, max: 1, connectionTimeoutMillis: 5000,
  });
  const database = nodePostgresTransaction(pool);
  const sessions = new Set();
  const identity = composeIdentity({ profile: 'hosted', origins: [origin], now: Date.now, resolve: async () => undefined });
  const auth = authAdapterCore({ origin, baseUrl: 'https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/quiz_night/auth', cookieSecret: 'synthetic-only-012345678901234567890' }, {
    async proxy({ request, path }) {
      const owner = path === 'sign-in/email' ? (await request.json()).email.split('@')[0] : 'host';
      if (path === 'sign-in/email') sessions.add(owner); else sessions.delete(owner);
      return new Response('{}', { headers: { 'Set-Cookie': `sid=${owner}; Secure; HttpOnly; Path=/` } });
    },
    async session({ cookie }) {
      const owner = cookie.startsWith('sid=') ? cookie.slice(4) : '';
      return sessions.has(owner) ? { user: { id: owner }, session: { userId: owner, expiresAt: '2099-01-01T00:00:00.000Z' } } : undefined;
    },
  });
  const reports = owner => postgresLiveReports(database, owner);
  node = hostedNode({ identity, owner: 'host', multiRoom: true, now: Date.now, cookieHttp: auth,
    guestSessions: { assignment: async () => undefined, submit: async () => 'missing' },
    async ownerData(owner) { return { store: postgresQuizPrototype(database, owner), hostSessions: { add: async () => {}, setLastDate: async () => false, stop: async () => {}, ...reports(owner) } }; },
    bindRoom(owner) { return { quizzes: postgresQuizPrototype(database, owner), saveReport: reports(owner).save }; },
  });
  node.socketServer.engine.on('connection', client => {
    const item = { initial: client.transport.name, selected: client.transport.name };
    transports.push(item);
    client.on('upgrade', transport => { item.selected = transport.name; });
  });
  upstreamPort = await listenLoopback(node.http);
  const executablePath = process.env.QUIZ_BROWSER_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
  const websocketPages = new Set();
  const observeWebSocket = page => page.on('websocket', socket => {
    const url = new URL(socket.url());
    if (url.protocol === 'wss:' && url.host === new URL(origin).host && url.pathname === '/socket.io/')
      websocketPages.add(page);
  });
  const hostContext = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 720 }, reducedMotion: 'reduce' });
  const host = await hostContext.newPage(); host.setDefaultTimeout(12000);
  observeWebSocket(host);
  await host.goto(origin);
  const email = host.getByLabel('Email'), password = host.getByLabel('Password');
  await email.waitFor();
  assert.equal(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const boxes = await Promise.all([email.locator('..').boundingBox(), password.locator('..').boundingBox(), host.getByRole('button', { name: 'Sign in', exact: true }).boundingBox()]);
  assert.ok(boxes.every(Boolean) && boxes[0].y + boxes[0].height <= boxes[1].y && boxes[1].y + boxes[1].height <= boxes[2].y);
  mark('mobile sign-in layout', '375px');
  await email.fill('host@example.invalid'); await password.fill('synthetic');
  await host.getByRole('button', { name: 'Sign in', exact: true }).click();
  await host.getByRole('button', { name: 'Create quiz' }).waitFor(); mark('synthetic sign-in');
  const quiz = draft({ id: 'positive-rehearsal', title: 'Synthetic Quiz', questions: [question({ seconds: 60 })] });
  const api = async (action, body) => host.evaluate(async ({ action, body }) => { const r = await fetch('/api/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; }, { action, body });
  assert.equal((await api('save', { quiz })).status, 200);
  const read = await api('quiz', { id: quiz.id }); assert.equal(read.status, 200); assert.equal(read.body.quiz.title, quiz.title); mark('SQL quiz create/read');
  await host.reload(); await host.locator('.pack').filter({ hasText: quiz.title }).click();
  await host.getByRole('button', { name: 'Start game', exact: true }).click();
  const pin = (await host.locator('.live-ticket strong').innerText()).replace(/\D/g, ''); assert.match(pin, /^\d{6}$/); mark('host issued PIN');
  const guestContext = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 720 }, reducedMotion: 'reduce' });
  const guest = await guestContext.newPage(); guest.setDefaultTimeout(12000);
  observeWebSocket(guest);
  await guest.goto(`${origin}/?pin=${pin}`); assert.equal(await guest.getByLabel('Game PIN').inputValue(), pin);
  await guest.getByLabel('Nickname').fill('Synthetic guest'); await guest.getByRole('button', { name: 'Join game', exact: true }).click();
  await guest.getByText("You're in! Waiting for the host to start.").waitFor(); await host.getByText('1 joined').waitFor(); mark('one browser guest joined via direct PIN link');
  await host.getByRole('button', { name: 'Start quiz', exact: true }).click();
  await guest.getByText('Which one?').waitFor(); await guest.locator('button.vote-tile').first().click(); await guest.locator('.receipt').waitFor();
  await host.getByText('1 / 1 answered').waitFor(); mark('answer submitted');
  await host.getByRole('button', { name: 'Reveal answers', exact: true }).click();
  await guest.locator('.live-summary', { hasText: /Correct.*\+/ }).waitFor(); mark('scored answer revealed');
  await host.getByRole('button', { name: 'Show podium', exact: true }).click();
  await host.waitForFunction(() => !!document.querySelector('[data-phase="finished"]'));
  await host.getByRole('heading', { name: 'Final scores', exact: true }).waitFor(); mark('final scores');
  const shelf = await reports('host').library(); assert.equal(shelf.reports.length, 1);
  const report = await api('report', { id: shelf.reports[0].id }); assert.equal(report.status, 200);
  assert.equal(report.body.rounds[0].participants, 1); assert.ok(report.body.rounds[0].results[0].points > 0); mark('SQL report read with positive score');
  assert.deepEqual(websocketPages, new Set([host, guest]));
  assert.ok(transports.length >= 2 && transports.every(t => t.selected === 'websocket'));
  mark('host and guest used WSS', JSON.stringify(transports));
  await host.goto(origin); await host.getByRole('button', { name: 'Sign out', exact: true }).click();
  await host.getByRole('button', { name: 'Sign in', exact: true }).waitFor(); mark('sign-out');
  console.log('COMPLETE one host Chromium, one guest Chromium; local HTTPS/WSS and local PGlite; no provider calls');
} catch (error) {
  errors.push(error);
} finally {
  const cleanup = [
    () => browser?.close(),
    () => {
      for (const socket of proxySockets) socket.destroy();
      if (proxy?.listening)
        return new Promise((resolve, reject) => proxy.close(error => error ? reject(error) : resolve()));
    },
    () => node?.socketServer.close(),
    () => pool?.end(),
    () => sql?.stop(),
    () => db?.close(),
    () => dir && rm(dir, { recursive: true, force: true }),
  ];
  for (const close of cleanup) {
    try {
      await close();
    } catch (error) {
      errors.push(error);
    }
  }
}
if (errors.length === 1) throw errors[0];
if (errors.length) throw new AggregateError(errors, 'Hosted browser rehearsal or cleanup failed');
