const { Resvg } = require('@resvg/resvg-js'),
  fs = require('node:fs');
const bones = [],
  slots = [],
  attachments = {},
  parts = [];
function bone(name, parent, x, y, rotation, length) {
  bones.push({ name, parent, x, y, rotation, length });
}
bone('root', undefined, 0, 0, 0, 0);
bone('body', 'root', 0, 46, 90, 76);
bone('head', 'body', 82, 0, 4, 73);
bone('signal', 'head', 94, 24, 15, 42);
bone('arm.L', 'body', 39, 52, 128, 62);
bone('hand.L', 'arm.L', 62, 0, 22, 36);
bone('arm.R', 'body', 39, -52, -58, 62);
bone('hand.R', 'arm.R', 62, 0, 48, 36);
bone('boot.L', 'body', 5, 26, 112, 42);
bone('boot.R', 'body', 5, -26, -112, 42);
function part(name, w, h, x, rotation, svg) {
  slots.push({ name, bone: name, attachment: name });
  attachments[name] = { [name]: { x, rotation, width: w, height: h } };
  parts.push({ name, w, h, svg });
}
const arm = `<rect x="4" y="13" width="74" height="28" rx="14" fill="#526882"/>
<circle cx="22" cy="27" r="18" fill="#8194a9"/><circle cx="22" cy="27" r="8" fill="#354961"/>
<rect x="33" y="7" width="43" height="40" rx="14" fill="url(#white)"/>
<path d="M60 9v36" stroke="#f79836" stroke-width="7"/>`;
const foot = `<rect x="4" y="15" width="43" height="24" rx="8" fill="#40546a"/>
<rect x="28" y="8" width="35" height="38" rx="9" fill="url(#white)"/>
<rect x="53" y="10" width="12" height="34" rx="5" fill="#ff9839"/>`;
const hand = `<rect x="15" y="9" width="40" height="38" rx="15" fill="url(#orange)"/>
<rect x="6" y="7" width="16" height="42" rx="7" fill="url(#white)"/>
<path d="M39 10l-1 10M49 29H37" fill="none" stroke-width="3"/>`;
for (const side of ['L', 'R']) {
  part('boot.' + side, 70, 54, 20, 0, foot);
  part('arm.' + side, 88, 54, 24, 0, arm);
}
part(
  'signal',
  48,
  72,
  22,
  -90,
  `<rect x="19" y="19" width="10" height="49" rx="4" fill="#829eb9"/>
<circle cx="24" cy="19" r="15" fill="url(#orange)"/><circle cx="20" cy="14" r="5" fill="#fff0be" stroke="none"/>`,
);
part(
  'body',
  140,
  126,
  40,
  -90,
  `<path d="M10 38Q11 12 70 12T130 38L117 89Q109 115 70 115T23 89Z" fill="url(#white)"/>
<path d="M26 85Q70 100 114 85L109 98Q70 113 31 98Z" fill="#7591ae" stroke="none"/>
<rect x="43" y="34" width="54" height="47" rx="17" fill="#31465e"/>
<path d="M73 39L55 60H67L64 75L85 52H72Z" fill="#ffb34d" stroke="none"/>`,
);
part(
  'head',
  244,
  150,
  42,
  -90,
  `
<rect x="5" y="57" width="234" height="62" rx="21" fill="url(#orange)"/>
<path d="M24 91Q16 8 98 7H146Q223 6 220 91Q220 141 150 143H92Q24 141 24 91Z" fill="url(#white)"/>
<path d="M57 38Q78 20 118 21" fill="none" stroke="#fff" stroke-width="9"/>
<path d="M42 88Q39 48 80 48H164Q205 48 202 88Q202 121 160 122H84Q42 121 42 88Z" fill="url(#visor)" stroke="#50637a" stroke-width="6"/>
<g stroke="none" fill="#7ef8f2"><rect x="79" y="67" width="15" height="30" rx="8"/><rect x="150" y="67" width="15" height="30" rx="8"/>
<path d="M113 93Q122 104 131 93" fill="none" stroke="#7ef8f2" stroke-width="4"/>
<path d="M63 100h10m98 0h10" stroke="#ff9664" stroke-width="6"/></g>`,
);
part('hand.L', 60, 56, 16, 0, hand);
part(
  'hand.R',
  84,
  72,
  19,
  0,
  `<path d="M16 21Q24 11 34 17L64 7Q77 5 74 18L51 30L71 36Q83 40 74 50L51 49Q43 65 20 53Z" fill="url(#orange)"/>
<path d="M33 20Q49 22 47 35Q44 45 33 37" fill="url(#orange)"/>
<rect x="8" y="13" width="15" height="46" rx="7" fill="url(#white)"/>`,
);
let atlas = 'Orbit.png\nsize: 512,512\nfilter: Linear,Linear\n',
  groups = '',
  x = 4,
  y = 4,
  row = 0;
for (const { name, w, h, svg } of parts) {
  if (x + w > 508) {
    y += row + 6;
    row = 0;
    x = 4;
  }
  if (y + h > 512) throw Error('overflow');
  groups += '<g transform="translate(' + x + ' ' + y + ')">' + svg + '</g>';
  atlas += name + '\n  bounds: ' + [x, y, w, h] + '\n';
  x += w + 6;
  row = Math.max(row, h);
}
const gradients = {
  white: ['#ffffff', '#d7e5f3'],
  orange: ['#ffbf50', '#fc7623'],
  visor: ['#293d55', '#172738'],
};
let svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><defs>' +
  Object.entries(gradients)
    .map(
      ([id, [a, b]]) =>
        `<linearGradient id="${id}" x2="0%" y2="100%"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`,
    )
    .join('') +
  '</defs><g stroke="#223a53" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">' +
  groups +
  '</g></svg>';
let rot = (...values) => ({
  rotate: values.map((value, i) => ({ time: (i * 2) / (values.length - 1), value })),
});
let bob = { translate: [0, 6, 10, 6, 0, -6, -10, -6, 0].map((y, i) => ({ time: i / 4, y })) };
let data = {
  skeleton: { spine: '4.2.00', fps: 30, x: -160, y: -26, width: 340, height: 310 },
  bones,
  slots,
  skins: [{ name: 'default', attachments }],
  animations: {
    wave: {
      bones: {
        body: bob,
        head: rot(0, 5, 0, -4, 0),
        signal: rot(0, 10, -4, 8, 0),
        'hand.R': rot(0, 28, -22, 28, -22, 28, -22, 14, 0),
        'arm.R': rot(0, 10, 0, 7, 0),
        'arm.L': rot(0, 8, 0, -6, 0),
      },
    },
    hover: {
      bones: {
        body: bob,
        head: rot(0, -5, 0, 5, 0),
        'arm.R': rot(-75, -80, -75),
        'hand.R': rot(-62, -68, -62),
        'boot.L': rot(0, -12, 0, 10, 0),
        'boot.R': rot(0, 10, 0, -12, 0),
      },
    },
  },
};
fs.writeFileSync('sample/Orbit.json', JSON.stringify(data, null, 2));
fs.writeFileSync('sample/Orbit.atlas', atlas);
fs.writeFileSync('sample/Orbit.png', new Resvg(svg).render().asPng());
