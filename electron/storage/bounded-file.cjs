/** Read a checked regular file descriptor without allocating past the byte limit. */
async function readBoundedFile(handle, maxBytes) {
  const info = await handle.stat();
  if (!info.isFile()) throw Error('Expected a regular file');
  if (!Number.isSafeInteger(info.size) || info.size < 0 || info.size > maxBytes)
    throw Error('Invalid file size');
  // Read one extra byte to detect growth without allowing an unbounded allocation.
  const bytes = Buffer.allocUnsafe(info.size + 1);
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
    if (!bytesRead) break;
    offset += bytesRead;
  }
  if (offset !== info.size) throw Error('File size changed while reading');
  return bytes.subarray(0, offset);
}

module.exports = { readBoundedFile };
