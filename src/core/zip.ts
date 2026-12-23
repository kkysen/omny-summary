export interface ZipEntry {
  readonly name: string;
  /**
   * When the file was last modified, as milliseconds since 1970.
   * Zips don't say what time zone this is in. OMNY's are in UTC, so this assumes that.
   */
  readonly modified: number;
  readonly read: () => Promise<Uint8Array<ArrayBuffer>>;
}

/** Something wrong with a zip, for a message like "x.zip: isn't a complete zip". */
export class ZipError extends Error {
  override name = "ZipError";
}

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const END_OF_DIRECTORY_SIZE = 22;
const MAX_COMMENT_SIZE = 0xffff;

const STORED = 0;
const DEFLATED = 8;

export function isZip(bytes: Uint8Array): boolean {
  if (bytes.length < 4) {
    return false;
  }
  const signature = viewOf(bytes).getUint32(0, true);
  // A zip without files is only the end of the directory.
  return signature === LOCAL_HEADER || signature === END_OF_DIRECTORY;
}

/** List the files in a zip, checking each one's size and checksum when it's read. */
export function readZip(bytes: Uint8Array<ArrayBuffer>): ZipEntry[] {
  try {
    return readDirectory(bytes);
  } catch (error) {
    // Reading past the end.
    if (error instanceof RangeError) {
      throw new ZipError("is a damaged zip", { cause: error });
    }
    throw error;
  }
}

function readDirectory(bytes: Uint8Array<ArrayBuffer>): ZipEntry[] {
  const view = viewOf(bytes);
  const end = findEndOfDirectory(view);
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  if (count === 0xffff || offset === 0xffffffff) {
    throw new ZipError("is a zip64 file, which isn't supported");
  }

  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(offset, true) !== CENTRAL_HEADER) {
      throw new ZipError("is a damaged zip");
    }
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const time = view.getUint16(offset + 12, true);
    const date = view.getUint16(offset + 14, true);
    const checksum = view.getUint32(offset + 16, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameSize = view.getUint16(offset + 28, true);
    const extraSize = view.getUint16(offset + 30, true);
    const commentSize = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const nameStart = offset + 46;
    const name = new TextDecoder().decode(
      bytes.subarray(nameStart, nameStart + nameSize),
    );
    offset = nameStart + nameSize + extraSize + commentSize;
    if (name.endsWith("/")) {
      continue;
    }

    entries.push({
      name,
      modified: dosTime(date, time),
      read: async () => {
        if (flags & 1) {
          throw new ZipError(`has ${name} encrypted`);
        }
        const damaged = `has a damaged ${name}`;
        if (
          localOffset + 30 > bytes.length ||
          view.getUint32(localOffset, true) !== LOCAL_HEADER
        ) {
          throw new ZipError(damaged);
        }
        // The extra data's size can differ from the one in the directory.
        const start =
          localOffset +
          30 +
          view.getUint16(localOffset + 26, true) +
          view.getUint16(localOffset + 28, true);
        const compressed = bytes.subarray(start, start + compressedSize);
        const contents = await decompress(compressed, method, name);
        if (contents.length !== size || crc32(contents) !== checksum) {
          throw new ZipError(damaged);
        }
        return contents;
      },
    });
  }
  return entries;
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** It's at the end of the file, but can have a comment after it. */
function findEndOfDirectory(view: DataView): number {
  const last = view.byteLength - END_OF_DIRECTORY_SIZE;
  for (let i = last; i >= Math.max(0, last - MAX_COMMENT_SIZE); i--) {
    if (
      view.getUint32(i, true) === END_OF_DIRECTORY &&
      i + END_OF_DIRECTORY_SIZE + view.getUint16(i + 20, true) ===
        view.byteLength
    ) {
      return i;
    }
  }
  throw new ZipError(
    "isn't a complete zip, so the download may have been cut off",
  );
}

function dosTime(date: number, time: number): number {
  return Date.UTC(
    1980 + (date >> 9),
    ((date >> 5) & 0xf) - 1,
    date & 0x1f,
    time >> 11,
    (time >> 5) & 0x3f,
    (time & 0x1f) * 2,
  );
}

async function decompress(
  compressed: Uint8Array<ArrayBuffer>,
  method: number,
  name: string,
): Promise<Uint8Array<ArrayBuffer>> {
  switch (method) {
    case STORED:
      return compressed;
    case DEFLATED:
      try {
        const stream = new Blob([compressed])
          .stream()
          .pipeThrough(new DecompressionStream("deflate-raw"));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      } catch (error) {
        throw new ZipError(`has a damaged ${name}`, { cause: error });
      }
    default:
      throw new ZipError(
        `has ${name} compressed in a way that isn't supported (method ${method})`,
      );
  }
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, i) => {
  let crc = i;
  for (let bit = 0; bit < 8; bit++) {
    crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return crc;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
