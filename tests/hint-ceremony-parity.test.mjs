import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFile(path.join(root, file), "utf8");

const specBlock = (source) => {
  const start = source.indexOf("/* CEREMONY_SPEC_START */");
  const end = source.indexOf("/* CEREMONY_SPEC_END */");
  assert.notEqual(start, -1, "spec start marker present");
  assert.notEqual(end, -1, "spec end marker present");
  return source.slice(start, end);
};

test("one 30s behavioural spec, byte-identical on both platforms", async () => {
  const web = await read("lib/hintCeremony.ts");
  const native = await read("whisper-native/lib/hintCeremony.ts");
  assert.equal(specBlock(native), specBlock(web), "phase table, copy and timing must not drift");
  assert.match(web, /CEREMONY_TOTAL_MS = 30000/);
  assert.match(web, /CEREMONY_REVEAL_AT_MS = 26000/);
  assert.match(web, /"Establishing secure connection\.\.\."/);
  assert.match(web, /"Decrypting anonymous signal\.\.\."/);
  assert.match(web, /"Tracing location clues\.\.\."/);
  assert.match(web, /"Cross-checking available clues\.\.\."/);
  assert.match(web, /"Hint successfully unlocked!"/);
});

test("both ceremonies gate the reveal on backend success AND the clock", async () => {
  const web = await read("components/hint/HintUnlockCeremony.tsx");
  const native = await read("whisper-native/components/hint/HintUnlockCeremony.tsx");
  for (const [name, src] of [["web", web], ["native", native]]) {
    assert.match(src, /backend === "success"/, `${name}: success gate`);
    assert.match(src, /CEREMONY_REVEAL_AT_MS/, `${name}: clock gate`);
    assert.match(src, /CEREMONY_HOLD_AT_MS|holdingRef/, `${name}: hold while backend in flight`);
    assert.match(src, /backend === "error"/, `${name}: failure panel`);
    assert.match(src, /onRetry/, `${name}: retry`);
    assert.match(src, /reduced/, `${name}: reduced-motion path`);
    // no fabricated tracking claims in the cinematic copy
    assert.doesNotMatch(src, /GPS|precise location|real-time track/i, `${name}: no false tracing claims`);
  }
  // the ceremony wears each platform's GLOBAL theme, not a hardcoded night
  assert.match(web, /var\(--theme-bg\)/, "web ceremony reads the global theme canvas");
  assert.match(web, /var\(--theme-text\)/, "web ceremony reads the global theme ink");
  assert.doesNotMatch(web, /#0b0716|#05030c|#17103a/, "web ceremony keeps no hardcoded dark slab");
  assert.match(native, /backgroundColor: COLORS\.background/, "native ceremony reads the palette canvas");
  assert.match(native, /GLASS\.tint === "dark"/, "native ceremony branches on the live theme");
  assert.match(native, /COLORS\.textSoft/, "native ceremony reads the palette ink");
  // confetti is screen-wide on both
  assert.match(web, /hc-confetti/);
  assert.match(web, /makePieces\(90\)/);
  assert.match(native, /ConfettiPiece/);
  assert.match(native, /PIECES = 60/);
  // native: coordinated values, haptics, background reconciliation, cleanup
  assert.match(native, /useSharedValue/);
  assert.match(native, /vibrate\("success"\)/);
  assert.match(native, /AppState\.addEventListener\("change"/);
  assert.match(native, /cancelAnimation/);
  // web: single rAF clock + cleanup
  assert.match(web, /requestAnimationFrame/);
  assert.match(web, /cancelAnimationFrame/);
});

test("web entry point: ceremony wraps the real rpc, no double charge", async () => {
  const src = await read("app/notifications/page.tsx");
  const openAt = src.indexOf('setCeremony({ runId: Date.now(), messageId, backend: "pending" });');
  const rpcAt = src.indexOf('await runUnlockRpc(messageId);');
  assert.notEqual(openAt, -1);
  assert.ok(openAt < rpcAt, "the show starts with the transaction, not after it");
  assert.match(src, /if \(unlockGuard\.current\) return;/, "rapid-tap guard");
  assert.match(src, /unlock_hint_with_coins/, "the authoritative RPC is still the payer");
  // already-unlocked path stays ceremony-free and charge-free
  const already = src.slice(src.indexOf("if (hintUnlocked(messageId)) {"), src.indexOf("if (unlockGuard.current) return;"));
  assert.match(already, /whisper_hints_for/, "re-read uses the free fetch");
  assert.doesNotMatch(already, /setCeremony/, "no ceremony on the already-unlocked path");
  // retired identify-claim stays retired
  assert.doesNotMatch(src, /cannot identify the sender/i);
});

test("native entry point: ceremony wraps the real rpc, no double charge", async () => {
  const src = await read("whisper-native/app/(tabs)/notifications.tsx");
  assert.match(src, /if \(unlockingHintId\) return;/, "rapid-tap guard");
  const paid = src.slice(src.indexOf("const runUnlockRpc = async"), src.indexOf("const unlockHintFor"));
  assert.match(paid, /await unlockHint\(messageId\)/, "lib/whispers.ts unlockHint (the fixed RPC) pays");
  assert.match(paid, /backend: "success"/, "success reported from the transaction result");
  assert.match(paid, /backend: "error"/, "failure reported from the transaction result");
  const handler = src.slice(src.indexOf("const unlockHintFor = async"), src.indexOf("/**\n   * The web row's Save chip"));
  assert.match(handler, /setCeremony\(\{ runId: Date\.now\(\), messageId, backend: "pending" \}\);[\s\S]*await runUnlockRpc\(messageId\);/);
  const alreadyBranch = handler.slice(0, handler.indexOf("setCeremony({ runId"));
  assert.match(alreadyBranch, /Already paid: free re-read, no ceremony, no second charge/);
  // the reveal card is the existing layout, reused
  assert.match(src, /<HintRevealRows hint=\{row\} \/>/);
  const card = await read("whisper-native/components/WhisperCard.tsx");
  assert.match(card, /export function HintRevealRows/);
  assert.match(card, /\{expanded && unlocked && hint \? <HintRevealRows hint=\{hint\} \/> : null\}/);
});
