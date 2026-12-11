import { describe, expect, it } from "vitest";
import { FRAME_MAX_RATIO, FRAME_MIN_RATIO, frameRatio, imageSize } from "@/lib/image-size";

function pngOf(w: number, h: number): Buffer {
  const b = Buffer.alloc(24);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

function jpegOf(w: number, h: number, { withExif = false } = {}): Buffer {
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])];
  if (withExif) {
    // APP1 длиной 20 байт — разбор обязан его перешагнуть, а не прочитать как размеры.
    const app1 = Buffer.alloc(22);
    app1.writeUInt16BE(0xffe1, 0);
    app1.writeUInt16BE(20, 2);
    parts.push(app1);
  }
  const sof = Buffer.alloc(11);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(8, 2);
  sof.writeUInt8(8, 4);
  sof.writeUInt16BE(h, 5);
  sof.writeUInt16BE(w, 7);
  return Buffer.concat([...parts, sof]);
}

function webpVp8xOf(w: number, h: number): Buffer {
  const b = Buffer.alloc(30);
  b.write("RIFF", 0, "latin1");
  b.write("WEBP", 8, "latin1");
  b.write("VP8X", 12, "latin1");
  b.writeUIntLE(w - 1, 24, 3);
  b.writeUIntLE(h - 1, 27, 3);
  return b;
}

describe("размеры снимка из первых байт", () => {
  it("читает PNG", () => {
    expect(imageSize(pngOf(1320, 726))).toEqual({ w: 1320, h: 726 });
  });

  it("читает JPEG, в том числе с метаданными перед кадром", () => {
    expect(imageSize(jpegOf(990, 1646))).toEqual({ w: 990, h: 1646 });
    expect(imageSize(jpegOf(990, 1646, { withExif: true }))).toEqual({ w: 990, h: 1646 });
  });

  it("читает WebP (VP8X)", () => {
    expect(imageSize(webpVp8xOf(800, 600))).toEqual({ w: 800, h: 600 });
  });

  it("мусор и чужой формат — null, а не выдуманный размер", () => {
    expect(imageSize(Buffer.from("not an image at all, really"))).toBeNull();
    expect(imageSize(Buffer.alloc(0))).toBeNull();
    expect(imageSize(pngOf(0, 100))).toBeNull();
  });

  it("форма кадра держится в границах", () => {
    // Вертикальный снимок студии: 990/1646 = 0.60 — ниже границы, кадр берёт минимум.
    expect(frameRatio({ w: 990, h: 1646 })).toBeCloseTo(FRAME_MIN_RATIO, 5);
    // Панорама 3:1 шире потолка.
    expect(frameRatio({ w: 3000, h: 1000 })).toBeCloseTo(FRAME_MAX_RATIO, 5);
    // Живой кадр баннера 1320×726 (1.82) шире 16:9 и обязан остаться собой — иначе
    // починка вертикального фото завела бы вторую жалобу на горизонтальное.
    expect(frameRatio({ w: 1320, h: 726 })).toBeCloseTo(1320 / 726, 5);
    expect(frameRatio(null)).toBeNull();
  });
});
