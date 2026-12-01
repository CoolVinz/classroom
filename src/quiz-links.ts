const id = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export const studentQuizPath = new RegExp(`^/quizzes/(${id})(?:/classrooms/(${id})(?:/rounds/(${id}))?)?/?$`, "i");

export function studentQuizLink(quizId: string, classroomId?: string, roundId?: string) {
  const base = `/quizzes/${quizId}`;
  return classroomId ? `${base}/classrooms/${classroomId}${roundId ? `/rounds/${roundId}` : ""}` : base;
}
