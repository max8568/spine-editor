const { chromium } = require('playwright-core'),
  fs = require('fs'),
  assert = require('node:assert/strict');
const read = (name) => fs.readFileSync(name, 'utf8');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
    const errors = [];
    page.on('pageerror', (e) => {
      errors.push(e);
      console.log(e);
    });
    page.on('console', (x) => console.log(x.text()));
    const msg = {
      type: 'project',
      name: 'Orbit.json',
      json: read('sample/Orbit.json'),
      atlas: read('sample/Orbit.atlas'),
      pages: {
        'Orbit.png': 'data:image/png;base64,' + fs.readFileSync('sample/Orbit.png').toString('base64'),
      },
    };
    await page.addInitScript((m) => {
      window.chrome ??= {};
      window.chrome.webview = {
        addEventListener: (type, f) => (window.receive = f),
        postMessage: (obj) => {
          if (obj.type === 'ready') receive({ data: m });
          if (obj.type === 'save') window.output = JSON.parse(obj.data);
        },
      };
    }, msg);
    await page.goto(require('url').pathToFileURL(process.cwd() + '/src/ui/index.html').href);
    await page.waitForTimeout(350);
    const click = (id) => page.locator('#' + id).click({ timeout: 2500 });
    const edit = async (selector, v) => {
      let el = page.locator(selector);
      await el.fill(String(v));
      await el.press('Enter');
    };
    const run = (code) => page.evaluate(code);
    assert.equal(await run('items.length'), 9);
    assert.equal(await run('rig.notes.size'), 0);
    await page.screenshot({ path: 'checks/editor.png' });
    const f = await page.locator('.key').nth(1).boundingBox();
    const rail = await page.locator('#rail').boundingBox();
    await page.mouse.move(f.x + f.width / 2, f.y + f.height / 2);
    await page.mouse.down();
    await page.mouse.move(rail.x + 24 + 0.2 * (rail.width - 48), f.y + f.height / 2, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(80);
    assert.equal(await run('keys("rotate")[1].time'), 0.4);
    await click('undo');
    assert.equal(await run('keys("rotate")[1].time'), 0.25);
    await click('play');
    await page.waitForTimeout(260);
    await click('play');
    assert.ok(await run('t>0'));
    await edit('#time', 0.4);
    await edit('[aria-label="旋轉"]', 60);
    await click('save');
    assert.equal(await run("output.animations.wave.bones['hand.R'].rotate.find(k=>k.time===.4).value"), 12);
    await page.selectOption('#curve', 'stepped');
    await click('undo');
    assert.equal(await run('current("rotate").curve'), undefined);
    await click('redo');
    assert.equal(await run('current("rotate").curve'), 'stepped');
    await click('deleteKey');
    assert.equal(await run('keys("rotate").length'), 9);
    await click('first');
    await click('move');
    const pos = await run('screen(map.get("hand.R").world.transformPoint())');
    const rect = await page.locator('#canvas').boundingBox();
    await page.mouse.move(rect.x + pos.x, rect.y + pos.y);
    await page.mouse.down();
    await page.mouse.move(rect.x + pos.x + 23, rect.y + pos.y - 20, { steps: 5 });
    await page.mouse.up();
    assert.equal(await run('keys("translate").length'), 1);
    await click('undo');
    assert.equal(await run('keys("translate").length'), 0);
    await click('setup');
    await edit('[aria-label="位置X"]', 50);
    await click('save');
    assert.equal(await run('output.bones[7].x'), 50);
    await click('animate');
    await click('newclip');
    await edit('#animName', 'idle');
    await click('key-rotate');
    await edit('#time', 1.5);
    await edit('[aria-label="旋轉"]', 90);
    await click('save');
    assert.equal(await run('output.animations.idle.bones["hand.R"].rotate[1].value'), 42);
    await page.evaluate(async (msg) => {
      await window.receive({ data: { ...msg, json: JSON.stringify(output) } });
    }, msg);
    await page.waitForTimeout(150);
    await page.selectOption('#clip', 'idle');
    await edit('#time', 1.5);
    assert.equal(await run("map.get('hand.R').rotation"), 90);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 984, height: 651 });
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'checks/compact.png' });
    assert.equal(await run('document.body.scrollWidth'), 984);
    const old = JSON.parse(msg.json);
    old.skeleton.spine = '3.8.99';
    old.skins = { default: old.skins[0].attachments };
    old.animations = { idle: { bones: { 'hand.R': { rotate: [{ angle: 10 }, { time: 2, angle: 50 }] } } } };
    await page.evaluate((msg) => window.receive({ data: msg }), { ...msg, json: JSON.stringify(old) });
    await page.waitForTimeout(150);
    await edit('#time', 1);
    assert.equal(await run("map.get('hand.R').rotation"), 78);
    await edit('[aria-label="旋轉"]', 100);
    await click('save');
    assert.equal(await run('output.animations.idle.bones["hand.R"].rotate[1].angle'), 52);
    const extra = await page.evaluate(() => {
      const images = new Map([['Orbit.png', rig.regions.get('body')()]]);
      const regions = readAtlas(
        'Orbit.png\nsize: 140,126\npart\n  rotate: true\n  xy: 10,12\n  size: 24,40\n  orig: 30,50\n  offset: 3,4\n',
        images,
        new Set(),
      );
      const part = regions.get('part')();
      const point = meshPoints(
        { uvs: [0, 1], vertices: [2, 0, 0, 0, 0.25, 1, 2, 4, 0.75] },
        new DOMMatrix(),
        [new DOMMatrix(), new DOMMatrix().translate(2, 4)],
      )[0];
      const interp = valueAt(
        [
          { time: 0, value: 0, curve: [0.3, 3, 0.7, 7] },
          { time: 1, value: 10 },
        ],
        0.5,
        'value',
        0,
        false,
      );
      return [part.width, part.height, point.x, point.y, Math.round(interp)];
    });
    assert.deepEqual(extra, [30, 50, 3, 6, 5]);
    assert.equal(errors.length, 0);
    console.log('editor checks passed');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
