// Pictures the way Gumroad takes them. It knows nothing about the extension or the phone page; both use it.

/** An image as a JPEG of at most the given size. square: only its middle. Drawn anew, it no longer tells where a phone took it. */
export function toJpeg(bitmap, { most = 2000, square = false } = {}) {
  const side = Math.min(bitmap.width, bitmap.height);
  const [width, height] = square ? [side, side] : [bitmap.width, bitmap.height];
  const scale = Math.min(1, most / Math.max(width, height));
  const canvas = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, (bitmap.width - width) / 2, (bitmap.height - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
}

/** Uploads an image for a cover or thumbnail and returns the id that the API knows it by, or null when it didn't arrive. */
export async function uploadPicture(api, blob, name) {
  const { signed_id, direct_upload: { url, headers } } = await api.reserveImage({ filename: `${name}.${blob.type.split("/")[1]}`, byte_size: blob.size, checksum: md5(await blob.arrayBuffer()), content_type: blob.type });
  const response = await fetch(url, { method: "PUT", headers, body: blob, credentials: "omit" }).catch(() => null);
  return response?.ok ? signed_id : null;
}

// [images, columns, rows]
const WIDE = [[8, 4, 2], [6, 3, 2], [4, 4, 1], [3, 3, 1], [2, 2, 1]];
const SQUARE = [[9, 3, 3], [4, 2, 2], [2, 2, 1]];

function paint(bitmaps, layouts, width, height, title, subtitle) {
  const [count, columns, rows] = layouts.find(([needed]) => needed <= bitmaps.length);
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  const band = title ? 130 : 0;
  const gap = 6;
  context.fillStyle = "#111";
  context.fillRect(0, 0, width, height);
  const w = (width - gap * (columns - 1)) / columns;
  const h = (height - band - gap * (rows - 1)) / rows;
  bitmaps.slice(0, count).forEach((bitmap, index) => {
    // Fills the cell and cuts off what sticks out.
    const scale = Math.max(w / bitmap.width, h / bitmap.height);
    const [sw, sh] = [w / scale, h / scale];
    context.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, (index % columns) * (w + gap), Math.floor(index / columns) * (h + gap), w, h);
  });
  if (title) {
    // On a Persian page the canvas would otherwise write from right to left.
    context.direction = "ltr";
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.fillStyle = "#fff";
    let size = 54;
    do context.font = `700 ${size}px system-ui, sans-serif`;
    while (context.measureText(title).width > width * 0.68 && (size -= 2) >= 32);
    context.fillText(title, 40, height - band / 2, width * 0.68);
    context.font = "700 54px system-ui, sans-serif";
    context.textAlign = "right";
    context.fillStyle = "#ff90e8";
    context.fillText(subtitle, width - 40, height - band / 2, width * 0.24);
  }
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
}

/** { cover, thumbnail } for a bundle, made from its products' own thumbnails, or null when fewer than two of them load. */
export async function collage(addresses, title, subtitle) {
  const bitmaps = [];
  for (const address of addresses.filter(Boolean)) {
    if (bitmaps.length === 9) break;
    try {
      const response = await fetch(address);
      if (response.ok) bitmaps.push(await createImageBitmap(await response.blob()));
    } catch {
      // The next product's image takes its place.
    }
  }
  if (bitmaps.length < 2) return null;
  return { cover: await paint(bitmaps, WIDE, 1280, 720, title, subtitle), thumbnail: await paint(bitmaps, SQUARE, 1200, 1200) };
}

/** MD5 of the bytes in base64, which image storage asks for and the browser's own crypto lacks. */
function md5(buffer) {
  const length = buffer.byteLength;
  const padded = new Uint8Array(((length + 8) >> 6) * 64 + 64);
  padded.set(new Uint8Array(buffer));
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, (length * 8) >>> 0, true);
  view.setUint32(padded.length - 4, Math.floor(length / 2 ** 29), true);
  const shifts = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];
  const sines = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0);
  const state = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
  const word = new Int32Array(16);
  for (let at = 0; at < padded.length; at += 64) {
    for (let i = 0; i < 16; i++) word[i] = view.getInt32(at + i * 4, true);
    let [a, b, c, d] = state;
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      const mix = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const pick = round === 0 ? i : round === 1 ? (5 * i + 1) & 15 : round === 2 ? (3 * i + 5) & 15 : (7 * i) & 15;
      const sum = (a + mix + sines[i] + word[pick]) | 0;
      const turn = shifts[round][i & 3];
      [a, d, c, b] = [d, c, b, (b + ((sum << turn) | (sum >>> (32 - turn)))) | 0];
    }
    for (const [i, value] of [a, b, c, d].entries()) state[i] = (state[i] + value) | 0;
  }
  const out = new DataView(new ArrayBuffer(16));
  state.forEach((value, i) => out.setInt32(i * 4, value, true));
  return btoa(String.fromCharCode(...new Uint8Array(out.buffer)));
}
