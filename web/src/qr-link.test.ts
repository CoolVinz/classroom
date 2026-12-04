import { expect, test } from "bun:test";
import { qrLinkMaxBytes, validateQrLink } from "../../src/qr-link";

test("accepts web links and preserves repeated query parameters and fragments", () => {
  const destination = "https://example.test/lesson?tag=one&tag=two&note=A%2BB#step-2";
  expect(validateQrLink("  " + destination + "\n")).toBe(destination);
  expect(validateQrLink("http://example.test/")).toBe("http://example.test/");
  expect(validateQrLink("https://example.test/เรียน#บท")).toBe(new URL("https://example.test/เรียน#บท").href);
});

test("rejects malformed, relative, and non-web destinations", () => {
  for (const value of ["", "example.test", "//example.test", "/lesson", "https:example.test", "https:///example.test", "https://[bad]", "javascript:alert(1)", "ftp://example.test", "file:///run"]) {
    expect(() => validateQrLink(value)).toThrow("ใส่ลิงก์ที่ถูกต้อง");
  }
});

test("enforces the byte budget of the normalized destination", () => {
  const prefix = "https://example.test/";
  const edge = prefix + "x".repeat(qrLinkMaxBytes - prefix.length);
  expect(validateQrLink(edge)).toBe(edge);
  expect(() => validateQrLink(edge + "x")).toThrow("ลิงก์ยาวเกิน");
  expect(() => validateQrLink(prefix + "ก".repeat(120))).toThrow("ลิงก์ยาวเกิน");
});
