'use strict';

// Spine 3.8.99 project records. Each field has a tag, but its wire type
// is defined by the owning class. Stop on unknown fields to avoid losing sync.
function readSpineProject(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let pos = 0;
  const byte = () => data.getUint8(pos++);
  function uint() {
    let n = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
      const a = byte();
      n += (a & 127) * 2 ** shift;
      if (a < 128) return n;
    }
    throw Error('整數超出範圍');
  }
  function float() {
    const value = data.getFloat32(pos);
    pos += 4;
    return value;
  }
  function string() {
    let a = byte(),
      s = '';
    // Short ASCII strings end with the high bit set. Other strings
    // carry their UTF-16 length plus one, followed by UTF-8 code units.
    if (a < 128) {
      while (a < 128) {
        s += String.fromCharCode(a);
        a = byte();
      }
      return s + String.fromCharCode(a & 127);
    }
    const length = (a & 63) + (a & 64 ? 64 * uint() : 0);
    for (let n = 1; n < length; n++) {
      let c = byte();
      if (c >= 224) c = ((c & 15) << 12) | ((byte() & 63) << 6) | (byte() & 63);
      else if (c >= 192) c = ((c & 31) << 6) | (byte() & 63);
      s += String.fromCharCode(c);
    }
    return s;
  }
  // Numeric wire types are fixed class IDs, "object" includes its class ID.
  function fields(types) {
    const tags = new Map();
    for (const [type, ids] of Object.entries(types)) for (const id of ids) tags.set(id, Number(type) || type);
    return tags;
  }
  const attachment = { 13: [0], string: [1], byte: [4, 5, 32, 33, 35] };
  const vertices = {
    ...attachment,
    uint: [7],
    object: [8, 18, 28, 31],
    float: [9, 10, 11, 19, 20, 21],
    byte: [...attachment.byte, 30],
  };
  const classes = new Map([
    [
      11,
      fields({
        10: [0],
        string: [1, 3, 34],
        byte: [2, 33, 35, 126],
        bounds: [24],
        object: [4, 6, 7, 8, 10, 13, 14, 16, 22, 23, 25, 26, 27, 28, 29, 30, 31, 32, 36, 37, 38, 40],
      }),
    ], // skeleton
    [
      12,
      fields({
        11: [0],
        string: [1, 28],
        byte: [2, 29, 30, 126],
        12: [3],
        float: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 23, 24, 25, 26],
        object: [17, 31],
        enum: [27],
      }),
    ], // bone
    [
      13,
      fields({ 11: [0], string: [1], 12: [2], byte: [3, 12, 126], object: [4, 5, 8, 9, 10, 11], enum: [7] }),
    ], // slot
    [18, fields({ 11: [0], string: [1], object: [2, 7], byte: [3, 5, 6] })], // animation
    [19, fields({ 18: [0], 12: [1], object: [2], byte: [4] })], // animated bone
    [20, fields({ 19: [0], enum: [1], object: [2, 5], 13: [3], byte: [4, 6, 7, 8] })], // timeline
    [43, fields({ ...attachment, float: [6, 7, 8, 9, 10, 11, 12], string: [1, 13], object: [14] })], // region
    [
      46,
      fields({
        ...vertices,
        object: [...vertices.object, 12, 13],
        string: [1, 14],
        float: [...vertices.float, 16, 17],
        byte: [...vertices.byte, 26, 27, 34],
      }),
    ], // mesh
    [53, fields({ object: [0, 1, 2], emptyWeights: [3] })], // clipping weights
    [54, fields({ object: [0, 1] })], // vertex influences
    [
      65,
      fields({
        12: [3],
        float: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18],
        byte: [15, 20, 21],
        object: [19, 22],
        11: [0],
        string: [1],
      }),
    ], // transform constraint
    [71, fields({ object: [0, 1, 2, 3] })], // mesh weights
    [80, fields({ byte: [0] })],
    [
      82,
      fields({
        19: [0],
        20: [1],
        float: [2, 4, 5, 6, 7, 8, 9, 10, 11, 17],
        enum: [3],
        object: [13, 14, 15, 16],
      }),
    ], // keyframe
    [84, fields({ ...vertices, 13: [0, 12] })], // clipping
    [108, fields({ string: [0], byte: [1, 3], 11: [2], object: [4, 5] })], // animation folder
  ]);
  // Reference 0 is null, 1 creates a new value, 2 is the project root.
  const refs = [null, null, { kind: 10 }];
  let remaining = 4000000;
  function many(n, fn) {
    if (n < 0 || (remaining -= n) < 0) throw Error('資料量超出限制');
    const list = [];
    for (let j = 0; j < n; j++) list.push(fn());
    return list;
  }
  function read(kind, depth = 0) {
    if (depth > 96) throw Error('專案層級過深');
    if (kind === 'byte') return byte();
    if (kind === 'uint') return uint();
    if (kind === 'float') return float();
    if (kind === 'emptyWeights' && uint() !== 17) throw Error('不支援的裁切權重');
    if (kind === 'object') {
      kind = uint();
      if (!kind) return null;
    }
    const id = uint();
    if (id !== 1) {
      if (id >= refs.length || (id && classes.has(kind) && refs[id]?.kind !== kind)) throw Error('參照無效');
      return refs[id];
    }
    const index = refs.length,
      record = { kind };
    refs.push(record);
    switch (kind) {
      case 'string':
        return (refs[index] = string());
      case 'enum':
        return (refs[index] = uint());
      case 'bounds':
        return (refs[index] = many(uint() - 1, float));
      case 'emptyWeights':
        return (refs[index] = []);
      case 15:
        return (refs[index] = many(uint(), () => read('object', depth + 1)));
      case 16:
        return (refs[index] = many(uint(), uint));
      case 17:
        return (refs[index] = many(uint(), float));
      case 30: {
        const color = data.getUint32(pos).toString(16).padStart(8, '0');
        pos += 4;
        return (refs[index] = color);
      }
      case 47:
        return (refs[index] = many(uint(), () => byte() * 256 + byte()));
      case 107: {
        // Sparse deform offsets in blocks of up to 128 floats.
        const length = uint(),
          blocks = uint();
        if (blocks > Math.ceil(length / 128)) throw Error('變形資料長度錯誤');
        const list = [];
        for (let j = 0; j < blocks; j++)
          list.push(...many(Math.min(128, length - j * 128), uint() ? float : () => 0));
        return (refs[index] = list);
      }
    }
    const schema = classes.get(kind);
    if (!schema) throw Error('不支援的物件 ' + kind);
    const count = uint();
    for (let j = 0; j < count; j++) {
      const tag = uint(),
        type = schema.get(tag);
      if (!type || Object.hasOwn(record, tag)) throw Error('不支援的欄位 ' + kind + '.' + tag);
      record[tag] = read(type, depth + 1);
    }
    return record;
  }
  pos = 5; // 3.8 project prefix, followed by the editor version.
  const version = string();
  if (version !== '3.8.99') throw Error('無法辨識專案版本或格式。');
  const count = uint();
  if (uint() !== 1 || !uint() || uint() !== 0) throw Error('專案標頭錯誤');
  const skeletons = read('object');
  if (!count || count !== skeletons.length || skeletons.some((s) => s.kind !== 11) || uint() !== 2)
    throw Error('骨架清單錯誤');
  const fps = float();
  if (!(fps > 0 && fps <= 1000)) throw Error('影格速率錯誤');
  return { version, fps, skeletons };
}

// Convert one skeleton at a time. Do not retain references to the cyclic project
// graph in the JSON used for undo, saving, and animation editing.
function importSpineSkeleton(project, skeleton) {
  const { version: spine, fps } = project;
  const indices = new Map(skeleton[4].map((bone, i) => [bone, i]));
  const bones = skeleton[4].map((b) => ({
    name: b[1],
    parent: b[3]?.[1],
    length: b[9],
    // Fields 4–8 contain the pose at the saved playhead, 10–14 the setup pose.
    x: b[10],
    y: b[11],
    rotation: b[12],
    scaleX: b[13],
    scaleY: b[14],
    shearX: b[25],
    shearY: b[26],
    transform: ['normal', 'onlyTranslation', 'noRotationOrReflection', 'noScale', 'noScaleOrReflection'][
      b[27] - 1
    ],
  }));
  const slots = skeleton[13].map((s) => ({
    name: s[1],
    bone: s[2][1],
    color: s[5],
    attachment: s[9]?.[1],
    blend: ['normal', 'additive', 'multiply', 'screen'][s[7] - 1],
  }));
  const attachments = Object.create(null),
    animations = Object.create(null);
  const dictionary = (o, k) => (o[k] ??= Object.create(null));

  // Project weights use a dense table of bone influences. Runtime vertices
  // keep the nonzero weights only, each preceded by its bone index.
  function weighted(a, offsets) {
    const binding = a[28],
      list = [];
    if (!binding) return offsets || a[18];
    const ids = binding[1].map((b) => indices.get(b));
    if (ids.includes(undefined)) throw Error('網格引用未知的骨骼');
    for (const [i, v] of binding[2].entries()) {
      const weights = v[0],
        points = v[1];
      if (weights.length !== ids.length || points.length !== ids.length * 2) throw Error('網格權重數量錯誤');
      const start = list.length;
      if (!offsets) list.push(0);
      for (let j = 0; j < ids.length; j++) {
        if (!weights[j]) continue;
        if (offsets) {
          const k = (i * ids.length + j) * 2;
          list.push(offsets[k] ?? 0, offsets[k + 1] ?? 0);
        } else {
          list[start]++;
          list.push(ids[j], points[2 * j], points[2 * j + 1], weights[j]);
        }
      }
    }
    return list;
  }
  for (const a of skeleton[6]) {
    const slot = dictionary(attachments, a[0][1]);
    if (a.kind === 43)
      slot[a[1]] = {
        path: a[13] || a[1],
        x: a[6],
        y: a[7],
        scaleX: a[8],
        scaleY: a[9],
        rotation: a[10],
        width: a[11],
        height: a[12],
        color: a[14],
      };
    else if (a.kind === 46)
      slot[a[1]] = {
        type: 'mesh',
        path: a[14] || a[1],
        uvs: a[12],
        triangles: a[13],
        vertices: weighted(a),
        hull: a[7] / 4,
        width: a[16],
        height: a[17],
        color: a[31],
      };
    else if (a.kind === 84)
      slot[a[1]] = { type: 'clipping', end: a[12]?.[1], vertexCount: a[18].length / 2, vertices: a[18] };
    else throw Error('不支援的附件類型');
  }
  function frame(f) {
    const key = { time: f[2] / fps };
    if (f[3] === 2) Object.assign(key, { curve: f[4], c2: f[5], c3: f[6], c4: f[7] });
    if (f[3] === 3) key.curve = 'stepped';
    return key;
  }
  const packed = new DataView(new ArrayBuffer(4));
  function color(f) {
    // The project stores ABGR bits in a float and alpha separately.
    packed.setFloat32(0, f[8], true);
    packed.setUint8(3, Math.round(f[10] * 255));
    return packed.getUint32(0).toString(16).padStart(8, '0');
  }
  const tracks = { 24: 'scale', 25: 'translate', 26: 'rotate', 68: 'shear' };
  for (const clip of skeleton[7]) {
    const anim = (animations[clip[1]] = { bones: Object.create(null), slots: Object.create(null) });
    for (const group of clip[2])
      for (const timeline of group[2]) {
        const type = timeline[1],
          keys = timeline[2],
          slot = timeline[3]?.[1];
        if (Object.hasOwn(tracks, type)) {
          const bone = dictionary(anim.bones, group[1][1]);
          bone[tracks[type]] = keys.map((f) =>
            type === 26 ? { ...frame(f), angle: f[8] } : { ...frame(f), x: f[8], y: f[9] },
          );
        } else if (type === 27) {
          dictionary(anim.slots, slot).attachment = keys.map((f) => ({
            time: f[2] / fps,
            name: f[13]?.[1] ?? null,
          }));
        } else if (type === 81) {
          dictionary(anim.slots, slot).color = keys.map((f) => ({ ...frame(f), color: color(f) }));
        } else if (type === 51) {
          const a = timeline[5];
          anim.deform ??= { default: Object.create(null) };
          dictionary(anim.deform.default, slot)[a[1]] = keys.map((f) =>
            f[16]?.length ? { ...frame(f), vertices: weighted(a, f[16]) } : frame(f),
          );
        } else throw Error('不支援的動畫軌道 ' + type);
      }
  }
  return {
    skeleton: { spine, fps, images: skeleton[3] },
    bones,
    slots,
    skins: [{ name: 'default', attachments }],
    animations,
  };
}
