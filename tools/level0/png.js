/* RGBA PNG encoder and 5 × 7 lettering for the picture checks. */
'use strict';
const zlib = require('node:zlib');

function png(w, h, rgba) {
  const crc = (b) => {
    let c = ~0;
    for (let i = 0; i < b.length; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
    return (~c) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const FONT = {
  A: 'ehhvhhh', B: 'uhhuhhu', C: 'ehggghe', D: 'uhhhhhu', E: 'vgguggv', F: 'vgguggg',
  G: 'ehgnnhe', H: 'hhhvhhh', I: 'e44444e', J: '7222iic', K: 'hikokih', L: 'ggggggv',
  M: 'hrllhhh', N: 'hpljhhh', O: 'ehhhhhe', P: 'uhh uggg'.replace(' ', ''), Q: 'ehhhlid', R: 'uhhukih',
  S: 'fgg e11u'.replace(' ', ''), T: 'v444444', U: 'hhhh hhe'.replace(' ', ''), V: 'hhhhha4', W: 'hhhllrh',
  X: 'hha4ahh', Y: 'hha4444', Z: 'v1248gv', '-': '000v000', ':': '0440440',
  0: 'ehjlphe', 1: '4c4444e', 2: 'eh1248v', 3: 'u11e11u', 4: '26aiv22', 5: 'vggu11u',
  6: 'eggu hhe'.replace(' ', ''), 7: 'v124888', 8: 'ehhehhe', 9: 'ehhf11e',
};

module.exports = { png, FONT };
