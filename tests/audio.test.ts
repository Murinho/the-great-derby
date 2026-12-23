import { expect, test } from "vitest";
import { audioMime, audioRange } from "../apps/server/src/editions/audio.js";

test("byte ranges support Safari probes, open ends, suffixes and invalid requests", () => {
  expect(audioRange(undefined, 100)).toEqual({
    start: 0,
    end: 99,
    partial: false,
  });
  expect(audioRange("bytes=0-1", 100)).toEqual({
    start: 0,
    end: 1,
    partial: true,
  });
  expect(audioRange("bytes=5-", 100)).toEqual({
    start: 5,
    end: 99,
    partial: true,
  });
  expect(audioRange("bytes=-10", 100)).toEqual({
    start: 90,
    end: 99,
    partial: true,
  });
  expect(audioRange("bytes=0-500", 100)?.end).toBe(99);
  for (const h of [
    "bytes=-0",
    "bytes=100-",
    "bytes=8-3",
    "bytes=",
    "bytes=0-1,3-4",
    "bytes=99999999999999999999-",
    "items=0-1",
  ])
    expect(audioRange(h, 100)).toBeNull();
});
test("audio headers reject empty, disguised images and unsupported containers", () => {
  for (const b of [
    Buffer.alloc(0),
    Buffer.from("<script>alert(1)</script>"),
    Buffer.from("OggS"),
  ])
    expect(() => audioMime(b)).toThrow();
  expect(audioMime(Buffer.from([0xff, 0xfb, 0x90, 0]))).toBe("audio/mpeg");
});
