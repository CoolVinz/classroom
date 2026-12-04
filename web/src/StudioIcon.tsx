const paths = {
  home: "M3 10l9-7 9 7v10h-6v-7H9v7H3z",
  classes: "M3 4h18v12H3z M8 21l4-5 4 5",
  lessons: "M12 6Q8 3 2 4v14q6-1 10 2 4-3 10-2V4q-6-1-10 2zm0 0v14",
  quizzes: "M5 3h14v18H5z M8 11l3 3 5-6",
  worksheets: "M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8m-8 4h6",
  tools: "M3 3h6v6H3z M15 3h6v6h-6z M3 15h6v6H3z M15 15v3h3v3h3v-6z",
  summary: "M3 3v17h18 M7 16v-4m5 4V7m5 9V9",
  teachers: "M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M3 21v-2a8 6 0 0 1 16 0v2",
  discussion: "M3 4h18v12H10l-5 4v-4H3z M7 8h10m-10 4h6",
  poll: "M3 20h18 M5 16v-5h3v5z M11 16V5h3v11z M17 16V8h3v8z",
  cloud: "M6 17a4 4 0 0 1-1-8 6 6 0 0 1 11-2 5 5 0 0 1 2 10z",
  box: "M3 8l9-5 9 5-9 5z M3 8v9l9 5 9-5V8 M12 13v9 M8 5l9 5",
  flag: "M5 21V3m0 1q4-3 8 0t7 0v10q-4 3-8 0t-7 0",
  mark: "M3 7l9-4 9 4-9 4z M3 12l9 4 9-4 M3 17l9 4 9-4",
} as const;

export function StudioIcon({ name }: { name: keyof typeof paths }) {
  return <svg className="studio-icon" aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}
