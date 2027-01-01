import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { composeIdentity } from '../src/identity.ts';
import { OwnerScopedStore, asyncQuizStorage } from '../src/store.ts';
import { scopedSessions } from '../src/submissions.ts';
import { ownerScopedReports } from '../src/liveReportStorage.ts';
export async function createHostedWiring() {
  const owner='synthetic',dir=mkdtempSync(join(tmpdir(),'entry-fixture-')),db=new DatabaseSync(':memory:'),store=new OwnerScopedStore(dir,owner),sessions=scopedSessions(db,store);
  const identity=composeIdentity({profile:'hosted',origins:['https://fixture.invalid'],now:()=>1,async resolve(s){return s==='synthetic'?{principal:{role:'host',account:owner},expiresAt:10,revoked:false}:undefined}});
  return {owner,identity,now:()=>1,guestSessions:sessions.guest,async ownerData(){return {store:asyncQuizStorage(store),hostSessions:sessions.host(owner)}},bindRoom(){return {quizzes:asyncQuizStorage(store),saveReport:ownerScopedReports(db,store,owner).save}},async closeDependencies(){store.close();db.close();rmSync(dir,{recursive:true,force:true})}};
}
