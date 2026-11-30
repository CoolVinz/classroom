export const teachableImageMediaType = "application/vnd.classroom.teachable-image+zip";
export const teachableArchiveLimit = 25 * 1024 * 1024;
export const teachableExpandedLimit = 32 * 1024 * 1024;
export const teachableModelLimit = 2 * 1024 * 1024;
export const teachableMetadataLimit = 64 * 1024;

export function teachableModelId(input: string) {
  const match = /^https:\/\/teachablemachine\.withgoogle\.com\/models\/([A-Za-z0-9_-]{1,64})\/?$/.exec(input.trim());
  if (!match) throw new Error("ใช้ลิงก์โมเดลจาก Teachable Machine ที่มี /models/ เท่านั้น");
  return match[1];
}
