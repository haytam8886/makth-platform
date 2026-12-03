// Prepare a non-secret GitHub tree upload from this checkout's changes only.
import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','ignore']});
const names=new Set([...git('diff','--name-only','-z','HEAD').split('\0'),...git('ls-files','--others','--exclude-standard','-z').split('\0')].filter(Boolean));
const secrets=[];
for(const file of ['.env.production.local','.env.staging.local','.env.development.local'])if(existsSync(file))for(const [key,value] of Object.entries(parseEnv(readFileSync(file,'utf8'))))if(value.length>=24&&!['APP_URL','BETTER_AUTH_URL'].includes(key))secrets.push(value);
const entries=[];
for(const name of [...names].sort()){
 if(name.startsWith('.env')&&name!=='.env.example'||/^(artifacts|\.vercel|\.next|node_modules)\//.test(name))throw Error('Refusing private/generated file: '+name);
 if(!existsSync(name)){entries.push({path:name,mode:'100644',type:'blob',sha:null});continue;}
 const bytes=readFileSync(name),content=bytes.toString('utf8');
 if(secrets.some(secret=>content.includes(secret)))throw Error('Secret detected in '+name);
 if(/postgres(?:ql)?:\/\/[^\s/`"']+:[^\s@`"']+@(?!127\.0\.0\.1|localhost|\$\{)/.test(content))throw Error('Remote credential URL detected in '+name);
 entries.push({path:name,mode:'100644',type:'blob',encoding:bytes.includes(0)?'base64':'utf-8',content:bytes.includes(0)?bytes.toString('base64'):content});
}
mkdirSync('artifacts',{recursive:true});writeFileSync('artifacts/source-manifest.json',JSON.stringify(entries));
console.log(JSON.stringify({files:entries.length,bytes:entries.reduce((n,e)=>n+(e.content?.length||0),0),secretCheck:'passed'}));
