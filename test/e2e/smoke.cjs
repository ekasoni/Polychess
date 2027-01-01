// Test de fumée du front : vrai navigateur (Chromium), faux Supabase (web/dev/mock-supabase.js). Lance : node test/e2e/smoke.cjs
const { chromium } = require('playwright');
const http = require('node:http'); const fs = require('node:fs'); const path = require('node:path');
const WEB = path.resolve(__dirname, '../../web');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(WEB, p); if (!f.startsWith(WEB) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
const PUBLIC = ['/', '/classements', '/joueurs', '/joueurs/00000000-0000-0000-0000-000000000001', '/tournois', '/tournois/t-1', '/tournois/t-3', '/actualites', '/actualites/ouverture-saison', '/galeries', '/galeries/1', '/recompenses', '/club', '/connexion', '/academie', '/academie/puzzles', '/academie/videos', '/academie/parcours', '/academie/exercices', '/academie/lichess', '/academie/analyse', '/academie/entrainement', '/academie/parcours/tactique-essentielle'];
const PLAYER = ['/mon-espace', '/mon-espace/comptes', '/mon-espace/tournois', '/mon-espace/notifications'];
const ADMIN = ['/admin', '/admin/joueurs', '/admin/tournois', '/admin/tournois/1', '/admin/tournois/4', '/admin/anomalies', '/admin/recompenses', '/admin/synchronisation', '/admin/academie', '/admin/academie/cursus', '/admin/actualites', '/admin/galeries', '/admin/partenaires', '/admin/equipe', '/admin/a-propos', '/admin/parametres', '/admin/journal', '/admin/sauvegarde'];
(async () => {
  await new Promise((r) => server.listen(0, r)); const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch(); const failures = []; const shots = process.env.SHOTS;
  for (const [role, routes, w] of [['anon', PUBLIC, 1280], ['player', PLAYER, 1280], ['admin', ADMIN, 1280], ['anon', ['/', '/tournois', '/classements', '/academie/analyse', '/academie/entrainement'], 390]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: process.env.SCHEME ?? 'dark' });
    await ctx.addInitScript(`window.__MOCK_ROLE = ${JSON.stringify(role)};`);
    await ctx.route('**/*', async (route) => {
      const u = route.request().url();
      if (u.includes('supabase-js')) return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(WEB, 'dev/mock-supabase.js')) });
      if (u.startsWith('https://fonts.')) return route.fulfill({ contentType: 'text/css', body: '' });
      if (!u.startsWith(base)) return route.abort();
      return route.continue();
    });
    const page = await ctx.newPage(); const errs = [];
    page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(`console: ${m.text()}`); });
    for (const r of routes) {
      errs.length = 0; await page.goto(`${base}/#${r}`); await page.waitForTimeout(350);
      const info = await page.evaluate(() => ({ h1: document.querySelector('h1')?.textContent ?? '', alert: document.querySelector('#app .alert.bad')?.textContent ?? '', len: document.getElementById('app').innerText.length, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 }));
      const bad = errs.length || /introuvable/i.test(info.h1) || info.alert || info.len < 40 || info.overflow;
      if (bad) failures.push({ role, w, route: r, errs: [...errs], ...info });
      if (shots) await page.screenshot({ path: path.join(shots, `${role}-${w}-${r.replace(/\W+/g, '_') || 'home'}.png`) });
      console.log(`${bad ? 'FAIL' : 'ok  '} ${role}@${w} ${r}  «${info.h1.slice(0, 40)}»`);
    }
    await ctx.close();
  }
  await browser.close(); server.close();
  if (failures.length) { console.log('\n' + JSON.stringify(failures, null, 1)); process.exit(1); }
  console.log('\nTous les écrans se chargent sans erreur.');
})();
