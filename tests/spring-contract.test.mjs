import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import path from 'node:path';
import {loadStripped} from '../whisper-native/tests/helpers/load-stripped.mjs';
const root=new URL('../',import.meta.url).pathname;
function files(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):/\.[jt]sx?$/.test(e.name)?[path.join(dir,e.name)]:[])}
test('web and native physical presets cannot drift',()=>{
 const web=loadStripped(new URL('../lib/springs.ts',import.meta.url),{},['SPRING_VARIANTS']).SPRING_VARIANTS;
 const native=loadStripped(new URL('../whisper-native/lib/springs.ts',import.meta.url),{'react-native-reanimated':{ReduceMotion:{System:'system'}}},['SPRINGS']).SPRINGS;
 for(const name of ['snappy','sheet','gentle','morph'])for(const key of ['damping','stiffness','mass'])assert.equal(web[name][key],native[name][key],`${name}.${key}`);
});
test('native interaction imports go through the shared press host',()=>{
 for(const dir of ['whisper-native/app','whisper-native/components','whisper-native/screens','whisper-native/lib'])for(const p of files(path.join(root,dir))){
  if(p.endsWith('/components/SpringPressable.tsx'))continue;
  const source=readFileSync(p,'utf8');
  for(const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]react-native['"]/g))assert.doesNotMatch(match[1],/\b(?:Pressable|TouchableOpacity|TouchableHighlight)\b/,p);
 }
});
test('components never hardcode physical spring constants',()=>{
 for(const dir of ['app','components','whisper-native/app','whisper-native/components','whisper-native/screens'])for(const p of files(path.join(root,dir)))assert.doesNotMatch(readFileSync(p,'utf8'),/\b(?:damping|stiffness)\s*:\s*\d/,p);
});
test('new modal lifetimes use completion callbacks instead of animation timers',()=>{
 for(const p of ['whisper-native/components/SpringModal.tsx','whisper-native/components/MorphSheet.tsx','whisper-native/components/Sheet.tsx','whisper-native/lib/popupAnim.ts'])assert.doesNotMatch(readFileSync(path.join(root,p),'utf8'),/\bsetTimeout\s*\(/,p);
});

test('direct interactions visually settle within 180ms with immediate travel instead of a second-long tail',()=>{
 const {SPRING_VARIANTS:presets}=loadStripped(new URL('../lib/springs.ts',import.meta.url),{},['SPRING_VARIANTS']);
 for(const name of ['snappy','sheet','morph']){
  const {damping:c,stiffness:k,mass:m}=presets[name], omega=Math.sqrt(k/m), z=c/(2*Math.sqrt(k*m)), wd=omega*Math.sqrt(1-z*z);
  const residual=t=>Math.exp(-z*omega*t)*(Math.cos(wd*t)+z*omega/wd*Math.sin(wd*t));
  assert.ok(Math.abs(residual(.10))<.03,name+' has reached the control');
  assert.ok(Math.abs(residual(.18))<.005,name+' has visually settled');
 }
});
