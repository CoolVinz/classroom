export const qrLinkMaxBytes = 1_000;

export function validateQrLink(value: string): string {
  const input = value.trim();
  const invalidLink = "ใส่ลิงก์ที่ถูกต้องและขึ้นต้นด้วย https:// หรือ http://";
  if (!/^https?:\/\/[^/\\\s]/i.test(input)) throw new Error(invalidLink);

  let destination: string;
  try { destination = new URL(input).href; }
  catch { throw new Error(invalidLink); }

  if (new TextEncoder().encode(destination).length > qrLinkMaxBytes) {
    throw new Error("ลิงก์ยาวเกิน 1,000 ไบต์ กรุณาใช้ลิงก์ที่สั้นลง");
  }
  return destination;
}
