import { describe, expect, it } from "vitest";
import { baseType, sniffType } from "./file-sniff";
import { storageOrigin } from "./storage-origin";

const bytes = (...b: (number | string)[]) =>
  new Uint8Array(
    b.flatMap((x) => (typeof x === "string" ? [...x].map((c) => c.charCodeAt(0)) : [x])),
  );

describe("sniffType", () => {
  it("recognises allowed types by their first bytes", () => {
    expect(sniffType(bytes("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffType(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(sniffType(bytes("RIFF", 0, 0, 0, 0, "WEBP"))).toBe("image/webp");
    expect(sniffType(bytes(0x1a, 0x45, 0xdf, 0xa3))).toBe("audio/webm");
    expect(sniffType(bytes("OggS"))).toBe("audio/ogg");
    expect(sniffType(bytes(0, 0, 0, 0x20, "ftypM4A "))).toBe("audio/mp4");
  });
  it("rejects anything else", () => {
    expect(sniffType(bytes("MZ", 0x90))).toBeNull();
    expect(sniffType(bytes("<html>"))).toBeNull();
  });
  it("strips parameters", () => expect(baseType("Audio/WebM;codecs=opus")).toBe("audio/webm"));
});

describe("storageOrigin", () => {
  it("is null unless S3 is on", () =>
    expect(storageOrigin({ STORAGE_PROVIDER: "disk" })).toBeNull());
  it("builds AWS and custom endpoints", () => {
    expect(
      storageOrigin({ STORAGE_PROVIDER: "s3", S3_BUCKET: "b", AWS_REGION: "ap-south-1" }),
    ).toBe("https://b.s3.ap-south-1.amazonaws.com");
    expect(
      storageOrigin({
        STORAGE_PROVIDER: "s3",
        S3_BUCKET: "b",
        S3_ENDPOINT: "http://localhost:9000",
        S3_FORCE_PATH_STYLE: "true",
      }),
    ).toBe("http://localhost:9000");
  });
});
