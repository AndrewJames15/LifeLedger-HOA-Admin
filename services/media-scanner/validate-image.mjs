export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const formats = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
};

export function inspectImageCandidate(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('Expected file bytes.');
  }

  if (bytes.length < 16) {
    throw new Error('File is empty or too small.');
  }

  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new Error('File exceeds the 25 MiB limit.');
  }

  const png = [137, 80, 78, 71, 13, 10, 26, 10];

  const isPng = png.every((value, index) =>
    bytes[index] === value
  );

  const isJpeg =
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff;

  const ascii = (offset, length) =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));

  const isWebp =
    ascii(0, 4) === 'RIFF' &&
    ascii(8, 4) === 'WEBP';

  let format;

  if (isPng) format = 'png';
  else if (isJpeg) format = 'jpeg';
  else if (isWebp) format = 'webp';
  else throw new Error('Unsupported file signature.');

  return Object.freeze({
    format,
    mimeType: formats[format],
    sizeBytes: bytes.length,
    status: 'candidate_only'
  });
}