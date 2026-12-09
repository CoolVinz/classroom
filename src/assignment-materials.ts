import { t } from "elysia";
import { HttpError } from "./http-error";
import { cleanText } from "./security";

export const materialLinks = t.Optional(t.Array(t.Object({
  title: t.String({ maxLength: 120 }),
  url: t.String({ maxLength: 2048 }),
}), { maxItems: 10 }));

export function normalizeMaterialLinks(links: { title: string; url: string }[]) {
  return links.map((link) => {
    const title = cleanText(link.title, 120);
    const input = link.url.trim();
    const url = /^https?:\/\/[^/\\\s]/i.test(input) && URL.canParse(input) ? new URL(input) : null;
    if (!title || !url || url.username || url.password || url.href.length > 2048) {
      throw new HttpError(422, "กรอกชื่อสื่อและลิงก์ http:// หรือ https:// ที่ถูกต้อง");
    }
    return { title, url: url.href };
  });
}
