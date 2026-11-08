/** Undo the text/zip layers some writers put around a JPEG in a PDF stream (mobile Compress). */
import { unzlibSync } from "fflate";

export const WRAPPERS = new Set(["ASCII85Decode", "ASCIIHexDecode", "FlateDecode"]);

/** The JPEG bytes inside a stream whose filters are `filters` (last one DCTDecode). */
export function unwrapJpeg(data: Uint8Array, filters: readonly string[]): Uint8Array | null {
  let bytes = data;
  try {
    for (const filter of filters.slice(0, -1)) {
      if (filter === "ASCII85Decode") bytes = ascii85(bytes);
      else if (filter === "ASCIIHexDecode") bytes = asciiHex(bytes);
      else if (filter === "FlateDecode") bytes = unzlibSync(bytes);
      else return null;
    }
  } catch {
    return null;
  }
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
}

export function ascii85(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  let group: number[] = [];
  const flush = (count: number) => {
    let value = 0;
    for (const c of group) value = value * 85 + (c - 33);
    for (let i = 0; i < count; i += 1) out.push((value >>> (24 - 8 * i)) & 0xff);
  };
  for (let i = 0; i < input.length; i += 1) {
    const c = input[i] ?? 0;
    if (c === 0x7e) break; // "~>"
    if (c <= 0x20) continue;
    if (c === 0x7a && group.length === 0) {
      out.push(0, 0, 0, 0); // "z"
      continue;
    }
    group.push(c);
    if (group.length === 5) {
      flush(4);
      group = [];
    }
  }
  if (group.length > 0) {
    const n = group.length - 1;
    while (group.length < 5) group.push(117); // pad with "u"
    flush(n);
  }
  return Uint8Array.from(out);
}

export function asciiHex(input: Uint8Array): Uint8Array {
  const text = new TextDecoder("latin1").decode(input).replace(/>.*$/s, "").replace(/\s+/g, "");
  const padded = text.length % 2 ? `${text}0` : text;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(padded.slice(2 * i, 2 * i + 2), 16);
  return out;
}
