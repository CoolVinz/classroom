export const classroomEntryPath = /^\/classrooms\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/join\/?$/i;

export type RegistrationMode = "roster" | "open" | "paused";
export type StudentAuthMode = "google" | "password";
