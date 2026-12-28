// A real one-pixel PNG, as a test records a screenshot.

import { crc32, deflateSync } from "node:zlib"

function chunk(name: string, data: Buffer): Buffer {
  const type = Buffer.from(name)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([type, data])))
  return Buffer.concat([length, type, data, checksum])
}

/** `shade` 0 to 255 makes one picture differ from another. */
export function png(shade = 0): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, shade, 0, 0, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ])
}
