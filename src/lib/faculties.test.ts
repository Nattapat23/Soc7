import { describe, expect, it } from "vitest";
import {
  FACULTIES,
  HOUSES,
  colorLabel,
  contrastOnWhite,
  facultyFromStudentId,
  houseById,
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
  it("has 4 colours for each of the 7 faculties", () => {
    expect(HOUSES).toHaveLength(28);
    expect(new Set(HOUSES.map((h) => h.id)).size).toBe(28);
    expect(houseById("masscom-red")).toEqual({
      id: "masscom-red", faculty: "MASSCOM", colorGroup: "red", name: "MASSCOM RED", color: "#ef4444",
    });
    expect(new Set(FACULTIES.map((f) => f.code)).size).toBe(7);
  });

  it("gives retired ids no house", () => {
    for (const id of ["red", "arch-red", "masscom", "", null]) expect(houseById(id)).toBeNull();
  });

  it("translates colour names", () => {
    expect(colorLabel({ colorRed: "แดง" }, "red")).toBe("แดง");
    expect(colorLabel({}, "blue")).toBe("BLUE");
  });

  it("keeps CAMT valid for existing rows only", () => {
    expect(isFacultyId("CAMT")).toBe(true);
    expect(isFacultyId("ARCH")).toBe(false);
    expect(normalizeFaculty(null)).toBe("CAMT");
  });
});

describe("readableColor", () => {
  it("makes every house colour legible as text on white", () => {
    for (const c of [...HOUSES, ...FACULTIES]) expect(contrastOnWhite(readableColor(c.color))).toBeGreaterThanOrEqual(4.5);
  });
  it("leaves already-legible and non-hex colours alone", () => {
    expect(readableColor("#173c6e")).toBe("#173c6e");
    expect(readableColor("var(--text-muted)")).toBe("var(--text-muted)");
  });
});
