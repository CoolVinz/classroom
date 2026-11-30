export const teachableImageMediaType = "application/vnd.classroom.teachable-image+zip";
export const teachableArchiveLimit = 25 * 1024 * 1024;
export const teachableExpandedLimit = 32 * 1024 * 1024;
export const teachableModelLimit = 2 * 1024 * 1024;
export const teachableMetadataLimit = 64 * 1024;
export const classroomImageModelPackage = "@classroom/image-lab";
export const imageTraining = { size: 224, minClasses: 2, maxClasses: 6, minPhotos: 5, maxPhotos: 50, labelLength: 120 };

export function validTrainingClasses(labels: string[], photoCounts: number[]) {
  return labels.length >= imageTraining.minClasses && labels.length <= imageTraining.maxClasses &&
    labels.length === photoCounts.length && new Set(labels).size === labels.length &&
    labels.every((label) => label.trim() && label.length <= imageTraining.labelLength) &&
    photoCounts.every((count) => count >= imageTraining.minPhotos && count <= imageTraining.maxPhotos);
}

export function teachableModelId(input: string) {
  const match = /^https:\/\/teachablemachine\.withgoogle\.com\/models\/([A-Za-z0-9_-]{1,64})\/?$/.exec(input.trim());
  if (!match) throw new Error("ใช้ลิงก์โมเดลจาก Teachable Machine ที่มี /models/ เท่านั้น");
  return match[1];
}
