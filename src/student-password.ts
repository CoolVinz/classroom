import { randomBytes } from "node:crypto";
import { HttpError } from "./http-error";

export const studentIdPattern = /^[0-9]{1,50}$/;
const dummyHash = await Bun.password.hash(randomBytes(32).toString("hex"), { algorithm: "argon2id" });
let passwordWork = 0;

async function withPasswordWork<T>(work: () => Promise<T>) {
  if (passwordWork >= 8) throw new HttpError(429, "กรุณาลองใหม่ในอีกสักครู่");
  passwordWork++;
  try { return await work(); }
  finally { passwordWork--; }
}

export function hashStudentPassword(password: string) {
  if (password.length < 12 || password.length > 200) throw new HttpError(422, "รหัสผ่านต้องมี 12–200 ตัวอักษร");
  return withPasswordWork(() => Bun.password.hash(password, { algorithm: "argon2id" }));
}

export function verifyStudentPassword(password: string, hash: string | undefined) {
  return withPasswordWork(() => Bun.password.verify(password, hash ?? dummyHash));
}
