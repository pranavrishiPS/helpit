import { describe, expect, it } from "vitest";
import {
  SCRUM_STATUSES,
  activeMembersOn,
  insightMembersForMonth,
  isMemberActiveOn,
  lastDayFor,
  startDayFor,
  withoutStartDay,
  withoutLastDay,
  computeScrumInsights,
  statusesForDate,
  entriesByDateForMember,
  entriesForDate,
  entriesForMonth,
  holidayForDate,
  listAttendanceMonths,
  listScrumDates,
  isWeekdayIso,
  isScrumWorkday,
  missingMembersOn,
  isMemberExpectedOn,
  scrumDayGap,
  recentScrumWorkdays,
  scrumDateStrip,
  applyScrumPick,
  canHaveHalfDay,
  halfDayOf,
  scrumDayLabel,
  selectedPickerOptions,
} from "@/lib/scrum-attendance";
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

describe("statusesForDate", () => {
  it("hides '1st half off' before 1 Oct 2026", () => {
    expect(statusesForDate("2026-09-30")).not.toContain("first_half_off");
  });

  it("offers '1st half off' from 1 Oct 2026", () => {
    expect(statusesForDate("2026-10-01")).toEqual(SCRUM_STATUSES);
  });

  it("keeps '1st half off' on an earlier date if an entry already uses it", () => {
    expect(statusesForDate("2026-09-30", "first_half_off")).toContain("first_half_off");
  });

  it("hides '2nd half off' before 1 Oct 2026", () => {
    expect(statusesForDate("2026-09-30")).not.toContain("second_half_off");
  });

  it("offers '2nd half off' from 1 Oct 2026", () => {
    expect(statusesForDate("2026-10-01")).toContain("second_half_off");
  });

  it("keeps '2nd half off' on an earlier date if an entry already uses it", () => {
    expect(statusesForDate("2026-09-30", "second_half_off")).toContain("second_half_off");
  });
});

describe("computeScrumInsights", () => {
  it("computes per-member counts and on-time rate", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-08-01", status: "on_time" }),
      entry({ member: "Pranav", date: "2026-08-02", status: "late" }),
      entry({ member: "Pranav", date: "2026-08-03", status: "on_time" }),
      entry({ member: "Vrushali", date: "2026-08-01", status: "leave" }),
    ];

    const insights = computeScrumInsights(["Pranav", "Vrushali"], entries);
    const pranav = insights.find((i) => i.member === "Pranav")!;
    const vrushali = insights.find((i) => i.member === "Vrushali")!;

    expect(pranav.onTime).toBe(2);
    expect(pranav.late).toBe(1);
    expect(pranav.totalDays).toBe(3);
    expect(pranav.onTimeRate).toBe(67);

    expect(vrushali.leave).toBe(1);
    expect(vrushali.totalDays).toBe(1);
    expect(vrushali.attendedDays).toBe(0);
    expect(vrushali.onTimeRate).toBeNull();
  });

  it("returns a null on-time rate for a member on leave every tracked day", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-08-01", status: "leave" }),
      entry({ member: "Pranav", date: "2026-08-02", status: "leave" }),
    ];
    const [pranav] = computeScrumInsights(["Pranav"], entries);
    expect(pranav.totalDays).toBe(2);
    expect(pranav.attendedDays).toBe(0);
    expect(pranav.onTimeRate).toBeNull();
  });

  it("computes the rate out of attended days only in a mixed month", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-08-01", status: "on_time" }),
      entry({ member: "Pranav", date: "2026-08-02", status: "late" }),
      entry({ member: "Pranav", date: "2026-08-03", status: "leave" }),
    ];
    const [pranav] = computeScrumInsights(["Pranav"], entries);
    expect(pranav.totalDays).toBe(3);
    expect(pranav.attendedDays).toBe(2);
    expect(pranav.onTimeRate).toBe(50);
  });

  it("excludes 'leave' status entries from the on-time rate", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-08-01", status: "on_time" }),
      entry({ member: "Pranav", date: "2026-08-02", status: "leave" }),
    ];
    const insights = computeScrumInsights(["Pranav"], entries);
    expect(insights[0].onTimeRate).toBe(100);
  });

  it("excludes 'other' status entries from the on-time rate", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-08-01", status: "on_time" }),
      entry({ member: "Pranav", date: "2026-08-02", status: "other", note: "Workshop" }),
    ];
    const insights = computeScrumInsights(["Pranav"], entries);
    expect(insights[0].onTimeRate).toBe(100);
  });

  it("counts '1st half off' in total days but excludes it from the on-time rate", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-10-01", status: "on_time" }),
      entry({ member: "Pranav", date: "2026-10-02", status: "first_half_off" }),
    ];
    const [pranav] = computeScrumInsights(["Pranav"], entries);
    expect(pranav.firstHalfOff).toBe(1);
    expect(pranav.totalDays).toBe(2);
    expect(pranav.attendedDays).toBe(1);
    expect(pranav.onTimeRate).toBe(100);
  });

  it("counts '2nd half off' in total days but excludes it from the on-time rate", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-10-01", status: "on_time" }),
      entry({ member: "Pranav", date: "2026-10-02", status: "second_half_off" }),
      entry({ member: "Pranav", date: "2026-10-03", status: "first_half_off" }),
    ];
    const [pranav] = computeScrumInsights(["Pranav"], entries);
    expect(pranav.secondHalfOff).toBe(1);
    expect(pranav.firstHalfOff).toBe(1);
    expect(pranav.totalDays).toBe(3);
    expect(pranav.attendedDays).toBe(1);
    expect(pranav.onTimeRate).toBe(100);
  });

  it("includes roster members with zero logged days", () => {
    const insights = computeScrumInsights(["Aryan"], []);
    expect(insights).toEqual([
      {
        member: "Aryan",
        onTime: 0,
        late: 0,
        leave: 0,
        firstHalfOff: 0,
        secondHalfOff: 0,
        totalDays: 0,
        attendedDays: 0,
        onTimeRate: null,
      },
    ]);
  });

  it("includes members with entries even if no longer on the roster", () => {
    const entries = [entry({ member: "Former Member", date: "2026-08-01" })];
    const insights = computeScrumInsights([], entries);
    expect(insights.map((i) => i.member)).toEqual(["Former Member"]);
  });
});

describe("listScrumDates", () => {
  it("returns distinct dates sorted most-recent-first", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-08-01" }),
      entry({ member: "Vrushali", date: "2026-08-01" }),
      entry({ member: "Pranav", date: "2026-08-03" }),
    ];
    expect(listScrumDates(entries)).toEqual(["2026-08-03", "2026-08-01"]);
  });
});

describe("entriesForDate", () => {
  it("filters entries to the given date", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-08-01" }),
      entry({ member: "Pranav", date: "2026-08-02" }),
    ];
    expect(entriesForDate(entries, "2026-08-01")).toHaveLength(1);
  });
});

describe("entriesForMonth", () => {
  it("filters entries to the given month", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-08-01" }),
      entry({ member: "Pranav", date: "2026-08-31" }),
      entry({ member: "Pranav", date: "2026-09-01" }),
    ];
    expect(entriesForMonth(entries, "2026-08")).toHaveLength(2);
    expect(entriesForMonth(entries, "2026-09")).toHaveLength(1);
  });
});

describe("listAttendanceMonths", () => {
  it("returns distinct months sorted most-recent-first", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-08-01" }),
      entry({ member: "Vrushali", date: "2026-09-05" }),
      entry({ member: "Pranav", date: "2026-08-20" }),
    ];
    expect(listAttendanceMonths(entries)).toEqual(["2026-09", "2026-08"]);
  });
});

describe("entriesByDateForMember", () => {
  it("maps a single member's entries by date, ignoring other members", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-08-01", status: "late" }),
      entry({ member: "Vrushali", date: "2026-08-01", status: "leave" }),
    ];
    const byDate = entriesByDateForMember(entries, "Pranav");
    expect(byDate.size).toBe(1);
    expect(byDate.get("2026-08-01")?.status).toBe("late");
  });
});

describe("holidayForDate", () => {
  it("finds a holiday matching the given date", () => {
    const holidays = [{ date: "2026-09-14", label: "Holiday" }];
    expect(holidayForDate(holidays, "2026-09-14")).toEqual({
      date: "2026-09-14",
      label: "Holiday",
    });
  });

  it("returns undefined when the date has no holiday", () => {
    const holidays = [{ date: "2026-09-14" }];
    expect(holidayForDate(holidays, "2026-09-15")).toBeUndefined();
  });
});

describe("last working day helpers", () => {
  const lastDays = { Vrushali: "2026-10-30", Uttam: "2026-11-05" };

  it("looks up a member's last day case-insensitively", () => {
    expect(lastDayFor(lastDays, "Vrushali")).toBe("2026-10-30");
    expect(lastDayFor(lastDays, "vrushali")).toBe("2026-10-30");
    expect(lastDayFor(lastDays, "Pranav")).toBeUndefined();
    expect(lastDayFor(undefined, "Pranav")).toBeUndefined();
  });

  it("treats the last day itself as active and the day after as gone", () => {
    expect(isMemberActiveOn(lastDays, "Vrushali", "2026-10-30")).toBe(true);
    expect(isMemberActiveOn(lastDays, "Vrushali", "2026-10-31")).toBe(false);
    expect(isMemberActiveOn(lastDays, "Pranav", "2030-01-01")).toBe(true);
  });

  it("filters the daily list by date, keeping leavers on past dates", () => {
    const members = ["Pranav", "Vrushali", "Uttam"];
    expect(activeMembersOn(members, lastDays, "2026-10-29")).toEqual(members);
    expect(activeMembersOn(members, lastDays, "2026-11-02")).toEqual(["Pranav", "Uttam"]);
    expect(activeMembersOn(members, lastDays, "2026-11-06")).toEqual(["Pranav"]);
  });

  it("drops roster-only leavers from months after their last day", () => {
    const members = ["Pranav", "Vrushali", "Uttam"];
    expect(insightMembersForMonth(members, lastDays, "2026-10")).toEqual(members);
    expect(insightMembersForMonth(members, lastDays, "2026-11")).toEqual(["Pranav", "Uttam"]);
    expect(insightMembersForMonth(members, lastDays, "2026-12")).toEqual(["Pranav"]);
  });

  it("still shows a leaver in a month where they have entries", () => {
    const monthEntries = [entry({ member: "Vrushali", date: "2026-11-02" })];
    const insights = computeScrumInsights(
      insightMembersForMonth(["Pranav", "Vrushali"], lastDays, "2026-11"),
      monthEntries
    );
    expect(insights.map((i) => i.member).sort()).toEqual(["Pranav", "Vrushali"]);
  });

  it("removes every casing of a member's key", () => {
    expect(withoutLastDay({ Vrushali: "2026-10-30", vrushali: "2026-10-01", Uttam: "2026-11-05" }, "VRUSHALI"))
      .toEqual({ Uttam: "2026-11-05" });
    expect(withoutLastDay(undefined, "x")).toEqual({});
  });
});

describe("start date helpers", () => {
  const startDays = { Uttam: "2026-11-10" };
  const lastDays = { Vrushali: "2026-10-30" };

  it("looks up a member's start date case-insensitively", () => {
    expect(startDayFor(startDays, "uttam")).toBe("2026-11-10");
    expect(startDayFor(startDays, "Pranav")).toBeUndefined();
    expect(startDayFor(undefined, "Uttam")).toBeUndefined();
  });

  it("treats the start date itself as active and the day before as not started", () => {
    expect(isMemberActiveOn(undefined, "Uttam", "2026-11-09", startDays)).toBe(false);
    expect(isMemberActiveOn(undefined, "Uttam", "2026-11-10", startDays)).toBe(true);
    expect(isMemberActiveOn(undefined, "Pranav", "2020-01-01", startDays)).toBe(true);
  });

  it("applies both bounds together", () => {
    const both = { lastDays: { Uttam: "2026-11-20" }, startDays };
    expect(isMemberActiveOn(both.lastDays, "Uttam", "2026-11-09", both.startDays)).toBe(false);
    expect(isMemberActiveOn(both.lastDays, "Uttam", "2026-11-15", both.startDays)).toBe(true);
    expect(isMemberActiveOn(both.lastDays, "Uttam", "2026-11-21", both.startDays)).toBe(false);
  });

  it("hides members not yet started from the daily list", () => {
    const members = ["Pranav", "Vrushali", "Uttam"];
    expect(activeMembersOn(members, lastDays, "2026-10-29", startDays)).toEqual(["Pranav", "Vrushali"]);
    expect(activeMembersOn(members, lastDays, "2026-11-10", startDays)).toEqual(["Pranav", "Uttam"]);
  });

  it("includes a member in a month's insights only if active on at least one day of it", () => {
    const members = ["Pranav", "Vrushali", "Uttam"];
    expect(insightMembersForMonth(members, lastDays, "2026-10", startDays)).toEqual(["Pranav", "Vrushali"]);
    // Starts mid-month: included.
    expect(insightMembersForMonth(members, lastDays, "2026-11", startDays)).toEqual(["Pranav", "Uttam"]);
    // Starts on the last day of a 30-day month: included.
    expect(insightMembersForMonth(["Uttam"], undefined, "2026-11", { Uttam: "2026-11-30" })).toEqual(["Uttam"]);
    expect(insightMembersForMonth(["Uttam"], undefined, "2026-11", { Uttam: "2026-12-01" })).toEqual([]);
  });

  it("removes every casing of a member's start date key", () => {
    expect(withoutStartDay({ Uttam: "2026-11-10", uttam: "2026-11-01", Pranav: "2026-01-01" }, "UTTAM"))
      .toEqual({ Pranav: "2026-01-01" });
  });
});

describe("half day alongside a scrum status", () => {
  it("counts halfDay in the half columns and each day once in totalDays", () => {
    const entries = [
      entry({ member: "Pranav", date: "2026-10-01", status: "on_time", halfDay: "second_half_off" }),
      entry({ member: "Pranav", date: "2026-10-02", status: "late", halfDay: "first_half_off" }),
      entry({ member: "Pranav", date: "2026-10-05", status: "second_half_off" }),
      entry({ member: "Pranav", date: "2026-10-06", status: "first_half_off" }),
      entry({ member: "Pranav", date: "2026-10-07", status: "leave" }),
      entry({ member: "Pranav", date: "2026-10-08", status: "other", halfDay: "second_half_off" }),
    ];
    const [row] = computeScrumInsights(["Pranav"], entries);
    expect(row).toMatchObject({
      onTime: 1,
      late: 1,
      leave: 1,
      firstHalfOff: 2,
      secondHalfOff: 3,
      attendedDays: 2,
      totalDays: 5,
      onTimeRate: 50,
    });
  });

  it("ignores a stray halfDay on a leave status", () => {
    const [row] = computeScrumInsights(
      ["Pranav"],
      [entry({ member: "Pranav", date: "2026-10-01", status: "leave", halfDay: "first_half_off" })]
    );
    expect(row.firstHalfOff).toBe(0);
  });

  it("halfDayOf / canHaveHalfDay", () => {
    expect(canHaveHalfDay("on_time")).toBe(true);
    expect(canHaveHalfDay("other")).toBe(true);
    expect(canHaveHalfDay("leave")).toBe(false);
    expect(canHaveHalfDay("first_half_off")).toBe(false);
    expect(halfDayOf({ status: "second_half_off" })).toBe("second_half_off");
    expect(halfDayOf({ status: "late", halfDay: "first_half_off" })).toBe("first_half_off");
    expect(halfDayOf({ status: "late" })).toBeUndefined();
  });

  it("scrumDayLabel shows both parts when both exist", () => {
    expect(scrumDayLabel({ status: "on_time", halfDay: "second_half_off" })).toBe("On time · 2nd half");
    expect(scrumDayLabel({ status: "late", halfDay: "first_half_off" })).toBe("Late · 1st half");
    expect(scrumDayLabel({ status: "on_time" })).toBe("On time");
    expect(scrumDayLabel({ status: "second_half_off" })).toBe("2nd half off");
  });
});

describe("applyScrumPick", () => {
  it("picks a scrum status on an empty day", () => {
    expect(applyScrumPick({}, "on_time")).toEqual({ status: "on_time" });
  });

  it("turns a half-off status into scrum status + halfDay", () => {
    expect(applyScrumPick({ status: "second_half_off" }, "on_time")).toEqual({
      status: "on_time",
      halfDay: "second_half_off",
    });
    expect(applyScrumPick({ status: "first_half_off" }, "late")).toEqual({
      status: "late",
      halfDay: "first_half_off",
    });
  });

  it("replaces leave with a scrum status", () => {
    expect(applyScrumPick({ status: "leave" }, "late")).toEqual({ status: "late" });
  });

  it("keeps halfDay when switching between scrum statuses", () => {
    expect(applyScrumPick({ status: "on_time", halfDay: "second_half_off" }, "late")).toEqual({
      status: "late",
      halfDay: "second_half_off",
    });
  });

  it("Leave clears halfDay", () => {
    expect(applyScrumPick({ status: "on_time", halfDay: "first_half_off" }, "leave")).toEqual({
      status: "leave",
    });
  });

  it("a half with a scrum status sets, switches, and toggles off halfDay", () => {
    expect(applyScrumPick({ status: "on_time" }, "second_half_off")).toEqual({
      status: "on_time",
      halfDay: "second_half_off",
    });
    expect(applyScrumPick({ status: "on_time", halfDay: "second_half_off" }, "first_half_off")).toEqual({
      status: "on_time",
      halfDay: "first_half_off",
    });
    expect(applyScrumPick({ status: "on_time", halfDay: "second_half_off" }, "second_half_off")).toEqual({
      status: "on_time",
    });
  });

  it("a half without a scrum status becomes the status", () => {
    expect(applyScrumPick({}, "first_half_off")).toEqual({ status: "first_half_off" });
    expect(applyScrumPick({ status: "leave" }, "second_half_off")).toEqual({ status: "second_half_off" });
    expect(applyScrumPick({ status: "first_half_off" }, "second_half_off")).toEqual({
      status: "second_half_off",
    });
  });

  it("selectedPickerOptions highlights one option per group", () => {
    expect(selectedPickerOptions({})).toEqual({});
    expect(selectedPickerOptions({ status: "late", halfDay: "first_half_off" })).toEqual({
      scrum: "late",
      leave: "first_half_off",
    });
    expect(selectedPickerOptions({ status: "on_time" })).toEqual({ scrum: "on_time", leave: undefined });
    expect(selectedPickerOptions({ status: "leave" })).toEqual({ leave: "leave" });
  });
});

describe("missing attendance (red jewel)", () => {
  // 2026-12-18 is a Friday; 19/20 are the weekend; 14 is Monday.
  const today = "2026-12-18";
  const members = ["Asha", "Ben", "Cara"];
  const holidays = [{ date: "2026-12-16", label: "Fest" }];

  it("treats only Mon–Fri as weekdays", () => {
    expect(isWeekdayIso("2026-12-14")).toBe(true);
    expect(isWeekdayIso("2026-12-18")).toBe(true);
    expect(isWeekdayIso("2026-12-19")).toBe(false);
    expect(isWeekdayIso("2026-12-20")).toBe(false);
  });

  it("excludes weekends, holidays and future dates from workdays", () => {
    expect(isScrumWorkday("2026-12-18", holidays, today)).toBe(true);
    expect(isScrumWorkday("2026-12-19", holidays, today)).toBe(false);
    expect(isScrumWorkday("2026-12-16", holidays, today)).toBe(false);
    expect(isScrumWorkday("2026-12-21", holidays, today)).toBe(false);
  });

  // Everyone has history from 1 Dec, so they're all expected on the December dates below.
  const history = members.map((m) => entry({ date: "2026-12-01", member: m, status: "on_time" }));

  it("lists expected members with no entry, any status counting as logged", () => {
    const entries = [
      ...history,
      entry({ date: "2026-12-17", member: "asha", status: "leave" }),
      entry({ date: "2026-12-17", member: "Ben", status: "other" }),
    ];
    expect(missingMembersOn(members, entries, "2026-12-17", { today })).toEqual(["Cara"]);
  });

  it("respects start and last days", () => {
    const entries = [...history, entry({ date: "2026-12-15", member: "Ben", status: "on_time" })];
    const opts = { today, lastDays: { Asha: "2026-12-14" }, startDays: { Cara: "2026-12-16" } };
    expect(missingMembersOn(members, entries, "2026-12-15", opts)).toEqual([]);
    expect(missingMembersOn(members, entries, "2026-12-14", opts)).toEqual(["Asha", "Ben"]);
  });

  it("without a start date, a member is expected only from their first entry", () => {
    const entries = [entry({ date: "2026-12-14", member: "Cara", status: "on_time" })];
    expect(missingMembersOn(["Cara"], entries, "2026-12-11", { today })).toEqual([]);
    expect(scrumDayGap("2026-12-11", { members: ["Cara"], entries, holidays, today })).toBeNull();
    expect(missingMembersOn(["Cara"], entries, "2026-12-15", { today })).toEqual(["Cara"]);
  });

  it("a member with no entries and no start date is expected only from today", () => {
    expect(missingMembersOn(["Cara"], [], "2026-12-17", { today })).toEqual([]);
    expect(missingMembersOn(["Cara"], [], today, { today })).toEqual(["Cara"]);
    expect(isMemberExpectedOn("Cara", "2026-12-17", [], { today })).toBe(false);
    expect(isMemberExpectedOn("Cara", today, [], { today })).toBe(true);
  });

  it("an explicit start date wins over the first entry and today", () => {
    const entries = [entry({ date: "2026-12-14", member: "Cara", status: "on_time" })];
    const startDays = { cara: "2026-12-10" };
    expect(missingMembersOn(["Cara"], entries, "2026-12-11", { today, startDays })).toEqual(["Cara"]);
    expect(missingMembersOn(["Cara"], entries, "2026-12-09", { today, startDays })).toEqual([]);
    expect(missingMembersOn(["Cara"], [], "2026-12-11", { today, startDays })).toEqual(["Cara"]);
  });

  it("reports every expected member when nothing is logged", () => {
    const gap = scrumDayGap("2026-12-17", { members, entries: history, holidays, today });
    expect(gap).toEqual({ missing: members, nothingLogged: true });
  });

  it("returns null for complete days, weekends, holidays and future dates", () => {
    const full = members.map((m) => entry({ date: "2026-12-17", member: m, status: "on_time" }));
    const opts = { members, entries: full, holidays, today };
    expect(scrumDayGap("2026-12-17", opts)).toBeNull();
    expect(scrumDayGap("2026-12-19", opts)).toBeNull();
    expect(scrumDayGap("2026-12-16", opts)).toBeNull();
    expect(scrumDayGap("2026-12-21", opts)).toBeNull();
  });

  it("flags a partial day without calling it nothing logged", () => {
    const entries = [...history, entry({ date: "2026-12-17", member: "Asha", status: "late" })];
    expect(scrumDayGap("2026-12-17", { members, entries, holidays, today })).toEqual({
      missing: ["Ben", "Cara"],
      nothingLogged: false,
    });
  });

  it("returns null when no one is active on the date", () => {
    expect(
      scrumDayGap("2026-12-17", { members, entries: [], holidays, today, startDays: { Asha: "2027-01-01", Ben: "2027-01-01", Cara: "2027-01-01" } })
    ).toBeNull();
  });

  it("walks back over weekends and holidays for recent workdays", () => {
    expect(recentScrumWorkdays(today, holidays, 5)).toEqual([
      "2026-12-18",
      "2026-12-17",
      "2026-12-15",
      "2026-12-14",
      "2026-12-11",
    ]);
    // Starting on a weekend skips it.
    expect(recentScrumWorkdays("2026-12-20", [], 1)).toEqual(["2026-12-18"]);
  });

  it("builds a de-duplicated, newest-first, capped date strip", () => {
    const entries = [
      entry({ date: "2026-12-18", member: "Asha" }),
      entry({ date: "2026-12-12", member: "Asha" }), // Saturday with data still shows
      entry({ date: "2026-11-02", member: "Asha" }),
    ];
    const strip = scrumDateStrip(entries, holidays, today, { workdays: 3, logged: 10, max: 15 });
    expect(strip).toEqual(["2026-12-18", "2026-12-17", "2026-12-15", "2026-12-12", "2026-11-02"]);
    expect(scrumDateStrip(entries, holidays, today, { workdays: 3, logged: 10, max: 2 })).toEqual([
      "2026-12-18",
      "2026-12-17",
    ]);
  });
});
