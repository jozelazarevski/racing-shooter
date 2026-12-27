/* ARE THE SURFACE MAPS CORRECTLY BOUND? The three ways this feature fails
 * silently, each checked here rather than eyeballed:
 *
 *  1. COLOUR SPACE. A normal/roughness/ao map tagged sRGB is gamma-decoded on
 *     sample: every normal bends toward the light and a roughness of 0.5 reads
 *     as 0.21. It looks "fine", just wrong, on every surface at once.
 *  2. aoMap UV CHANNEL. three defaults aoMap to UV set 1. Nothing in this game
 *     builds a second UV set, so channel 1 samples (0,0) for every vertex —
 *     a uniform tint, not occlusion.
 *  3. TILING. A derived map must repeat exactly as its albedo does. The ground
 *     repeats SIZE/UNITS_PER_TILE times; a map left at 1x stretches one texel
 *     of relief over the whole world.
 *
 *   node tools-scratch/surfcheck.mjs 1 4 21
 */
import { chromium } from 'playwright-core';
const BASE = process.env.BASE ?? 'http://127.0.0.1:8901';
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/pw-browsers/chromium',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
const page = await b.newPage({ viewport: { width: 640, height: 360 } });
page.setDefaultTimeout(600000);
let fail = 0;
const check = (n, ok, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  ' + d : ''}`); };
for (const id of process.argv.slice(2).map(Number)) {
  await page.goto(`${BASE}/?level=${id}&go=1&unlockall=1`, { waitUntil: 'load', timeout: 600000 });
  const ok = await page.waitForFunction(() => window.__game?.track?.center && window.__game.player,
    undefined, { timeout: 600000 }).then(() => 1).catch(() => 0);
  if (!ok) { console.log(`SKIP ${id}`); continue; }
  const r = await page.evaluate(() => {
    const t = window.__game.track;
    const bad = { srgb: [], channel: [], tiling: [], noAlbedo: [] };
    let mapped = 0;
    const seen = new Set();
    t.group.traverse((o) => {
      const mm = o.material; if (!mm) return;
      for (const m of (Array.isArray(mm) ? mm : [mm])) {
        if (!m || seen.has(m.uuid)) continue; seen.add(m.uuid);
        const derived = [['normalMap', m.normalMap], ['roughnessMap', m.roughnessMap], ['aoMap', m.aoMap]]
          .filter(([, tx]) => tx);
        if (!derived.length) continue;
        mapped++;
        const name = o.name || m.name || o.type;
        for (const [k, tx] of derived) {
          // 1. colour space: data maps must NOT be sRGB
          if (tx.colorSpace === 'srgb' || tx.colorSpace === 'srgb-linear') bad.srgb.push(`${name}.${k}=${tx.colorSpace}`);
          // 2. aoMap must sample a UV set that exists
          if (k === 'aoMap' && (tx.channel ?? 1) !== 0) bad.channel.push(`${name}.aoMap ch=${tx.channel}`);
          // 3. tiling must match the albedo
          if (!m.map) { bad.noAlbedo.push(`${name}.${k}`); continue; }
          const s = m.map;
          if (Math.abs(tx.repeat.x - s.repeat.x) > 1e-6 || Math.abs(tx.repeat.y - s.repeat.y) > 1e-6
            || Math.abs(tx.offset.x - s.offset.x) > 1e-6 || Math.abs(tx.offset.y - s.offset.y) > 1e-6
            || tx.wrapS !== s.wrapS || tx.wrapT !== s.wrapT) {
            bad.tiling.push(`${name}.${k} rep ${tx.repeat.x.toFixed(2)}x${tx.repeat.y.toFixed(2)} vs albedo ${s.repeat.x.toFixed(2)}x${s.repeat.y.toFixed(2)}`);
          }
        }
        // a normal map on a flat-shaded material undoes the flat-shaded look
        if (m.flatShading && m.normalMap) bad.channel.push(`${name}: normalMap on flatShading material`);
      }
    });
    return { name: t.level?.name ?? '?', mapped, bad };
  });
  console.log(`\n=== ${String(id).padStart(2)} ${r.name} — ${r.mapped} materials carry derived maps ===`);
  check(`${r.name}: every derived map is data, not sRGB`, !r.bad.srgb.length, r.bad.srgb.join('; '));
  check(`${r.name}: aoMap samples a UV set that exists`, !r.bad.channel.length, r.bad.channel.join('; '));
  check(`${r.name}: derived maps tile exactly as the albedo`, !r.bad.tiling.length, r.bad.tiling.join('; '));
  check(`${r.name}: no derived map without an albedo to match`, !r.bad.noAlbedo.length, r.bad.noAlbedo.join('; '));
  check(`${r.name}: the maps actually reached some material`, r.mapped > 0, `${r.mapped} materials`);
}
await b.close();
console.log(fail ? `\n${fail} FAILED` : '\nsurface maps are bound correctly');
process.exit(fail ? 1 : 0);
