const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { siteMetadata, dateSitemap } = require('./site-metadata');

function assemble(options) {
    const appIndex = path.join(options.app, 'index.html');
    if (!fs.existsSync(appIndex) || !fs.statSync(appIndex).isFile()) {
        throw new Error(`Client build is missing: ${appIndex}. Run npm run build:app first.`);
    }
    if (!fs.existsSync(options.admin) || !fs.statSync(options.admin).isDirectory()) {
        throw new Error(`Admin build is missing: ${options.admin}. Run npm run build:admin first.`);
    }
    const output = path.resolve(options.output);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const workspace = fs.mkdtempSync(path.join(path.dirname(output), `.${path.basename(output)}-stage-`));
    const staged = path.join(workspace, 'next');
    const previous = path.join(workspace, 'previous');
    let published = false;
    try {
        assembleInto({ ...options, output: staged });
        if (fs.existsSync(output)) fs.renameSync(output, previous);
        try {
            fs.renameSync(staged, output);
            published = true;
        } catch (error) {
            if (fs.existsSync(previous)) fs.renameSync(previous, output);
            throw error;
        }
    } finally {
        // If rollback itself fails, retain the previous site for manual recovery.
        if (published || !fs.existsSync(previous)) fs.rmSync(workspace, { recursive: true, force: true });
    }
}

function assembleInto({ app, admin, meta, assets, staticDir, output }) {
    fs.mkdirSync(output, { recursive: true });
    fs.cpSync(admin, output, { recursive: true });
    fs.cpSync(staticDir, output, { recursive: true });
    function collect(directory, relative = '') {
        return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
            if (!relative && ['index.html', '.trunk-lock', 'tg', 'timelapse'].includes(entry.name)) return [];
            const name = path.join(relative, entry.name);
            if (entry.isDirectory()) return collect(path.join(directory, entry.name), name);
            return entry.isFile() ? [name] : [];
        });
    }
    const names = collect(app).sort();
    const hash = createHash('sha256');
    for (const name of names) {
        hash.update(name);
        hash.update(fs.readFileSync(path.join(app, name)));
    }
    const version = hash.digest('hex').slice(0, 16);
    const assetPath = `/app/${version}`;
    for (const base of [output, path.join(output, 'tg')]) {
        const directory = path.join(base, assetPath);
        fs.mkdirSync(directory, { recursive: true });
        for (const name of names) {
            const target = path.join(directory, name);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.copyFileSync(path.join(app, name), target);
        }
    }
    let appHtml = siteMetadata(fs.readFileSync(path.join(app, 'index.html'), 'utf8'));
    appHtml = appHtml.replace(/<base\s+href=["'][^"']*["']\s*\/?\s*>/i, `<base href="${assetPath}/">`);
    appHtml = appHtml.replace(/<meta\s+name=["']site-base["']\s+content=["'][^"']*["']\s*\/?\s*>/i, '<meta name="site-base" content="/">');
    for (const name of names) appHtml = appHtml.replaceAll(`/${name}`, `${assetPath}/${name}`);
    for (const route of ['', 'tg', 'timelapse']) {
        const source = siteMetadata(fs.readFileSync(path.join(meta, route, 'index.html'), 'utf8'));
        const tags = source.match(/<meta\b[^>]*>|<link\b[^>]*>|<title>[\s\S]*?<\/title>|<script\s+type="application\/ld\+json">[\s\S]*?<\/script>/gi) || [];
        const retained = tags.filter(tag => !/^<title>/i.test(tag) && !/^<meta\s+(?:charset\b|name="viewport")/i.test(tag) && !/^<link\b[^>]*\srel=["']?stylesheet\b/i.test(tag));
        const metadata = retained.join('\n    ').replace(/href="(?:\.\.\/)+assets\/([\w.-]+)"/g, (_, filename) => {
            fs.copyFileSync(path.join(assets, filename), path.join(output, filename));
            return `href="/${filename}"`;
        });
        const title = source.match(/<title>[\s\S]*?<\/title>/i)?.[0];
        let html = appHtml.replace(/<title>[\s\S]*?<\/title>/i, current => `${title || current}\n    ${metadata}`);
        const content = source.match(/<article\b[^>]*\bid="about-content"[^>]*>[\s\S]*?<\/article>/i)?.[0];
        if (content) html = html.replace(/<article\b[^>]*\bid="about-content"[^>]*>[\s\S]*?<\/article>/i, () => content);
        const directory = path.join(output, route);
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, 'index.html'), html);
    }
    const sitemap = path.join(output, 'sitemap.xml');
    if (fs.existsSync(sitemap)) fs.writeFileSync(sitemap, dateSitemap(fs.readFileSync(sitemap, 'utf8')));
}

if (require.main === module) {
    const root = path.resolve(__dirname, '..');
    try {
        assemble({ app: path.join(root, 'apps/app/dist'), admin: path.join(root, 'apps/admin/dist'),
            meta: path.join(root, 'apps/app/metadata'), assets: path.join(root, 'assets'),
            staticDir: path.join(root, 'static'), output: path.join(root, 'dist-release') });
    } catch (error) {
        console.error(`Site assembly failed: ${error.message}`);
        process.exitCode = 1;
    }
}
module.exports = { assemble };
