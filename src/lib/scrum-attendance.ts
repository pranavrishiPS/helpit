import type { ScrumAttendanceEntry, ScrumHalfDay, ScrumHoliday, ScrumStatus } from "./types";

export const SCRUM_STATUSES: ScrumStatus[] = ["on_time", "late", "leave", "first_half_off", "second_half_off", "other"];

export const SCRUM_STATUS_LABELS: Record<ScrumStatus, string> = {
  on_time: "On time",
  late: "Late",
  leave: "Leave",
  first_half_off: "1st half off",
  second_half_off: "2nd half off",
  other: "Other",
};

/** First scrum date on which "1st half off" / "2nd half off" are offered as statuses. */
export const FIRST_HALF_OFF_START_DATE = "2026-10-01";

/**
 * Statuses offered for a scrum date. "1st half off" / "2nd half off" only exist from
 * FIRST_HALF_OFF_START_DATE onward, but is kept visible on an earlier date
 * if an entry already uses it (e.g. synced from the sheet).
 */
export function statusesForDate(date: string, current?: ScrumStatus): ScrumStatus[] {
  return SCRUM_STATUSES.filter(
    (status) => isStatusAllowedOnDate(status, date) || current === status
  );
}

/** Whether a status may be newly recorded for a scrum date (half-day offs only from FIRST_HALF_OFF_START_DATE). */
export function isStatusAllowedOnDate(status: ScrumStatus, date: string): boolean {
  const isHalfOff = status === "first_half_off" || status === "second_half_off";
  return !isHalfOff || date >= FIRST_HALF_OFF_START_DATE;
}

/** Scrum group of the day picker: statuses that mean the member's scrum was accounted for. */
export const SCRUM_GROUP_STATUSES: ScrumStatus[] = ["on_time", "late", "other"];

/** Leaves group of the day picker. */
export const LEAVE_GROUP_STATUSES: ScrumStatus[] = ["leave", "first_half_off", "second_half_off"];

/** Short picker / badge labels for the Leaves group. */
export const LEAVE_GROUP_LABELS: Record<"leave" | ScrumHalfDay, string> = {
  leave: "Leave",
  first_half_off: "1st half",
  second_half_off: "2nd half",
};

/** True for statuses that can carry a `halfDay` alongside them (on_time, late, other). */
export function canHaveHalfDay(status: ScrumStatus): boolean {
  return SCRUM_GROUP_STATUSES.includes(status);
}

function isHalfDayStatus(status: ScrumStatus): status is ScrumHalfDay {
  return status === "first_half_off" || status === "second_half_off";
}

/** The half day a member took off on a day, from either the status or the halfDay field. */
export function halfDayOf(
  entry: Pick<ScrumAttendanceEntry, "status" | "halfDay">
): ScrumHalfDay | undefined {
  if (isHalfDayStatus(entry.status)) return entry.status;
  return canHaveHalfDay(entry.status) ? entry.halfDay : undefined;
}

/** Display label for a day: "On time", or "On time · 2nd half" when a half day sits alongside. */
export function scrumDayLabel(entry: Pick<ScrumAttendanceEntry, "status" | "halfDay">): string {
  const base = SCRUM_STATUS_LABELS[entry.status];
  if (!canHaveHalfDay(entry.status) || !entry.halfDay) return base;
  return `${base} · ${LEAVE_GROUP_LABELS[entry.halfDay]}`;
}

/** A member's picked value for one day; no status means nothing picked yet. */
export interface ScrumDayValue {
  status?: ScrumStatus;
  halfDay?: ScrumHalfDay;
}

/**
 * Next picker value after clicking `pick` (an option from either group):
 * - Scrum option: a half-off status turns into that half as halfDay; leave is replaced; otherwise halfDay is kept.
 * - Leave: status leave, halfDay cleared.
 * - 1st / 2nd half: with a scrum status set, sets (or toggles off) halfDay; otherwise becomes the status.
 */
export function applyScrumPick(current: ScrumDayValue, pick: ScrumStatus): ScrumDayValue {
  const { status, halfDay } = current;
  if (canHaveHalfDay(pick)) {
    if (status && isHalfDayStatus(status)) return { status: pick, halfDay: status };
    if (status === "leave" || !halfDay) return { status: pick };
    return { status: pick, halfDay };
  }
  if (!isHalfDayStatus(pick)) return { status: pick }; // leave
  if (status && canHaveHalfDay(status)) {
    return halfDay === pick ? { status } : { status, halfDay: pick };
  }
  return { status: pick };
}

/** The option highlighted in each picker group. */
export function selectedPickerOptions(value: ScrumDayValue): {
  scrum?: ScrumStatus;
  leave?: ScrumStatus;
} {
  const { status, halfDay } = value;
  if (!status) return {};
  if (canHaveHalfDay(status)) return { scrum: status, leave: halfDay };
  return { leave: status };
}

export interface ScrumMemberInsight {
  member: string;
  onTime: number;
  late: number;
  leave: number;
  /** Days with a 1st half off: status first_half_off, or a scrum status with halfDay first_half_off. */
  firstHalfOff: number;
  /** Days with a 2nd half off: status second_half_off, or a scrum status with halfDay second_half_off. */
  secondHalfOff: number;
  /**
   * Days whose status is on_time, late, leave, first_half_off or second_half_off — the total
   * tracked days this insight is out of. A day counts once even with a halfDay. "Other" is excluded.
   */
  totalDays: number;
  /** on_time + late — scrums the member actually attended. Denominator for the on-time rate and the Late column. */
  attendedDays: number;
  /**
   * Percentage of attended (on_time/late) days the member was on time, 0-100.
   * "Leave", "1st half off", "2nd half off" and "other" days are excluded. null when attendedDays is 0.
   */
  onTimeRate: number | null;
}

/** Insights for every member with either a roster entry or at least one logged record. */
export function computeScrumInsights(
  members: string[],
  entries: ScrumAttendanceEntry[]
): ScrumMemberInsight[] {
  const allMembers = [...new Set([...members, ...entries.map((e) => e.member)])];

  return allMembers.map((member) => {
    const memberEntries = entries.filter((e) => e.member === member);
    const onTime = memberEntries.filter((e) => e.status === "on_time").length;
    const late = memberEntries.filter((e) => e.status === "late").length;
    const leave = memberEntries.filter((e) => e.status === "leave").length;
    const halfOffOnly = memberEntries.filter((e) => isHalfDayStatus(e.status)).length;
    const firstHalfOff = memberEntries.filter((e) => halfDayOf(e) === "first_half_off").length;
    const secondHalfOff = memberEntries.filter((e) => halfDayOf(e) === "second_half_off").length;
    const attendedDays = onTime + late;

    return {
      member,
      onTime,
      late,
      leave,
      firstHalfOff,
      secondHalfOff,
      totalDays: onTime + late + leave + halfOffOnly,
      attendedDays,
      onTimeRate: attendedDays > 0 ? Math.round((onTime / attendedDays) * 100) : null,
    };
  });
}

/** Entries whose date falls in the given month (format "yyyy-MM"). */
export function entriesForMonth(
  entries: ScrumAttendanceEntry[],
  monthKey: string
): ScrumAttendanceEntry[] {
  return entries.filter((e) => e.date.startsWith(monthKey));
}

/** Distinct months (format "yyyy-MM") that have at least one logged entry, most recent first. */
export function listAttendanceMonths(entries: ScrumAttendanceEntry[]): string[] {
  return [...new Set(entries.map((e) => e.date.slice(0, 7)))].sort().reverse();
}

/** Distinct scrum dates that have at least one logged entry, most recent first. */
export function listScrumDates(entries: ScrumAttendanceEntry[]): string[] {
  return [...new Set(entries.map((e) => e.date))].sort().reverse();
}

export function entriesForDate(
  entries: ScrumAttendanceEntry[],
  date: string
): ScrumAttendanceEntry[] {
  return entries.filter((e) => e.date === date);
}

/** date (YYYY-MM-DD) -> entry, for a single member's entries. */
export function entriesByDateForMember(
  entries: ScrumAttendanceEntry[],
  member: string
): Map<string, ScrumAttendanceEntry> {
  const map = new Map<string, ScrumAttendanceEntry>();
  for (const entry of entries) {
    if (entry.member === member) map.set(entry.date, entry);
  }
  return map;
}

/** The holiday entry for a given date, if that date is marked as a holiday. */
export function holidayForDate(
  holidays: ScrumHoliday[],
  date: string
): ScrumHoliday | undefined {
  return holidays.find((h) => h.date === date);
}

/** member name -> last working day (YYYY-MM-DD). Keys use the roster spelling. */
export type ScrumMemberLastDays = Record<string, string>;

/** member name -> start date (YYYY-MM-DD). Keys use the roster spelling. */
export type ScrumMemberStartDays = Record<string, string>;

/** A member's date from a name -> date map, matched case-insensitively. */
function memberDayFor(days: Record<string, string> | undefined, member: string): string | undefined {
  if (!days) return undefined;
  if (days[member]) return days[member];
  const target = member.trim().toLowerCase();
  const key = Object.keys(days).find((k) => k.trim().toLowerCase() === target);
  return key ? days[key] : undefined;
}

/** A member's last working day, matched case-insensitively; undefined when none is set. */
export function lastDayFor(
  lastDays: ScrumMemberLastDays | undefined,
  member: string
): string | undefined {
  return memberDayFor(lastDays, member);
}

/** A member's start date, matched case-insensitively; undefined when none is set. */
export function startDayFor(
  startDays: ScrumMemberStartDays | undefined,
  member: string
): string | undefined {
  return memberDayFor(startDays, member);
}

/**
 * True when the member is on the team on `date`: start <= date <= last day, either bound
 * optional. `startDays` is optional so last-day-only callers keep working.
 */
export function isMemberActiveOn(
  lastDays: ScrumMemberLastDays | undefined,
  member: string,
  date: string,
  startDays?: ScrumMemberStartDays
): boolean {
  const lastDay = lastDayFor(lastDays, member);
  const startDay = startDayFor(startDays, member);
  return (!lastDay || date <= lastDay) && (!startDay || date >= startDay);
}

/** Roster members to show in the daily logging list for `date`. */
export function activeMembersOn(
  members: string[],
  lastDays: ScrumMemberLastDays | undefined,
  date: string,
  startDays?: ScrumMemberStartDays
): string[] {
  return members.filter((m) => isMemberActiveOn(lastDays, m, date, startDays));
}

/**
 * Roster members to include in a month's insights (format "yyyy-MM"): only those active on
 * at least one day of the month (last day on/after the 1st, start on/before the month end).
 * Members with entries in the month still show, since computeScrumInsights adds everyone
 * who has an entry.
 */
export function insightMembersForMonth(
  members: string[],
  lastDays: ScrumMemberLastDays | undefined,
  monthKey: string,
  startDays?: ScrumMemberStartDays
): string[] {
  const monthStart = `${monthKey}-01`;
  // "-31" sorts on/after every real day of any month, so it works as the month's upper bound.
  const monthEnd = `${monthKey}-31`;
  return members.filter((m) => {
    const lastDay = lastDayFor(lastDays, m);
    const startDay = startDayFor(startDays, m);
    return (!lastDay || lastDay >= monthStart) && (!startDay || startDay <= monthEnd);
  });
}

/** Copy of a name -> date map with every key matching `member` (case-insensitive) removed. */
export function withoutLastDay(
  lastDays: ScrumMemberLastDays | undefined,
  member: string
): ScrumMemberLastDays {
  const target = member.trim().toLowerCase();
  return Object.fromEntries(
    Object.entries(lastDays ?? {}).filter(([k]) => k.trim().toLowerCase() !== target)
  );
}

/** Copy of startDays with every key matching `member` (case-insensitive) removed. */
export function withoutStartDay(
  startDays: ScrumMemberStartDays | undefined,
  member: string
): ScrumMemberStartDays {
  return withoutLastDay(startDays, member);
}

/** True for Mon–Fri dates (YYYY-MM-DD), read as a calendar date with no timezone shift. */
export function isWeekdayIso(date: string): boolean {
  const [y, m, d] = date.split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day >= 1 && day <= 5;
}

/**
 * A scrum workday: Mon–Fri, not a marked scrum holiday, and not after `today`
 * (the caller's local date, YYYY-MM-DD).
 */
export function isScrumWorkday(date: string, holidays: ScrumHoliday[], today: string): boolean {
  return date <= today && isWeekdayIso(date) && !holidayForDate(holidays, date);
}

/** Options shared by the missing-attendance checks. */
export interface ScrumExpectedOpts {
  lastDays?: ScrumMemberLastDays;
  startDays?: ScrumMemberStartDays;
  /** The caller's local date (YYYY-MM-DD); members with no entries are expected from here on. */
  today: string;
}

/** Lower-cased member name -> date of their earliest attendance entry (any status). */
export function earliestEntryDates(entries: ScrumAttendanceEntry[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of entries) {
    const key = e.member.trim().toLowerCase();
    const prev = map.get(key);
    if (!prev || e.date < prev) map.set(key, e.date);
  }
  return map;
}

/**
 * The date a member is first expected to have attendance logged: their explicit start date,
 * else their earliest entry, else `today` (no data yet, so nothing older can be missing).
 */
export function effectiveStartFor(
  member: string,
  startDays: ScrumMemberStartDays | undefined,
  earliest: Map<string, string>,
  today: string
): string {
  return startDayFor(startDays, member) ?? earliest.get(member.trim().toLowerCase()) ?? today;
}

/**
 * True when a missing entry for `member` on `date` should be flagged: on/after their
 * effective start and on/before their last working day. Only for the missing-data checks —
 * the daily list and insights use isMemberActiveOn.
 */
export function isMemberExpectedOn(
  member: string,
  date: string,
  entries: ScrumAttendanceEntry[],
  opts: ScrumExpectedOpts,
  earliest: Map<string, string> = earliestEntryDates(entries)
): boolean {
  const lastDay = lastDayFor(opts.lastDays, member);
  if (lastDay && date > lastDay) return false;
  return date >= effectiveStartFor(member, opts.startDays, earliest, opts.today);
}

/**
 * Expected members (see isMemberExpectedOn) with no attendance entry on `date`.
 * Any entry counts, whatever its status; names match case-insensitively. Roster order.
 */
export function missingMembersOn(
  members: string[],
  entries: ScrumAttendanceEntry[],
  date: string,
  opts: ScrumExpectedOpts
): string[] {
  const logged = new Set(
    entriesForDate(entries, date).map((e) => e.member.trim().toLowerCase())
  );
  const earliest = earliestEntryDates(entries);
  return members.filter(
    (m) => !logged.has(m.trim().toLowerCase()) && isMemberExpectedOn(m, date, entries, opts, earliest)
  );
}

export interface ScrumDayGap {
  /** Expected members (see isMemberExpectedOn) with no entry on the date. Never empty. */
  missing: string[];
  /** True when no entry at all was logged for the date. */
  nothingLogged: boolean;
}

/**
 * Why a date is incomplete, or null when it isn't: weekends, holidays, future dates
 * and days where every expected member has an entry all return null.
 */
export function scrumDayGap(
  date: string,
  opts: {
    members: string[];
    entries: ScrumAttendanceEntry[];
    holidays: ScrumHoliday[];
    today: string;
    lastDays?: ScrumMemberLastDays;
    startDays?: ScrumMemberStartDays;
  }
): ScrumDayGap | null {
  if (!isScrumWorkday(date, opts.holidays, opts.today)) return null;
  const missing = missingMembersOn(opts.members, opts.entries, date, opts);
  if (missing.length === 0) return null;
  return { missing, nothingLogged: entriesForDate(opts.entries, date).length === 0 };
}

/** One YYYY-MM-DD step back, as a calendar date (no timezone shift). */
function previousIsoDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** The last `count` scrum workdays on or before `today`, most recent first. */
export function recentScrumWorkdays(
  today: string,
  holidays: ScrumHoliday[],
  count: number
): string[] {
  const days: string[] = [];
  let date = today;
  // Bounded walk back so a pathological holiday list can't loop forever.
  for (let i = 0; days.length < count && i < count * 7 + 60; i++) {
    if (isScrumWorkday(date, holidays, today)) days.push(date);
    date = previousIsoDay(date);
  }
  return days;
}

/**
 * Dates for the quick-pick strip: the last `workdays` workdays up to today plus the
 * `logged` most recent dates with data, de-duplicated, newest first, capped at `max`.
 */
export function scrumDateStrip(
  entries: ScrumAttendanceEntry[],
  holidays: ScrumHoliday[],
  today: string,
  { workdays = 10, logged = 10, max = 15 }: { workdays?: number; logged?: number; max?: number } = {}
): string[] {
  const dates = new Set([
    ...recentScrumWorkdays(today, holidays, workdays),
    ...listScrumDates(entries).slice(0, logged),
  ]);
  return [...dates].sort().reverse().slice(0, max);
}
