const { PNG } = require('pngjs');
const jpeg = require('jpeg-js');

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_PIXELS = 16_000_000;

/** Validate actual decodable image data, not just signatures. */
function validateImage(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_IMAGE_BYTES) throw Error('Invalid image size');
  try {
    if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
      if (bytes.length < 33 || bytes.subarray(12, 16).toString() !== 'IHDR')
        throw Error('PNG header');
      const width = bytes.readUInt32BE(16);
      const height = bytes.readUInt32BE(20);
      if (!width || !height || width * height > MAX_PIXELS) throw Error('PNG dimensions');
      PNG.sync.read(bytes, { checkCRC: true });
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
