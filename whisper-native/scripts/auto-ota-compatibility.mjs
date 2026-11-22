#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const nativeFile = path => /^whisper-native\/(?:plugins|patches|modules|android|ios)\//.test(path)
  || /^whisper-native\/(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|app\.json|app\.config\.[cm]?[jt]s|eas\.json|google-services\.json|GoogleService-Info\.plist|\.npmrc)$/.test(path)
  || /^whisper-native\/scripts\/(?:apply-native-patches\.mjs|patch-paystack\.cjs|google-oauth-config\.cjs)$/.test(path)
  || /^whisper-native\/assets\/sounds\//.test(path);

export function selectBuild(builds, runtime, profiles) {
  if (!Array.isArray(builds)) throw new Error('EAS did not return a build list.');
  const candidates = builds.filter(build => {
    const channel = typeof build.channel === 'string' ? build.channel : build.channel?.name;
    return build.status === 'FINISHED' && build.platform === 'ANDROID'
      && (build.runtimeVersion ?? build.appVersion) === runtime
      && (channel === 'production' || (!channel && profiles[build.buildProfile]?.channel === 'production'));
  }).sort((a, b) => Date.parse(b.completedAt || b.createdAt) - Date.parse(a.completedAt || a.createdAt));
  const build = candidates[0];
  if (!build) throw new Error(`No successful production Android APK for runtime ${runtime}. Build it before publishing OTA.`);
  if (!/^[a-f0-9]{40}$/.test(build.gitCommitHash ?? '')) throw new Error('The production APK has no source commit. Rebuild from committed source before automatic OTA.');
  return build;
}

export function nativeDifferences(before, after, extraAssets = []) {
  const assets = new Set(extraAssets);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(path => (nativeFile(path) || assets.has(path)) && before[path] !== after[path]).sort();
}

function trackedFiles(ref, root) {
  const data = execFileSync('git', ['ls-tree', '-r', '-z', ref], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return Object.fromEntries(data.split('\0').filter(Boolean).map(line => {
    const tab = line.indexOf('\t');
    return [line.slice(tab + 1), line.slice(0, tab).split(' ')[2]];
  }));
}
function configAssets(config) {
  const assets = [];
  const visit = value => {
    if (typeof value === 'string' && value.startsWith('./') && /\.(?:png|jpe?g|webp|svg|json|plist|wav|mp3)$/i.test(value)) assets.push(`whisper-native/${value.slice(2)}`);
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(config); return assets;
}

export function audit(buildsFile, { root = ROOT } = {}) {
  const app = JSON.parse(readFileSync(resolve(root, 'whisper-native/app.json'), 'utf8'));
  const eas = JSON.parse(readFileSync(resolve(root, 'whisper-native/eas.json'), 'utf8'));
  if (app.expo.runtimeVersion?.policy !== 'appVersion') throw new Error('Automatic OTA guard must be updated for this runtime policy.');
  const runtime = app.expo.version;
  const build = selectBuild(JSON.parse(readFileSync(buildsFile, 'utf8')), runtime, eas.build);
  try { execFileSync('git', ['cat-file', '-e', `${build.gitCommitHash}^{commit}`], { cwd: root, stdio: 'pipe' }); }
  catch {
    try { execFileSync('git', ['fetch', '--no-tags', 'origin', build.gitCommitHash], { cwd: root, stdio: 'pipe' }); }
    catch { throw new Error('The APK source commit is unavailable in GitHub. Push that commit or rebuild from main.'); }
  }
  const beforeApp = JSON.parse(execFileSync('git', ['show', `${build.gitCommitHash}:whisper-native/app.json`], { cwd: root, encoding: 'utf8' }));
  const differences = nativeDifferences(trackedFiles(build.gitCommitHash, root), trackedFiles('HEAD', root), [...configAssets(app), ...configAssets(beforeApp)]);
  if (differences.length) throw new Error(`Native build inputs changed since the production APK:\n${differences.map(path => `  ${path}`).join('\n')}\nBuild a new APK with a new runtime/app version before automatic OTA.`);
  console.log(`OTA compatible with production APK ${build.id}, runtime ${runtime}, source ${build.gitCommitHash.slice(0, 7)}.`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { if (!process.argv[2]) throw new Error('Pass the EAS build-list JSON file.'); audit(process.argv[2]); }
  catch (error) { console.error(`Automatic OTA paused: ${error.message}`); process.exitCode = 1; }
}
