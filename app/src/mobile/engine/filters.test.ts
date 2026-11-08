import { zlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ascii85, asciiHex, unwrapJpeg } from "./filters";

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0, 0, 0, 0, 250, 0xff, 0xd9]);

function encode85(bytes: Uint8Array): Uint8Array {
  let text = "";
  for (let i = 0; i < bytes.length; i += 4) {
    const chunk = [...bytes.slice(i, i + 4)];
    const n = chunk.length;
    while (chunk.length < 4) chunk.push(0);
    let value =
      ((chunk[0] ?? 0) * 2 ** 24 +
        ((chunk[1] ?? 0) << 16) +
        ((chunk[2] ?? 0) << 8) +
        (chunk[3] ?? 0)) >>>
      0;
    if (n === 4 && value === 0) {
      text += "z";
      continue;
    }
    const digits: string[] = [];
    for (let k = 0; k < 5; k += 1) {
      digits.unshift(String.fromCharCode((value % 85) + 33));
      value = Math.floor(value / 85);
    }
    text += digits.slice(0, n + 1).join("");
  }
  return new TextEncoder().encode(`${text}~>`);
}

describe("JPEG unwrapping (mobile Compress)", () => {
  it("decodes ASCII85 incl. z groups and a short last group", () => {
    expect([...ascii85(encode85(JPEG))]).toEqual([...JPEG]);
  });

  it("decodes ASCIIHex", () => {
    expect([...asciiHex(new TextEncoder().encode("FFD8 ff\ne0>"))]).toEqual([
      0xff, 0xd8, 0xff, 0xe0,
    ]);
  });

  it("unwraps ASCII85 and Flate layers in front of DCTDecode", () => {
    expect(unwrapJpeg(encode85(JPEG), ["ASCII85Decode", "DCTDecode"])).toEqual(JPEG);
    expect(unwrapJpeg(zlibSync(JPEG), ["FlateDecode", "DCTDecode"])).toEqual(JPEG);
    expect(unwrapJpeg(JPEG, ["DCTDecode"])).toEqual(JPEG);
    expect(unwrapJpeg(new Uint8Array([1, 2, 3]), ["DCTDecode"])).toBeNull();
    expect(unwrapJpeg(JPEG, ["LZWDecode", "DCTDecode"])).toBeNull();
  });
});
