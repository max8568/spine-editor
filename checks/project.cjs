const { chromium } = require('playwright-core');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { inflateRawSync } = require('node:zlib');
const { pathToFileURL } = require('node:url');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const root = 'sample/Symbols/';
    await page.exposeFunction('imagesFor', (names) =>
      Object.fromEntries(
        names
          .filter((name) => {
            assert.ok(!name.includes('..') && !name.includes(':'));
            return fs.existsSync(root + 'Images/' + name + '.png');
          })
          .map((name) => {
            return [
              name,
              'data:image/png;base64,' + fs.readFileSync(root + 'Images/' + name + '.png').toString('base64'),
            ];
          }),
      ),
    );
    await page.addInitScript(() => {
      window.chrome ??= {};
      window.chrome.webview = {
        addEventListener: (_, cb) => (window.receive = cb),
        postMessage: async (m) => {
          if (m.type === 'images') receive({ data: { type: 'images', pages: await imagesFor(m.names) } });
          if (m.type === 'save') window.output = m;
        },
      };
    });
    await page.goto(pathToFileURL(process.cwd() + '/src/ui/index.html').href);
    const run = (code) => page.evaluate(code);
    const ready = async () => {
      await page.waitForFunction(() => !document.body.inert, null, { timeout: 5000 });
      assert.equal(await run("$('message').open ? $('details').textContent : ''"), '');
    };
    const open = async (m) => {
      await page.evaluate((m) => receive({ data: { type: 'project', ...m } }), m);
      await ready();
    };
    for (const [name, n] of [
      ['Symbols.spine', 13],
      ['Symbols_Part.spine', 11],
    ]) {
      const bytes = inflateRawSync(fs.readFileSync(root + name));
      await open({ name, binary: bytes.toString('base64') });
      assert.equal(await page.locator('#skeleton option').count(), n);
      assert.deepEqual(await run('[currentSkeleton[1],map.size,rig.data.skeleton.fps,clip,end]'), [
        'Symbol_08',
        44,
        60,
        'Win',
        1.5,
      ]);
      assert.ok(await run('items.some(i=>i.mesh)'));
      assert.ok(await run('items.some(i=>i.mask)'));
      assert.ok(await run("Math.abs(map.get('Body2').b.x-24.01738) < 0.0001"));
      if (process.argv.includes('--preview')) await page.screenshot({ path: 'src/bin/verify/' + name + '.png' });
      for (let index = 0; index < n; index++) {
        await page.selectOption('#skeleton', { index });
        await ready();
        assert.equal(await run("$('skeleton').selectedIndex"), index);
        const result = await run(`Object.values(rig.data.animations).every(a=>
          [0,duration(a)/2,duration(a)].every(t=>{
            const items=itemsAt(rig,skin,a,t,pose(rig,a,t));
            return items.every(item=>item.pts.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)));
          }))`);
        assert.ok(result, name + ' skeleton ' + index);
        if (name === 'Symbols_Part.spine' && index === 0)
          assert.ok(
            await run("!rig.regions.size && showBones && rig.notes.has('缺少圖片 _Temp/12_CollectWin2')"),
          );
        else assert.ok(await run('rig.regions.size>0'));
      }
      await page.selectOption('#skeleton', 'Symbol_00');
      await ready();
      assert.deepEqual(await run('[map.size,items.length,end]'), [4, 1, 1.5]);
      assert.ok(await run('hit(W/2+view.z*15,H/2)'));
      await page.click('#setup');
      await run("fields.rotation.value=47; fields.rotation.dispatchEvent(new Event('change'))");
      page.once('dialog', (dlg) => dlg.dismiss());
      await page.selectOption('#skeleton', 'Symbol_04');
      assert.equal(await run('currentSkeleton[1]'), 'Symbol_00');
      await page.click('#save');
      const saved = await run('output');
      assert.equal(saved.skeleton, 'Symbol_00');
      await open({ name: 'copy.json', json: saved.data, loose: true });
      assert.ok(await run("$('projectRow').hidden"));
      assert.deepEqual(await run("[map.get('root').rotation,items.length]"), [47, 1]);
      await run("receive({data:{type:'project',binary:'AAAA',name:'bad.spine'}})");
      assert.ok(await run("$('message').open"));
      assert.equal(await run("map.get('root').rotation"), 47);
      await page.click('#message button');
      console.log(name, n, 'skeletons passed');
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
