/** Ephemeral, localhost-only browser QA. No remote database URL is accepted. */
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { readFile, readdir, mkdir, writeFile, unlink, access } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import path from 'node:path';

async function main() {
  if (process.argv.length > 2) throw new Error('This harness accepts no URL or command-line arguments.');
  const root=process.cwd();
  if (!(await readFile(path.join(root,'package.json'),'utf8')).includes('makth-platform')) throw new Error('Run from the Makth repository.');
  const origin='http://localhost:3118';
  const artifactDir=path.join(root,'artifacts');
  const stopFile=path.join(artifactDir,'acceptance.stop');
  const fixtureFile=path.join(artifactDir,'acceptance-fixture.json');
  await mkdir(artifactDir,{recursive:true});
  await unlink(stopFile).catch(()=>{});
  const db=await PGlite.create(); // Deliberately in memory; no disk/Neon target exists.
  const socket=new PGLiteSocketServer({db,host:'127.0.0.1',port:0,maxConnections:15});
  const realFetch=globalThis.fetch;
  let child:ChildProcess|undefined;
  let pool:import('pg').Pool|undefined;
  let stopped=false;
  const log=createWriteStream(path.join(artifactDir,'acceptance-next.log'),{flags:'w'});
  async function stop() {
    if(stopped)return; stopped=true;
    globalThis.fetch=realFetch;
    if(child?.pid) {
      if(process.platform==='win32') await new Promise<void>(resolve=>execFile('taskkill',['/PID',String(child!.pid),'/T','/F'],{windowsHide:true},()=>resolve()));
      else child.kill('SIGTERM');
    }
    if(pool) await pool.end().catch(()=>{});
    await socket.stop().catch(()=>{});
    await db.close().catch(()=>{});
    log.end();
    await writeFile(fixtureFile,JSON.stringify({localOnly:true,ephemeral:true,stopped:true,origin},null,2));
    console.log('[acceptance] Ephemeral server/database stopped.');
    process.exitCode=0;
  }
  process.once('SIGINT',()=>void stop());
  process.once('SIGTERM',()=>void stop());
  try {
    const migrations=['db/schema.sql',...(await readdir(path.join(root,'db','migrations'))).filter(x=>/^\d{3}_[a-z0-9_]+\.sql$/.test(x)).sort().map(x=>'db/migrations/'+x)];
    for(const file of migrations) await db.exec(await readFile(path.join(root,file),'utf8'));
    await socket.start();
    const localDatabase=`postgresql://postgres@${socket.getServerConn()}/postgres`;
    const target=new URL(localDatabase);
    if(!['127.0.0.1','localhost','[::1]'].includes(target.hostname)) throw new Error('Refusing non-local database.');
    const secret=randomBytes(40).toString('base64url');
    Object.assign(process.env,{
      NODE_ENV:'development',VERCEL_ENV:'',DATABASE_URL_APP:localDatabase,DATABASE_URL:localDatabase,PREVIEW_DATABASE_URL:localDatabase,POSTGRES_URL:localDatabase,
      BETTER_AUTH_URL:origin,APP_URL:origin,NEXT_PUBLIC_APP_URL:origin,BETTER_AUTH_SECRET:secret,AUTH_SECRET:randomBytes(40).toString('base64url'),
      PIN_PEPPER:randomBytes(40).toString('base64url'),GUEST_TRACKING_SECRET:randomBytes(40).toString('base64url'),
      RESEND_API_KEY:'re_ephemeral_local_qa_invalid_key',RESEND_FROM:'Makth QA <qa@makth.example>',
      STREAM_API_KEY:'',STREAM_API_SECRET:'',STREAM_WEBHOOK_SECRET:'',STREAM_BRANCH_ID:'',
      CRON_SECRET:randomBytes(40).toString('base64url'),MAKTH_DIST_DIR:'.next-acceptance',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY:'',TURNSTILE_SECRET_KEY:'',BLOB_READ_WRITE_TOKEN:'',
    });
    // This parent-only transport is used solely to verify the real auth signup flow.
    // The Next.js child has no mocked provider endpoints or authentication bypass.
    const mail:{text:string}[]=[];
    globalThis.fetch=async(input,init)=>{
      if(String(input).startsWith('https://api.resend.com/')) {
        mail.push(JSON.parse(String(init?.body))); return Response.json({id:'ephemeral-qa-email'});
      }
      throw new Error('External request blocked in fixture setup.');
    };
    const authRoute=await import('../app/api/auth/[...all]/route');
    const context=await import('../src/saas/context');
    const {createCompany}=await import('../src/saas/company');
    const database=await import('../src/saas/db');
    const {createStaff}=await import('../src/saas/staff');
    const properties=await import('../app/api/company/properties/route');
    pool=database.getPool();
    const email='owner@acceptance.makth.example';
    const password='QA-aA1!'+randomBytes(18).toString('base64url');
    const cookies=new Map<string,string>();
    const headers=()=>({origin,'content-type':'application/json',cookie:[...cookies].map(([k,v])=>`${k}=${v}`).join('; ')});
    const updateCookies=(r:Response)=>{for(const cookie of r.headers.getSetCookie()){const s=cookie.split(';')[0],i=s.indexOf('=');cookies.set(s.slice(0,i),s.slice(i+1));}};
    const auth=async(endpoint:string,body:object)=>{
      const r=await authRoute.POST(new Request(origin+'/api/auth'+endpoint,{method:'POST',headers:headers(),body:JSON.stringify(body)}));
      updateCookies(r); if(!r.ok)throw new Error('QA auth setup failed: '+endpoint+' '+await r.text());return r;
    };
    await auth('/sign-up/email',{name:'مالك مكث — اختبار محلي',email,password});
    const verification=mail.at(-1)?.text.match(/http:\/\/localhost:3118\/api\/auth\/verify-email[^\s]+/)?.[0];
    if(!verification)throw new Error('Fixture verification email missing.');
    const verified=await authRoute.GET(new Request(verification));
    if(verified.status>=400)throw new Error('Fixture email verification failed.');
    await auth('/sign-in/email',{email,password});
    const request=()=>new Request(origin+'/api/company',{headers:headers()});
    const first=(await context.getActor(request()))!;
    const company=await createCompany(first,{name:'شركة مكث للاختبار المحلي فقط',slug:'qa-local'});
    const plan='QA_LOCAL_ONLY_NEVER_PAYMENT';
    await database.query("UPDATE mk_companies SET status='approved' WHERE id=$1",[company.id]);
    await database.query("INSERT INTO mk_plans(id,plan_key,version,name,months,price_halalas,limits,vat_exempt,provisioning_state) VALUES($1,'qa-local-only',1,'تجربة QA محلية — لا دفع',3,1000,$2,true,'draft')",[plan,{hotels:5,rooms:50,users:20}]);
    await database.query("INSERT INTO mk_billing_orders(id,company_id,plan_id,state,trial_days,consent_version,consented_by,consented_at,valid_until) VALUES('QA_LOCAL_ORDER',$1,$2,'completed',14,'QA_FIXTURE_NOT_GATEWAY',$3,now(),now()+interval '1 day')",[company.id,plan,first.userId]);
    await database.query("INSERT INTO mk_subscriptions(id,company_id,plan_id,order_id,provider_subscription_id,provider_customer_id,provider_status,trial_start,trial_end) VALUES('QA_LOCAL_SUBSCRIPTION',$1,$2,'QA_LOCAL_ORDER','QA_LOCAL_NOT_PROVIDER','QA_LOCAL_NOT_CUSTOMER','TRIALING',now(),now()+interval '14 days')",[company.id,plan]);
    const owner=(await context.getActor(request()))!;
    const property=async(body:object)=>{
      const r=await properties.POST(new Request(origin+'/api/company/properties',{method:'POST',headers:headers(),body:JSON.stringify(body)}));
      if(!r.ok)throw new Error('Fixture property setup failed: '+await r.text());return(await r.json()).property;
    };
    const hotel=await property({kind:'hotel',name:'فندق الاختبار المحلي'});
    const room=await property({kind:'room',name:'101',hotelId:hotel.id});
    const category=await property({kind:'category',name:'كهرباء وتكييف'});
    const reporter=await createStaff(owner,{name:'مبلّغ الاختبار',role:'reporter',hotelIds:[hotel.id],allHotels:false,active:true});
    const technician=await createStaff(owner,{name:'فني الاختبار',role:'tech',hotelIds:[hotel.id],allHotels:false,active:true});
    const cleaning=await createStaff(owner,{name:'خدمات النظافة',role:'service',department:'cleaning',hotelIds:[hotel.id],allHotels:false,active:true});
    globalThis.fetch=realFetch;
    await writeFile(fixtureFile,JSON.stringify({localOnly:true,ephemeral:true,origin,owner:{email,password},companyId:company.id,
      companyUrl:origin+'/company/qa-local',ownerUrl:origin+'/account',workspaceUrl:origin+'/workspace',guestUrl:origin+'/r/'+room.public_token,
      hotel,room,category,staff:{reporter:{id:reporter.staff.id,pin:reporter.pin},technician:{id:technician.staff.id,pin:technician.pin},cleaning:{id:cleaning.staff.id,pin:cleaning.pin}},
      warning:'In-memory QA entitlement only; no real payment or email account. Never use as production data.',stopFile},null,2));
    child=spawn(process.execPath,[path.join(root,'node_modules','next','dist','bin','next'),'dev','-H','127.0.0.1','-p','3118'],{
      cwd:root,env:{...process.env},stdio:['ignore','pipe','pipe'],windowsHide:true,
    });
    child.stdout?.pipe(log); child.stderr?.pipe(log);
    child.once('exit',(code)=>{if(!stopped){console.error('[acceptance] Next exited',code);void stop();}});
    let ready=false;
    for(let i=0;i<90;i++) {
      if(stopped)break;
      try {const r=await realFetch(origin+'/account',{signal:AbortSignal.timeout(2500)});if(r.ok){ready=true;break;}}catch{}
      await new Promise(r=>setTimeout(r,1000));
    }
    if(!ready)throw new Error('Next dev did not become ready; see artifacts/acceptance-next.log.');
    console.log('[acceptance] READY '+origin+' — credentials/URLs in artifacts/acceptance-fixture.json (ignored).');
    const watcher=setInterval(async()=>{try{await access(stopFile);clearInterval(watcher);await stop();}catch{}},1000);
    watcher.unref();
  } catch(error) {await stop();throw error;}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
