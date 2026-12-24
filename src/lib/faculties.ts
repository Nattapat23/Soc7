// The 7 participating CMU faculties and the 4 shared colour houses.
//
// Every student is drawn into one of 4 colours at their first check-in
// (HousesService.assignRandomHouse), giving 7 × 4 = 28 rows in the houses
// table, each named "<FACULTY> <COLOUR>" (e.g. "MASSCOM RED"). The same colour across
// faculties is ONE house: the leaderboard and the member roster roll up by colour.
//
// Sources
// - Faculty codes (student-id digits 3-4): CMU Registration Office faculty list
//   https://stdinfo.reg.cmu.ac.th/undergraduate/ListFaculty.php
//   (id format: https://www1.reg.cmu.ac.th/KMs/km-files/km-core/km-core-62213.pdf)
// - Faculty colours (event tags only, not houses): the "สีคณะ" HEX values on
//   https://www.cmu.ac.th/th/cmu/symbol

export type HouseFacultyId = "SOC" | "ACCBA" | "LAW" | "POLSCI" | "ECON" | "HUMAN" | "MASSCOM";

/**
 * "CAMT" is kept only for accounts/events that predate the 7-faculty setup (and as
 * the meaning of a null faculty). It has no house, isn't offered in any picker, and
 * its student-id code is not accepted for new students.
 */
export type FacultyId = HouseFacultyId | "CAMT";

export interface Faculty {
  id: HouseFacultyId;
  /** Student-id digits 3-4. */
  code: string;
  name: string;
  nameTh: string;
  /** The faculty's official colour. Not a house colour. */
  color: string;
}

export const FACULTIES: Faculty[] = [
  { id: "SOC", code: "04", name: "Social Sciences", nameTh: "สังคมศาสตร์", color: "#4ba2d8" },
  { id: "ACCBA", code: "15", name: "Business Administration", nameTh: "บริหารธุรกิจ", color: "#008eaa" },
  { id: "LAW", code: "20", name: "Law", nameTh: "นิติศาสตร์", color: "#b2a4d4" },
  { id: "POLSCI", code: "19", name: "Political Science and Public Administration", nameTh: "รัฐศาสตร์และรัฐประศาสนศาสตร์", color: "#173c6e" },
  { id: "ECON", code: "16", name: "Economics", nameTh: "เศรษฐศาสตร์", color: "#ed4081" },
  { id: "HUMAN", code: "01", name: "Humanities", nameTh: "มนุษยศาสตร์", color: "#ffffff" },
  { id: "MASSCOM", code: "18", name: "Mass Communication", nameTh: "การสื่อสารมวลชน", color: "#838383" },
];

export const DEFAULT_FACULTY: FacultyId = "CAMT";
/** events.faculty value for a joint event open to every faculty. Never a user's faculty. */
export const ALL_FACULTIES = "ALL";
/** Every value users.faculty may hold (events.faculty may also be ALL_FACULTIES). */
export const FACULTY_IDS: FacultyId[] = [...FACULTIES.map((f) => f.id), DEFAULT_FACULTY];
/** "SOC / ACCBA / …" for the "not a participating faculty" messages. */
export const PARTICIPATING_FACULTIES_LABEL = FACULTIES.map((f) => f.id).join(" / ");

/**
 * Derive a student's faculty from digits 3-4 of their student id. Returns null for a
 * too-short id or a non-participating faculty; callers must NOT default that null to
 * CAMT (unlike normalizeFaculty's back-compat default).
 */
export const facultyFromStudentId = (studentId: string | null | undefined): HouseFacultyId | null => {
  const code = (studentId || "").trim().slice(2, 4);
  return FACULTIES.find((f) => f.code === code)?.id ?? null;
};

export const isFacultyId = (v: unknown): v is FacultyId =>
  typeof v === "string" && (FACULTY_IDS as string[]).includes(v);

/** Faculty a row belongs to, defaulting null/unknown to CAMT for back-compat. */
export const normalizeFaculty = (v: unknown): FacultyId =>
  isFacultyId(v) ? v : DEFAULT_FACULTY;

const LEGACY_CAMT_MAJORS = ["ANI", "DG", "DII", "MMIT", "SE"];

/** Major codes per faculty. The 7 faculties have no lists yet, so Major stays hidden. */
export const majorsForFaculty = (faculty: unknown): string[] =>
  normalizeFaculty(faculty) === "CAMT" ? LEGACY_CAMT_MAJORS : [];

export type ColorId = "red" | "green" | "yellow" | "blue";

/** The 4 colour houses shared by every faculty. */
export const COLORS: { id: ColorId; name: string; color: string }[] = [
  { id: "red", name: "RED", color: "#ef4444" },
  { id: "green", name: "GREEN", color: "#22c55e" },
  { id: "yellow", name: "YELLOW", color: "#eab308" },
  { id: "blue", name: "BLUE", color: "#3b82f6" },
];

export interface House {
  /** houses.id, e.g. "masscom-red". */
  id: string;
  faculty: HouseFacultyId;
  colorGroup: ColorId;
  name: string;
  color: string;
}

export const HOUSES: House[] = FACULTIES.flatMap((f) =>
  COLORS.map((c) => ({
    id: `${f.id.toLowerCase()}-${c.id}`,
    faculty: f.id,
    colorGroup: c.id,
    name: `${f.id} ${c.name}`,
    color: c.color,
  })),
);

/** The live house ids. The houses table also holds retired rows. */
export const HOUSE_IDS: string[] = HOUSES.map((h) => h.id);

export const houseById = (id: string | null | undefined): House | null =>
  HOUSES.find((h) => h.id === id) ?? null;

/** Translated colour name for a leaderboard/roster row ("red" → "แดง"). */
export const colorLabel = (t: object, id: string): string => {
  const c = COLORS.find((x) => x.id === id);
  if (!c) return id;
  return (t as Record<string, string>)[`color${c.id[0].toUpperCase()}${c.id.slice(1)}`] ?? c.name;
};

const NEUTRAL_COLOR = "#52525b";

export const facultyAccentColor = (faculty: unknown): string =>
  readableColor(FACULTIES.find((f) => f.id === faculty)?.color ?? NEUTRAL_COLOR);

/** WCAG contrast ratio of a #rrggbb colour against white. */
export const contrastOnWhite = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
};

/**
 * A shade of a house/faculty colour that is legible as text on white (and behind white text).
 * House yellow and some faculty colours are not, so swatches use the exact colour and
 * text uses this. Non-hex input is returned unchanged.
 */
export function readableColor(color: string | null | undefined): string {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return color || NEUTRAL_COLOR;
  let hex = color;
  while (contrastOnWhite(hex) < 4.5) {
    hex = `#${[1, 3, 5]
      .map((i) => Math.floor(parseInt(hex.slice(i, i + 2), 16) * 0.95).toString(16).padStart(2, "0"))
      .join("")}`;
  }
  return hex;
}

/** Hairline that keeps a swatch/bar visible on any background. */
export const SWATCH_OUTLINE = "inset 0 0 0 1px rgba(0,0,0,0.18)";
