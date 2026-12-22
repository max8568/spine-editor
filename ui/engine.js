'use strict';
const get = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const round = (x) => Math.round(x * 100000) / 100000;
const at = (f) => f.time ?? 0;
const same = (a, b) => Math.abs(a - b) < 0.00005;

function readAtlas(text, images, notes) {
  const out = new Map();
  for (const block of text.trim().split(/\r?\n\s*\r?\n/)) {
    if (!block) continue;
    const [page, ...lines] = block.split(/\r?\n/).map((l) => l.trim());
    const img = images.get(page);
    if (!img) {
      notes.add('找不到貼圖 ' + page);
      continue;
    }
    let r,
      header = {},
      regions = [];
    for (const l of lines) {
      const i = l.indexOf(':');
      if (i < 0) {
        r = { name: l };
        regions.push(r);
      } else
        (r || header)[l.slice(0, i)] = l
          .slice(i + 1)
          .split(',')
          .map((v) => v.trim());
    }
    if (header.pma?.[0] === 'true') notes.add('預乘透明度貼圖邊緣可能偏暗');
    for (const a of regions) {
      const [x, y, w, h] = (a.bounds || [...(a.xy || []), ...(a.size || [])]).map(Number);
      const [left, bottom, ow, oh] = (a.offsets || [...(a.offset || [0, 0]), ...(a.orig || [w, h])]).map(
        Number,
      );
      if (!(w > 0 && h > 0 && ow > 0 && oh > 0 && ow * oh < 20000000 && ow <= 16384 && oh <= 16384)) {
        notes.add('圖集尺寸異常 ' + a.name);
        continue;
      }
      const deg = a.rotate?.[0] === 'true' ? 90 : Number(a.rotate?.[0] || 0);
      // Reconstruct the original untrimmed region lazily, in image coordinates.
      out.set(a.name, () => {
        const c = document.createElement('canvas');
        c.width = ow;
        c.height = oh;
        const ctx = c.getContext('2d'),
          swap = deg % 180 !== 0;
        ctx.translate(left + w / 2, oh - bottom - h / 2);
        ctx.rotate((deg * Math.PI) / 180);
        const sw = swap ? h : w,
          sh = swap ? w : h;
        ctx.drawImage(img, x, y, sw, sh, -sw / 2, -sh / 2, sw, sh);
        out.set(a.name, () => c);
        return c;
      });
    }
  }
  return out;
}
function readRig(json, atlas, images, loose = false) {
  const data = JSON.parse(json.replace(/^\uFEFF/, ''));
  if (!Array.isArray(data?.bones) || !data.bones.length) throw Error('請使用含有 bones 的 Spine 骨架 JSON。');
  const names = new Set(),
    notes = new Set(),
    ver = data.skeleton?.spine || '';
  for (const b of data.bones) {
    if (!b.name || typeof b.name !== 'string' || names.has(b.name) || (b.parent && !names.has(b.parent)))
      throw Error('骨骼名稱或父子順序錯誤，請檢查 ' + b.name);
    names.add(b.name);
    if ((b.inherit || b.transform || 'normal') !== 'normal' || b.skin)
      notes.add('特殊繼承與皮膚骨骼以一般骨骼預覽');
  }
  if (
    data.ik?.length ||
    data.transform?.length ||
    data.path?.length ||
    data.physics?.length ||
    data.constraints?.length
  )
    notes.add('未模擬 IK、物理或其他約束');
  if (!/^([34])\./.test(ver) || /^4\.(?:[3-9]|\d\d)/.test(ver)) notes.add('此格式版本尚未驗證');
  const skins = Array.isArray(data.skins) ? data.skins.map((s) => s.name) : Object.keys(data.skins || {});
  for (const anim of Object.values(data.animations || {})) {
    if (anim.deform || anim.attachments || anim.ffd) notes.add('未模擬網格變形時間軸');
    if (anim.slots && Object.values(anim.slots).some((s) => Object.keys(s).some((k) => k !== 'attachment')))
      notes.add('插槽顏色動畫僅預覽 3.8 格式的透明度');
  }
  const regions = loose ? new Map() : readAtlas(atlas, images, notes);
  if (loose) {
    // As with atlas regions, keep a canvas for per-pixel hit testing.
    for (const [name, img] of images) {
      regions.set(name, () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        canvas.getContext('2d').drawImage(img, 0, 0);
        regions.set(name, () => canvas);
        return canvas;
      });
    }
  }
  if (!regions.size)
    notes.add(loose ? '找不到專案原圖，請保留與專案相鄰的 Images 資料夾' : '沒有可用的圖集，僅顯示骨架');
  const rig = { data, skins, regions, notes, loose, old: ver.startsWith('3.') };
  return rig;
}
function duration(o) {
  let end = 0;
  if (o && typeof o === 'object')
    for (const [k, v] of Object.entries(o)) {
      if (k === 'time' && typeof v === 'number') end = Math.max(end, v);
      else if (v && typeof v === 'object') end = Math.max(end, duration(v));
    }
  return end;
}
function prior(keys, t) {
  let lo = 0,
    hi = keys?.length || 0;
  while (lo < hi) {
    let mid = (lo + hi) >> 1;
    if (at(keys[mid]) <= t + 1e-7) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
function bez(a, b, c, d, u) {
  const v = 1 - u;
  return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d;
}
function valueAt(keys, t, field, def, old, channel = 0) {
  const i = prior(keys, t);
  if (i < 0) return def;
  const a = keys[i],
    b = keys[i + 1],
    v = a[field] ?? def;
  if (!b || a.curve === 'stepped') return v;
  const w = b[field] ?? def,
    f = (t - at(a)) / (at(b) - at(a));
  let curve = a.curve;
  if (typeof curve === 'number') curve = [curve, a.c2 ?? 0, a.c3 ?? 1, a.c4 ?? 1];
  if (Array.isArray(curve)) {
    let [x1, y1, x2, y2] = curve.slice(old ? 0 : channel * 4);
    if (y2 != null) {
      let lo = 0,
        hi = 1;
      for (let n = 0; n < 16; n++) {
        const u = (lo + hi) / 2;
        if (bez(old ? 0 : at(a), x1, x2, old ? 1 : at(b), u) < (old ? f : t)) lo = u;
        else hi = u;
      }
      const y = bez(old ? 0 : v, y1, y2, old ? 1 : w, (lo + hi) / 2);
      return old ? v + (w - v) * y : y;
    }
  }
  return v + (w - v) * f;
}
function localPose(b, anim, t, old) {
  const keys = get(anim?.bones, b.name);
  function axis(kind, axis, def) {
    const separate = keys?.[kind + axis];
    return separate
      ? valueAt(separate, t, 'value', def, old)
      : valueAt(keys?.[kind], t, axis, def, old, axis === 'y' ? 1 : 0);
  }
  return {
    x: (b.x ?? 0) + axis('translate', 'x', 0),
    y: (b.y ?? 0) + axis('translate', 'y', 0),
    rotation: (b.rotation ?? 0) + valueAt(keys?.rotate, t, old ? 'angle' : 'value', 0, old),
    sx: (b.scaleX ?? 1) * axis('scale', 'x', 1),
    sy: (b.scaleY ?? 1) * axis('scale', 'y', 1),
    shx: (b.shearX ?? 0) + axis('shear', 'x', 0),
    shy: (b.shearY ?? 0) + axis('shear', 'y', 0),
  };
}
function pose(rig, anim, t) {
  const map = new Map();
  for (const b of rig.data.bones) {
    const p = localPose(b, anim, t, rig.old);
    const a = ((p.rotation + p.shx) * Math.PI) / 180,
      d = ((p.rotation + p.shy + 90) * Math.PI) / 180;
    const parent = map.get(b.parent)?.world || new DOMMatrix();
    const world = parent.multiply(
      new DOMMatrix([
        Math.cos(a) * p.sx,
        Math.sin(a) * p.sx,
        Math.cos(d) * p.sy,
        Math.sin(d) * p.sy,
        p.x,
        p.y,
      ]),
    );
    map.set(b.name, { b, ...p, parent, world });
  }
  return map;
}
function attachment(rig, skin, slot, key) {
  const s = rig.data.skins;
  const lookup = (name) =>
    get(get(Array.isArray(s) ? s.find((x) => x.name === name)?.attachments : get(s, name), slot), key);
  return lookup(skin) || lookup('default');
}
function slotsAt(slots, anim, t) {
  const keys = anim?.drawOrder || anim?.draworder,
    list = keys?.[prior(keys, t)]?.offsets;
  if (!list?.length) return slots;
  const offsets = new Map(list.map((o) => [o.slot, o.offset || 0]));
  const ordered = new Array(slots.length),
    rest = [];
  slots.forEach((s, i) => {
    if (offsets.has(s.name)) ordered[i + offsets.get(s.name)] = s;
    else rest.push(s);
  });
  let j = 0;
  return Array.from(ordered, (v) => v || rest[j++]).filter(Boolean);
}
function meshPoints(a, bone, worlds) {
  const v = a.vertices,
    pts = [];
  if (v.length === a.uvs.length) {
    for (let i = 0; i < v.length; i += 2) pts.push(bone.transformPoint({ x: v[i], y: v[i + 1] }));
  } else {
    for (let i = 0; i < v.length;) {
      let n = v[i++],
        x = 0,
        y = 0;
      if (!Number.isInteger(n) || n <= 0 || n > (v.length - i) / 4) throw Error('無效的網格權重');
      while (n--) {
        const m = worlds[v[i++]],
          p = m.transformPoint({ x: v[i++], y: v[i++] }),
          w = v[i++];
        x += p.x * w;
        y += p.y * w;
      }
      pts.push({ x, y });
    }
  }
  return pts;
}
function itemsAt(rig, skin, anim, t, map) {
  const items = [],
    worlds = Array.from(map.values(), (b) => b.world);
  let mask, lastSlot;
  for (const s of slotsAt(rig.data.slots || [], anim, t)) {
    const activeMask = mask;
    if (s.name === lastSlot) mask = undefined;
    const timeline = get(anim?.slots, s.name),
      keys = timeline?.attachment,
      idx = prior(keys, t);
    const key = idx < 0 ? s.attachment : keys[idx].name;
    if (!key) continue;
    let a = attachment(rig, skin, s.name, key);
    const m = map.get(s.bone)?.world;
    if (!a || !m) continue;
    if (a.type === 'linkedmesh') {
      const base = attachment(rig, a.skin || 'default', s.name, a.parent);
      if (base) a = { ...base, ...a, type: 'mesh' };
    }
    if (a.type === 'clipping') {
      if (a.vertices?.length === a.vertexCount * 2) {
        mask = new Path2D();
        for (let i = 0; i < a.vertices.length; i += 2) {
          const p = m.transformPoint({ x: a.vertices[i], y: a.vertices[i + 1] });
          if (i === 0) mask.moveTo(p.x, p.y);
          else mask.lineTo(p.x, p.y);
        }
        mask.closePath();
        lastSlot = a.end;
      } else rig.notes.add('未模擬加權裁切遮罩');
      continue;
    }
    if (a.type && !['region', 'mesh'].includes(a.type)) continue;
    if (a.sequence) rig.notes.add('未模擬序列貼圖');
    const path = a.path || a.name || key;
    const img = rig.regions.get(path)?.();
    if (!img) {
      if (rig.regions.size) rig.notes.add((rig.loose ? '缺少圖片 ' : '缺少圖集區域 ') + path);
      continue;
    }
    const alpha = (c) => (c?.length === 8 ? parseInt(c.slice(6), 16) / 255 : 1);
    let opacity = alpha(s.color);
    if (rig.old && timeline?.color?.length) {
      const keys = timeline.color.map((f) => ({ ...f, opacity: alpha(f.color) }));
      opacity = valueAt(keys, t, 'opacity', opacity, true);
    }
    let item = {
      img,
      bone: s.bone,
      alpha: clamp(opacity, 0, 1) * alpha(a.color),
      blend: s.blend,
      mask: activeMask,
    };
    if (a.type === 'mesh') {
      item.pts = meshPoints(a, m, worlds);
      item.mesh = a;
    } else {
      const w = a.width ?? img.width,
        h = a.height ?? img.height;
      item.matrix = m
        .translate(a.x ?? 0, a.y ?? 0)
        .rotate(a.rotation ?? 0)
        .scale(a.scaleX ?? 1, -(a.scaleY ?? 1));
      item.w = w;
      item.h = h;
      item.pts = [
        [-1, -1],
        [-1, 1],
        [1, 1],
        [1, -1],
      ].map(([x, y]) => item.matrix.transformPoint({ x: (x * w) / 2, y: (y * h) / 2 }));
    }
    items.push(item);
  }
  return items;
}
function drawMesh(ctx, { img, mesh, pts }) {
  const tris = mesh.triangles,
    uv = mesh.uvs;
  const tri = (a, b, c) => new DOMMatrix([b.x - a.x, b.y - a.y, c.x - a.x, c.y - a.y, a.x, a.y]);
  for (let i = 0; i < tris.length; i += 3) {
    const ids = tris.slice(i, i + 3),
      [a, b, c] = ids.map((id) => pts[id]);
    const src = tri(...ids.map((id) => ({ x: uv[id * 2] * img.width, y: uv[id * 2 + 1] * img.height })));
    const m = tri(a, b, c).multiply(src.inverse());
    if (!Number.isFinite(m.a)) continue;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.closePath();
    ctx.clip();
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  }
}
function drawItem(ctx, item) {
  ctx.save();
  if (item.mask) ctx.clip(item.mask);
  ctx.globalAlpha = item.alpha;
  ctx.globalCompositeOperation =
    { additive: 'lighter', multiply: 'multiply', screen: 'screen' }[item.blend] || 'source-over';
  if (item.mesh) drawMesh(ctx, item);
  else {
    const m = item.matrix;
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.drawImage(item.img, -item.w / 2, -item.h / 2, item.w, item.h);
  }
  ctx.restore();
}
