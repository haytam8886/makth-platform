import {readFileSync,existsSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {spawnSync} from 'node:child_process';
const env=parseEnv(readFileSync('.env.staging.local','utf8'));
const normalize=value=>{const u=new URL(value);return u.hostname.replace('-pooler.','.')+u.pathname;};
if(!env.DATABASE_URL_APP||!env.MAKTH_DATABASE_URL_UNPOOLED||normalize(env.DATABASE_URL_APP)!==normalize(env.MAKTH_DATABASE_URL_UNPOOLED))throw Error('Select the matching isolated staging database and migration owner');
if(existsSync('.env.production.local')){
 const production=parseEnv(readFileSync('.env.production.local','utf8'));
 if(production.DATABASE_URL_APP&&normalize(production.DATABASE_URL_APP)===normalize(env.DATABASE_URL_APP))throw Error('Tests must never target production');
}
const result=spawnSync(process.execPath,['--import','tsx','--test','tests/billing.test.ts','tests/core.staging.test.ts'],{stdio:'inherit',env:{...process.env,...env,VERCEL_ENV:'',MAKTH_TEST_DATABASE_URL:env.DATABASE_URL_APP,MAKTH_RUN_STAGING_TESTS:'1'}});
process.exitCode=result.status??1;
