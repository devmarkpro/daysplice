// Prepared display slices from dense-week.v1.json, Studio Workstation, March 2026.
// Times are local to this fixed week. Labels and category assignments are invented.
export const categories = {
  development: "Development",
  research: "Research",
  review: "Code review",
  meeting: "Meeting",
  study: "Study",
  unassigned: "Unassigned",
} as const;

export type Category = keyof typeof categories;
type Kind = Category | "idle" | "unknown";

export const categoryKeys = Object.keys(categories) as Category[];
export const zone = "America/New_York";
export const device = "Studio Workstation";

export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

function minuteOfDay(time: string) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

function block(start: string, end: string, kind: Kind, label: string, ...sources: number[]) {
  const minutes = minuteOfDay(end) - minuteOfDay(start);
  const category = kind === "idle" || kind === "unknown" ? null : kind;
  return { start, end, kind, category, label, sources, minutes };
}

export type Block = ReturnType<typeof block>;

function example(date: number, weekday: string, blocks: Block[]) {
  const legend = categoryKeys.map((category) => ({
    category,
    minutes: blocks.filter(b => b.category === category).reduce((sum, b) => sum + b.minutes, 0),
  })).filter(item => item.minutes > 0).sort((a, b) => b.minutes - a.minutes);
  const observed = legend.reduce((sum, item) => sum + item.minutes, 0);
  const shares = legend.map(item => ({ ...item, percent: Math.round(item.minutes / observed * 100) }));
  return { date, weekday, blocks, legend: shares, observed };
}

export type Example = ReturnType<typeof example>;

export const monday = example(9, "Monday", [
  block("08:30", "09:00", "meeting", "Weekly planning", 1001, 1002),
  block("09:00", "10:05", "development", "Atlas timeline", 1003, 1004, 1005),
  block("10:05", "10:35", "research", "Architecture research", 1006, 1007),
  block("10:35", "10:45", "unknown", "Unknown", 9101),
  block("10:45", "11:30", "meeting", "Orbit design sync", 1008),
  block("11:30", "11:45", "review", "Timeline cards", 1009),
  block("11:45", "12:00", "idle", "Idle", 9102),
  block("13:00", "13:15", "development", "Atlas coverage", 1010),
  block("13:15", "13:25", "idle", "Idle", 9104),
  block("13:25", "13:30", "unknown", "Unknown", 1010),
  block("13:30", "13:45", "unassigned", "Notebook", 1011),
  block("13:45", "14:20", "development", "Day ruler", 1012, 1013, 1014),
  block("14:20", "14:30", "research", "Keyboard accessibility across the timeline and project filters", 1015),
  block("14:30", "15:00", "review", "Disclosure controls", 1016),
  block("15:00", "15:15", "meeting", "Team check-in", 1017),
  block("15:15", "15:45", "study", "Time zones", 1018),
  block("15:45", "16:30", "development", "Atlas notes", 1019, 1020),
]);

export const week = [
  monday,
  example(10, "Tuesday", [
    block("09:00", "10:00", "meeting", "Orbit kickoff", 2001, 2002),
    block("10:00", "10:20", "research", "Sketches", 2003),
    block("10:20", "11:20", "development", "Prototype", 2004, 2005),
    block("11:20", "11:50", "study", "Patterns", 2006),
    block("11:50", "12:20", "idle", "Idle", 9202),
    block("13:00", "13:45", "development", "Atlas", 2007),
    block("13:45", "14:00", "meeting", "Sync", 2008),
    block("14:00", "14:40", "research", "Contrast", 2009),
    block("14:40", "15:10", "review", "Tokens", 2010),
    block("15:10", "16:00", "study", "Release notes", 2011, 2012),
    block("23:55", "24:00", "development", "Patch · continues Wednesday", 2013, 9204),
  ]),
  example(11, "Wednesday", [
    block("00:00", "00:10", "development", "Patch · from Tuesday", 2013, 9204),
    block("09:00", "10:30", "development", "Day totals", 3001, 3002),
    block("10:30", "10:40", "research", "Idle states", 3003),
    block("10:40", "10:50", "idle", "Idle", 9302),
    block("10:50", "11:10", "research", "Idle states", 3003),
    block("11:10", "11:30", "meeting", "Team sync", 3004),
    block("13:00", "13:45", "review", "Intervals", 3005),
    block("13:45", "14:15", "study", "Notes", 3006),
    block("14:15", "15:00", "development", "Day view", 3007),
    block("15:00", "15:30", "study", "Reading", 3008),
  ]),
  example(12, "Thursday", [
    block("08:45", "09:15", "research", "Discovery", 4001, 4002, 4003, 4004, 4005, 4006),
    block("09:15", "10:00", "development", "Filters", 4007),
    block("10:00", "10:30", "research", "Layout", 4008),
    block("10:30", "10:40", "unknown", "Unknown", 9402),
    block("11:00", "11:30", "unknown", "Unknown", 4009),
    block("13:00", "13:30", "meeting", "Review", 4010),
    block("13:30", "14:30", "development", "Tests", 4011, 4012),
  ]),
  example(13, "Friday", [
    block("09:00", "10:00", "development", "Build", 5001, 5002, 5003),
    block("10:00", "10:45", "meeting", "Demo", 5004),
    block("10:45", "11:15", "study", "Reading", 5005),
    block("11:15", "11:45", "idle", "Idle", 9502),
    block("12:30", "13:00", "unassigned", "Notes", 5006),
    block("13:00", "13:20", "meeting", "Handoff", 5007),
  ]),
  example(14, "Saturday", [
    block("11:00", "11:45", "study", "Weekend reading", 6001, 6002),
  ]),
  example(15, "Sunday", []),
] as const;
