'use strict';
// Commands for AI agents. Edits reuse the editor's own keyframe functions by
// pointing its state (clip, bone, time) at each edit.
const poseFields = {
  translate: { x: 'x', y: 'y' },
  rotate: { rotation: 'rotation' },
  scale: { scaleX: 'sx', scaleY: 'sy' },
};
const poseNames = Object.values(poseFields).flatMap((f) => Object.keys(f));
const editFields = {
  set: ['animation', 'bone', 'time', 'curve', ...poseNames],
  remove: ['animation', 'bone', 'time', 'track'],
  setup: ['bone', ...poseNames],
  create: ['animation'],
};
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
function pick(label, name, list) {
  if (list.includes(name)) return name;
  const score = (x) => distance(String(name).toLowerCase(), x.toLowerCase());
  const near = [...list].sort((a, b) => score(a) - score(b)).slice(0, 5);
  throw Error(`找不到${label}「${name}」。${near.length ? '相近的名稱：' + near.join('、') : '清單是空的'}`);
}
const animationNames = () => Object.keys(rig.data.animations || {});
const boneNames = () => rig.data.bones.map((b) => b.name);
function namedPose(p, kinds = Object.keys(poseFields)) {
  return Object.fromEntries(
    kinds.flatMap((k) => Object.entries(poseFields[k]).map(([name, field]) => [name, round(p[field])])),
  );
}
function describe() {
  return {
    spine: rig.data.skeleton?.spine,
    fps: rig.data.skeleton?.fps,
    skeleton: currentSkeleton?.[1],
    skeletons: project?.skeletons.map((s) => s[1]),
    skins: rig.skins,
    bones: rig.data.bones.map((b) => ({
      name: b.name,
      parent: b.parent,
      length: b.length,
      ...namedPose(localPose(b, null, 0, rig.old)),
    })),
    slots: (rig.data.slots || []).map(({ name, bone, attachment }) => ({ name, bone, attachment })),
    animations: Object.entries(rig.data.animations || {}).map(([name, a]) => ({
      name,
      duration: duration(a),
      bones: Object.keys(a.bones || {}),
    })),
  };
}
function describeAnimation(name) {
  const a = rig.data.animations?.[pick('動畫', name, animationNames())];
  const bones = {};
  for (const b of rig.data.bones) {
    const timelines = get(a.bones, b.name);
    if (!timelines) continue;
    const out = {};
    for (const [k, list] of Object.entries(timelines)) {
      if (!Object.hasOwn(poseFields, k)) (out.readOnly ??= []).push(k);
      else
        out[k] = list.map((f) => ({
          time: at(f),
          ...namedPose(localPose(b, a, at(f), rig.old), [k]),
          curve: f.curve == null ? 'linear' : f.curve === 'stepped' ? 'stepped' : 'bezier',
        }));
    }
    safeSet(bones, b.name, out);
  }
  return {
    animation: name,
    duration: duration(a),
    bones,
    readOnly: Object.keys(a).filter((k) => k !== 'bones'),
  };
}
function applyEdit(e) {
  if (!Object.hasOwn(editFields, e?.op))
    throw Error('op 必須是 ' + Object.keys(editFields).join('、') + ' 其中之一');
  const allowed = editFields[e.op];
  for (const k of Object.keys(e))
    if (k !== 'op' && !allowed.includes(k))
      throw Error(`${e.op} 沒有 ${k} 欄位，可用：${allowed.join('、')}`);
  if (e.op === 'create') {
    if (typeof e.animation !== 'string' || !e.animation.trim()) throw Error('animation 必須是動畫名稱');
    if (animationNames().includes(e.animation)) throw Error(`動畫「${e.animation}」已存在`);
    safeSet((rig.data.animations ??= {}), e.animation, {});
    return;
  }
  setup = e.op === 'setup';
  if (!setup) {
    clip = pick('動畫', e.animation, animationNames());
    if (!Number.isFinite(e.time) || e.time < 0 || e.time > 86400)
      throw Error('time 必須是 0 到 86400 的秒數');
    t = round(e.time);
  }
  selected = pick('骨骼', e.bone, boneNames());
  if (e.op === 'remove') {
    const k = pick('軌道', e.track, Object.keys(poseFields));
    if (!current(k))
      throw Error(
        `${selected} 的 ${k} 在 ${t} 秒沒有關鍵幀，現有時間：${keys(k).map(at).join('、') || '無'}`,
      );
    dropKey(k);
    return;
  }
  if (e.curve !== undefined && !['linear', 'stepped'].includes(e.curve))
    throw Error('curve 必須是 linear 或 stepped');
  const b = bone(),
    before = localPose(b, anim(), t, rig.old);
  let changed = false;
  for (const [k, fields] of Object.entries(poseFields)) {
    const used = Object.keys(fields).filter((name) => name in e);
    if (!used.length) continue;
    if (locked(k)) throw Error(`${selected} 的 ${k} 使用分軸軌道，僅供預覽`);
    if (!setup && k === 'scale' && (b.scaleX === 0 || b.scaleY === 0))
      throw Error(`${selected} 的初始縮放為 0，無法寫入縮放關鍵幀`);
    const next = { ...before };
    for (const name of used) {
      if (!Number.isFinite(e[name]) || Math.abs(e[name]) > 1000000) throw Error(`${name} 必須是數字`);
      next[fields[name]] = e[name];
    }
    changePose(k, next);
    if (e.curve) linearize(current(k));
    if (e.curve === 'stepped') current(k).curve = 'stepped';
    changed = true;
  }
  if (!changed) throw Error('沒有要修改的數值，可用：' + poseNames.join('、'));
}
function applyEdits(text) {
  const list = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!Array.isArray(list) || !list.length) throw Error('修改清單必須是至少一筆的 JSON 陣列');
  list.forEach((e, i) => {
    try {
      applyEdit(e);
    } catch (err) {
      throw Error(`第 ${i + 1} 筆修改：${err.message}`);
    }
  });
  return { applied: list.length };
}
function renderSheet(m) {
  const name = m.anim == null ? null : pick('動畫', m.anim, animationNames()),
    a = name == null ? null : rig.data.animations[name],
    look = m.skin == null ? skin : pick('皮膚', m.skin, rig.skins),
    size = m.size == null ? 400 : Number(m.size),
    length = duration(a);
  if (!(size >= 64 && size <= 2048)) throw Error('--size 必須是 64 到 2048');
  if (m.time != null && !a) throw Error('--time 需要搭配 --anim');
  const times =
    m.time != null
      ? m.time.split(',').map((s) => (s.trim() ? Number(s) : NaN))
      : length
        ? Array.from({ length: 8 }, (_, i) => round((length * i) / 7))
        : [0];
  if (times.length > 36 || times.some((x) => !(x >= 0)))
    throw Error('--time 必須是以逗號分隔的秒數，最多 36 個');
  let l = Infinity,
    r = -Infinity,
    lo = Infinity,
    hi = -Infinity;
  // Every frame shares one framing so that movement between them is visible.
  const frames = times.map((time) => {
    const bones = pose(rig, a, time),
      items = itemsAt(rig, look, a, time, bones).filter((i) => i.alpha > 0);
    const joints = Array.from(bones.values()).flatMap((b) => [
      b.world.transformPoint(),
      b.world.transformPoint({ x: b.b.length || 0 }),
    ]);
    for (const p of [...items.flatMap((i) => i.pts), ...(m.bones || !items.length ? joints : [])]) {
      l = Math.min(l, p.x);
      r = Math.max(r, p.x);
      lo = Math.min(lo, p.y);
      hi = Math.max(hi, p.y);
    }
    return { time, bones, items };
  });
  const pad = 12,
    label = 22,
    z = (size - 2 * pad) / Math.max(1, r - l, hi - lo),
    w = Math.max(120, Math.ceil((r - l) * z) + 2 * pad),
    h = Math.ceil((hi - lo) * z) + 2 * pad + label,
    columns = Math.ceil(Math.sqrt(times.length));
  const sheet = document.createElement('canvas');
  sheet.width = w * columns;
  sheet.height = h * Math.ceil(times.length / columns);
  if (sheet.width > 8192 || sheet.height > 8192) throw Error('圖片太大，請減少時間點或調小 --size');
  const c = sheet.getContext('2d');
  c.fillStyle = '#dfe3e8';
  c.fillRect(0, 0, sheet.width, sheet.height);
  frames.forEach(({ time, bones, items }, i) => {
    c.save();
    c.translate((i % columns) * w, Math.floor(i / columns) * h);
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
    c.strokeStyle = '#9aa4b1';
    c.strokeRect(0, 0, w, h);
    const x = w / 2 - ((l + r) / 2) * z,
      y = label + (h - label) / 2 + ((lo + hi) / 2) * z;
    c.save();
    c.translate(x, y);
    c.scale(z, -z);
    for (const item of items) drawItem(c, item);
    c.restore();
    c.font = '11px sans-serif';
    if (m.bones || !items.length)
      for (const [name, b] of bones) {
        const from = b.world.transformPoint(),
          to = b.world.transformPoint({ x: b.b.length || 0 });
        c.strokeStyle = c.fillStyle = '#d6006c';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(x + from.x * z, y - from.y * z);
        c.lineTo(x + to.x * z, y - to.y * z);
        c.stroke();
        c.fillRect(x + from.x * z - 3, y - from.y * z - 3, 6, 6);
        c.strokeStyle = '#fff';
        c.lineWidth = 3;
        c.strokeText(name, x + from.x * z + 5, y - from.y * z - 5);
        c.fillText(name, x + from.x * z + 5, y - from.y * z - 5);
      }
    c.fillStyle = '#1c2530';
    c.font = 'bold 13px sans-serif';
    c.fillText(a ? time + ' s' : 'setup', 8, 16);
    c.restore();
  });
  return {
    png: sheet.toDataURL('image/png').split(',')[1],
    result: { animation: name, times, columns, width: sheet.width, height: sheet.height },
  };
}
function runCommand(m) {
  try {
    let out;
    if (m.command === 'info') out = { result: m.anim == null ? describe() : describeAnimation(m.anim) };
    if (m.command === 'edit') out = { result: applyEdits(m.edits), data: JSON.stringify(rig.data, null, 2) };
    if (m.command === 'render') out = renderSheet(m);
    out.result.notes = [...rig.notes];
    send('result', out);
  } catch (e) {
    send('result', { error: e.message });
  }
}
