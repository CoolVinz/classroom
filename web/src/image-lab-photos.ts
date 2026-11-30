export const imageLabPhotoTypes = "image/jpeg,image/png,image/webp";

export async function openLabPhoto(photo: File) {
  if (!imageLabPhotoTypes.split(",").includes(photo.type) || photo.size > 10 * 1024 * 1024) {
    throw new Error("เลือกรูป PNG, JPEG หรือ WebP ไม่เกิน 10 MB");
  }
  const bitmap = await createImageBitmap(photo).catch(() => { throw new Error("เปิดรูปภาพไม่ได้ กรุณาเลือกรูปใหม่"); });
  if (bitmap.width * bitmap.height > 24_000_000) {
    bitmap.close();
    throw new Error("รูปภาพต้องมีขนาดไม่เกิน 24 ล้านพิกเซล");
  }
  return bitmap;
}

export function drawLabCrop(context: CanvasRenderingContext2D, input: CanvasImageSource, width: number, height: number, size: number) {
  const scale = size / Math.min(width, height);
  const scaledWidth = Math.ceil(width * scale), scaledHeight = Math.ceil(height * scale);
  context.clearRect(0, 0, size, size);
  context.drawImage(input, -Math.floor((scaledWidth - size) / 2), -Math.floor((scaledHeight - size) / 2), scaledWidth, scaledHeight);
}
