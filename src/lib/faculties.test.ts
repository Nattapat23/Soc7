import { describe, expect, it } from "vitest";
import {
  FACULTIES,
  HOUSES,
  contrastOnWhite,
  facultyFromStudentId,
  houseById,
  houseForFaculty,
  isFacultyId,
  normalizeFaculty,
  readableColor,
} from "./faculties";

describe("facultyFromStudentId", () => {
  it.each([
    ["690110001", "HUMAN"],
    ["690410001", "SOC"],
    ["691510001", "ACCBA"],
    ["691610001", "ECON"],
    ["691810001", "MASSCOM"],
    ["691910001", "POLSCI"],
    ["692010001", "LAW"],
    [" 651835501 ", "MASSCOM"], // any year / level / programme type
  ])("%s → %s", (id, faculty) => {
    expect(facultyFromStudentId(id)).toBe(faculty);
  });

  it.each(["692110001", "691710001", "690310001", "699910001", "691", "", null, undefined])(
    "rejects %s",
    (id) => expect(facultyFromStudentId(id)).toBeNull(),
  );
});

describe("houses", () => {
  it("has one house per faculty, named after the faculty and its colour", () => {
    expect(HOUSES.map((h) => h.name)).toEqual([
      "SOC BLUE", "ACCBA TURQUOISE", "LAW PURPLE", "POLSCI NAVY", "ECON PINK", "HUMAN WHITE", "MASSCOM SILVER",
    ]);
    expect(new Set(FACULTIES.map((f) => f.code)).size).toBe(7);
  });

  it("resolves by id and faculty, and gives legacy values no house", () => {
    expect(houseById("masscom")?.faculty).toBe("MASSCOM");
    expect(houseForFaculty("LAW")?.id).toBe("law");
    for (const id of ["red", "masscom-red", "", null]) expect(houseById(id)).toBeNull();
    expect(houseForFaculty("CAMT")).toBeNull();
    expect(houseForFaculty(null)).toBeNull();
  });

  it("keeps CAMT valid for existing rows only", () => {
    expect(isFacultyId("CAMT")).toBe(true);
    expect(isFacultyId("ARCH")).toBe(false);
    expect(normalizeFaculty(null)).toBe("CAMT");
  });
});

describe("readableColor", () => {
  it("makes every house colour legible as text on white", () => {
    for (const h of HOUSES) expect(contrastOnWhite(readableColor(h.color))).toBeGreaterThanOrEqual(4.5);
  });
  it("leaves already-legible and non-hex colours alone", () => {
    expect(readableColor("#173c6e")).toBe("#173c6e");
    expect(readableColor("var(--text-muted)")).toBe("var(--text-muted)");
  });
});
