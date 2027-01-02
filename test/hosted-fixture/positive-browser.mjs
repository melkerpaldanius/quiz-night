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
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { authAdapterCore } from '../../src/neonAuthCore.ts';
import { hostedNode } from '../../src/hostedNode.ts';
import { nodePostgresTransaction } from '../../src/nodePostgresTransaction.ts';
import { postgresQuizPrototype } from '../../src/postgresQuizPrototype.ts';
import { postgresLiveReports } from '../../src/postgresLiveReports.ts';
import { composeIdentity } from '../../src/identity.ts';
import { draft, question } from '../evening.ts';

const loopback = '127.0.0.1';
const enrollment = process.env.QUIZ_TEST_ENROLLMENT === '1';
const recovery = process.env.QUIZ_TEST_RECOVERY === '1';
const authUrl = 'https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/quiz_night/auth';

async function listenLoopback(server) {
  const listening = once(server, 'listening');
  server.listen(0, loopback);
  await listening;
  return server.address().port;
}

async function checkAuthLayout(page) {
  const card = page.locator('.auth-card');
  const box = await card.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= page.viewportSize().width);
  const fields = card.locator('input, button');
  let previous;
  for (const element of await fields.all()) {
    const current = await element.boundingBox();
    const label = await element.evaluate(control => control.closest('label')?.innerText.trim() || control.textContent.trim() || control.tagName).catch(() => 'detached control');
    assert.ok(current && current.height >= 44 && current.x >= box.x && current.x + current.width <= box.x + box.width,
      `${label} has no valid layout box at ${page.url()}`);
    if (previous) assert.ok(current.y >= previous.y + previous.height + 5);
    previous = current;
  }
  assert.equal(await card.locator('button:not(.secondary)').count(), 1);
  for (const input of await card.locator('input').all()) {
    const label = input.locator('..');
    assert.equal(await label.evaluate(element => getComputedStyle(element).display), 'grid');
    assert.ok((await label.innerText()).trim().length > 0);
    const labelBox = await label.boundingBox(), inputBox = await input.boundingBox();
    assert.ok(labelBox && inputBox && inputBox.y > labelBox.y && inputBox.width >= labelBox.width - 2);
  }
  const first = card.locator('input').first();
  if (await first.count()) { await first.focus(); assert.equal(await first.evaluate(element => document.activeElement === element), true); }
}

async function checkMobileAndDesktop(page) {
  await checkAuthLayout(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await checkAuthLayout(page);
  await page.setViewportSize({ width: 375, height: 720 });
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
  let registered = recovery;
  let verified = false;
  let passwordSet = false;
  const identity = composeIdentity({ profile: 'hosted', origins: [origin], now: Date.now, resolve: async () => undefined });
  const core = authAdapterCore({ origin, baseUrl: authUrl, cookieSecret: 'synthetic-only-012345678901234567890' }, {
    async proxy({ request, path }) {
      const login = path === 'sign-in/email' ? await request.json() : undefined;
      const owner = login ? login.email.split('@')[0] : 'host';
      if (login && enrollment && (!registered || !verified || login.email !== 'host@example.invalid' || login.password !== 'synthetic-password'))
        return new Response(null, { status: 401 });
      if (login && recovery && (!verified || !passwordSet || login.email !== 'host@example.invalid' || login.password !== 'synthetic-password'))
        return new Response(null, { status: 401 });
      if (path === 'sign-in/email') sessions.add(owner); else sessions.delete(owner);
      return new Response('{}', { headers: { 'Set-Cookie': `sid=${owner}; Secure; HttpOnly; Path=/` } });
    },
    async session({ cookie }) {
      const owner = cookie.startsWith('sid=') ? cookie.slice(4) : '';
      return sessions.has(owner) ? { user: { id: owner }, session: { userId: owner, expiresAt: '2099-01-01T00:00:00.000Z' } } : undefined;
    },
  });
  const auth = { ...core, ...(enrollment ? { enrollmentBaseUrl: authUrl } : {}), ...(recovery ? { recoveryBaseUrl: authUrl } : {}) };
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
  await hostContext.addInitScript(() => {
    window.copiedJoinLink = '';
    window.failClipboard = false;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      async writeText(value) {
        if (window.failClipboard) throw new Error('Clipboard unavailable');
        window.copiedJoinLink = value;
      },
    } });
  });
  if (recovery) await hostContext.addInitScript(() => {
    const now = Date.now.bind(Date);
    window.advanceFixtureClock = 0;
    Date.now = () => now() + window.advanceFixtureClock;
  });
  let resendCalls = 0;
  let resetCalls = 0;
  if (enrollment || recovery) await hostContext.route('https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/**', async route => {
    const request = route.request();
    const headers = { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': '*' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    assert.equal(request.headers().cookie, undefined);
    const path = new URL(request.url()).pathname;
    const body = request.postDataJSON();
    if (recovery && body.email === 'unknown@example.invalid')
      return route.fulfill({ status: 400, headers, json: { code: 'USER_NOT_FOUND' } });
    assert.equal(body.email, 'host@example.invalid');
    if (path.endsWith('/sign-up/email')) {
      assert.equal(body.name, 'Quiz host');
      assert.equal(body.password, 'synthetic-password');
      registered = true;
      return route.fulfill({ status: 200, headers, json: { token: null, user: { id: 'host', email: body.email, emailVerified: false } } });
    }
    if (path.endsWith('/email-otp/send-verification-otp')) {
      resendCalls++;
      assert.equal(body.type, 'email-verification');
      return route.fulfill({ status: 200, headers, json: { success: true } });
    }
    if (path.endsWith('/email-otp/verify-email')) {
      assert.equal(registered, true);
      if (recovery && body.otp !== '123456') return route.fulfill({ status: 400, headers, json: { code: 'INVALID_OTP' } });
      assert.equal(body.otp, '123456');
      verified = true;
      return route.fulfill({ status: 200, headers, json: { status: true, token: null, user: { id: 'host', email: body.email, emailVerified: true } } });
    }
    if (recovery && path.endsWith('/forget-password/email-otp')) {
      assert.equal(verified, true);
      resetCalls++;
      return route.fulfill({ status: 200, headers, json: { success: true } });
    }
    if (recovery && path.endsWith('/email-otp/reset-password')) {
      assert.equal(verified, true);
      if (body.otp !== '654321') return route.fulfill({ status: 400, headers, json: { code: 'OTP_EXPIRED' } });
      assert.equal(body.password, 'synthetic-password');
      passwordSet = true;
      return route.fulfill({ status: 200, headers, json: { success: true } });
    }
    throw Error('Unexpected provider route');
  });
  const host = await hostContext.newPage(); host.setDefaultTimeout(12000);
  let enrollmentAssets = 0;
  host.on('request', request => { if (new URL(request.url()).pathname === '/neon-enrollment.js') enrollmentAssets++; });
  observeWebSocket(host);
  await host.goto(origin);
  const email = host.getByLabel('Email'), password = host.getByLabel('Password');
  await email.waitFor();
  await checkMobileAndDesktop(host);
  assert.equal(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const boxes = await Promise.all([email.locator('..').boundingBox(), password.locator('..').boundingBox(), host.getByRole('button', { name: 'Sign in', exact: true }).boundingBox()]);
  assert.ok(boxes.every(Boolean) && boxes[0].y + boxes[0].height <= boxes[1].y && boxes[1].y + boxes[1].height <= boxes[2].y);
  mark('mobile sign-in layout', '375px');
  assert.equal(enrollmentAssets, 0);
  if (enrollment) {
    await host.getByRole('button', { name: 'Create account' }).click();
    await host.getByRole('heading', { name: 'Create host account' }).waitFor();
    await checkMobileAndDesktop(host);
    await host.getByLabel('Email').fill('host@example.invalid');
    await host.getByLabel('Password').fill('synthetic-password');
    await host.getByRole('button', { name: 'Create account', exact: true }).click();
    await host.getByLabel('Verification code').waitFor();
    assert.equal(enrollmentAssets, 1);
    await host.getByRole('button', { name: 'Back to sign in' }).click();
    await email.fill('host@example.invalid'); await password.fill('synthetic-password');
    await host.getByRole('button', { name: 'Sign in', exact: true }).click();
    await host.getByText('Could not sign in. Check your details and try again.').waitFor();
    assert.equal(sessions.size, 0);
    mark('unverified account cannot sign in');
    await host.getByRole('button', { name: 'Create account' }).click();
    await host.getByLabel('Email').fill('host@example.invalid');
    await host.getByRole('button', { name: 'Enter a code instead' }).click();
    await host.getByRole('button', { name: 'Request another code', exact: true }).click();
    await host.getByText('If the address can be verified, a code will be sent.').waitFor();
    assert.equal(resendCalls, 1);
    await host.getByLabel('Verification code').fill('123456');
    assert.equal(await host.getByRole('button', { name: /Request another code/ }).isDisabled(), true);
    await host.getByRole('button', { name: 'Verify email' }).click();
    await host.getByText('Email verified. Sign in to continue.').waitFor();
    assert.equal(resendCalls, 1);
    await host.getByRole('button', { name: 'Back to sign in' }).click();
    assert.equal(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    mark('synthetic enrollment and OTP verification');
  } else assert.equal(await host.getByRole('button', { name: 'Create account' }).count(), 0);
  if (recovery) {
    await email.fill('host@example.invalid'); await password.fill('synthetic-password');
    await host.getByRole('button', { name: 'Sign in', exact: true }).click();
    await host.getByText('Could not sign in. Check your details and try again.').waitFor();
    assert.equal(sessions.size, 0);
    await host.getByRole('button', { name: 'Set or reset password' }).click();
    await host.getByRole('heading', { name: 'Set or reset password' }).waitFor();
    await checkMobileAndDesktop(host);
    await host.getByLabel('Email').fill('unknown@example.invalid');
    await host.getByRole('button', { name: 'Send password reset code' }).click();
    await host.getByText('If the address can receive a reset code, one will be sent.').waitFor();
    await host.getByRole('button', { name: 'Back to sign in' }).click();
    await host.getByRole('button', { name: 'Set or reset password' }).click();
    await host.getByLabel('Email').fill('host@example.invalid');
    await host.getByRole('button', { name: 'Verify email first' }).click();
    await host.getByLabel('Verification code').waitFor();
    await checkMobileAndDesktop(host);
    await host.getByLabel('Verification code').fill('000000');
    await host.getByRole('button', { name: 'Verify email' }).click();
    await host.getByText('Could not use this code. It may be incorrect or expired; check it or request a new code.').waitFor();
    assert.equal(verified, false);
    await host.getByLabel('Verification code').fill('123456');
    await host.getByRole('button', { name: 'Verify email' }).click();
    await host.getByText('Email verified. Request a new password reset code.').waitFor();
    await host.getByRole('button', { name: 'Send password reset code', exact: true }).waitFor();
    await checkMobileAndDesktop(host);
    assert.equal(await host.getByLabel('New password').count(), 0);
    await host.getByRole('button', { name: 'Send password reset code' }).click();
    await host.getByText('If the address can receive a reset code, one will be sent.').waitFor();
    assert.equal(resetCalls, 1);
    await host.getByRole('button', { name: 'Back to sign in' }).click();
    await host.getByRole('button', { name: 'Set or reset password' }).click();
    await host.getByLabel('Email').fill('host@example.invalid');
    await host.getByRole('button', { name: 'Send password reset code' }).click();
    await host.getByLabel('Password reset code').waitFor();
    assert.equal(resetCalls, 2);
    assert.equal(resendCalls, 1);
    await checkMobileAndDesktop(host);
    await host.getByLabel('Password reset code').fill('000000'); await host.getByLabel('New password').fill('synthetic-password');
    await host.getByRole('button', { name: 'Set password' }).click();
    await host.getByText('Could not use this code. It may be incorrect or expired; check it or request a new code.').waitFor();
    assert.equal(passwordSet, false);
    assert.equal(await host.getByRole('button', { name: /Request another reset code/ }).isDisabled(), true);
    await host.evaluate(() => { window.advanceFixtureClock = 61_000; });
    await host.getByRole('button', { name: 'Request another reset code', exact: true }).click();
    await host.getByText('If the address can receive a reset code, one will be sent.').waitFor();
    assert.equal(resetCalls, 3);
    await host.getByLabel('Password reset code').fill('654321'); await host.getByLabel('New password').fill('synthetic-password');
    await host.getByRole('button', { name: 'Set password' }).click();
    await host.getByText('Password set. Sign in to continue.').waitFor();
    await checkMobileAndDesktop(host);
    await host.getByRole('button', { name: 'Back to sign in' }).click();
    mark('existing account verified and password set');
  } else assert.equal(await host.getByRole('button', { name: 'Set or reset password' }).count(), 0);
  await email.fill('host@example.invalid'); await password.fill(enrollment || recovery ? 'synthetic-password' : 'synthetic');
  await host.getByRole('button', { name: 'Sign in', exact: true }).click();
  await host.getByRole('button', { name: 'Create quiz' }).waitFor(); mark('synthetic sign-in');
  const quiz = draft({ id: 'positive-rehearsal', title: 'Synthetic Quiz', questions: [question({ seconds: 60 })] });
  const api = async (action, body) => host.evaluate(async ({ action, body }) => { const r = await fetch('/api/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; }, { action, body });
  assert.equal((await api('save', { quiz })).status, 200);
  const read = await api('quiz', { id: quiz.id }); assert.equal(read.status, 200); assert.equal(read.body.quiz.title, quiz.title); mark('SQL quiz create/read');
  await host.reload(); await host.locator('.pack').filter({ hasText: quiz.title }).click();
  await host.getByRole('button', { name: 'Start game', exact: true }).click();
  const pin = (await host.locator('.live-ticket strong').innerText()).replace(/\D/g, ''); assert.match(pin, /^\d{6}$/); mark('host issued PIN');
  const joinLink = `https://${new URL(origin).host}/?pin=${encodeURIComponent(pin)}`;
  const share = host.locator('.hosted-share');
  const qr = host.getByRole('img', { name: 'QR code for the hosted quiz join link' });
  await qr.waitFor();
  const decodedQr = await qr.evaluate(image => image.src);
  const png = PNG.sync.read(Buffer.from(decodedQr.slice('data:image/png;base64,'.length), 'base64'));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.equal(decoded?.data, joinLink); mark('host QR decodes to the canonical hosted PIN link');
  const link = host.getByRole('link', { name: joinLink, exact: true });
  assert.equal(await link.getAttribute('href'), joinLink);
  assert.equal(await share.locator('input').count(), 0);
  await host.getByRole('button', { name: 'Copy join link', exact: true }).click();
  assert.equal(await host.evaluate(() => window.copiedJoinLink), joinLink);
  await host.getByText('Join link copied.').waitFor();
  assert.equal(await share.locator('input').count(), 0);
  await host.evaluate(() => { window.failClipboard = true; });
  await host.getByRole('button', { name: 'Copy join link', exact: true }).click();
  await host.getByText('Copy unavailable. Select the join link below to copy it.').waitFor();
  const fallback = share.getByLabel('Join link');
  await fallback.waitFor();
  assert.equal(await fallback.evaluate(input => input === document.activeElement && input.selectionStart === 0 && input.selectionEnd === input.value.length), true);
  await host.evaluate(() => { window.failClipboard = false; });
  await host.getByRole('button', { name: 'Copy join link', exact: true }).click();
  await host.getByText('Join link copied.').waitFor();
  assert.equal(await share.locator('input').count(), 0);
  for (const width of [375, 1280]) {
    await host.setViewportSize({ width, height: 800 });
    const bounds = await share.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
    assert.ok(await qr.isVisible() && await link.isVisible());
  }
  await host.setViewportSize({ width: 375, height: 720 });
  mark('host share link and copy fallback fit mobile and desktop');
  const guestContext = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 720 }, reducedMotion: 'reduce' });
  const guest = await guestContext.newPage(); guest.setDefaultTimeout(12000);
  observeWebSocket(guest);
  await guest.goto(await link.getAttribute('href')); assert.equal(await guest.getByLabel('Game PIN').inputValue(), pin);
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
