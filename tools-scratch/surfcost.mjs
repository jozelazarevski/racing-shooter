/* RENDER COST OF THE SURFACE MAPS, per world.
 *
 * Headless swiftshader fps is NOT phone fps — do not quote it as one. What IS
 * exact here: texture count, program count, draw calls and triangles from
 * renderer.info, and the DELTA in frame cost between two builds measured the
 * same way on the same machine. Quote the deltas and the counts.
 *
 *   node tools-scratch/surfcost.mjs 1 4 37
 */
import { chromium } from 'playwright-core';
const BASE = process.env.BASE ?? 'http://127.0.0.1:8901';
const FRAMES = Number(process.env.FRAMES ?? 24);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/pw-browsers/chromium',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
const page = await b.newPage({ viewport: { width: 640, height: 360 } });
page.setDefaultTimeout(600000);
const rows = [];
for (const id of process.argv.slice(2).map(Number)) {
  await page.goto(`${BASE}/?level=${id}&go=1&unlockall=1`, { waitUntil: 'load', timeout: 600000 });
  const ok = await page.waitForFunction(() => window.__game?.track?.center && window.__game.player,
    undefined, { timeout: 600000 }).then(() => 1).catch(() => 0);
  if (!ok) { console.log(`SKIP ${id}`); continue; }
  const r = await page.evaluate(async (FRAMES) => {
    const g = window.__game, rend = g.renderer;
    // count the maps actually bound, by kind, across the built scene
    const maps = { map: 0, normalMap: 0, roughnessMap: 0, aoMap: 0, emissiveMap: 0 };
    const seenMat = new Set(); let mats = 0, flat = 0;
    g.track.group.traverse((o) => {
      const mm = o.material; if (!mm) return;
      for (const m of (Array.isArray(mm) ? mm : [mm])) {
        if (!m || seenMat.has(m.uuid)) continue;
        seenMat.add(m.uuid); mats++;
        if (m.flatShading) flat++;
        for (const k of Object.keys(maps)) if (m[k]) maps[k]++;
      }
    });
    // frame cost: wall clock across N composer renders, p50/p95.
    // info.render reflects only the LAST draw call, and with a composer that is
    // the output pass's single fullscreen triangle — 1 call, 1 triangle, which
    // says nothing. autoReset off + an explicit reset accumulates every pass of
    // one whole frame instead.
    rend.info.autoReset = false;
    const ts = [];
    let calls = 0, tris = 0;
    for (let i = 0; i < FRAMES; i++) {
      rend.info.reset();
      const t0 = performance.now();
      g.composer ? g.composer.render() : rend.render(g.scene, g.camera);
      await new Promise((res) => requestAnimationFrame(res));
      ts.push(performance.now() - t0);
      calls = rend.info.render.calls; tris = rend.info.render.triangles;
    }
    rend.info.autoReset = true;
    ts.sort((a, b2) => a - b2);
    const pct = (p) => +ts[Math.min(ts.length - 1, Math.floor(ts.length * p))].toFixed(2);
    const info = rend.info;
    return { name: g.track.level?.name ?? '?', mats, flat, maps,
      textures: info.memory.textures, geometries: info.memory.geometries,
      programs: info.programs?.length ?? 0, calls, tris,
      p50: pct(0.5), p95: pct(0.95) };
  }, FRAMES);
  rows.push({ id, ...r });
  console.log(`${String(id).padStart(2)} ${r.name.padEnd(18)} tex ${String(r.textures).padStart(4)}  prog ${String(r.programs).padStart(3)}  `
    + `calls ${String(r.calls).padStart(4)}  tris ${String(Math.round(r.tris / 1000)).padStart(5)}k  `
    + `frame p50 ${String(r.p50).padStart(7)} p95 ${String(r.p95).padStart(7)} ms  `
    + `| mats ${r.mats} (${r.flat} flat)  n:${r.maps.normalMap} r:${r.maps.roughnessMap} ao:${r.maps.aoMap}`);
}
console.log('\nJSON ' + JSON.stringify(rows));
await b.close();
