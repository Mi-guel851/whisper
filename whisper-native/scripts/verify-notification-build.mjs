#!/usr/bin/env node
/** EAS Android APK builds must prove that the renderer and sounds shipped. */
import {existsSync,readdirSync} from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
if(process.env.EAS_BUILD_PLATFORM!=='android'||process.env.EAS_BUILD_PROFILE==='development')process.exit(0);
const output=path.join(root,'android/app/build/outputs/apk');
function apks(directory){return existsSync(directory)?readdirSync(directory,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?apks(path.join(directory,entry.name)):entry.name.endsWith('.apk')?[path.join(directory,entry.name)]:[]):[];}
const files=apks(output);
if(!files.length){
 if(existsSync(path.join(root,'android/app/build/outputs/bundle'))){console.log('AAB output: verify the generated installable APK with npm run verify:apk.');process.exit(0);}
 throw new Error('Android APK output missing; native notification artifact could not be verified.');
}
for(const file of files){const result=spawnSync(process.execPath,[path.join(root,'scripts/verify-apk.mjs'),file,'--no-google-signin'],{stdio:'inherit'});if(result.status!==0)process.exit(result.status||1);}
