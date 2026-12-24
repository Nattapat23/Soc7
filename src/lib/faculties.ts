// The 7 participating CMU faculties. Each faculty IS one house: the house name is
// the faculty's short name plus its official colour (e.g. "MASSCOM SILVER"), and a
// student's faculty/house is read from digits 3-4 of their student id.
//
// Sources
// - Faculty codes: CMU Registration Office faculty list
//   https://stdinfo.reg.cmu.ac.th/undergraduate/ListFaculty.php
//   (id format: https://www1.reg.cmu.ac.th/KMs/km-files/km-core/km-core-62213.pdf)
// - Colours: the "สีคณะ" HEX values on https://www.cmu.ac.th/th/cmu/symbol
//   (`colorName` is our own short English label, not official wording.)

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
  colorName: string;
  color: string;
}

export const FACULTIES: Faculty[] = [
  { id: "SOC", code: "04", name: "Social Sciences", nameTh: "สังคมศาสตร์", colorName: "BLUE", color: "#4ba2d8" },
  { id: "ACCBA", code: "15", name: "Business Administration", nameTh: "บริหารธุรกิจ", colorName: "TURQUOISE", color: "#008eaa" },
  { id: "LAW", code: "20", name: "Law", nameTh: "นิติศาสตร์", colorName: "PURPLE", color: "#b2a4d4" },
  { id: "POLSCI", code: "19", name: "Political Science and Public Administration", nameTh: "รัฐศาสตร์และรัฐประศาสนศาสตร์", colorName: "NAVY", color: "#173c6e" },
  { id: "ECON", code: "16", name: "Economics", nameTh: "เศรษฐศาสตร์", colorName: "PINK", color: "#ed4081" },
  { id: "HUMAN", code: "01", name: "Humanities", nameTh: "มนุษยศาสตร์", colorName: "WHITE", color: "#ffffff" },
  { id: "MASSCOM", code: "18", name: "Mass Communication", nameTh: "การสื่อสารมวลชน", colorName: "SILVER", color: "#838383" },
];

export const DEFAULT_FACULTY: FacultyId = "CAMT";
/** Every value users.faculty / events.faculty may hold. */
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

export interface House {
  /** houses.id, also the URL segment (/dashboard/houses/masscom). */
  id: string;
  faculty: HouseFacultyId;
  name: string;
  color: string;
}

export const HOUSES: House[] = FACULTIES.map((f) => ({
  id: f.id.toLowerCase(),
  faculty: f.id,
  name: `${f.id} ${f.colorName}`,
  color: f.color,
}));

/** The live house ids. The houses table also holds retired faculty×colour rows. */
export const HOUSE_IDS: string[] = HOUSES.map((h) => h.id);

export const houseById = (id: string | null | undefined): House | null =>
  HOUSES.find((h) => h.id === id?.toLowerCase()) ?? null;

export const houseForFaculty = (faculty: unknown): House | null =>
  HOUSES.find((h) => h.faculty === faculty) ?? null;

const NEUTRAL_COLOR = "#52525b";

export const facultyAccentColor = (faculty: unknown): string =>
  readableColor(houseForFaculty(faculty)?.color ?? NEUTRAL_COLOR);

/** WCAG contrast ratio of a #rrggbb colour against white. */
export const contrastOnWhite = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
};

/**
 * A shade of a house colour that is legible as text on white (and behind white text).
 * Official colours such as Humanities white or Law lavender are not, so swatches use
 * the exact official colour and text uses this. Non-hex input is returned unchanged.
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

/** Hairline that keeps a swatch/bar visible when the house colour is white. */
export const SWATCH_OUTLINE = "inset 0 0 0 1px rgba(0,0,0,0.18)";
