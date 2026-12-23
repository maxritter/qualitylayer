import { type Direction, type Frame, FrameDecoder } from "../../src/core/run/protocol.ts"

/** Every frame in a complete message; throws on a cut one. */
export function decodeFrames(bytes: Uint8Array, direction: Direction): Frame[] {
  const decoder = new FrameDecoder(direction)
  const frames = decoder.push(bytes)
  if (decoder.bufferedBytes) throw new Error("incomplete frame")
  return frames
}
