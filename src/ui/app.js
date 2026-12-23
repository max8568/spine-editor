'use strict';
const $ = (id) => document.getElementById(id);
const paths = {
  undo: 'M9 5 3 11l6 6M4 11h10q7 0 7 8',
  redo: 'M15 5l6 6-6 6M20 11H10q-7 0-7 8',
  folder: 'M3 19V5h7l2 3h9v3H6l-3 8h16l3-8',
  save: 'M4 3h13l4 4v14H3V3h1M8 3v6h8V3M7 21v-8h10v8',
  search: 'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  bone: 'M4 17 15 4l5 5L7 20ZM4 17l3 3M15 4l3-2 4 4-2 3',
  move: 'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3',
  rotate: 'M4 10a8 8 0 1 1 1 7M3 4v7h7',
  grid: 'M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18',
  plus: 'M4 12h16M12 4v16',
  minus: 'M4 12h16',
  fit: 'M3 9V3h6M15 3h6v6M3 15v6h6M21 15v6h-6M8 8h8v8H8Z',
  first: 'M6 5v14M19 5 9 12l10 7Z',
  play: 'M6 4v16l14-8Z',
  pause: 'M8 5v14M16 5v14',
  loop: 'M3 10V8q0-3 3-3h15l-3-3M21 5l-3 3M21 14v2q0 3-3 3H3l3 3M3 19l3-3',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.5',
  diamond: 'M12 3l9 9-9 9-9-9Z',
  scale: 'M4 4h16v16H4zM4 13h7v7M13 11l7-7',
};
function icon(key, fill = false) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML =
    '<path d="' +
    paths[key] +
    '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="' +
    (fill ? 'currentColor' : 'none') +
    '"/>';
  return s;
}
document.querySelectorAll('[data-icon]').forEach((e) => e.prepend(icon(e.dataset.icon)));
const send = (type, args = {}) => window.chrome.webview.postMessage({ type, ...args });
function element(tag, cls = '', text = '') {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}
function active(id, yes) {
  $(id).classList.toggle('active', yes);
  $(id).setAttribute('aria-pressed', String(yes));
}
function status(text) {
  $('status').textContent = text;
  $('status').title = text;
}
function notice(title, body) {
  $('heading').textContent = title;
  $('details').textContent = body;
  if (!$('message').open) $('message').showModal();
}
const groups = [
  ['translate', '位置', 'move', ['x', 'y']],
  ['rotate', '旋轉', 'rotate', ['rotation']],
  ['scale', '縮放', 'scale', ['sx', 'sy']],
];
const canvas = $('canvas'),
  ctx = canvas.getContext('2d');
let rig,
  fileName,
  saved = '',
  undo = [],
  redo = [],
  edited = false;
let selected,
  skin,
  clip,
  setup = false,
  track = 'rotate',
  tool = 'rotate',
  showGrid = true,
  showBones = false,
  loop = true;
let t = 0,
  span = 2,
  end = 0,
  playing = false,
  raf = 0,
  prev = 0,
  drag = null,
  seek = false;
let map,
  items,
  view = { x: 0, y: 0, z: 1 },
  W,
  H,
  dpr,
  theme;
const anim = () => (setup ? null : get(rig.data.animations, clip));
const bone = () => rig.data.bones.find((b) => b.name === selected);
const tracks = () => get(anim()?.bones, selected);
const keys = (k) => tracks()?.[k] || [];
const current = (k) => keys(k).find((f) => same(at(f), t));
const locked = (k) => !!(tracks()?.[k + 'x'] || tracks()?.[k + 'y']);
const safeSet = (o, k, val) =>
  Object.defineProperty(o, k, { value: val, writable: true, enumerable: true, configurable: true });
function options(id, list, key) {
  $(id).replaceChildren(...list.map((x) => new Option(x, x)));
  $(id).value = key;
  $(id).disabled = !list.length;
}
function refreshLists() {
  options('clip', Object.keys(rig.data.animations || {}), clip);
  options('skin', rig.skins, skin);
  $('slots').textContent = rig.data.slots?.length || 0;
  $('regions').textContent = rig.regions.size;
  $('count').textContent = rig.data.bones.length;
  $('ver').textContent = rig.data.skeleton?.spine ? 'v' + rig.data.skeleton.spine : '';
  $('file').textContent = fileName + (edited ? ' *' : '');
  $('undo').disabled = !undo.length;
  $('redo').disabled = !redo.length;
}
let project, currentSkeleton, receiveImages;
function requestImages(data) {
  const names = new Set();
  const skins = Array.isArray(data.skins)
    ? data.skins.map((s) => s.attachments)
    : Object.values(data.skins || {});
  for (const skin of skins)
    for (const slot of Object.values(skin || {}))
      for (const [key, a] of Object.entries(slot))
        if (!a.type || ['region', 'mesh', 'linkedmesh'].includes(a.type)) names.add(a.path || a.name || key);
  const folder = data.skeleton.images || 'Images';
  return new Promise((resolve, reject) => {
    receiveImages = (m) => (m.error ? reject(Error(m.error)) : resolve(m.pages));
    send('images', { folder, names: [...names] });
  }).then((pages) => ({ pages, names }));
}
async function load(m, nextProject, nextSkeleton) {
  stop();
  document.body.inert = true;
  try {
    if (m.binary) {
      nextProject = readSpineProject(Uint8Array.fromBase64(m.binary));
      const list = nextProject.skeletons;
      nextSkeleton = m.skeleton
        ? list.find((s) => s[1] === m.skeleton)
        : list.find((s) => s[2] && s[35]) || list.find((s) => s[35]) || list[0];
      if (!nextSkeleton)
        throw Error(`找不到骨架「${m.skeleton}」，可用：${list.map((s) => s[1]).join('、')}`);
    }
    let requested;
    if (nextSkeleton || m.loose) {
      const data = nextSkeleton ? importSpineSkeleton(nextProject, nextSkeleton) : JSON.parse(m.json);
      requested = await requestImages(data);
      m = { ...m, json: JSON.stringify(data), atlas: '', pages: requested.pages, loose: true };
    }
    const pages = new Map();
    await Promise.all(
      Object.entries(m.pages).map(async ([name, url]) => {
        const img = new Image();
        img.src = url;
        try {
          await img.decode();
          pages.set(name, img);
        } catch {}
      }),
    );
    const r = readRig(m.json, m.atlas, pages, m.loose);
    for (const name of requested?.names || []) {
      if (!pages.has(name)) r.notes.add('缺少圖片 ' + name);
    }
    if (nextSkeleton) {
      r.notes.add('匯入 .spine 後僅能另存目前骨架的 JSON，專案設定與約束不會寫入。');
    }
    const first = Object.keys(r.data.animations || {})[0] || '';
    const initialSkin = r.skins.includes('default') ? 'default' : r.skins[0] || '';
    const a = get(r.data.animations, first);
    const initialMap = pose(r, a, 0);
    itemsAt(r, initialSkin, a, 0, initialMap);
    project = nextProject;
    currentSkeleton = nextSkeleton;
    $('projectRow').hidden = !project;
    options('skeleton', project?.skeletons.map((s) => s[1]) || [], currentSkeleton?.[1] || '');
    document.body.classList.remove('empty');
    rig = r;
    skin = initialSkin;
    clip = first;
    setup = !clip;
    fileName = m.name;
    saved = JSON.stringify(r.data);
    undo = [];
    redo = [];
    edited = false;
    selected = m.name === 'Orbit.json' && initialMap.has('hand.R') ? 'hand.R' : r.data.bones[0].name;
    t = 0;
    track = 'rotate';
    showBones = !r.regions.size;
    $('filter').value = '';
    end = duration(anim());
    span = end || 2;
    refreshLists();
    tree();
    resize();
    fit();
    refresh();
    status(
      '已開啟 ' +
        m.name +
        '　·　' +
        (!rig.regions.size
          ? '找不到貼圖，僅顯示骨架'
          : project
            ? '共 ' + project.skeletons.length + ' 組骨架，另存 JSON 僅包含目前骨架'
            : '點選部件，再拖曳調整姿勢'),
    );
    send('loaded');
  } catch (e) {
    send('failed', { error: e.message });
    status('無法開啟 ' + m.name);
    notice(
      '無法開啟素材',
      (m.binary || nextSkeleton
        ? '目前支援部分 Spine 3.8.99 專案。若無法讀取，請用 Spine 匯出骨架 JSON。\n'
        : '') + e.message,
    );
  } finally {
    document.body.inert = false;
    receiveImages = null;
  }
}
$('skeleton').onchange = () => {
  const next = project.skeletons[$('skeleton').selectedIndex];
  $('skeleton').value = currentSkeleton[1];
  if (edited && !confirm('切換骨架會放棄尚未另存的變更。要繼續嗎？')) return;
  load({ name: fileName }, project, next);
};
window.chrome.webview.addEventListener('message', ({ data: m }) => {
  if (m.type === 'images') receiveImages?.(m);
  if (m.type === 'project') load(m);
  if (m.type === 'command') runCommand(m);
  if (m.type === 'saved') {
    saved = JSON.stringify(JSON.parse(m.data));
    syncDirty();
    status('已另存 ' + m.name + (rig.loose ? '，請保留原圖資料夾。' : '，請沿用原圖集及圖片。'));
  }
});
function syncDirty() {
  edited = JSON.stringify(rig.data) !== saved;
  send('dirty', { value: edited });
  refreshLists();
}
const snapshot = () => ({ data: JSON.stringify(rig.data), clip, setup, t, span, selected, track });
function commit(before, label) {
  if (before.data === JSON.stringify(rig.data)) return;
  undo.push(before);
  redo = [];
  if (undo.length > Math.max(2, Math.min(60, Math.floor(30000000 / before.data.length)))) undo.shift();
  end = duration(anim());
  syncDirty();
  refresh();
  status(label);
}
function restore(from, to) {
  if (!from.length) return;
  stop();
  to.push(snapshot());
  const last = from.pop();
  ({ clip, setup, t, span, selected, track } = last);
  rig.data = JSON.parse(last.data);
  end = duration(anim());
  syncDirty();
  tree();
  refresh();
  status(from === undo ? '已復原' : '已重做');
}
function tree() {
  const root = $('tree'),
    query = $('filter').value.toLowerCase(),
    depth = new Map();
  root.replaceChildren();
  for (const b of rig.data.bones) {
    const level = (depth.get(b.parent) ?? -1) + 1;
    depth.set(b.name, level);
    if (!b.name.toLowerCase().includes(query)) continue;
    const btn = element('button', selected === b.name ? 'active' : '');
    btn.title = b.name;
    btn.style.paddingLeft = (query ? 10 : 10 + level * 15) + 'px';
    btn.append(icon(b.parent ? 'bone' : 'move'), element('span', 'treeText', b.name));
    btn.onclick = () => select(b.name);
    root.append(btn);
  }
  if (!root.children.length) root.append(element('small', '', '找不到骨骼'));
  else root.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function select(name) {
  selected = name;
  tree();
  refresh();
}
function updatePose() {
  map = pose(rig, anim(), t);
  items = itemsAt(rig, skin, anim(), t, map);
}
function resize() {
  const resizeToFit = W && H && (W !== canvas.clientWidth || H !== canvas.clientHeight);
  W = canvas.clientWidth;
  H = canvas.clientHeight;
  dpr = window.devicePixelRatio;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const css = getComputedStyle(document.body);
  theme = Object.fromEntries(
    ['bg', 'accent', 'muted', 'border', 'faint', 'ink'].map((k) => [k, css.getPropertyValue('--' + k)]),
  );
  if (rig) {
    if (resizeToFit) fit();
    else {
      updatePose();
      paint();
    }
    rail();
  }
}
function fit() {
  updatePose();
  let pts = items.flatMap((i) => i.pts);
  if (!pts.length)
    pts = Array.from(map.values()).flatMap((b) => [
      b.world.transformPoint(),
      b.world.transformPoint({ x: b.b.length || 0 }),
    ]);
  let l = Infinity,
    r = -Infinity,
    lo = Infinity,
    hi = -Infinity;
  for (const p of pts) {
    l = Math.min(l, p.x);
    r = Math.max(r, p.x);
    lo = Math.min(lo, p.y);
    hi = Math.max(hi, p.y);
  }
  view = {
    x: (l + r) / 2,
    y: (hi + lo) / 2,
    z: clamp(Math.min((W - 96) / Math.max(1, r - l), (H - 92) / Math.max(1, hi - lo)), 0.005, 12),
  };
  paint();
}
function screen(p) {
  return { x: W / 2 + (p.x - view.x) * view.z, y: H / 2 - (p.y - view.y) * view.z };
}
function world(x, y) {
  return { x: view.x + (x - W / 2) / view.z, y: view.y - (y - H / 2) / view.z };
}
function zoom(z, x = W / 2, y = H / 2) {
  const p = world(x, y);
  view.z = clamp(z, 0.002, 60);
  view.x = p.x - (x - W / 2) / view.z;
  view.y = p.y + (y - H / 2) / view.z;
  paint();
}
function shape(points, fill, line, width = 1) {
  ctx.beginPath();
  for (const p of points) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (line) {
    ctx.strokeStyle = line;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}
function circle(p, r, fill, line, width = 1.5) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (line) {
    ctx.lineWidth = width;
    ctx.strokeStyle = line;
    ctx.stroke();
  }
}
function drawBone(b, chosen) {
  const from = screen(b.world.transformPoint()),
    to = screen(b.world.transformPoint({ x: b.b.length || 0 }));
  const dir = Math.atan2(to.y - from.y, to.x - from.x),
    c = chosen ? theme.accent : theme.muted;
  if (chosen && tool === 'rotate') circle(from, 32, null, c, 1.3);
  if (b.b.length) {
    const hull = [
      { x: from.x - Math.sin(dir) * 6, y: from.y + Math.cos(dir) * 6 },
      to,
      { x: from.x + Math.sin(dir) * 6, y: from.y - Math.cos(dir) * 6 },
    ];
    shape(hull, c, theme.bg, 1.25);
    if (chosen) circle(to, 4, c, theme.bg);
  }
  circle(from, chosen ? 6 : 4, theme.bg, c, chosen ? 2.5 : 1.5);
}
function paint() {
  const { bg, border, faint } = theme;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const origin = screen({ x: 0, y: 0 });
  if (showGrid) {
    const step = 25 * view.z * Math.pow(2, Math.round(Math.log2(24 / (25 * view.z))));
    ctx.fillStyle = border;
    for (let x = origin.x % step; x < W; x += step)
      for (let y = origin.y % step; y < H; y += step) ctx.fillRect(x, y, 1.6, 1.6);
    ctx.globalAlpha = 0.24;
    shape(
      [
        { x: 0, y: origin.y },
        { x: W, y: origin.y },
      ],
      null,
      faint,
    );
    shape(
      [
        { x: origin.x, y: 0 },
        { x: origin.x, y: H },
      ],
      null,
      faint,
    );
    ctx.globalAlpha = 1;
  }
  ctx.save();
  ctx.translate(origin.x, origin.y);
  ctx.scale(view.z, -view.z);
  for (const item of items) drawItem(ctx, item);
  ctx.restore();
  if (!playing) {
    if (showBones) for (const [name, b] of map) if (name !== selected) drawBone(b, false);
    drawBone(map.get(selected), true);
  }
  $('zoom').textContent = Math.round(view.z * 1000) / 10 + '%';
  const tips = rig.notes.size ? '預覽限制 (' + rig.notes.size + ')' : '操作說明';
  if ($('notes').textContent !== tips)
    $('notes').replaceChildren(icon('info'), document.createTextNode(tips));
}
function hit(x, y) {
  let nearest = null,
    dist = 12;
  for (const [name, b] of map) {
    if (!showBones && name !== selected) continue;
    const p = screen(b.world.transformPoint()),
      d = Math.hypot(x - p.x, y - p.y);
    if (d < dist) {
      nearest = name;
      dist = d;
    }
  }
  if (nearest) return nearest;
  const activeBone = map.get(selected);
  const start = screen(activeBone.world.transformPoint()),
    tip = screen(activeBone.world.transformPoint({ x: activeBone.b.length || 0 }));
  if (
    Math.hypot(x - tip.x, y - tip.y) < 8 ||
    (tool === 'rotate' && Math.abs(Math.hypot(x - start.x, y - start.y) - 32) < 6)
  )
    return selected;
  const pos = world(x, y);
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (!item.alpha || (item.mask && !ctx.isPointInPath(item.mask, pos.x * dpr, pos.y * dpr))) continue;
    if (item.mesh) {
      const tris = item.mesh.triangles;
      for (let j = 0; j < tris.length; j += 3) {
        const [a, b, c] = tris.slice(j, j + 3).map((n) => item.pts[n]);
        const cross = (a, b) => (pos.x - a.x) * (b.y - a.y) - (pos.y - a.y) * (b.x - a.x);
        const d = [cross(a, b), cross(b, c), cross(c, a)];
        if (Math.min(...d) >= 0 || Math.max(...d) <= 0) return item.bone;
      }
    } else {
      let p = item.matrix.inverse().transformPoint(pos);
      const u = p.x / item.w + 0.5,
        v = p.y / item.h + 0.5;
      if (
        u >= 0 &&
        u < 1 &&
        v >= 0 &&
        v < 1 &&
        item.img.getContext('2d').getImageData(u * item.img.width, v * item.img.height, 1, 1).data[3] > 10
      )
        return item.bone;
    }
  }
  return null;
}

const fields = {};
for (const [k, label, ic, names] of groups) {
  const row = element('div', 'field');
  row.append(element('span', '', label));
  for (const [i, name] of names.entries()) {
    const l = element('label'),
      input = element('input');
    fields[name] = input;
    input.type = 'number';
    input.step = 'any';
    input.setAttribute('aria-label', label + (names.length === 2 ? 'XY'[i] : ''));
    l.append(element('span', '', names.length === 2 ? 'XY'[i] : '°'), input);
    input.onfocus = () => stop();
    input.onchange = () => {
      const v = input.valueAsNumber;
      if (!Number.isFinite(v) || Math.abs(v) > 1000000) {
        input.value = round(map.get(selected)[name]);
        return;
      }
      const before = snapshot();
      track = k;
      changePose(k, { ...map.get(selected), [name]: v });
      commit(before, setup ? '已修改初始姿勢' : '已寫入關鍵幀');
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter') input.blur();
    };
    row.append(l);
  }
  const btn = element('button');
  btn.id = 'key-' + k;
  btn.onclick = () => {
    track = k;
    toggleKey(k);
  };
  row.append(btn);
  $('fields').append(row);
}
function inspector() {
  const b = map.get(selected);
  $('boneName').textContent = selected;
  $('boneName').title = selected;
  $('parent').textContent = b.b.parent ? '父骨骼　' + b.b.parent : '根骨骼';
  for (const [k, label, ic, names] of groups) {
    const disabled = locked(k) || (!setup && k === 'scale' && (b.b.scaleX === 0 || b.b.scaleY === 0));
    for (const name of names) {
      const input = fields[name];
      input.disabled = disabled;
      if (document.activeElement !== input) input.value = Math.round(b[name] * 1000) / 1000;
    }
    const btn = $('key-' + k),
      on = !!current(k);
    btn.disabled = setup || disabled;
    btn.title = (on ? '移除' : '插入') + label + '關鍵幀';
    active(btn.id, on);
    btn.replaceChildren(icon('diamond', on));
  }
  $('explain').textContent = setup
    ? '調整初始姿勢會影響所有動畫。'
    : locked('translate') || locked('scale')
      ? '分軸軌道僅供預覽。'
      : '數值以父骨骼為基準。修改數值會自動寫入關鍵幀，點菱形可新增或移除。';
}
function writable(k) {
  const a = anim();
  a.bones ??= {};
  if (!get(a.bones, selected)) safeSet(a.bones, selected, {});
  return (tracks()[k] ??= []);
}
function linearize(f) {
  if (!f) return;
  for (const k of ['curve', 'c2', 'c3', 'c4']) delete f[k];
}
function changePose(k, p) {
  const b = bone();
  if (setup) {
    if (k === 'translate') Object.assign(b, { x: round(p.x), y: round(p.y) });
    if (k === 'rotate') b.rotation = round(p.rotation);
    if (k === 'scale') Object.assign(b, { scaleX: round(p.sx), scaleY: round(p.sy) });
    return;
  }
  if (locked(k)) return;
  const list = writable(k);
  let f = current(k);
  if (!f) {
    const i = prior(list, t);
    if (list[i] && list[i].curve !== 'stepped') linearize(list[i]);
    f = { time: t };
    list.splice(i + 1, 0, f);
  }
  if (k === 'translate') Object.assign(f, { x: round(p.x - (b.x ?? 0)), y: round(p.y - (b.y ?? 0)) });
  if (k === 'rotate') f[rig.old ? 'angle' : 'value'] = round(p.rotation - (b.rotation ?? 0));
  if (k === 'scale') Object.assign(f, { x: round(p.sx / (b.scaleX ?? 1)), y: round(p.sy / (b.scaleY ?? 1)) });
}
function dropKey(k) {
  const list = keys(k),
    i = list.indexOf(current(k));
  list.splice(i, 1);
  if (list[i - 1]?.curve !== 'stepped') linearize(list[i - 1]);
  if (!list.length) delete tracks()[k];
  if (!Object.keys(tracks()).length) delete anim().bones[selected];
}
function toggleKey(k) {
  if (setup || $('key-' + k).disabled) return;
  stop();
  const before = snapshot(),
    f = current(k);
  if (f) dropKey(k);
  else changePose(k, map.get(selected));
  commit(before, f ? '已移除關鍵幀' : '已插入關鍵幀');
}
function refresh() {
  updatePose();
  active('setup', setup);
  active('animate', !setup);
  active('move', tool === 'move');
  active('rotate', tool === 'rotate');
  active('bones', showBones);
  active('grid', showGrid);
  active('loop', loop);
  $('animate').disabled = !clip;
  for (const id of ['play', 'first', 'loop', 'time', 'range']) $(id).disabled = setup;
  $('range').value = span;
  $('end').textContent = setup ? '初始姿勢' : '動畫長度　' + end.toFixed(3) + ' 秒';
  inspector();
  rail();
  paint();
  updateTime();
}
const inset = 24;
function rail() {
  const rail = $('rail'),
    width = rail.clientWidth - inset * 2;
  const maxTicks = Math.max(2, Math.floor(width / 74)),
    base = 10 ** Math.floor(Math.log10(span / maxTicks));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * base).find((s) => s >= span / maxTicks) || base * 10;
  const stops = [0];
  for (let s = step; s < span - step * 0.65; s += step) stops.push(s);
  stops.push(span);
  const left = $('tracksLeft');
  left.replaceChildren();
  const ruler = element('div', 'ruler');
  rail.replaceChildren(ruler);
  const title = element('button', '', selected);
  title.disabled = true;
  title.id = 'trackTitle';
  left.append(title);
  for (const s of stops) {
    const x = inset + (width * s) / span + 'px';
    const tick = element('div', 'tick');
    tick.style.left = x;
    rail.append(tick);
    const label = element('span', '', s.toFixed(step < 0.01 ? 4 : step < 0.1 ? 3 : 2));
    label.style.left = x;
    ruler.append(label);
  }
  for (const [k, label, ic] of groups) {
    const btn = element('button', track === k ? 'active' : '', label);
    btn.prepend(icon(ic));
    btn.disabled = setup;
    btn.onclick = () => {
      track = k;
      rail();
      updateTime();
    };
    left.append(btn);
    const row = element('div', 'line' + (k === track ? ' active' : ''));
    row.dataset.track = k;
    for (const f of keys(k)) {
      const key = element('button', 'key');
      key.dataset.time = at(f);
      key.title = label + ' · ' + at(f) + ' 秒';
      key.style.left = inset + (width * at(f)) / span + 'px';
      key.onpointerdown = (e) => beginRetime(e, k, f);
      key.onclick = (e) => {
        if (e.detail === 0) {
          stop();
          track = k;
          t = at(f);
          refresh();
        }
      };
      row.append(key);
    }
    rail.append(row);
  }
  const needle = element('div');
  needle.id = 'needle';
  rail.append(needle);
  updateTime();
}
function updateTime() {
  if (document.activeElement !== $('time')) $('time').value = round(t);
  $('needle').style.left = inset + (($('rail').clientWidth - inset * 2) * t) / span + 'px';
  for (const el of $('rail').querySelectorAll('.key'))
    el.classList.toggle('current', same(Number(el.dataset.time), t));
  const f = current(track);
  $('deleteKey').disabled = $('curve').disabled = !f || playing;
  $('curve').value = !f || f.curve == null ? 'linear' : f.curve === 'stepped' ? 'stepped' : 'bezier';
}
function setTime(value) {
  t = clamp(value, 0, span);
  updatePose();
  paint();
  inspector();
  updateTime();
}
let retime = null;
function beginRetime(e, k, f) {
  if (e.button !== 0) return;
  e.stopPropagation();
  stop();
  track = k;
  setTime(at(f));
  retime = { k, f, clientX: e.clientX, original: at(f), before: snapshot(), index: keys(k).indexOf(f) };
  $('rail').setPointerCapture(e.pointerId);
}
function finishRetime() {
  if (!retime) return;
  const { k, f, original, before, index } = retime;
  retime = null;
  const list = keys(k),
    i = list.indexOf(f),
    previous = list[i - 1];
  if (same(original, t) || list.some((g) => g !== f && same(at(g), t))) {
    if (!same(original, t)) status('該時間已有關鍵幀，已保留原位置。');
    t = original;
    refresh();
    return;
  }
  if (i !== index) return;
  f.time = t;
  list.sort((a, b) => at(a) - at(b));
  const newIndex = list.indexOf(f);
  for (const candidate of [f, list[newIndex - 1], previous]) {
    if (candidate?.curve !== 'stepped') linearize(candidate);
  }
  commit(before, '已移動關鍵幀至 ' + t + ' 秒');
}
function scrub(e) {
  const rect = $('rail').getBoundingClientRect();
  const val = clamp((e.clientX - rect.left - inset) / (rect.width - 2 * inset), 0, 1) * span;
  const fps = Number(rig.data.skeleton?.fps) || 30;
  setTime(val === span ? span : round(Math.round(val * fps) / fps));
}
$('rail').onpointerdown = (e) => {
  if (setup || e.target.closest('.key')) return;
  stop();
  seek = true;
  $('rail').setPointerCapture(e.pointerId);
  if (e.target.dataset.track) {
    track = e.target.dataset.track;
    rail();
  }
  scrub(e);
};
$('rail').onpointermove = (e) => {
  if (seek || (retime && Math.abs(e.clientX - retime.clientX) > 3)) scrub(e);
  else if (retime) setTime(retime.original);
};
$('rail').onlostpointercapture = () => {
  seek = false;
  finishRetime();
};
function stop() {
  cancelAnimationFrame(raf);
  playing = false;
  $('play').replaceChildren(icon('play', true));
  if (rig && map) {
    paint();
    updateTime();
  }
}
function tick(now) {
  if (!playing) return;
  const next = t + (now - prev) / 1000;
  prev = now;
  if (next >= end && !loop) {
    stop();
    setTime(end);
    return;
  }
  setTime(next % end);
  raf = requestAnimationFrame(tick);
}
function play() {
  if (playing) {
    stop();
    return;
  }
  if (setup || !end) {
    status('先在大於 0 秒的位置新增關鍵幀。');
    return;
  }
  if (t >= end) t = 0;
  playing = true;
  prev = performance.now();
  $('play').replaceChildren(icon('pause'));
  raf = requestAnimationFrame(tick);
}
function mode(on) {
  stop();
  setup = on;
  t = 0;
  end = duration(anim());
  span = end || 2;
  refresh();
}
$('clip').onchange = () => {
  clip = $('clip').value;
  mode(false);
};
$('skin').onchange = () => {
  skin = $('skin').value;
  refresh();
};
$('newclip').onclick = () => {
  stop();
  $('error').textContent = '';
  $('animName').value = '';
  $('newDialog').showModal();
};
$('cancel').onclick = () => $('newDialog').close();
$('make').onsubmit = (e) => {
  e.preventDefault();
  const name = $('animName').value.trim();
  if (!name || get(rig.data.animations, name)) {
    $('error').textContent = '請輸入未使用的名稱';
    return;
  }
  const before = snapshot();
  safeSet((rig.data.animations ??= {}), name, {});
  clip = name;
  $('newDialog').close();
  mode(false);
  commit(before, '已建立動畫 ' + name);
};
$('range').onchange = () => {
  stop();
  span = Math.max(end, 0.01, Math.min(86400, Number($('range').value) || 2));
  t = Math.min(t, span);
  refresh();
};
$('time').onfocus = stop;
$('time').onchange = () => {
  setTime(round(Number($('time').value) || 0));
  $('time').value = t;
};
$('time').onkeydown = (e) => {
  if (e.key === 'Enter') $('time').blur();
};
$('first').onclick = () => {
  stop();
  setTime(0);
};
$('loop').onclick = () => {
  loop = !loop;
  active('loop', loop);
};
$('play').onclick = play;
$('deleteKey').onclick = () => {
  if (current(track)) toggleKey(track);
};
$('curve').onchange = () => {
  const before = snapshot(),
    f = current(track);
  if (!f) return;
  linearize(f);
  if ($('curve').value === 'stepped') f.curve = 'stepped';
  commit(before, '已修改插值');
};
canvas.onpointerdown = (e) => {
  if (!rig || drag) return;
  stop();
  canvas.setPointerCapture(e.pointerId);
  const x = e.offsetX,
    y = e.offsetY;
  const name = e.button === 0 ? hit(x, y) : null;
  if (!name) {
    drag = { pan: true, x, y, start: { ...view } };
    canvas.style.cursor = 'grabbing';
    return;
  }
  if (name !== selected) select(name);
  const b = map.get(selected),
    inv = b.parent.inverse();
  if (!Number.isFinite(inv.a)) {
    status('父骨骼縮放為零，請先調整縮放。');
    return;
  }
  track = tool === 'move' ? 'translate' : 'rotate';
  if (locked(track)) {
    status('此分軸軌道僅供預覽。');
    return;
  }
  const p = inv.transformPoint(world(x, y));
  drag = {
    x,
    y,
    b,
    p,
    inv,
    before: snapshot(),
    angle: Math.atan2(p.y - b.y, p.x - b.x),
    rotation: b.rotation,
  };
  rail();
};
canvas.onpointermove = (e) => {
  if (!drag) return;
  const x = e.offsetX,
    y = e.offsetY,
    d = drag;
  if (d.pan) {
    view.x = d.start.x - (x - d.x) / view.z;
    view.y = d.start.y + (y - d.y) / view.z;
    paint();
    return;
  }
  if (!d.moved && Math.hypot(x - d.x, y - d.y) < 3) return;
  d.moved = true;
  const p = d.inv.transformPoint(world(x, y)),
    b = d.b;
  if (track === 'translate') changePose(track, { x: b.x + p.x - d.p.x, y: b.y + p.y - d.p.y });
  else {
    const angle = Math.atan2(p.y - b.y, p.x - b.x),
      delta = angle - d.angle;
    d.rotation += (Math.atan2(Math.sin(delta), Math.cos(delta)) * 180) / Math.PI;
    d.angle = angle;
    changePose(track, { rotation: d.rotation });
  }
  updatePose();
  inspector();
  paint();
};
canvas.onlostpointercapture = () => {
  if (drag?.moved) commit(drag.before, setup ? '已調整初始姿勢' : '已寫入關鍵幀');
  drag = null;
  canvas.style.cursor = '';
};
canvas.onwheel = (e) => {
  e.preventDefault();
  if (!drag) zoom(view.z * Math.exp(-e.deltaY * 0.001), e.offsetX, e.offsetY);
};
canvas.oncontextmenu = (e) => e.preventDefault();
$('in').onclick = () => zoom(view.z * 1.2);
$('out').onclick = () => zoom(view.z / 1.2);
$('zoom').onclick = () => zoom(1);
$('fit').onclick = fit;
$('grid').onclick = () => {
  showGrid = !showGrid;
  active('grid', showGrid);
  paint();
};
$('bones').onclick = () => {
  showBones = !showBones;
  active('bones', showBones);
  paint();
};
$('setup').onclick = () => mode(true);
$('animate').onclick = () => mode(false);
$('move').onclick = () => {
  tool = 'move';
  track = 'translate';
  refresh();
};
$('rotate').onclick = () => {
  tool = 'rotate';
  track = 'rotate';
  refresh();
};
$('filter').oninput = tree;
$('undo').onclick = () => restore(undo, redo);
$('redo').onclick = () => restore(redo, undo);
$('save').onclick = () => {
  stop();
  send('save', { data: JSON.stringify(rig.data, null, 2), skeleton: currentSkeleton?.[1] ?? null });
};
for (const id of ['open', 'sample'])
  $(id).onclick = () => {
    stop();
    send(id);
  };
$('notes').onclick = () =>
  notice(
    '操作與預覽範圍',
    [
      ...Array.from(rig.notes, (x) => '• ' + x),
      'V 移動，R 旋轉，B 切換骨架，F 符合視窗。空白鍵播放，Ctrl + Z 復原。',
      '在時間軸選擇時間，再拖動部件或修改數值。拖動菱形可調整時間。尺規可以延長，動畫長度由最後一幀決定。',
      '另存 JSON 會沿用原圖集。新增、移動或移除幀時，相鄰的貝茲區段會改成線性。',
      '這是簡化預覽，請在目標引擎確認約束、色彩、網格及混合效果。',
    ].join('\n\n'),
  );
document.addEventListener('keydown', (e) => {
  if (document.body.inert || document.querySelector('dialog[open]') || drag || retime || !rig) return;
  const k = e.key.toLowerCase();
  if (e.target.matches('input,select')) {
    if (e.ctrlKey && k === 's') e.target.blur();
    else return;
  }
  const id = e.ctrlKey
    ? { o: 'open', s: 'save', z: e.shiftKey ? 'redo' : 'undo', y: 'redo' }[k]
    : { v: 'move', r: 'rotate', b: 'bones', f: 'fit', ' ': 'play', delete: 'deleteKey' }[k];
  if (id) {
    e.preventDefault();
    $(id).click();
  }
});
new ResizeObserver(resize).observe(canvas);
matchMedia('(prefers-color-scheme: dark)').onchange = resize;
document.body.classList.add('empty');
send('ready');
