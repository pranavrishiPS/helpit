import { describe, expect, it } from "vitest";
import {
  buildSheetRows,
  formatSheetDate,
  mergeScrumWithSheet,
  columnLetter,
  parseSheetDate,
  planDateColumnInserts,
  planScrumSync,
  planSheetWrite,
  parseSheetRows,
  parseStatusLabel,
  removeDisallowedCells,
  removeCellsAfterLastDay,
  removeCellsBeforeStartDay,
  removeHolidayCells,
  SHEET_STATUS_LABELS,
  SHEET_DROPDOWN_LABELS,
  parseStatusCell,
  sheetLabelFor,
} from "@/lib/scrum-sheet-sync";
import type { ScrumAttendanceEntry } from "@/lib/types";

function entry(overrides: Partial<ScrumAttendanceEntry> & { date: string; member: string }): ScrumAttendanceEntry {
  return {
    id: `${overrides.member}-${overrides.date}`,
    status: "on_time",
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("parseStatusLabel", () => {
  it("parses known labels case-insensitively", () => {
    expect(parseStatusLabel("On time")).toBe("on_time");
    expect(parseStatusLabel("LATE")).toBe("late");
    expect(parseStatusLabel(" leave ")).toBe("leave");
    expect(parseStatusLabel("Other")).toBe("other");
  });

  it("parses the '1st half off' label and its aliases", () => {
    expect(parseStatusLabel("1st half off")).toBe("first_half_off");
    expect(parseStatusLabel("1st Half Off")).toBe("first_half_off");
    expect(parseStatusLabel("First half off")).toBe("first_half_off");
    expect(parseStatusLabel("Half day")).toBe("first_half_off");
  });

  it("parses the '2nd half off' label and its aliases", () => {
    expect(parseStatusLabel("2nd half off")).toBe("second_half_off");
    expect(parseStatusLabel("2nd Half Off")).toBe("second_half_off");
    expect(parseStatusLabel(" 2ND HALF OFF ")).toBe("second_half_off");
    expect(parseStatusLabel("Second half off")).toBe("second_half_off");
    expect(parseStatusLabel("2nd half")).toBe("second_half_off");
  });

  it("writes '2nd half off' back with the exact sheet label", () => {
    expect(SHEET_STATUS_LABELS.second_half_off).toBe("2nd half off");
    expect(parseStatusLabel(SHEET_STATUS_LABELS.second_half_off)).toBe("second_half_off");
  });

  it("maps the legacy SIT label to other", () => {
    expect(parseStatusLabel("SIT")).toBe("other");
  });

  it("returns undefined for blank or unrecognized text", () => {
    expect(parseStatusLabel("")).toBeUndefined();
    expect(parseStatusLabel(undefined)).toBeUndefined();
    expect(parseStatusLabel("Holiday")).toBeUndefined();
  });
});

describe("parseSheetDate / formatSheetDate", () => {
  it("parses the original sheet's d-MMM-yy format", () => {
    expect(parseSheetDate("30-Jul-26")).toBe("2026-07-30");
  });

  it("passes through an already-ISO date", () => {
    expect(parseSheetDate("2026-07-30")).toBe("2026-07-30");
  });

  it("round-trips ISO -> sheet format -> ISO", () => {
    const formatted = formatSheetDate("2026-07-30");
    expect(formatted).toBe("30-Jul-26");
    expect(parseSheetDate(formatted)).toBe("2026-07-30");
  });

  it("returns undefined for unparseable text", () => {
    expect(parseSheetDate("not a date")).toBeUndefined();
    expect(parseSheetDate("")).toBeUndefined();
  });
});

describe("parseSheetRows", () => {
  it("parses a wide grid into members, dates, and recognized cells", () => {
    const rows = [
      ["Member", "30-Jul-26", "31-Jul-26"],
      ["Pranav", "On time", "Late"],
      ["Vrushali", "", "Leave"],
    ];
    const parsed = parseSheetRows(rows);
    expect(parsed.members).toEqual(["Pranav", "Vrushali"]);
    expect(parsed.dates).toEqual(["2026-07-30", "2026-07-31"]);
    expect(parsed.cells).toContainEqual({ member: "Pranav", date: "2026-07-30", status: "on_time" });
    expect(parsed.cells).toContainEqual({ member: "Pranav", date: "2026-07-31", status: "late" });
    expect(parsed.cells).toContainEqual({ member: "Vrushali", date: "2026-07-31", status: "leave" });
    expect(parsed.cells).toHaveLength(3);
  });

  it("skips rows without a member name and columns without a parseable date", () => {
    const rows = [
      ["Member", "not a date", "31-Jul-26"],
      ["", "On time", "Late"],
      ["Pranav", "On time", "Late"],
    ];
    const parsed = parseSheetRows(rows);
    expect(parsed.members).toEqual(["Pranav"]);
    expect(parsed.dates).toEqual(["2026-07-31"]);
    expect(parsed.cells).toEqual([{ member: "Pranav", date: "2026-07-31", status: "late" }]);
  });

  it("skips a leading notes row (no dates) and finds the real header below it", () => {
    const rows = [
      [null, null, null, "All WFH"],
      ["Member", "30-Jul-26", "31-Jul-26", "13-Aug-26"],
      ["Pranav", "On time", "Late", "On time"],
    ] as unknown as string[][];
    const parsed = parseSheetRows(rows);
    expect(parsed.members).toEqual(["Pranav"]);
    expect(parsed.dates).toEqual(["2026-07-30", "2026-07-31", "2026-08-13"]);
    expect(parsed.cells).toHaveLength(3);
  });

  it("returns an empty result when no row has any parseable date", () => {
    const rows = [
      ["Member", "not a date"],
      ["Pranav", "On time"],
    ];
    expect(parseSheetRows(rows)).toEqual({ members: [], dates: [], cells: [] });
  });
});

describe("buildSheetRows", () => {
  it("builds a header + member rows, blank for missing entries, dates sorted ascending", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-07-31", status: "late" }),
      entry({ member: "Pranav", date: "2026-07-30", status: "on_time" }),
    ];
    const rows = buildSheetRows(["Pranav", "Vrushali"], ["2026-07-31", "2026-07-30"], entries);
    expect(rows[0]).toEqual(["Member", "30-Jul-26", "31-Jul-26"]);
    expect(rows[1]).toEqual(["Pranav", "On time", "Late"]);
    expect(rows[2]).toEqual(["Vrushali", "", ""]);
  });

  it("writes 'Holiday' for every member on a holiday date, even if an entry exists", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-07-30", status: "on_time" }),
      entry({ member: "Pranav", date: "2026-07-31", status: "late" }),
    ];
    const rows = buildSheetRows(
      ["Pranav", "Vrushali"],
      ["2026-07-30", "2026-07-31"],
      entries,
      new Set(["2026-07-30"])
    );
    expect(rows[1]).toEqual(["Pranav", "Holiday", "Late"]);
    expect(rows[2]).toEqual(["Vrushali", "Holiday", ""]);
  });

  it("does not read the 'Holiday' cell text back as a status", () => {
    const parsed = parseSheetRows([
      ["Member", "30-Jul-26"],
      ["Pranav", "Holiday"],
    ]);
    expect(parsed.cells).toEqual([]);
  });
});

describe("removeHolidayCells", () => {
  it("drops sheet cells on holiday dates and keeps the rest", () => {
    const sheet = {
      members: ["Pranav"],
      dates: ["2026-07-30", "2026-07-31"],
      cells: [
        { member: "Pranav", date: "2026-07-30", status: "on_time" as const },
        { member: "Pranav", date: "2026-07-31", status: "late" as const },
      ],
    };
    const result = removeHolidayCells(sheet, new Set(["2026-07-30"]));
    expect(result.cells).toEqual([{ member: "Pranav", date: "2026-07-31", status: "late" }]);
    expect(result.dates).toEqual(sheet.dates);
  });
});

describe("mergeScrumWithSheet", () => {
  it("lets the sheet win when both sides have a conflicting status for the same cell", () => {
    const appEntries = [entry({ member: "Pranav", date: "2026-08-01", status: "on_time" })];
    const sheet = { members: ["Pranav"], dates: ["2026-08-01"], cells: [{ member: "Pranav", date: "2026-08-01", status: "late" as const }] };

    const result = mergeScrumWithSheet(["Pranav"], appEntries, sheet);
    const merged = result.entries.find((e) => e.member === "Pranav" && e.date === "2026-08-01");
    expect(merged?.status).toBe("late");
    expect(result.changed).toBe(true);
  });

  it("preserves the app's note field when the sheet overwrites a status", () => {
    const appEntries = [
      entry({ member: "Pranav", date: "2026-08-01", status: "other", note: "Workshop" }),
    ];
    const sheet = { members: ["Pranav"], dates: ["2026-08-01"], cells: [{ member: "Pranav", date: "2026-08-01", status: "other" as const }] };

    const result = mergeScrumWithSheet(["Pranav"], appEntries, sheet);
    expect(result.entries[0].note).toBe("Workshop");
    expect(result.changed).toBe(false);
  });

  it("keeps app-only entries that the sheet doesn't have yet", () => {
    const appEntries = [entry({ member: "Pranav", date: "2026-09-18", status: "on_time" })];
    const sheet = { members: ["Pranav"], dates: [], cells: [] };

    const result = mergeScrumWithSheet(["Pranav"], appEntries, sheet);
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].date).toBe("2026-09-18");
  });

  it("adopts new members found only in the sheet", () => {
    const sheet = {
      members: ["Pranav", "New Hire"],
      dates: ["2026-08-01"],
      cells: [{ member: "New Hire", date: "2026-08-01", status: "on_time" as const }],
    };

    const result = mergeScrumWithSheet(["Pranav"], [], sheet);
    expect(result.members).toEqual(["Pranav", "New Hire"]);
    expect(result.changed).toBe(true);
  });

  it("does not mark unchanged data as changed", () => {
    const appEntries = [entry({ member: "Pranav", date: "2026-08-01", status: "on_time" })];
    const sheet = {
      members: ["Pranav"],
      dates: ["2026-08-01"],
      cells: [{ member: "Pranav", date: "2026-08-01", status: "on_time" as const }],
    };

    const result = mergeScrumWithSheet(["Pranav"], appEntries, sheet);
    expect(result.changed).toBe(false);
    expect(result.entries[0]).toBe(appEntries[0]);
  });

  it("orders the roster by the sheet's rows, keeping app-only members after them", () => {
    const sheet = { members: ["Rohan", "Pranav", "Ayush"], dates: [], cells: [] };
    const result = mergeScrumWithSheet(["Pranav", "Vrushali", "Rohan", "Ayush"], [], sheet);
    expect(result.members).toEqual(["Rohan", "Pranav", "Ayush", "Vrushali"]);
    expect(result.changed).toBe(true);
  });

  it("does not flag a change when the roster already matches the sheet order", () => {
    const sheet = { members: ["Pranav", "Rohan"], dates: [], cells: [] };
    const result = mergeScrumWithSheet(["Pranav", "Rohan", "Vrushali"], [], sheet);
    expect(result.members).toEqual(["Pranav", "Rohan", "Vrushali"]);
    expect(result.changed).toBe(false);
  });
});

describe("removeDisallowedCells", () => {
  it("drops '1st half off' cells before 2026-10-01 and keeps everything else", () => {
    const sheet = {
      members: ["Pranav"],
      dates: ["2026-09-30", "2026-10-01"],
      cells: [
        { member: "Pranav", date: "2026-09-30", status: "first_half_off" as const },
        { member: "Pranav", date: "2026-09-30", status: "late" as const },
        { member: "Pranav", date: "2026-10-01", status: "first_half_off" as const },
      ],
    };
    expect(removeDisallowedCells(sheet).cells).toEqual([
      { member: "Pranav", date: "2026-09-30", status: "late" },
      { member: "Pranav", date: "2026-10-01", status: "first_half_off" },
    ]);
  });
});

describe("removeDisallowedCells for '2nd half off'", () => {
  it("drops '2nd half off' cells before 2026-10-01 and keeps everything else", () => {
    const sheet = {
      members: ["Pranav"],
      dates: ["2026-09-30", "2026-10-01"],
      cells: [
        { member: "Pranav", date: "2026-09-30", status: "second_half_off" as const },
        { member: "Pranav", date: "2026-09-30", status: "late" as const },
        { member: "Pranav", date: "2026-10-01", status: "second_half_off" as const },
      ],
    };
    expect(removeDisallowedCells(sheet).cells).toEqual([
      { member: "Pranav", date: "2026-09-30", status: "late" },
      { member: "Pranav", date: "2026-10-01", status: "second_half_off" },
    ]);
  });
});

describe("parseSheetDate strictness", () => {
  it("rejects loose strings that Date() would turn into bogus dates", () => {
    expect(parseSheetDate("Total 5")).toBeUndefined();
    expect(parseSheetDate("Week 12")).toBeUndefined();
    expect(parseSheetDate("Oct 1")).toBeUndefined();
    expect(parseSheetDate("03/04/26")).toBeUndefined();
    expect(parseSheetDate("Notes")).toBeUndefined();
  });

  it("accepts d-MMM-yy and dd-MMM-yyyy, and rejects impossible dates", () => {
    expect(parseSheetDate("1-Oct-26")).toBe("2026-10-01");
    expect(parseSheetDate("01-October-2026")).toBe("2026-10-01");
    expect(parseSheetDate("31-Feb-26")).toBeUndefined();
    expect(parseSheetDate("2026-02-30")).toBeUndefined();
    expect(parseSheetDate("5-Foo-26")).toBeUndefined();
  });
});

describe("columnLetter", () => {
  it("converts indexes to A1 letters", () => {
    expect(columnLetter(0)).toBe("A");
    expect(columnLetter(25)).toBe("Z");
    expect(columnLetter(26)).toBe("AA");
  });
});

describe("planSheetWrite", () => {
  const notesSheet = [
    [null, null, null, "All WFH"],
    ["Member", "30-Jul-26", "31-Jul-26"],
    ["Pranav", "On time", "Late"],
  ] as unknown as string[][];

  it("writes at the original header row (not A1) and adds no duplicate member rows", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-07-30", status: "leave" }),
      entry({ member: "Pranav", date: "2026-07-31", status: "late" }),
    ];
    const updates = planSheetWrite(notesSheet, ["Pranav"], ["2026-07-30", "2026-07-31"], entries);
    // Only the changed cell, on sheet row 3 (header is row 2, below the notes row).
    expect(updates).toEqual([{ range: "B3", values: [["Leave"]] }]);
  });

  it("appends new members below the last row and new dates after the last column", () => {
    const updates = planSheetWrite(
      notesSheet,
      ["Pranav", "New Hire"],
      ["2026-07-30", "2026-07-31", "2026-08-01"],
      [
        entry({ member: "Pranav", date: "2026-07-30", status: "on_time" }),
        entry({ member: "Pranav", date: "2026-07-31", status: "late" }),
        entry({ member: "New Hire", date: "2026-08-01", status: "on_time" }),
      ]
    );
    expect(updates).toEqual([
      { range: "D2", values: [["1-Aug-26"]] },
      { range: "A4", values: [["New Hire"]] },
      { range: "D4", values: [["On time"]] },
    ]);
    // Nothing targets the notes row or A1.
    expect(updates.every((u) => !/^[A-Z]+1(:|$)/.test(u.range))).toBe(true);
  });

  it("returns no updates when the sheet already matches", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-07-30", status: "on_time" }),
      entry({ member: "Pranav", date: "2026-07-31", status: "late" }),
    ];
    expect(planSheetWrite(notesSheet, ["Pranav"], ["2026-07-30", "2026-07-31"], entries)).toEqual([]);
  });

  it("preserves unrecognized cell text and never touches non-date columns", () => {
    const rows = [
      ["Member", "30-Jul-26", "31-Jul-26", "Total", "Notes"],
      ["Pranav", "WFH", "Late", "=COUNTA(B2:C2)", "check in"],
    ];
    const updates = planSheetWrite(
      rows,
      ["Pranav"],
      ["2026-07-30", "2026-07-31", "2026-08-01"],
      [
        entry({ member: "Pranav", date: "2026-07-30", status: "on_time" }), // app-only over raw "WFH"
        entry({ member: "Pranav", date: "2026-07-31", status: "late" }),
        entry({ member: "Pranav", date: "2026-08-01", status: "on_time" }),
      ]
    );
    // WFH kept; Total/Notes (cols D, E) untouched; new date appended after them (col F).
    expect(updates).toEqual([
      { range: "F1", values: [["1-Aug-26"]] },
      { range: "F2", values: [["On time"]] },
    ]);
  });

  it("writes the holiday label on owned cells but keeps unrecognized text", () => {
    const rows = [
      ["Member", "30-Jul-26", "31-Jul-26"],
      ["Pranav", "On time", "WFH"],
    ];
    const updates = planSheetWrite(rows, ["Pranav"], ["2026-07-30", "2026-07-31"], [], new Set(["2026-07-30", "2026-07-31"]));
    expect(updates).toEqual([{ range: "B2", values: [["Holiday"]] }]);
  });

  it("builds a fresh header at A1 for an empty sheet", () => {
    const updates = planSheetWrite([], ["Pranav"], ["2026-07-30"], [entry({ member: "Pranav", date: "2026-07-30" })]);
    expect(updates).toEqual([
      { range: "A1:B1", values: [["Member", "30-Jul-26"]] },
      { range: "A2:B2", values: [["Pranav", "On time"]] },
    ]);
  });
});

describe("planScrumSync", () => {
  const rows = [
    ["Member", "30-Jul-26"],
    ["Pranav", "Late"],
  ];

  it("merges against the state it is given, so a concurrent edit is not clobbered", () => {
    // Stale snapshot had no entry for Vrushali; fresh state (an edit made mid-sync) does.
    const fresh = [entry({ member: "Vrushali", date: "2026-07-31", status: "leave" })];
    const plan = planScrumSync({
      members: ["Pranav", "Vrushali"],
      attendance: fresh,
      holidayDates: new Set(),
      rows,
    });
    expect(plan.merged.entries).toContainEqual(fresh[0]);
    expect(plan.merged.entries.find((e) => e.member === "Pranav")?.status).toBe("late");
    expect(plan.updates).toContainEqual({ range: "C1", values: [["31-Jul-26"]] });
    expect(plan.updates).toContainEqual({ range: "A3", values: [["Vrushali"]] });
    expect(plan.updates).toContainEqual({ range: "C3", values: [["Leave"]] });
  });
});

describe("last working day in sheet sync", () => {
  const rows = [
    ["Member", "30-Oct-26", "2-Nov-26"],
    ["Pranav", "On time", "Late"],
    ["Vrushali", "Leave", "On time"],
  ];
  const lastDays = { Vrushali: "2026-10-30" };

  it("drops sheet cells dated after a member's last day", () => {
    const sheet = removeCellsAfterLastDay(parseSheetRows(rows), lastDays);
    expect(sheet.cells).toEqual([
      { member: "Pranav", date: "2026-10-30", status: "on_time" },
      { member: "Pranav", date: "2026-11-02", status: "late" },
      { member: "Vrushali", date: "2026-10-30", status: "leave" },
    ]);
    expect(sheet.members).toEqual(["Pranav", "Vrushali"]);
  });

  it("keeps the leaver on the roster, imports nothing after their last day, and writes nothing there", () => {
    const plan = planScrumSync({
      members: ["Pranav", "Vrushali"],
      attendance: [],
      holidayDates: new Set(),
      rows,
      lastDays,
    });
    expect(plan.merged.members).toEqual(["Pranav", "Vrushali"]);
    expect(
      plan.merged.entries.some((e) => e.member === "Vrushali" && e.date === "2026-11-02")
    ).toBe(false);
    expect(plan.merged.entries.find((e) => e.member === "Vrushali")?.date).toBe("2026-10-30");
    // Without the guard, sync would blank C3 (no app entry); it must leave it alone.
    expect(plan.updates).toEqual([]);
  });

  it("does not re-add a leaver whose row was deleted from the sheet", () => {
    const plan = planScrumSync({
      members: ["Pranav", "Vrushali"],
      attendance: [
        {
          id: "v1",
          date: "2026-10-30",
          member: "Vrushali",
          status: "leave",
          createdAt: "2026-10-30T00:00:00.000Z",
          updatedAt: "2026-10-30T00:00:00.000Z",
        },
      ],
      holidayDates: new Set(),
      rows: [
        ["Member", "30-Oct-26", "2-Nov-26"],
        ["Pranav", "On time", "Late"],
      ],
      lastDays,
    });
    expect(plan.merged.members).toEqual(["Pranav", "Vrushali"]);
    expect(plan.merged.entries.some((e) => e.member === "Vrushali")).toBe(true);
    expect(plan.updates).toEqual([]);
  });

  it("does not write a holiday label into a leaver's cell after their last day", () => {
    const updates = planSheetWrite(
      [
        ["Member", "2-Nov-26"],
        ["Vrushali", ""],
      ],
      ["Vrushali"],
      ["2026-11-02"],
      [],
      new Set(["2026-11-02"]),
      undefined,
      lastDays
    );
    expect(updates).toEqual([]);
  });
});

describe("start date in sheet sync", () => {
  const rows = [
    ["Member", "6-Nov-26", "10-Nov-26"],
    ["Pranav", "On time", "Late"],
    ["Uttam", "Leave", "On time"],
  ];
  const startDays = { Uttam: "2026-11-10" };

  it("drops sheet cells dated before a member's start date", () => {
    const sheet = removeCellsBeforeStartDay(parseSheetRows(rows), startDays);
    expect(sheet.cells).toEqual([
      { member: "Pranav", date: "2026-11-06", status: "on_time" },
      { member: "Pranav", date: "2026-11-10", status: "late" },
      { member: "Uttam", date: "2026-11-10", status: "on_time" },
    ]);
  });

  it("imports nothing before the start date and writes nothing there", () => {
    const plan = planScrumSync({
      members: ["Pranav", "Uttam"],
      attendance: [],
      holidayDates: new Set(),
      rows,
      startDays,
    });
    expect(plan.merged.members).toEqual(["Pranav", "Uttam"]);
    expect(plan.merged.entries.filter((e) => e.member === "Uttam").map((e) => e.date)).toEqual([
      "2026-11-10",
    ]);
    // Without the guard, sync would blank B3 (no app entry); it must leave it alone.
    expect(plan.updates).toEqual([]);
  });

  it("does not write a holiday label into a new joiner's cell before their start date", () => {
    const updates = planSheetWrite(
      [
        ["Member", "6-Nov-26"],
        ["Uttam", ""],
      ],
      ["Uttam"],
      ["2026-11-06"],
      [],
      new Set(["2026-11-06"]),
      undefined,
      undefined,
      startDays
    );
    expect(updates).toEqual([]);
  });
});

describe("planDateColumnInserts", () => {
  const rows = [
    ["Member", "14-Dec-26", "16-Dec-26", "18-Dec-26", "Notes"],
    ["Pranav", "On time", "On time", "Late", ""],
  ];

  it("inserts a late-logged day before the next newer date column", () => {
    expect(planDateColumnInserts(rows, ["2026-12-14", "2026-12-15"])).toEqual([
      { col: 2, date: "2026-12-15", headerRow: 0 },
    ]);
  });

  it("accounts for earlier inserts when several days are missing", () => {
    expect(planDateColumnInserts(rows, ["2026-12-17", "2026-12-15", "2026-12-13"])).toEqual([
      { col: 1, date: "2026-12-13", headerRow: 0 },
      { col: 3, date: "2026-12-15", headerRow: 0 },
      { col: 5, date: "2026-12-17", headerRow: 0 },
    ]);
  });

  it("leaves dates newer than every column to be appended", () => {
    expect(planDateColumnInserts(rows, ["2026-12-21", "2026-12-16"])).toEqual([]);
  });

  it("does nothing when the sheet has no date header yet", () => {
    expect(planDateColumnInserts([["Member"], ["Pranav"]], ["2026-12-15"])).toEqual([]);
  });
});

describe("combined sheet labels (scrum status + half day)", () => {
  it("exports the full dropdown list in order", () => {
    expect(SHEET_DROPDOWN_LABELS).toEqual([
      "On time",
      "Late",
      "Leave",
      "1st half off",
      "2nd half off",
      "On time + 1st half off",
      "On time + 2nd half off",
      "Late + 1st half off",
      "Late + 2nd half off",
      "Other",
      "Other + 1st half off",
      "Other + 2nd half off",
    ]);
  });

  it("round-trips every dropdown label", () => {
    for (const label of SHEET_DROPDOWN_LABELS) {
      const parsed = parseStatusCell(label);
      expect(parsed).toBeDefined();
      expect(sheetLabelFor(parsed!)).toBe(label);
    }
  });

  it("writes combined labels", () => {
    expect(sheetLabelFor({ status: "on_time", halfDay: "second_half_off" })).toBe("On time + 2nd half off");
    expect(sheetLabelFor({ status: "late", halfDay: "first_half_off" })).toBe("Late + 1st half off");
    expect(sheetLabelFor({ status: "late" })).toBe("Late");
  });

  it("parses tolerantly (case, spacing, + & /, either order)", () => {
    const want = { status: "on_time", halfDay: "second_half_off" };
    expect(parseStatusCell("on time+2nd half off")).toEqual(want);
    expect(parseStatusCell("  ON  TIME  &  2ND HALF OFF ")).toEqual(want);
    expect(parseStatusCell("On time / 2nd half")).toEqual(want);
    expect(parseStatusCell("2nd half off + On time")).toEqual(want);
    expect(parseStatusLabel("Late + 1st half off")).toBe("late");
  });

  it("rejects combinations that can't exist", () => {
    expect(parseStatusCell("Leave + 2nd half off")).toBeUndefined();
    expect(parseStatusCell("On time + Late")).toBeUndefined();
    expect(parseStatusCell("1st half off + 2nd half off")).toBeUndefined();
    expect(parseStatusCell("On time + 2nd half off + Late")).toBeUndefined();
    expect(parseStatusCell("On time + WFH")).toBeUndefined();
  });

  it("parseSheetRows keeps halfDay; removeDisallowedCells drops only a too-early halfDay", () => {
    const sheet = parseSheetRows([
      ["Member", "30-Sep-26", "1-Oct-26"],
      ["Pranav", "On time + 2nd half off", "Late + 1st half off"],
    ]);
    expect(sheet.cells).toEqual([
      { member: "Pranav", date: "2026-09-30", status: "on_time", halfDay: "second_half_off" },
      { member: "Pranav", date: "2026-10-01", status: "late", halfDay: "first_half_off" },
    ]);
    expect(removeDisallowedCells(sheet).cells).toEqual([
      { member: "Pranav", date: "2026-09-30", status: "on_time" },
      { member: "Pranav", date: "2026-10-01", status: "late", halfDay: "first_half_off" },
    ]);
  });

  it("merge updates an entry whose halfDay changed in the sheet", () => {
    const app = [entry({ member: "Pranav", date: "2026-10-01", status: "on_time" })];
    const sheet = parseSheetRows([
      ["Member", "1-Oct-26"],
      ["Pranav", "On time + 2nd half off"],
    ]);
    const merged = mergeScrumWithSheet(["Pranav"], app, sheet);
    expect(merged.changed).toBe(true);
    expect(merged.entries[0]).toMatchObject({ status: "on_time", halfDay: "second_half_off" });
  });

  it("planSheetWrite writes combined labels and treats them as owned cells", () => {
    const rows = [
      ["Member", "1-Oct-26", "2-Oct-26"],
      ["Pranav", "On time", "Late + 1st half off"],
    ];
    const entries = [
      entry({ member: "Pranav", date: "2026-10-01", status: "on_time", halfDay: "second_half_off" }),
      entry({ member: "Pranav", date: "2026-10-02", status: "late" }),
    ];
    expect(planSheetWrite(rows, ["Pranav"], ["2026-10-01", "2026-10-02"], entries)).toEqual([
      { range: "B2:C2", values: [["On time + 2nd half off", "Late"]] },
    ]);
  });
});
