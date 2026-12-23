// End-to-end checks of the AI commands: node checks/agent.cjs [path to SpineEditor.exe]
const { execFile } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const exe = path.resolve(process.argv[2] || 'release/SpineEditor.exe');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-agent-'));
const file = (name) => path.join(dir, name);
const orbit = 'sample/Orbit.json',
  atlas = 'sample/Orbit.atlas';
let count = 0;
const run = (...args) =>
  new Promise((resolve, reject) => {
    execFile(exe, args, { encoding: 'utf8', timeout: 90000 }, (error, stdout) => {
      try {
        const out = JSON.parse(stdout);
        assert.equal(error?.code ?? 0, out.ok ? 0 : 1);
        resolve(out);
      } catch (e) {
        reject(Error(`${args.join(' ')}\n${stdout}\n${e.message}`));
      }
    });
  });
async function ok(...args) {
  const out = await run(...args);
  assert.ok(out.ok, args.join(' ') + '\n' + out.error);
  return out;
}
async function fails(pattern, ...args) {
  const out = await run(...args);
  assert.equal(out.ok, false, args.join(' '));
  assert.match(out.error, pattern);
}
function edits(list) {
  const name = file(`edits${count++}.json`);
  fs.writeFileSync(name, JSON.stringify(list));
  return name;
}
const png = (name) => {
  const b = fs.readFileSync(file(name));
  assert.equal(b.toString('latin1', 1, 4), 'PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};
const list = edits([
  { op: 'set', animation: 'wave', bone: 'hand.R', time: 0.4, rotation: 75, x: 70, curve: 'stepped' },
  { op: 'create', animation: '待機' },
  { op: 'set', animation: '待機', bone: 'head', time: 0, rotation: 4 },
  { op: 'set', animation: '待機', bone: 'head', time: 1, rotation: 14, scaleX: 2 },
  { op: 'remove', animation: 'wave', bone: 'hand.R', time: 0.25, track: 'rotate' },
  { op: 'setup', bone: 'signal', rotation: 20 },
]);

async function checkEdit() {
  const info = await ok('info', orbit);
  assert.equal(info.bones.length, 10);
  assert.equal(info.bones.find((b) => b.name === 'hand.R').rotation, 48);
  assert.ok(info.animations.some((a) => a.name === 'wave' && a.bones.includes('hand.R')));
  assert.equal(path.basename(info.atlas), 'Orbit.atlas');

  // Values are absolute poses; the file stores offsets from the setup pose.
  const out = file('new.json');
  assert.equal((await ok('edit', orbit, list, '--out', out)).applied, 6);
  const data = JSON.parse(fs.readFileSync(out, 'utf8'));
  const hand = data.animations.wave.bones['hand.R'];
  assert.deepEqual(
    hand.rotate.find((k) => k.time === 0.4),
    { time: 0.4, value: 27, curve: 'stepped' },
  );
  assert.ok(!hand.rotate.some((k) => k.time === 0.25));
  assert.deepEqual(hand.translate, [{ time: 0.4, x: 8, y: 0, curve: 'stepped' }]);
  assert.deepEqual(data.animations['待機'].bones.head.scale, [{ time: 1, x: 2, y: 1 }]);
  assert.equal(data.bones.find((b) => b.name === 'signal').rotation, 20);
  const wave = await ok('info', out, '--atlas', atlas, '--anim', 'wave');
  assert.equal(wave.bones['hand.R'].rotate.find((k) => k.time === 0.4).rotation, 75);
  assert.equal((await ok('info', out, '--anim', '待機')).duration, 1);
  await fails(/--force/, 'edit', orbit, list, '--out', out);
  await ok('edit', orbit, list, '--out', out, '--force');
}
// Mistakes stop the command, and nothing is written.
const key = { op: 'set', animation: 'wave', bone: 'hand.R', time: 0.4 };
const mistakes = [
  [{ ...key, bone: 'hand.r', rotation: 1 }, /第 1 筆.*hand\.R/],
  [{ ...key, animation: 'wav', rotation: 1 }, /wave/],
  [{ ...key, angle: 1 }, /angle/],
  [{ ...key, rotation: '75' }, /rotation/],
  [{ ...key, time: -1, rotation: 1 }, /time/],
  [key, /rotation/],
  [{ op: 'remove', animation: 'wave', bone: 'hand.R', time: 0.33, track: 'rotate' }, /0\.25/],
  [{ op: 'create', animation: 'wave' }, /wave/],
];
const checkMistakes = (from) => async () => {
  for (let i = from; i < mistakes.length; i += 2) {
    const out = file(`bad${i}.json`);
    await fails(mistakes[i][1], 'edit', orbit, edits([mistakes[i][0]]), '--out', out);
    assert.ok(!fs.existsSync(out));
  }
};
async function checkArguments() {
  await fails(/原始/, 'edit', orbit, list, '--out', orbit, '--force');
  await fails(/--out/, 'edit', orbit, list);
  await fails(/--tiem/, 'render', orbit, '--tiem', '0', '--out', file('x.png'));
  await fails(/missing/, 'info', file('missing.json'));
}
async function checkRender() {
  const sheet = await ok(
    'render',
    orbit,
    '--anim',
    'wave',
    '--time',
    '0,0.25,0.5',
    '--out',
    file('sheet.png'),
  );
  assert.deepEqual(sheet.times, [0, 0.25, 0.5]);
  assert.deepEqual(png('sheet.png'), [sheet.width, sheet.height]);
  const auto = await ok(
    'render',
    orbit,
    '--anim',
    'wave',
    '--bones',
    '--size',
    '240',
    '--out',
    file('auto.png'),
  );
  assert.equal(auto.times.length, 8);
  assert.equal((await ok('render', orbit, '--out', file('setup.png'))).animation, null);
}
async function checkProject() {
  const project = 'sample/Symbols/Symbols.spine';
  if (!fs.existsSync(project)) return;
  const { skeletons } = await ok('info', project);
  const name = skeletons.at(-1);
  assert.equal((await ok('info', project, '--skeleton', name)).skeleton, name);
  const out = file('skeleton.json');
  const last = skeletons.findLast((s) => s.startsWith('Symbol_'));
  const { bones } = await ok('info', project, '--skeleton', last);
  const setup = edits([{ op: 'setup', bone: bones[0].name, rotation: 5 }]);
  await ok('edit', project, setup, '--skeleton', last, '--out', out);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(out, 'utf8')).bones.map((b) => b.name),
    bones.map((b) => b.name),
  );
  await ok('render', project, '--skeleton', last, '--out', file('skeleton.png'));
  const other = await ok('render', project, '--out', file('default.png'));
  assert.ok(
    other.width && !fs.readFileSync(file('skeleton.png')).equals(fs.readFileSync(file('default.png'))),
  );
  await fails(/找不到骨架/, 'info', project, '--skeleton', name + 'x');
}

(async () => {
  const original = fs.readFileSync(orbit, 'utf8');
  try {
    // Independent groups run together. This also covers several commands at once.
    const results = await Promise.allSettled(
      [checkEdit, checkMistakes(0), checkMistakes(1), checkArguments, checkRender, checkProject].map((f) =>
        f(),
      ),
    );
    for (const r of results) if (r.status === 'rejected') console.error(r.reason);
    assert.ok(results.every((r) => r.status === 'fulfilled'));
    assert.equal(fs.readFileSync(orbit, 'utf8'), original);
    console.log('agent checks passed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
