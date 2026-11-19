const { readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");

// v5.1.0 drops error events and omits Android's modal back handler. Both
// leave the checkout promise/UI stuck. Patch JS only, before Metro bundles it.
function patchPaystack(root) {
  const edits = [
    ["utils.js", "case 'error': {", "case 'error': {\n                params?.onError?.(data.error);"],
    ["PaystackProvider.js", '<react_native_1.Modal visible={visible} transparent animationType="slide">',
      '<react_native_1.Modal visible={visible} transparent animationType="slide" onRequestClose={() => { params?.onCancel(); onGlobalCancel?.(); close(); }}>'],
    ["PaystackProvider.js", '<react_native_webview_1.WebView originWhitelist=',
      '<react_native_webview_1.WebView onError={() => { params?.onError?.({ message: "Payment window unavailable" }); close(); }} originWhitelist='],
  ];
  for (const [name, from, to] of edits) {
    const file = path.join(root, "production/lib", name);
    const source = readFileSync(file, "utf8");
    if (source.includes(to)) continue;
    if (!source.includes(from)) throw new Error(`Paystack compatibility patch needs review: ${name}`);
    writeFileSync(file, source.replace(from, to));
  }
}
module.exports = { patchPaystack };
