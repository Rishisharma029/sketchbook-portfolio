import test from 'node:test';
import assert from 'node:assert/strict';
import { timingSafeEqual } from 'node:crypto';
import worker from './worker.js';

// Cloudflare exposes this extension on SubtleCrypto.
crypto.subtle.timingSafeEqual ??= timingSafeEqual;
globalThis.fetch = async (url,{body}) => {
  assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  const action = body.get('response');
  if (action === 'wrong-origin') return Response.json({success:true,hostname:'other.invalid',action:'login'});
  return Response.json({success:action!=='bad',hostname:'test.invalid',action});
};

function archive() {
  const metadata = new Map();
  const files = new Map([
    ['sketchbooks/lily/pages/pg_1.jpg', 'image'],
    ['sketchbooks/lily/cover.jpg', 'cover'],
  ]);
  const env = {
    ADMIN_TOKEN: 'test-owner',
    TURNSTILE_SECRET: 'test-turnstile',
    LILY_STUDIO_PASSWORD: 'test-assigned',
    SIGNING_SECRET: 'test-signing-secret',
    IMAGES: {
      async info() { return { width: 1200, height: 900 }; },
      input() {
        return {
          transform(options) { this.options = options; return this; },
          draw(overlay, options) { this.overlay = overlay; this.position = options; return this; },
          async output({format}) {
            if (!this.options) {
              assert.ok(this.overlay.options.width > 0);
              return { response: () => new Response(JSON.stringify(this.position), { headers: { 'Content-Type': format } }) };
            }
            assert.equal(this.options.width, 800);
            assert.equal(this.options.height, 800);
            assert.ok(this.overlay.options.width > 0);
            return { response: () => new Response(new Uint8Array([255, 216, 255, 217])) };
          },
        };
      },
    },
    SKETCHBOOKS_BUCKET: {
      async list({prefix='',startAfter=''}) {
        return { objects: [...files.keys()].sort().filter(k => k.startsWith(prefix)&&k>startAfter)
          .map(key=>({key,etag:files.get(key),customMetadata:metadata.get(key)})) };
      },
      async head(key) { return files.has(key) ? { etag: files.get(key), customMetadata: metadata.get(key) } : null; },
      async get(key, options) {
        if (!files.has(key)) return null;
        const body = files.get(key);
        if (options?.onlyIf && options.onlyIf.etagMatches !== body) return null;
        return { body: new Response(body).body, size:body.length, etag: body, json: async () => JSON.parse(body), writeHttpMetadata() {} };
      },
      async put(key, value, options) {
        const condition = options?.onlyIf;
        if (condition instanceof Headers && files.has(key)) return null;
        if (condition?.etagMatches && files.get(key) !== condition.etagMatches) return null;
        if (value instanceof ReadableStream) value = await new Response(value).text();
        files.set(key, value);
        metadata.set(key, options?.customMetadata);
        return { etag: value, size:value.length };
      },
    },
  };
  let admin;
  const call = async (path, method = 'GET', owner = false, body, proof = path.split('?')[0].split('/').at(-1)) =>
    worker.fetch(new Request(new URL(path, 'https://test.invalid/api/'), {
      method, headers: { 'X-Turnstile-Token':proof,'X-Admin-Token': owner === true ?
        (admin ??= (await (await call('admin/login','POST',false,{passcode:env.ADMIN_TOKEN})).json()).token) : owner || '', 'Content-Type': 'image/jpeg' },
      body: JSON.stringify(body),
    }), env);
  const create = async (lockMode) => {
    const result = await call('sketchbooks', 'POST', true, {
    id: 'sb_lily_2026', title: 'LILY', lockMode, coverKey: 'sketchbooks/lily/cover.jpg',
    });
    // A page published before mandatory signing.
    const key = 'sketchbooks/lily/book.json';
    const record = JSON.parse(files.get(key));
    record.pages.push({ id: 'pg_1', imageKey: 'sketchbooks/lily/pages/pg_1.jpg' });
    files.set(key, JSON.stringify(record));
    const index = JSON.parse(files.get('index.json'));
    index.sketchbooks[0].pageCount = 1;
    files.set('index.json', JSON.stringify(index));
    return result;
  };
  const feedback = (visitor, body, page = '', token = '') =>
    worker.fetch(new Request('https://test.invalid/api/sketchbooks/lily/feedback' + page, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-Turnstile-Token':'feedback','X-Visitor-Id': visitor, 'Content-Type': 'application/json', 'X-Admin-Token': token },
      body: JSON.stringify(body),
    }), env);
  const download = (code, token = '') => worker.fetch(new Request('https://test.invalid/api/sketchbooks/lily/export', {
    headers: { 'X-Premium-Pass': code, 'X-Admin-Token': token },
  }), env);
  const offers = (receipt, method = 'GET', body, token = '', slug = 'lily') =>
    worker.fetch(new Request('https://test.invalid/api/sketchbooks/' + slug + '/offers', {
      method, body: JSON.stringify(body),
      headers: { 'X-Turnstile-Token':'offers','X-Offer-Receipt': receipt, 'X-Admin-Token': token, 'Content-Type': 'application/json' },
    }), env);
  return { call, create, files, feedback, download, offers, env };
}

const book = 'sketchbooks/lily';
const image = 'media/sketchbooks/lily/pages/pg_1.jpg';

test('Turnstile is required and bound to the action for every public write',async()=>{
  const {call,create,env} = archive();
  await create();
  assert.equal((await call('admin/login','POST',false,{passcode:'test-owner'},'wrong-origin')).status,403);
  for (const path of ['admin/login','newsletter','inquiries',book+'/offers',book+'/feedback','admin/restore']) {
    for (const proof of ['', 'bad','other']) {
      assert.equal((await call(path,'POST',false,{passcode:'test-owner'},proof)).status,403);
    }
  }
  delete env.TURNSTILE_SECRET;
  assert.equal((await call('admin/login','POST',false,{passcode:'test-owner'})).status,403);
});

test('password cannot act as session, logout and global revocation invalidate preview links',async()=>{
  const {call,create} = archive();
  await create('complete');
  const login = async passcode => (await (await call('admin/login','POST',false,{passcode})).json()).token;
  const first = await login('test-assigned'), second = await login('test-assigned');
  assert.equal((await call('admin/verify','GET','test-owner')).status,401);
  const exp = JSON.parse(Buffer.from(first.split('.')[0],'base64url')).exp;
  assert.ok(exp <= Date.now()/1000 + 7200);
  const link = (await (await call(book,'GET',first)).json()).sketchbook.pages[0].imageUrl;
  assert.equal((await call(link)).status,200);
  assert.equal((await call('admin/logout','POST',first)).status,200);
  assert.equal((await call('admin/verify','GET',first)).status,401);
  assert.equal((await call(link)).status,403);
  assert.equal((await call('admin/verify','GET',second)).status,200);
  assert.equal((await call('admin/revoke-all','POST',second)).status,403);
  assert.equal((await call('admin/revoke-all','POST',true)).status,200);
  assert.equal((await call('admin/verify','GET',second)).status,401);
  assert.equal((await call('admin/verify','GET',true)).status,401);
  assert.equal((await call('admin/verify','GET',await login('test-owner'))).status,200);
});

test('expired Studio sessions no longer authorize private books or artwork',async t=>{
  const {call,create} = archive();
  await create('complete');
  const token = (await (await call('admin/login','POST',false,{passcode:'test-owner'})).json()).token;
  const link = (await (await call(book,'GET',token)).json()).sketchbook.pages[0].imageUrl;
  const future = Date.now()+7201000;
  t.mock.method(Date,'now',()=>future);
  assert.equal((await call('admin/verify','GET',token)).status,401);
  assert.equal((await call(book,'GET',token)).status,403);
  assert.equal((await call(link)).status,403);
});

test('read throttling and alerts are enforced and private',async()=>{
  const {call,create,env} = archive();
  env.BACKUPS = archive().env.SKETCHBOOKS_BUCKET;
  await create();
  env.READ_LIMIT = {limit:async()=>({success:false})};
  assert.equal((await call(image)).status,429);
  assert.equal((await call('/verify')).status,429);
  assert.equal((await call('admin/security')).status,403);
  const report = await (await call('admin/security','GET',true)).json();
  assert.equal(report.alerts.length,2);
});

test('daily snapshots complete across batches and recovery preserves previous files',async()=>{
  const {call,create,env,files} = archive();
  const copies = archive();
  env.BACKUPS = copies.env.SKETCHBOOKS_BUCKET;
  await create();
  for(let i=0;i<22;i++) files.set('public/item'+i,'file'+i);
  files.set('private/security/revoked/test','skip');
  files.set('private/previews/temporary','skip');
  const status = async()=> (await (await call('admin/security','GET',true)).json()).snapshots;
  await worker.scheduled({},env);
  assert.equal((await status()).length,0);
  await worker.scheduled({},env);
  const [{day}] = await status();
  const {keys} = await (await call('admin/backup?day='+day,'GET',true)).json();
  assert.equal(keys.length,26);
  assert.ok(keys.every(k=>!k.startsWith('private/')));
  const key = 'public/item1';
  files.set(key,'new');
  const restore = passcode=>call('admin/restore?day='+day,'POST',true,{key,passcode});
  assert.equal((await restore('wrong')).status,403);
  assert.equal(files.get(key),'new');
  assert.equal((await restore('test-owner')).status,200);
  assert.equal(files.get(key),'file1');
  assert.ok([...copies.files].some(([k,v])=>k.startsWith('retained/before-restore/') && v==='new'));
});

test('public registry resolves old drawings, escapes titles and withdraws locked records', async () => {
  const {call, create, env} = archive();
  await create();
  const get = path => worker.fetch(new Request('https://test.invalid/'+path),env);
  const {sketchbook:b} = await (await call(book)).json();
  const id = b.pages[0].imageId;
  assert.match(id,/^SA-I-[A-F0-9]{32}$/);
  await call(book,'PUT',true,{title:'</script><script>bad</script>',artistUsername:'@new'});
  const html = await (await get('verify/'+id)).text();
  assert.ok(html.includes(id) && html.includes(b.accountId) && html.includes(b.platformId));
  assert.ok(!html.includes('<script>bad') && !html.includes('sha256'));
  assert.ok((await (await get('sitemap.xml')).text()).includes(id));
  assert.equal((await get('verify?id='+id.slice(5,17))).status,302);
  await call(book+'/lock','POST',true);
  assert.equal((await get('verify/'+id)).status,404);
  for (const page of ['verify','sitemap.xml']) assert.ok(!(await (await get(page)).text()).includes(id));
});

test('uploader and assigned IDs stay distinct and the ledger is private', async () => {
  const {call, create,files} = archive();
  await create();
  const token = (await (await call('admin/login','POST',false,{passcode:'test-assigned'})).json()).token;
  const upload = async (kind,who) => (await call('upload?slug=lily&kind='+kind,'POST',who,'art')).json();
  const a = await upload('page',true), b = await upload('page',token);
  assert.notEqual(a.uploaderId,b.uploaderId);
  assert.notEqual(a.imageId,b.imageId);
  const cover = await upload('cover',token);
  assert.notEqual(cover.imageId,(await upload('cover',token)).imageId);
  const registry = 'admin/registry';
  assert.equal((await call(registry)).status,401);
  const {records} = await (await call(registry+'?id='+a.imageId,'GET',true)).json();
  assert.equal(records[0].accountId,b.uploaderId);
  assert.equal(records[0].uploaderId,a.uploaderId);
  assert.equal(records[0].signedBy,'@lily');
  assert.match(records[0].sourceSha256,/^[a-f0-9]{64}$/);
  assert.match(records[0].sha256,/^[a-f0-9]{64}$/);
  files.delete(a.key);
  assert.equal((await (await call(registry+'?id='+a.imageId,'GET',true)).json()).records.length,1);
  for (const kind of ['artwork','public']) {
    const other = await upload(kind,true);
    assert.ok(other.imageId);
    assert.equal((await (await call(registry+'?id='+other.imageId,'GET',token)).json()).records.length,0);
  }
});

test('server signs even direct uploads, with custom placement and immutable keys', async () => {
  const {call, create, files, env} = archive();
  await create();
  const upload = 'upload?kind=page&slug=lily&pageId=pg_1';
  const token = (await (await call('admin/login','POST',false,{passcode:'test-assigned'})).json()).token;
  for (const [query, corner] of [['','bottom-right'],['&corner=top-left&artist=%40lily','top-left']]) {
    const response = await call(upload + query, 'POST', token, 'drawing');
    assert.equal(response.status, 201);
    const {key} = await response.json();
    const meta = (await env.SKETCHBOOKS_BUCKET.head(key)).customMetadata;
    assert.equal(meta.signedBy, '@lily');
    assert.equal(meta.corner, corner);
    const placement = JSON.parse(new TextDecoder().decode(files.get(key)));
    for (const edge of corner.split('-')) assert.ok(placement[edge] > 0);
    assert.equal(files.get('sketchbooks/lily/pages/pg_1.jpg'), 'image');
    assert.equal((await call(book,'PUT',token,{pages:[{id:'new',imageKey:key}]})).status,200);
  }
  assert.equal((await call(upload+'&artist=wrong','POST',true,'drawing')).status,409);
  assert.equal((await call(upload+'&corner=none','POST',true,'drawing')).status,400);
});

test('new page references must be signed, including admin edits and imports', async () => {
  const {call, create} = archive();
  await create();
  const legacy = {id:'pg_1',imageKey:'sketchbooks/lily/pages/pg_1.jpg'};
  assert.equal((await call(book,'PUT',true,{pages:[{...legacy,caption:'old'}]})).status,200);
  for (const p of [{...legacy,id:'copy'},{id:'new',imageUrl:'https://example.org/a.jpg'},{id:'new',imageKey:'sketchbooks/lily/cover.jpg'}]) {
    assert.equal((await call(book,'PUT',true,{pages:[p]})).status,422);
    assert.equal((await call('sketchbooks','POST',true,{title:'Imported',pages:[p]})).status,422);
  }
  assert.equal((await call('admin/object?key='+legacy.imageKey,'PUT',true,'unsigned')).status,403);
});

test('failure to sign never stores the original', async () => {
  const {call,create,files,env} = archive();
  await create();
  const before = files.size;
  env.IMAGES.input = () => { throw new Error('unavailable'); };
  assert.ok((await call('upload?kind=page&slug=lily','POST',true,'raw')).status >= 500);
  assert.equal(files.size, before);
});

test('Partial lock defaults to visitor reading and owner editing', async () => {
  const { call, create } = archive();
  assert.equal((await create()).status, 201);
  const { sketchbook } = await (await call(book)).json();
  assert.equal(sketchbook.lockMode, 'partial');
  assert.equal((await call(sketchbook.pages[0].imageUrl)).headers.get('Content-Type'), 'image/jpeg');
  for (const [path, method] of [[book, 'PUT'], [book, 'DELETE'], [book + '/lock', 'POST'],
    [book + '/lock', 'DELETE'], ['upload', 'POST'], ['sketchbooks', 'POST']]) {
    assert.equal((await call(path, method)).status, 401);
  }
  assert.equal((await call(book, 'PUT', true, { title: 'New title' })).status, 200);
});

test('Complete lock is private immediately, including covers, exports and direct links', async () => {
  const { call, create } = archive();
  const { sketchbook } = await (await create('complete')).json();
  assert.equal(sketchbook.locked, true);
  assert.equal((await (await call('index')).json()).index.sketchbooks.length, 0);
  for (const path of [book, book + '/export', image, 'media/' + book + '/book.json', 'media/' + book + '/cover.jpg']) {
    assert.equal((await call(path)).status, 403, path);
  }
  assert.equal((await call(book + '/unlock', 'POST')).status, 401);
  const owner = (await (await call('index', 'GET', true)).json()).index.sketchbooks[0];
  assert.equal(await (await call(owner.coverUrl)).text(), 'cover');
  assert.equal((await call(owner.pages[0].imageUrl)).headers.get('Content-Type'), 'image/jpeg');
  assert.equal((await call(book, 'GET', true)).status, 200);
});

test('Changing modes retains drawings and retires old preview URLs', async () => {
  const { call, create, files } = archive();
  await create('partial');
  files.set('private/locks.json', JSON.stringify({ lily: { version: 'legacy' } }));
  assert.equal((await call(book)).status, 403);
  for (let i = 0; i < 2; i++) {
    const result = await (await call(book + '/lock', 'DELETE', true)).json();
    assert.equal(result.sketchbook.pages.length, 1);
    assert.equal((await call(image)).status, 200);
    const locked = await (await call(book + '/lock', 'POST', true)).json();
    assert.equal((await call(image)).status, 403);
    if (i === 0) files.set('previous', locked.sketchbook.pages[0].imageUrl);
  }
  assert.equal((await call(files.get('previous'))).status, 403);
});

test('Assigned Studio can manage LILY only, while the main admin retains all books', async () => {
  const { call, create } = archive();
  await create('complete');
  await call('sketchbooks', 'POST', true, { title: 'Other', lockMode: 'complete' });
  const login = async (password) =>
    (await (await call('admin/login', 'POST', false, { passcode: password })).json()).token;
  const token = await login('test-assigned');
  const admin = await login('test-owner');
  assert.ok(token && admin && admin !== token);
  assert.equal((await (await call('admin/verify', 'GET', token)).json()).role, 'lily');
  assert.equal((await (await call('admin/verify', 'GET', admin)).json()).role, 'admin');
  const list = async (session) => (await (await call('index', 'GET', session)).json()).index.sketchbooks;
  assert.deepEqual((await list(token)).map(b => b.slug), ['lily']);
  assert.equal((await list(admin)).length, 2);
  assert.equal((await call(book, 'PUT', token, { coverColor: '#245698', coverUrl: '' })).status, 200);
  assert.equal((await list(token))[0].coverColor, '#245698');
  assert.equal((await call(book + '/lock', 'DELETE', token)).status, 200);
  assert.equal((await call(book, 'GET')).status, 200);
  assert.equal((await call('upload?kind=cover&slug=lily', 'POST', token, 'cover')).status, 201);
  for (const [path, method] of [
    ['private/inquiries', 'GET'], ['private/subscribers', 'GET'], ['admin/object?key=index.json', 'PUT'],
    ['index', 'PUT'], ['sketchbooks', 'POST'], [book, 'DELETE'], ['sketchbooks/other', 'GET'],
    ['sketchbooks/other', 'PUT'], ['sketchbooks/other/lock', 'DELETE'],
    ['upload?kind=cover&slug=other', 'POST'], ['upload?kind=public', 'POST'],
  ]) {
    const result = await call(path, method, token, method === 'GET' ? undefined : {});
    assert.ok([401, 403].includes(result.status), path + ' returned ' + result.status);
  }
});

test('A replacement notebook with the same slug does not inherit the assignment', async () => {
  const { call } = archive();
  await call('sketchbooks', 'POST', true, { title: 'Lily' });
  const { token } = await (await call('admin/login', 'POST', false, { passcode: 'test-assigned' })).json();
  assert.equal((await call(book, 'PUT', token, {})).status, 403);
  const books = (await (await call('index', 'GET', token)).json()).index.sketchbooks;
  assert.equal(books.length, 1);
  assert.equal(books[0].canEdit, false);
});

test('Gallery includes every public book, with edits limited to the assigned one', async () => {
  const { call, create } = archive();
  await create('partial');
  await call('sketchbooks', 'POST', true, { title: 'London' });
  await call('sketchbooks', 'POST', true, { title: 'Hidden', lockMode: 'complete' });
  const { token } = await (await call('admin/login', 'POST', false, { passcode: 'test-assigned' })).json();
  for (const session of [false, token]) {
    const books = (await (await call('index', 'GET', session)).json()).index.sketchbooks;
    assert.deepEqual(books.map(b => b.slug), ['london', 'lily']);
    assert.deepEqual(books.filter(b => b.canEdit).map(b => b.slug), session ? ['lily'] : []);
    const london = await (await call('sketchbooks/london', 'GET', session)).json();
    assert.equal(london.sketchbook.canEdit, false);
    assert.equal((await call('sketchbooks/hidden', 'GET', session)).status, 403);
    assert.ok([401, 403].includes((await call('sketchbooks/london', 'PUT', session, {})).status));
  }
});

test('Guest likes are idempotent and independent for books and drawings', async () => {
  const { create, feedback } = archive();
  await create();
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  const like = { action: 'like', liked: true };
  await Promise.all([feedback(a, like), feedback(b, like)]);
  assert.equal((await (await feedback(a, like)).json()).likes, 2);
  assert.equal((await (await feedback(a, undefined, '?page=pg_1')).json()).likes, 0);
  assert.equal((await (await feedback(a, { ...like, liked: false })).json()).likes, 1);
  assert.equal((await feedback(a, like, '?page=missing')).status, 404);
});

test('Drawing comments are scoped, validated, removable by author or editor and protected by book locks', async () => {
  const { create, feedback, call } = archive();
  await create();
  const page = '?page=pg_1';
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  const post = { action: 'comment', text: 'Beautiful colours!' };
  assert.equal((await feedback(a, { ...post, text: ' ' }, page)).status, 400);
  const result = await (await feedback(a, post, page)).json();
  assert.equal(result.comments[0].canRemove, true);
  assert.equal(result.comments[0].author, undefined);
  assert.equal((await feedback(a, post, page)).status, 429);
  assert.equal((await (await feedback(b)).json()).count, 0);
  const remove = { action: 'remove', id: result.comments[0].id };
  assert.equal((await feedback(b, remove, page)).status, 403);
  assert.equal((await (await feedback(a, remove, page)).json()).count, 0);
  const again = await (await feedback(b, post, page)).json();
  const { token } = await (await call('admin/login', 'POST', false, { passcode: 'test-assigned' })).json();
  assert.equal((await feedback(a, { ...remove, id: again.comments[0].id }, page, token)).status, 200);
  await call(book + '/lock', 'POST', true);
  assert.equal((await feedback(a, undefined, page)).status, 403);
  assert.equal((await feedback(a, post)).status, 403);
});

test('Only an active Premium pass can export, and private books still require editing access', async () => {
  const { create, call, download, files } = archive();
  await create('partial');
  const path = 'admin/premium';
  const { token } = await (await call('admin/login', 'POST', false, { passcode: 'test-assigned' })).json();
  for (const session of [false, token, true]) {
    assert.equal((await call(book + '/export', 'GET', session)).status, 403);
    assert.equal((await call(book, 'GET', session)).status, 200);
    if (session !== true) {
      assert.equal((await call(path, 'POST', session, { label: 'Member' })).status, 403);
      assert.equal((await call(path, 'GET', session)).status, 403);
    }
  }
  const { code, passes } = await (await call(path, 'POST', true, { label: 'Member' })).json();
  assert.ok(code);
  assert.equal(files.get('private/premium-passes.json').includes(code), false);
  assert.equal((await (await call(path, 'GET', true)).json()).code, undefined);
  assert.equal((await download('premium_' + crypto.randomUUID())).status, 403);
  assert.equal((await download(code)).status, 200);
  await call(book + '/lock', 'POST', true);
  assert.equal((await download(code)).status, 403);
  const exported = await download(code, token);
  assert.equal(exported.status, 200);
  assert.equal((await exported.text()).includes('?t='), false);
  assert.equal((await call(path, 'DELETE', token, { id: passes[0].id })).status, 403);
  assert.equal((await call(path, 'DELETE', true, { id: passes[0].id })).status, 200);
  assert.equal((await download(code, token)).status, 403);
});

test('Prices are scoped to the assigned book and can be cleared', async () => {
  const { call, create } = archive();
  await create('partial');
  await call('sketchbooks', 'POST', true, { title: 'Other' });
  const { token } = await (await call('admin/login', 'POST', false, { passcode: 'test-assigned' })).json();
  const prices = { purchasePrice: 1200, savePrice: 150 };
  assert.equal((await call(book, 'PUT', false, prices)).status, 401);
  assert.equal((await call('sketchbooks/other', 'PUT', token, prices)).status, 403);
  for (const value of [-1, 0, 1.5, '100', 100000000]) {
    assert.equal((await call(book, 'PUT', token, { savePrice: value })).status, 400);
  }
  assert.equal((await call(book, 'PUT', token, prices)).status, 200);
  assert.equal((await (await call(book)).json()).sketchbook.purchasePrice, 1200);
  await call(book, 'PUT', token, { purchasePrice: null });
  const updated = (await (await call(book)).json()).sketchbook;
  assert.equal(updated.purchasePrice, null);
  assert.equal(updated.savePrice, 150);
});

test('Offers keep buyer information private and allow only the assigned editor or admin to decide', async () => {
  const { call, create, offers, download } = archive();
  await create();
  await call('sketchbooks', 'POST', true, { title: 'Other' });
  const { token } = await (await call('admin/login', 'POST', false, { passcode: 'test-assigned' })).json();
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  const bid = { kind: 'purchase', name: 'Buyer', email: 'buyer@example.org', amount: 750 };
  assert.equal((await offers(a, 'POST', { ...bid, amount: -5 })).status, 400);
  const posted = (await (await offers(a, 'POST', bid)).json()).offers[0];
  assert.equal(posted.status, 'pending');
  assert.equal(posted.email, undefined);
  assert.equal((await offers(a, 'POST', bid)).status, 409);
  assert.equal((await offers('')).status, 403);
  assert.equal((await (await offers(b)).json()).offers.length, 0);
  assert.equal((await (await offers('', 'GET', undefined, token)).json()).offers[0].email, bid.email);
  assert.equal((await offers('', 'GET', undefined, token, 'other')).status, 403);
  const decision = { id: posted.id, status: 'accepted' };
  assert.equal((await offers(a, 'PATCH', decision)).status, 403);
  assert.equal((await offers('', 'PATCH', decision, token)).status, 200);
  assert.equal((await offers('', 'PATCH', decision, token)).status, 409);
  assert.equal((await (await offers(a)).json()).offers[0].status, 'accepted');
  const second = (await (await offers(a, 'POST', { ...bid, kind: 'download' })).json()).offers[0];
  assert.equal((await offers('', 'PATCH', { id: second.id, status: 'declined' }, token)).status, 200);
  assert.equal((await (await offers(a)).json()).offers[0].status, 'declined');
  assert.equal((await download('')).status, 403);
  await call(book + '/lock', 'POST', true);
  assert.equal((await offers(a)).status, 403);
});

test('Each owner-set starting price is an independent minimum for new offers', async () => {
  const { call, create, offers } = archive();
  await create('partial');
  const { token } = await (await call('admin/login', 'POST', false, { passcode: 'test-assigned' })).json();
  const setPrices = (purchasePrice, savePrice) => call(book, 'PUT', token, { purchasePrice, savePrice });
  const bid = (kind, amount) => offers(crypto.randomUUID(), 'POST', {
    name: 'Buyer', email: 'buyer@example.org', kind, amount,
  });
  assert.equal((await setPrices(1500, 250)).status, 200);
  for (const [kind, floor] of [['purchase', 1500], ['download', 250]]) {
    const rejected = await bid(kind, floor - 1);
    assert.equal(rejected.status, 400);
    assert.equal((await rejected.json()).minimum, floor);
    assert.equal((await bid(kind, floor)).status, 200);
    assert.equal((await bid(kind, floor + 10)).status, 200);
  }
  await setPrices(null, 500);
  assert.equal((await bid('purchase', 1)).status, 200);
  assert.equal((await bid('download', 250)).status, 400);
});

test('Browser policy permits same-origin requests and rejects cross-site requests', async () => {
  const { env, files } = archive();
  files.set('_app/index.html', '<html></html>');
  const home = await worker.fetch(new Request('https://test.invalid/'), env);
  assert.match(home.headers.get('Content-Security-Policy'), /script-src 'self' https:\/\/challenges\.cloudflare\.com 'sha256-/);
  assert.equal(home.headers.get('X-Frame-Options'), 'DENY');
  const check = headers => worker.fetch(new Request('https://test.invalid/api/health', { headers }), env);
  assert.equal((await check({ Origin: 'https://test.invalid' })).status, 200);
  assert.equal((await check({ Origin: 'null', 'Sec-Fetch-Site': 'same-origin' })).status, 200);
  const blocked = await check({ Origin: 'https://another.invalid' });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get('Access-Control-Allow-Origin'), 'https://test.invalid');
  assert.equal((await check({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
});

test('Rate limits block writes and downloads but allow ordinary reading', async () => {
  const { env, call, create, download } = archive();
  await create();
  env.STUDIO_LIMIT = env.PUBLIC_LIMIT = { async limit() { return { success: false }; } };
  const login = await call('admin/login', 'POST', false, { passcode: 'test-owner' });
  assert.equal(login.status, 429);
  assert.equal(login.headers.get('Retry-After'), '60');
  assert.equal((await call('inquiries', 'POST', false, {})).status, 429);
  assert.equal((await download('')).status, 429);
  assert.equal((await call(book)).status, 200);
});

test('Image routes fail closed, cache stamped JPEGs and refresh on credit change', async () => {
  const { create, call, env, files } = archive();
  await create('partial');
  const preview = new Uint8Array(await (await call(image)).arrayBuffer());
  assert.deepEqual([...preview.slice(13,18)], [1,0,72,0,72]);
  assert.equal(files.get('sketchbooks/lily/pages/pg_1.jpg'), 'image');
  env.IMAGES = undefined;
  assert.equal((await call(image)).status, 200);
  await call(book, 'PUT', true, { artistUsername: '@new.artist' });
  const failed = await call(image);
  assert.equal(failed.status, 500);
  assert.equal((await failed.json()).error, 'Internal server error');
});

test('Only a paid digital offer, matching receipt, active pass and unchanged file release an original', async () => {
  const { create, call, offers, env, files } = archive();
  await create();
  const buyer = crypto.randomUUID();
  const bid = { name: 'Buyer', email: 'test@example.org', amount: 200, kind: 'download' };
  const { id } = (await (await offers(buyer,'POST',bid)).json()).offers[0];
  const { token } = await (await call('admin/login','POST',false,{ passcode: 'test-assigned' })).json();
  const { code } = await (await call('admin/premium','POST',true,{label:'Buyer'})).json();
  const fetchFile = (receipt = buyer, pass = code) => worker.fetch(new Request(
    'https://test.invalid/api/sketchbooks/lily/original?offer=' + id + '&page=pg_1',
    { headers: { 'X-Offer-Receipt': receipt, 'X-Premium-Pass': pass } }), env);
  const decide = status => offers('', 'PATCH', { id, status }, token);
  assert.equal((await decide('paid')).status, 409);
  await decide('accepted');
  assert.equal((await fetchFile()).status, 403);
  assert.equal((await offers(buyer,'PATCH',{id,status:'paid'})).status,403);
  assert.equal((await decide('paid')).status,200);
  assert.equal((await fetchFile(crypto.randomUUID())).status, 403);
  assert.equal((await fetchFile(buyer, '')).status, 403);
  assert.equal(await (await fetchFile()).text(), 'image');
  files.set('sketchbooks/lily/pages/pg_1.jpg','replacement');
  assert.equal((await fetchFile()).status,409);
});
