import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { PhotonImage } from '@cf-wasm/photon';
import { build } from 'esbuild';
import { photoUrl, photoWidth } from './imageSizes.ts';

// Worker real com o Photon para Node. Não acessa Cloudflare, Google nem o banco da conta.
const bundle = await build({
  entryPoints: ['src/index.ts'], bundle: true, write: false, format: 'esm', platform: 'neutral',
  mainFields: ['module', 'main'], plugins: [{
    name: 'node-photon', setup(builder) {
      builder.onResolve({ filter: /^@cf-wasm\/photon$/ }, () => ({
        path: import.meta.resolve('@cf-wasm/photon'), external: true,
      }));
    },
  }],
});
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const key = '7198d20204ad2fba.png';
const photo = '/img/' + key;

function harness(t, env) {
  const old = globalThis.caches;
  const entries = new Map();
  globalThis.caches = { default: {
    async match(key) { return entries.get(key.url)?.clone(); },
    async put(key, response) { entries.set(key.url, response.clone()); },
  } };
  t.after(() => { globalThis.caches = old; });
  return async (path, headers) => {
    const pending = [];
    const res = await worker.fetch(new Request('https://example.org' + path, { headers }), env,
      { waitUntil(p) { pending.push(p); } });
    await Promise.all(pending);
    return res;
  };
}

test('somente fotos locais imutáveis recebem os dois tamanhos previstos', () => {
  for (const src of [photo+'?orig=1', '/img/logo-v2.png', '/img/test.gif', 'https://example.org'+photo, '/img/../'+key]) {
    assert.equal(photoUrl(src, 'card'), src);
  }
  assert.equal(photoWidth(key, '9999999'), undefined);
  assert.equal(photoWidth(key, 'medium'), 768);
  assert.equal(photoWidth(key, 'card'), 384);
  const logo = readFileSync('public/logo-e0053b4a.webp');
  assert.ok(logo.length < 40000);
  assert.equal(logo.toString('ascii', 8, 12), 'WEBP');
  assert.ok(logo.includes(Buffer.from('ALPH')));
});

test('Photon gera tamanhos distintos, reaproveita o cache e preserva originais', async t => {
  const pixels = new Uint8Array(1024 * 512 * 4);
  for (let i=0; i<pixels.length; i++) pixels[i] = (i * 13 + (i >> 11)) % 256;
  const image = new PhotonImage(pixels, 1024, 512);
  const original = image.get_bytes();
  image.free();
  assert.ok(original.byteLength > 40960);
  const reads = [], writes = [];
  const get = harness(t, { DB: {}, IMAGES: {
    async get(k) {
      reads.push(k);
      return k === key ? { size: original.byteLength, httpEtag: '"o"', body: original,
        writeHttpMetadata(h) { h.set('content-type','image/png'); },
        async arrayBuffer() { return original.slice().buffer; } } : null;
    },
    async put(k) { writes.push(k); },
  } });
  const accept = { Accept: 'image/webp' };
  for (const [size,width] of [['card',384],['medium',768]]) {
    const url = photo+'?size='+size;
    const res = await get(url,accept);
    assert.equal(res.headers.get('content-type'),'image/webp');
    const resized = PhotonImage.new_from_byteslice(new Uint8Array(await res.arrayBuffer()));
    assert.deepEqual([resized.get_width(), resized.get_height()], [width,width/2]);
    resized.free();
    assert.equal((await get(url+'&fbclid=xyz',accept)).headers.get('X-Image-Cache'),'HIT');
  }
  assert.deepEqual(writes, ['_opt3/w384/'+key+'.webp','_opt3/w768/'+key+'.webp']);
  assert.equal(reads.length,4);
  assert.deepEqual(new Uint8Array(await (await get(photo+'?size=card&orig=1',accept)).arrayBuffer()),original);
  assert.equal((await get(photo+'?size=card')).headers.get('content-type'),'image/png');
});

test('capa e artigo preservam anúncios, Analytics, visibilidade e pageviews com cache compartilhado', async t => {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const path of ['schema.sql','migrations/0003-settings-analytics-api.sql']) sql.exec(readFileSync(path,'utf8'));
  const now = Date.now();
  const insert = sql.prepare('INSERT INTO posts (slug,title,content,hero_image,pub_date,updated_date,category,draft) VALUES (?,?,?,?,?,?,?,?)');
  for (let i=0;i<66;i++) insert.run('p'+i,'Artigo '+i,'<p>Texto longo.</p>'.repeat(40),photo,now-i,now,i===1?'Antiga':'Ativa',i===0?1:0);
  sql.exec("INSERT INTO archived_categories VALUES ('antiga','Antiga',1)");
  for (const [k,v] of Object.entries({
    'adsense.publisher_id':'ca-pub-1234567890', 'google_analytics_id':'G-ABCDEFGHIJ',
    'typography.body_scale':'lg', 'cookie_banner.enabled':'0',
    'adsense.placements': JSON.stringify({
      beforePost:{enabled:true,slotId:'111'}, inContent:{enabled:true,slotId:'222',everyNParagraphs:2},
      betweenCards:{enabled:true,slotId:'333',everyNCards:6},
    }),
  })) sql.prepare('INSERT INTO settings VALUES (?,?,1)').run(k,v);
  const calls=[];
  const DB={ prepare(query) {
    const statement=sql.prepare(query);
    let args=[];
    return {
      bind(...v) { args=v; calls.push({query,args}); return this; },
      async first() { return statement.get(...args) ?? null; },
      async all() { return {results:statement.all(...args)}; },
      async run() { statement.run(...args); return {meta:{}}; },
    };
  }};
  const get = harness(t,{DB,IMAGES:{async get(){return null;}},SITE_TITLE:'Site',SITE_DESCRIPTION:'Teste',CF_VERSION_METADATA:{id:'versao-1'}});
  for (const path of ['/','/p2']) {
    calls.length=0;
    const res=await get(path+'?wbraid=a');
    assert.equal(res.status,200);
    const html=await res.text();
    assert.match(html,/gtag\/js\?id=G-ABCDEFGHIJ/);
    assert.match(html,/t-body-lg/);
    assert.doesNotMatch(html,/id="cookie-consent"/);
    assert.equal(html.split('styles.css?v=versao-1').length-1,2);
    assert.match(html,/logo-e0053b4a\.webp/);
    assert.equal(html.split('adsbygoogle.js?client=').length-1,1);
    assert.equal(html.split('<ins class="adsbygoogle"').length-1,9);
    assert.equal(html.split('(adsbygoogle = window.adsbygoogle || []).push({});').length-1,9);
    assert.doesNotMatch(html,/collapseEmpty|ad-collapsed|href="\/p[01]"/);
    const settings=calls.filter(c=>c.query.includes('FROM settings WHERE key IN'));
    assert.equal(settings.length,1);
    assert.equal(settings[0].args.length,8);
    const cards=calls.filter(c=>c.query.includes('INDEXED BY idx_posts_pub_date'));
    assert.equal(cards.length,1);
    assert.equal(cards[0].args[0],path==='/'?60:20);
    for(const c of [settings[0],cards[0]]) {
      const plan=sql.prepare('EXPLAIN QUERY PLAN '+c.query).all(...c.args);
      assert.match(plan[0].detail,/USING INDEX (idx_posts_pub_date|sqlite_autoindex_settings_1)/);
      assert.doesNotMatch(JSON.stringify(plan),/TEMP B-TREE/);
    }
    assert.doesNotMatch(cards[0].query,/^SELECT [^\n]*(?:\*|content)/);
    if(path==='/') {
      assert.equal(html.split('class="post-card__image"').length-1,60);
      assert.match(html,/srcset="[^"]+\?size=card"/);
      assert.match(html,/src="[^"]+\?size=medium"/);
      assert.equal(html.split('fetchpriority="high"').length-1,1);
    } else {
      assert.equal(html.split('data-ad-slot="222"').length-1,8);
      assert.ok(html.indexOf('data-ad-slot="111"') < html.indexOf('class="post__header"'));
      assert.match(html,/rel="preload" as="image" href="[^"]+\?size=medium" media="\(max-width: 480px\)"/);
      assert.ok(html.includes('property="og:image" content="https://example.org'+photo+'"'));
      const code=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(m=>m[1].includes('function startAuto'))[1];
      testCarousel(code);
    }
    calls.length=0;
    const hit=await get(path+'?utm_source=site&gbraid=b&gad_source=1&ttclid=xyz');
    assert.equal(hit.headers.get('X-Cache'),'HIT');
    assert.equal(await hit.text(),html);
    assert.ok(!calls.some(c=>/^SELECT/i.test(c.query.trim())));
    assert.equal(sql.prepare('SELECT SUM(count) AS total FROM pageviews_hourly WHERE path=?').get(path).total,2);
  }
  const css=readFileSync('public/styles.css','utf8');
  assert.match(css,/\.post-card--ad > ins\.adsbygoogle\s*\{\s*width:\s*100%/);
  assert.match(css,/ins\.adsbygoogle\[data-ad-status="unfilled"\]/);
  assert.doesNotMatch(css,/\.ad-collapsed/);
});

function testCarousel(code) {
  let inView, active=false;
  const el={addEventListener(){},querySelector(){return this;},querySelectorAll(){return [this,this];}};
  const document={hidden:false,querySelector:()=>el,addEventListener(){}};
  class Observer { constructor(cb){inView=cb;} observe(target){assert.equal(target,el);} }
  runInNewContext(code, {document, window:{matchMedia:()=>({matches:false}),IntersectionObserver:Observer},
    IntersectionObserver:Observer,setInterval(){active=true;return 1;},clearInterval(){active=false;}});
  assert.equal(active,false);
  inView([{isIntersecting:true}]);assert.equal(active,true);
  inView([{isIntersecting:false}]);assert.equal(active,false);
}
