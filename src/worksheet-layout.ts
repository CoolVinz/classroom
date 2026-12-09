import { HttpError } from "./http-error";

export type WorksheetPage = { id: string; width: number; height: number; label: string };
export type WorksheetPlacement = { pageId: string; x: number; y: number; width: number; height: number; widget: "text" | "dropdown" | "checks" | "match" | "drag" };

export const worksheetUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const unit = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 10000;

export function worksheetPlacement(value: unknown): WorksheetPlacement | undefined {
  if (value === undefined) return;
  const field = value as WorksheetPlacement | null;
  if (!field || typeof field.pageId !== "string" || !worksheetUuid.test(field.pageId) ||
      !["text", "dropdown", "checks", "match", "drag"].includes(field.widget) ||
      !unit(field.x) || !unit(field.y) || !unit(field.width) || !unit(field.height) ||
      field.width < 400 || field.height < 250 || field.x + field.width > 10000 || field.y + field.height > 10000) {
    throw new HttpError(422, "ตรวจสอบตำแหน่งช่องคำตอบบนหน้าใบงาน");
  }
  const { pageId, x, y, width, height, widget } = field;
  return { pageId, x, y, width, height, widget };
}
