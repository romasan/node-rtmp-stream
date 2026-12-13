const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { assemble } = require('../assemble-site');
test('publishes Slint routes, admin, and assets for a separate Telegram host', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-site-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (name, text) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  put('app/index.html', '<html><head><title>PIXEL BATTLE · Пиксель Батл %Y_S_E%</title><base href="/"><meta name="site-base" content=""></head><body><script src="/app.js"></script>wasm</body></html>');
  put('app/app.js', 'js');
  put('app/snippets/example.js', 'snippet');
  put('app/tg/index.html', 'standalone route');
  put('app/app.wasm', 'wasm');
  put('admin/qq/index.html', 'admin');
  for (const route of ['', 'tg/', 'timelapse/']) put(`meta/${route}index.html`, `<title>Pixel ${route || 'game'}</title><meta name="description" content="game">`);
  put('static/sitemap.xml', 'DATETIME');
  fs.mkdirSync(path.join(root, 'assets'));
  assemble({ app: path.join(root, 'app'), admin: path.join(root, 'admin'), meta: path.join(root, 'meta'), assets: path.join(root, 'assets'), staticDir: path.join(root, 'static'), output: path.join(root, 'output') });
  for (const route of ['', 'tg/', 'timelapse/']) {
    const html = fs.readFileSync(path.join(root, `output/${route}index.html`), 'utf8');
    assert.match(html, /wasm/); assert.match(html, /description/);
    assert.ok(html.includes(`<title>Pixel ${route || 'game'}</title>`));
    assert.equal((html.match(/<title>/g) || []).length, 1);
  }
  assert.equal(fs.readFileSync(path.join(root, 'output/qq/index.html'), 'utf8'), 'admin');
  const html = fs.readFileSync(path.join(root, 'output/index.html'), 'utf8');
  const match = html.match(/src="(\/app\/[^/]+\/app\.js)"/);
  assert.ok(match, 'application assets use a content-versioned path');
  const assetDir = path.dirname(match[1]);
  assert.ok(html.includes(`<base href="${assetDir}/">`));
  assert.ok(html.includes('<meta name="site-base" content="/">'));
  assert.equal(fs.readFileSync(path.join(root, 'output', assetDir, 'app.wasm'), 'utf8'), 'wasm');
  assert.equal(fs.readFileSync(path.join(root, 'output/tg', assetDir, 'app.wasm'), 'utf8'), 'wasm');
  assert.equal(fs.readFileSync(path.join(root, 'output', assetDir, 'snippets/example.js'), 'utf8'), 'snippet');
});

test('publishes route-specific SEO content and consistent canonical URLs from real templates', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-seo-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.resolve(__dirname, '../..');
  for (const directory of ['app', 'admin']) fs.mkdirSync(path.join(root, directory));
  const template = fs.readFileSync(path.join(repo, 'apps/app/index.html'), 'utf8')
    .replace(/<base data-trunk-public-url\s*\/>/, '<base href="/">');
  fs.writeFileSync(path.join(root, 'app/index.html'), template);
  for (const name of ['logo.svg', '404.webp', 'about.svg']) {
    fs.copyFileSync(path.join(repo, 'assets', name), path.join(root, 'app', name));
  }
  fs.copyFileSync(path.join(repo, 'assets/fonts/CustomFont.ttf'), path.join(root, 'app/CustomFont.ttf'));
  assemble({ app: path.join(root, 'app'), admin: path.join(root, 'admin'),
    meta: path.join(repo, 'apps/app/metadata'), assets: path.join(repo, 'assets'),
    staticDir: path.join(repo, 'static'), output: path.join(root, 'output') });
  const main = fs.readFileSync(path.join(root, 'output/index.html'), 'utf8');
  const replay = fs.readFileSync(path.join(root, 'output/timelapse/index.html'), 'utf8');
  for (const [html, route] of [[main, ''], [replay, 'timelapse/']]) {
    assert.equal((html.match(/<title>/g) || []).length, 1);
    assert.equal((html.match(/<h1>/g) || []).length, 1);
    assert.match(html, new RegExp(`<link rel="canonical" href="https://pixelbattles\\.ru/${route}">`));
    assert.doesNotMatch(html, /www\.pixelbattles\.ru|%Y_S_E%/);
    assert.match(html, /<details id="about">/);
    assert.match(html, /<a href="\/">/);
    assert.match(html, /<a href="\/timelapse\/">/);
    assert.match(html, /<noscript>/);
    const base = html.match(/<base href="([^"]+)"/)[1];
    for (const name of ['logo.svg', '404.webp', 'about.svg', 'CustomFont.ttf']) assert.ok(fs.existsSync(path.join(root, 'output', base, name)));
  }
  assert.match(main, /<h1>Пиксель Батл — рисуйте вместе/);
  assert.match(replay, /<h1>Таймлапсы Пиксель Батла/);
  assert.doesNotMatch(replay, /<h1>Пиксель Батл — рисуйте вместе/);
  assert.match(replay, /<title>Таймлапсы Пиксель Батла/);
  const description = html => html.match(/<meta name="description" content="([^"]+)"/)[1];
  assert.notEqual(description(main), description(replay));
  assert.match(description(replay), /Таймлапсы/);
  const schema = JSON.parse(main.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(schema.url, 'https://pixelbattles.ru/');
  for (const name of ['robots.txt', 'sitemap.xml']) {
    const source = fs.readFileSync(path.join(root, 'output', name), 'utf8');
    assert.doesNotMatch(source, /www\.pixelbattles\.ru|DATETIME/);
    assert.match(source, /https:\/\/pixelbattles\.ru\//);
  }
});
