const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const load = require('../whisper-native/tests/helpers/load-tsx.cjs');
const root = path.join(__dirname, '..');
const file = p => path.join(root, p);
const read = p => fs.readFileSync(file(p), 'utf8');
const recipient = { id: '11111111-1111-4111-8111-111111111111', username: 'real.name', avatar_url: 'https://res.cloudinary.com/demo/image/upload/avatars/private-id/photo.jpg' };
const cloud = load(file('lib/cloudinary.ts'), {});
const upload = load(file('lib/publicWhisperUpload.ts'), {
  '@/lib/cloudinary': cloud, '@/lib/cloudinary.server': { signUploadParams: () => ({ apiKey: 'test', signature: 'test' }) },
});
const ResponseType = { json: (body, init) => Response.json(body, init) };
function api({ tokenUser = 'sender', insertError = null, lookup = recipient } = {}) {
  const writes = [], hints = [], removed = [];
  const sender = { auth: { getUser: async () => ({ data: { user: tokenUser ? { id: tokenUser } : null }, error: tokenUser ? null : { code: 'invalid' } }) }, from: name => ({ insert: async row => { writes.push({ name, row }); return { error: insertError }; } }) };
  const { POST } = load(file('app/api/whispers/send/route.ts'), {
    'next/server': { NextResponse: ResponseType },
    '@supabase/supabase-js': { createClient: () => sender },
    '@/lib/supabase/admin': { getSupabaseAdmin: () => ({ from: name => ({ insert: async row => { hints.push({ name, row }); return {}; } }) }) },
    '@/lib/apiGuard': { clientIp: () => 'test-address', consume: async () => null, rateLimitedResponse: () => Response.json({}, { status: 429 }) },
    '@/lib/publicWhisperRecipient': { publicWhisperRecipient: async () => lookup },
    '@/lib/publicWhisperUpload': upload,
    '@/lib/cloudinary.server': { destroyCloudinaryUrl: async url => { removed.push(url); } },
    '@/lib/whisperObservation': { observeWhisper: () => ({ country: null, device: null }) },
  });
  return { POST, writes, hints, removed };
}
function request({ message = 'hello', image, token, username = recipient.username } = {}) {
  const body = new FormData(); body.set('recipientUsername', username); body.set('message', message);
  if (image) body.set('image', image);
  return new Request('https://whisper.test/api/whispers/send', { method: 'POST', body, headers: token ? { Authorization: `Bearer ${token}` } : {} });
}
const envBefore = {};
for (const [key, value] of Object.entries({ NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-test', SUPABASE_SERVICE_ROLE_KEY: 'service-test' })) {
  envBefore[key] = process.env[key]; process.env[key] = value;
}
process.on('exit', () => { for (const [key,value] of Object.entries(envBefore)) if(value === undefined) delete process.env[key]; else process.env[key] = value; });

test('guest text is delivered under the caller client and exposes no recipient ID', async () => {
  const h = api(); const response = await h.POST(request());
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true });
  assert.equal(h.writes.length, 1); assert.equal(h.writes[0].name, 'messages');
  assert.equal(h.writes[0].row.recipient_id, recipient.id); assert.equal(h.writes[0].row.message, 'hello');
  assert.equal(h.hints.length, 1);
});
test('public image uploads use server-side recipient folders without exposing delivery URLs', async t => {
  const h = api(); let sent;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    sent = options.body;
    return Response.json({ secure_url: `https://res.cloudinary.com/${cloud.CLOUDINARY_CLOUD_NAME}/image/upload/v1/${cloud.CLOUDINARY_FOLDERS.messageImages}/${recipient.id}/photo.png` });
  });
  const response = await h.POST(request({ message: '', image: new File(['pixels'], 'photo.png', { type: 'image/png' }) }));
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true });
  assert.equal(sent.get('folder'), `${cloud.CLOUDINARY_FOLDERS.messageImages}/${recipient.id}`);
  assert.ok(h.writes[0].row.image_url.includes(recipient.id));
});
test('an image upload is removed when existing message RLS refuses delivery', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ secure_url: `https://res.cloudinary.com/${cloud.CLOUDINARY_CLOUD_NAME}/image/upload/v1/${cloud.CLOUDINARY_FOLDERS.messageImages}/${recipient.id}/photo.png` }));
  const h = api({ insertError: { code: '42501' } });
  const response = await h.POST(request({ image: new File(['pixels'], 'p.png', { type: 'image/png' }) }));
  assert.equal(response.status, 403); assert.equal(h.removed.length, 1); assert.equal(h.hints.length, 0);
});
test('old native JSON, self-sends, invalid sessions and oversized images are rejected', async () => {
  const old = api(); assert.equal((await old.POST(new Request('https://whisper.test/api/whispers/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recipientId: recipient.id, message: 'old native' }) }))).status, 400);
  assert.equal((await api({ tokenUser: recipient.id }).POST(request({ token: 'self' }))).status, 400);
  assert.equal((await api({ tokenUser: null }).POST(request({ token: 'invalid' }))).status, 401);
  assert.equal((await api().POST(request({ image: new File([new Uint8Array(1_048_577)], 'large.png', { type: 'image/png' }) }))).status, 400);
  assert.equal(old.writes.length, 0);
});
test('chunked multipart reads stop at the size bound without trusting Content-Length', async () => {
  let cancelled = false;
  const body = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(200_000)); }, cancel() { cancelled = true; } });
  const req = new Request('https://whisper.test/', { method: 'POST', body, duplex: 'half', headers: { 'content-type': 'multipart/form-data; boundary=abc' } });
  await assert.rejects(upload.readPublicWhisperForm(req)); assert.equal(cancelled, true);
});
test('the server page serializes username, avatar availability and the public seal color', async () => {
  const Page = load(file('app/u/[username]/page.tsx'), {
    'next/navigation': { notFound() { throw new Error('404'); } },
    '@/lib/publicWhisperRecipient': { publicWhisperRecipient: async () => recipient, publicWhisperBadge: async () => 'white' },
    './ClientPage': { __esModule: true, default: () => null },
  }).default;
  const element = await Page({ params: Promise.resolve({ username: recipient.username }) });
  assert.deepEqual(element.props, { username: recipient.username, hasAvatar: true, badge: 'white' });
  assert.equal(JSON.stringify(element.props).includes(recipient.id), false);
});
test('the public avatar endpoint returns pixels and never redirects to an identity-bearing URL', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('pixels', { headers: { 'content-type': 'image/png' } }));
  class NextResponse extends Response {}
  const { GET } = load(file('app/api/anonymous/[username]/avatar/route.ts'), {
    'next/server': { NextResponse }, '@/lib/publicWhisperRecipient': { publicWhisperRecipient: async () => ({ ...recipient, avatar_url: `https://res.cloudinary.com/${cloud.CLOUDINARY_CLOUD_NAME}/image/upload/avatars/${recipient.id}/photo.png` }) },
    '@/lib/cloudinary': cloud, '@/lib/boundedImage': load(file('lib/boundedImage.ts'), {}),
  });
  const response = await GET(new Request('https://whisper.test/'), { params: Promise.resolve({ username: recipient.username }) });
  assert.equal(response.status, 200); assert.equal(response.headers.get('location'), null);
  assert.equal(response.headers.get('content-type'), 'image/png'); assert.equal(await response.text(), 'pixels');
});
test('a verified shared link keeps the seal beside the name, and profiles drop the repeated word', () => {
  const form = read('components/profile/SendWhisperSheet.tsx');
  assert.match(form, /<span className="truncate">\{name\}<\/span>[\s\S]*\{badge \? <VerifiedBadge type=\{badge\} size="compact"/);
  assert.doesNotMatch(form, />Verified</);
  assert.match(read('components/profile/ProfileShared.tsx'), /VerifiedBadge userId=\{userId\} size="compact"/);
  const native = read('whisper-native/screens/profile/ProfileScreen.tsx');
  assert.doesNotMatch(native, /verifiedLabel|>Verified</);
  assert.match(native, /<VerifiedBadge size=\{18\} official=\{officialIdentity\} userId=\{resolvedId\} \/>/);
});
test('public links unmount app activity providers even for signed-in visitors', () => {
  const component = load(file('components/AppExperienceBoundary.tsx'), {
    react: React, 'next/navigation': { usePathname: () => '/u/real.name' },
    __fallback: name => name.startsWith('@/components/') ? { __esModule: true, default: () => { throw new Error('Private provider mounted'); } } : undefined,
  }).default;
  assert.equal(renderToStaticMarkup(React.createElement(component, {}, React.createElement('p', {}, 'Public form'))), '<p>Public form</p>');
});
test('native entry points no longer import an anonymous composer or fetch shared-link identity', () => {
  const profile = read('whisper-native/screens/profile/ProfileScreen.tsx');
  assert.ok(!profile.includes('SendWhisperSheet')); assert.ok(!profile.includes('fetchPublicLinkIdentity'));
  assert.ok(profile.includes('startChatWithFriend(viewerId, resolvedId)'));
  assert.ok(!read('whisper-native/app/whisper.tsx').includes('SendWhisperScreen'));
  const publicPage = read('app/u/[username]/ClientPage.tsx');
  for (const name of ['ProfileContent', 'BottomNavigation', 'useProfileStats', 'supabase', 'VerifiedBadge', 'presence']) assert.ok(!publicPage.includes(name+'(') && !publicPage.includes(`<${name}`));
});

test('DM opening reuses existing chats, handles create races and preserves the pending gate', async () => {
  async function run({ reads = [], create = {}, pending = {} }) {
    const writes = [], rpcs = [];
    const client = {
      from(name) { const q = { select() { return q; }, eq() { return q; }, maybeSingle: async () => reads.shift() ?? {}, insert(row) { writes.push({ name, row }); return q; }, single: async () => create }; return q; },
      rpc: async (name, args) => { rpcs.push({ name, args }); return pending; },
    };
    const { openDirectConversation } = load(file('lib/openDirectConversation.ts'), { '@/lib/supabase/client': { supabase: client } });
    let result, error;
    try { result = await openDirectConversation('b', 'a'); } catch (cause) { error = cause; }
    return { result, error, writes, rpcs };
  }
  const existing = await run({ reads: [{ data: { id: 'existing' } }] });
  assert.equal(existing.result, 'existing'); assert.equal(existing.writes.length, 0);
  const raced = await run({ reads: [{}, { data: { id: 'winner' } }], create: { error: { code: '23505' } } });
  assert.equal(raced.result, 'winner'); assert.equal(raced.writes[0].row.user_a, 'a');
  const pending = await run({ create: { error: { code: '42501' } }, pending: { data: 'pending' } });
  assert.equal(pending.result, 'pending'); assert.equal(pending.rpcs[0].name, 'ensure_pending_conversation');
  const refused = await run({ pending: { error: { code: '42501' } } });
  assert.ok(refused.error); assert.ok(!refused.rpcs.some(call => /friend_request|unlock/.test(call.name)));
});

test('the standalone form renders username/photo only and sends text plus an image by public username', async t => {
  const Renderer = require('react-test-renderer');
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const previousWindow = globalThis.window;
  globalThis.window = { setInterval, clearInterval, setTimeout, clearTimeout };
  t.after(() => { if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow; });
  let sentBody;
  t.mock.method(globalThis, 'fetch', async (_url, options) => { sentBody = options.body; return Response.json({ ok: true }); });
  const Wrap = ({ children }) => React.createElement('div', {}, children);
  const Form = load(file('components/profile/SendWhisperSheet.tsx'), {
    react: React, 'framer-motion': { motion: new Proxy({}, { get: (_, tag) => tag }) },
    'lucide-react': new Proxy({}, { get: () => () => null }),
    '@/lib/usePublicWhisperSender': { usePublicWhisperSender: () => 'ready' },
    '@/lib/supabase/client': { supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } },
    '@/components/ToastProvider': { useToast: () => ({ showToast() {} }) },
    '@/components/ui/ExplodingInput': { __esModule: true, default: Wrap }, '@/components/ui/ShimmerButton': { __esModule: true, default: Wrap },
    '@/components/PaperPlaneFlight': { __esModule: true, default: () => null },
    '@/lib/motion': { spring: {} }, '@/lib/useSafeReducedMotion': { __esModule: true, default: () => true },
    '@/lib/textEntry': { PROSE_INPUT_PROPS: {} }, '@/lib/anonMessageSuggestions': { ANON_MESSAGE_SUGGESTIONS: ['Hello'] },
    '@/components/verification/VerifiedBadge': { __esModule: true, default: ({ type, size }) => React.createElement('span', { 'data-badge': type, 'data-size': size }) },
  }).default;
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(Form, { username: recipient.username, hasAvatar: true })); });
    assert.equal(view.root.findByType('img').props.src, '/api/anonymous/real.name/avatar');
    assert.ok(!JSON.stringify(view.toJSON()).includes(recipient.id));
    assert.equal(view.root.findAllByProps({ 'data-badge': 'blue' }).length, 0);
    await Renderer.act(async () => { view.root.findByType('textarea').props.onChange({ target: { value: 'hello' } }); });
    const image = new File(['pixels'], 'p.png', { type: 'image/png' });
    await Renderer.act(async () => { view.root.findByType('input').props.onChange({ target: { files: [image] } }); });
    await Renderer.act(async () => { await view.root.findAllByType('button').find(node => node.props.disabled === false).props.onClick(); });
    assert.equal(sentBody.get('recipientUsername'), recipient.username);
    assert.equal(sentBody.get('message'), 'hello'); assert.ok(sentBody.get('image') instanceof File);
    assert.equal(sentBody.get('recipientId'), null);
    assert.ok(JSON.stringify(view.toJSON()).includes('Sent!'));
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});


test('self-send rejection happens before text/image insertion or image upload', async t => {
  let uploads = 0;
  t.mock.method(globalThis, 'fetch', async () => { uploads++; throw new Error('Self-send must not upload'); });
  for (const image of [undefined, new File(['pixels'], 'self.png', { type: 'image/png' })]) {
    const h = api({ tokenUser: recipient.id });
    const response = await h.POST(request({ token: 'self', image }));
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /own link/);
    assert.equal(h.writes.length, 0); assert.equal(h.hints.length, 0);
  }
  assert.equal(uploads, 0);
});
