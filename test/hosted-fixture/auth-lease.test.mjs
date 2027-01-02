import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import pg from 'pg';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const load = (path) => import(pathToFileURL(join(repo, path)).href);
const require = createRequire(join(repo, 'package.json'));
const { io } = require('socket.io-client');
const { authAdapterCore } = await load('src/neonAuthCore.ts');
const { launchHostedProcess } = await load('src/hostedProcess.ts');
const { nodePostgresTransaction } = await load('src/nodePostgresTransaction.ts');
const { postgresQuizPrototype } = await load('src/postgresQuizPrototype.ts');
const { postgresLiveReports } = await load('src/postgresLiveReports.ts');
const { composeIdentity } = await load('src/identity.ts');
const { draft, question } = await load('test/evening.ts');
const origin = 'https://fixture.invalid';

function waitState(socket, phase) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off('state', listener); reject(Error('State not received')); }, 5000);
    function listener(state) { if (state.phase === phase) { clearTimeout(timer); socket.off('state', listener); resolve(state); } }
    socket.on('state', listener);
  });
}

function makeRequests(base) {
  async function call(action, owner, body) {
    const response = await fetch(base() + '/api/' + action, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(owner ? { Cookie: 'sid=' + owner } : {}) }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  async function authCall(path, owner) {return fetch(base()+'/api/auth/'+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(path==='sign-out'?{Cookie:'sid='+owner}:{})},body:JSON.stringify(path === 'sign-in/email' ? {email: owner + '@example.invalid', password: 'synthetic'} : {})})}
  return { call, authCall };
}

async function verifyOwnerLibraries(call, authCall) {
  for (const owner of ['a','b']) {const response=await authCall('sign-in/email',owner);assert.equal(response.status,204);assert.ok(response.headers.getSetCookie().length)}
  for (const owner of ['a', 'b']) {
    const quiz = draft({ id: 'shared', title: owner.toUpperCase(), questions: [question()] });
    assert.equal((await call('save', owner, { quiz })).status, 200);
    assert.equal((await call('quiz', owner, { id: 'shared' })).body.quiz.title, owner.toUpperCase());
    assert.deepEqual((await call('library', owner, { summaries: true })).body.quizzes.map((q) => q.title), [owner.toUpperCase()]);
  }
  assert.equal((await call('quiz', undefined, { id: 'shared' })).status, 403);
}

function socketConnector(base, clients) {
  return async function connect(owner, auth = {}) {
    const socket = io(base(), { transports: ['websocket'], extraHeaders: { Origin: origin, ...(owner ? { Cookie: 'sid=' + owner } : {}) }, auth, reconnection: false });
    clients.push(socket);
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    return socket;
  }
}

function syntheticAuth() {
  const identity = composeIdentity({ profile:'hosted', origins:[origin], now:Date.now, resolve:async()=>undefined });
  const sessions = new Set();
  const auth = authAdapterCore({origin, baseUrl:'https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/quiz_night/auth',cookieSecret:'synthetic-only-012345678901234567890'}, {
    async proxy({request,path}) { const owner = path === 'sign-in/email' ? (await request.json()).email.split('@')[0] : request.headers.get('cookie')?.slice(4); if(path === 'sign-in/email') sessions.add(owner); else sessions.delete(owner); return new Response('{}',{headers:{'Set-Cookie':`sid=${owner}; Secure; HttpOnly`}}); },
    async session({cookie}) {const owner=cookie.startsWith('sid=')?cookie.slice(4):'';return sessions.has(owner)?{user:{id:owner},session:{userId:owner,expiresAt:'2099-01-01T00:00:00.000Z'}}:undefined;}
  });
  return { identity, auth };
}

async function playAndSignOut({ connect, call, authCall, database }) {
  const host=await connect('a',{intent:'host'}); const hostB=await connect('b',{intent:'host'}); const guests=[await connect(undefined)];let guest=guests[0];
  const send = (socket,event,body)=>socket.timeout(3000).emitWithAck(event,body);
  const {pin}=await send(host,'start',{id:'shared'});assert.match(pin,/^\d{6}$/);
  const tokens = [];
  for (let i = 0; i < guests.length; i++) {
    const joined = await send(guests[i], 'join', { pin, name: `Guest ${i}` });
    assert.ok(joined.token); tokens.push(joined.token);
  }
  guest.disconnect();
  guest = await connect(undefined);
  assert.equal((await send(guest, 'join', { pin, token: tokens[0] })).token, tokens[0]);
  guests[0] = guest;
  const questionState = waitState(guest, 'question');
  assert.equal((await send(host, 'next', { pin, phase: 'lobby', index: 0 })).error, undefined);
  const questionView = await questionState;
  assert.deepEqual(questionView.question.correct, []);
  for (const player of guests)
    assert.equal((await send(player, 'vote', { pin, index: 0, answer: [0] })).error, undefined);
  const results = waitState(guest, 'results');
  await send(host, 'next', { pin, phase: 'question', index: 0 });
  await results;
  assert.equal((await send(host, 'next', { pin, phase: 'results', index: 0 })).error, undefined);
  const fresh = postgresLiveReports(database, 'a');
  const shelf = await fresh.library();
  assert.equal(shelf.reports.length, 1);
  const reportId = shelf.reports[0].id;
  const response = await call('report', 'a', { id: reportId });
  assert.equal(response.status, 200);
  assert.equal(response.body.title, 'A');
  assert.equal(response.body.rounds[0].participants, 1);
  assert.equal(response.body.rounds[0].results.length, 1);
  assert.ok(response.body.rounds[0].results.every((item) => item.points > 0));
  assert.equal((await call('report', 'b', { id: reportId })).status, 404);
  assert.equal((await postgresLiveReports(database, 'b').library()).reports.length, 0);
  const roomB=await send(hostB,'start',{id:'shared'});assert.match(roomB.pin,/^\d{6}$/);
  const lost=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('A lease did not revoke')),32000);host.once('disconnect',()=>{clearTimeout(timer);resolve()})});
  assert.equal((await authCall('sign-out','a')).status,204);await lost;assert.equal(host.connected,false);assert.equal(hostB.connected,true);assert.equal((await send(hostB,'active',{})).pin,roomB.pin);assert.equal((await call('quiz','a',{id:'shared'})).status,403);assert.equal((await call('quiz','b',{id:'shared'})).body.quiz.title,'B');
  return { guest, reportId };
}

test('hosted lifecycle serves two owner libraries and scores one SQL-backed quiz', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'quiz-pglite-hosted-'));
  let db, server, pool, app;
  const clients = [];
  t.after(async () => {
    clients.forEach((client) => client.disconnect());
    if (app) await app.close(); else if (pool) await pool.end();
    if (server) await server.stop();
    if (db) await db.close();
    await rm(dir, { recursive: true, force: true });
  });
  db = await PGlite.create(join(dir, 'database'));
  await db.exec(await readFile(join(repo, 'migrations/0001_hosted_quiz_prototype.sql'), 'utf8'));
  server = new PGLiteSocketServer({ db, path: join(dir, '.s.PGSQL.5432'), maxConnections: 1 });
  await db.exec(await readFile(join(repo, 'migrations/0002_hosted_live_reports.sql'), 'utf8'));
  await server.start();
  pool = new pg.Pool({ host: dir, port: 5432, user: 'fixture', database: 'fixture', max: 1 });
  let database = nodePostgresTransaction(pool);
  const { identity, auth } = syntheticAuth();
  const hostSessions = (owner) => ({ add: async () => {}, setLastDate: async () => false, stop: async () => {}, ...postgresLiveReports(database, owner) });
  let closed = 0;
  const wiring = { identity, owner: 'a', multiRoom: true, now: () => 1,
    cookieHttp: auth,
    guestSessions: { assignment: async () => undefined, submit: async () => 'missing' },
    async ownerData(owner) { return { store: postgresQuizPrototype(database, owner), hostSessions: hostSessions(owner) }; },
    bindRoom(owner) { return { quizzes: postgresQuizPrototype(database, owner), saveReport: postgresLiveReports(database, owner).save }; },
    async closeDependencies() { closed++; await pool.end(); },
  };
  app = await launchHostedProcess(wiring, '0', '127.0.0.1');
  const address = app.http.address(); assert.ok(address && typeof address === 'object');
  let base = `http://127.0.0.1:${address.port}`;

  const { call, authCall } = makeRequests(() => base);
  await verifyOwnerLibraries(call, authCall);
  const connect = socketConnector(() => base, clients);
  const { guest, reportId } = await playAndSignOut({ connect, call, authCall, database });
  const disconnected = new Promise((resolve) => guest.once('disconnect', resolve));
  await Promise.all([app.close(), app.close()]);
  await disconnected;
  assert.equal(closed, 1);
  assert.equal(app.http.listening, false);
  await server.stop(); server = undefined;
  await db.close(); db = undefined;
  db = await PGlite.create(join(dir, 'database'));
  server = new PGLiteSocketServer({ db, path: join(dir, '.s.PGSQL.5433'), maxConnections: 1 });
  await server.start();
  pool = new pg.Pool({ host: dir, port: 5433, user: 'fixture', database: 'fixture', max: 1 });
  database = nodePostgresTransaction(pool);
  app = await launchHostedProcess(wiring, '0', '127.0.0.1');
  const reopened = app.http.address(); assert.ok(reopened && typeof reopened === 'object');
  base = `http://127.0.0.1:${reopened.port}`;

  assert.equal((await call('quiz','a',{id:'shared'})).status,403);
  assert.equal((await call('quiz','b',{id:'shared'})).body.quiz.title,'B');
  assert.equal((await authCall('sign-in/email','a')).status,204);
  assert.equal((await call('report','a',{id:reportId})).body.title,'A');
  await app.close(); assert.equal(closed,2);
});
