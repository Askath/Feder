const { inflateSync, crc32 } = require('node:zlib');
const { PNG } = require('pngjs');
const jpeg = require('jpeg-js');

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_PIXELS = 16_000_000;
const pngModes = new Map([
  [0, { channels: 1, depths: [1, 2, 4, 8, 16] }],
  [2, { channels: 3, depths: [8, 16] }],
  [3, { channels: 1, depths: [1, 2, 4, 8] }],
  [4, { channels: 2, depths: [8, 16] }],
  [6, { channels: 4, depths: [8, 16] }],
]);
const adam7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

function validatePng(bytes) {
  // pngjs accepts repeated IHDR chunks and inflates interlaced PNGs without
  // an output bound. Check the structure and exact legal scanline size first.
  if (
    bytes.length < 33 ||
    bytes.readUInt32BE(8) !== 13 ||
    bytes.subarray(12, 16).toString() !== 'IHDR'
  )
    throw Error('PNG header');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width * height > MAX_PIXELS) throw Error('PNG dimensions');
  const depth = bytes[24];
  const mode = pngModes.get(bytes[25]);
  const interlace = bytes[28];
  if (!mode?.depths.includes(depth) || bytes[26] || bytes[27] || interlace > 1)
    throw Error('PNG mode');
  let expected = 0;
  for (const [x, y, dx, dy] of interlace ? adam7 : [[0, 0, 1, 1]]) {
    if (width <= x || height <= y) continue;
    const columns = Math.ceil((width - x) / dx);
    const rows = Math.ceil((height - y) / dy);
    expected += rows * (1 + Math.ceil((columns * depth * mode.channels) / 8));
  }

  // One bounded buffer avoids retaining a Buffer view for every tiny chunk.
  const compressed = Buffer.allocUnsafe(bytes.length);
  let compressedSize = 0;
  let seenData = false;
  let ended = false;
  let endedData = false;
  for (let offset = 8; offset < bytes.length;) {
    if (bytes.length - offset < 12) throw Error('PNG truncated chunk');
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    const next = offset + length + 12;
    if (
      next > bytes.length ||
      !/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type) ||
      (type === 'IHDR' && offset !== 8)
    )
      throw Error('PNG chunk');
    // pngjs skips the checksum of unknown ancillary chunks.
    if (crc32(bytes.subarray(offset + 4, next - 4)) !== bytes.readUInt32BE(next - 4))
      throw Error('PNG CRC');
    if (type === 'IDAT') {
      if (endedData) throw Error('PNG non-contiguous IDAT');
      seenData = true;
      bytes.copy(compressed, compressedSize, offset + 8, next - 4);
      compressedSize += length;
    } else if (seenData) {
      endedData = true;
    }
    if (type === 'IEND') {
      if (length || next !== bytes.length) throw Error('PNG IEND');
      ended = true;
      break;
    }
    offset = next;
  }
  if (!ended || !compressedSize) throw Error('PNG incomplete');
  const { buffer, engine } = inflateSync(compressed.subarray(0, compressedSize), {
    maxOutputLength: expected,
    info: true,
  });
  if (buffer.length !== expected || engine.bytesWritten !== compressedSize)
    throw Error('PNG scanline size');
  PNG.sync.read(bytes, { checkCRC: true });
}

/** Validate actual decodable image data, not just signatures. */
function validateImage(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_IMAGE_BYTES) throw Error('Invalid image size');
  try {
    if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
      validatePng(bytes);
      return 'image/png';
    }
    if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) {
      const image = jpeg.decode(bytes, {
        maxResolutionInMP: MAX_PIXELS / 1_000_000,
        maxMemoryUsageInMB: 256,
        tolerantDecoding: false,
      });
      if (!image.width || !image.height || image.width * image.height > MAX_PIXELS)
        throw Error('JPEG dimensions');
      return 'image/jpeg';
    }
  } catch {
    throw Error('Invalid PNG or JPEG image');
  }
  throw Error('Expected PNG or JPEG image');
}
module.exports = { validateImage, MAX_IMAGE_BYTES };
