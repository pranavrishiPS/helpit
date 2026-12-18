"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { format, parseISO, addDays, isValid } from "date-fns";
import { Plus, ChevronLeft, ChevronRight, PartyPopper, Users, BarChart3 } from "lucide-react";
import type { ScrumAttendanceEntry, ScrumHalfDay, ScrumHoliday, ScrumStatus } from "@/lib/types";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FieldError,
  Input,
  Select,
  tableClasses,
} from "@/components/ui";
import { cn } from "@/lib/cn";
import {
  LEAVE_GROUP_LABELS,
  LEAVE_GROUP_STATUSES,
  SCRUM_GROUP_STATUSES,
  SCRUM_STATUSES,
  SCRUM_STATUS_LABELS,
  applyScrumPick,
  computeScrumInsights,
  scrumDayLabel,
  selectedPickerOptions,
  type ScrumDayValue,
  entriesByDateForMember,
  entriesForDate,
  entriesForMonth,
  activeMembersOn,
  holidayForDate,
  insightMembersForMonth,
  lastDayFor,
  listAttendanceMonths,
  isMemberExpectedOn,
  earliestEntryDates,
  isScrumWorkday,
  scrumDateStrip,
  scrumDayGap,
  startDayFor,
  statusesForDate,
} from "@/lib/scrum-attendance";
import {
  buildWorkWeeks,
  isCalendarDayToday,
  shiftCalendarMonth,
} from "@/lib/release-calendar";
import {
  addScrumHoliday,
  addScrumMember,
  removeScrumMember,
  setScrumMemberLastDay,
  setScrumMemberStartDay,
  removeScrumHoliday,
  upsertScrumAttendance,
} from "@/lib/api-client";
import { notifyStoreUpdated } from "@/lib/store-events";
import { isScrumDraftDirty, scrumEntriesSignature } from "@/lib/scrum-draft";

const STATUS_PILL_CLASSES: Record<ScrumStatus, string> = {
  on_time: "bg-success-soft text-success border-success/40",
  late: "bg-caution-soft text-caution border-caution/40",
  leave: "bg-info-soft text-info border-info/40",
  first_half_off: "bg-accent-soft text-accent border-accent/40",
  second_half_off: "bg-accent-soft text-accent border-accent/40",
  other: "bg-surface-3 text-foreground border-border-strong",
};

const CALENDAR_STATUS_CLASSES: Record<ScrumStatus, string> = {
  on_time: "bg-success-soft text-success",
  late: "bg-caution-soft text-caution",
  leave: "bg-info-soft text-info",
  first_half_off: "bg-accent-soft text-accent",
  second_half_off: "bg-accent-soft text-accent",
  other: "bg-surface-3 text-foreground",
};

function todayIso(): string {
  // Local calendar date — toISOString() is UTC and lags a day for IST mornings.
  return format(new Date(), "yyyy-MM-dd");
}

function PillGroup({
  label,
  options,
  selected,
  onPick,
}: {
  label: string;
  options: ScrumStatus[];
  selected: ScrumStatus | undefined;
  onPick: (status: ScrumStatus) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-col gap-1">
      {/* Inline label on phones only; from sm up the list's header row labels the column. */}
      <span aria-hidden className="text-xs font-bold uppercase tracking-[0.06em] text-muted sm:hidden">
        {label}
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {options.map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => onPick(status)}
            aria-pressed={selected === status}
            className={cn(
              "h-8 rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-1",
              selected === status
                ? STATUS_PILL_CLASSES[status]
                : "border-border bg-card text-muted hover:bg-surface-2 hover:text-foreground"
            )}
          >
            {status === "leave" || status === "first_half_off" || status === "second_half_off"
              ? LEAVE_GROUP_LABELS[status]
              : SCRUM_STATUS_LABELS[status]}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Two picker groups per member: Scrum (On time / Late / Other) and Leaves (Leave / 1st half / 2nd half).
 * From sm up the wrapper is `display: contents`, so the groups and divider sit in the list's shared grid columns.
 */
function StatusPills({
  value,
  date,
  onChange,
}: {
  value: ScrumDayValue;
  date: string;
  onChange: (next: ScrumDayValue) => void;
}) {
  const selected = selectedPickerOptions(value);
  // Half-day options stay visible on an earlier date when the saved entry already uses one.
  const offered = new Set([
    ...statusesForDate(date, value.status),
    ...(value.halfDay ? [value.halfDay] : []),
  ]);
  return (
    <div className="flex basis-full flex-wrap items-stretch gap-x-4 gap-y-2 sm:contents">
      <PillGroup
        label="Scrum"
        options={SCRUM_GROUP_STATUSES.filter((s) => offered.has(s))}
        selected={selected.scrum}
        onPick={(pick) => onChange(applyScrumPick(value, pick))}
      />
      <span className="hidden w-px self-stretch bg-border sm:block" aria-hidden />
      <PillGroup
        label="Leaves"
        options={LEAVE_GROUP_STATUSES.filter((s) => offered.has(s))}
        selected={selected.leave}
        onPick={(pick) => onChange(applyScrumPick(value, pick))}
      />
    </div>
  );
}

export function ScrumAttendanceBoard({
  members,
  entries,
  holidays,
  memberLastDays,
  memberStartDays,
  onChanged,
}: {
  members: string[];
  entries: ScrumAttendanceEntry[];
  holidays: ScrumHoliday[];
  /** member -> last working day (YYYY-MM-DD). */
  memberLastDays: Record<string, string>;
  /** member -> start date (YYYY-MM-DD). */
  memberStartDays: Record<string, string>;
  onChanged: () => void;
}) {
  const [selectedDate, setSelectedDate] = useState(todayIso());
  const [draft, setDraft] = useState<Record<string, ScrumStatus>>({});
  // Half day off picked alongside a scrum status (On time / Late / Other), per member.
  const [draftHalfDays, setDraftHalfDays] = useState<Record<string, ScrumHalfDay | undefined>>({});
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Save errors show next to the Save button (the roster below can push `error` off-screen on phones).
  const [saveError, setSaveError] = useState<string | null>(null);
  const [newMember, setNewMember] = useState("");
  const [addingMember, setAddingMember] = useState(false);
  const [selectedMember, setSelectedMember] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState(() => new Date());
  const [addingHoliday, setAddingHoliday] = useState(false);
  const [holidayDate, setHolidayDate] = useState(todayIso());
  const [holidayLabel, setHolidayLabel] = useState("");
  const [savingHoliday, setSavingHoliday] = useState(false);
  const [showLastDays, setShowLastDays] = useState(false);
  // Unsaved last-day input per member; absent means "show the saved value".
  const [lastDayDrafts, setLastDayDrafts] = useState<Record<string, string>>({});
  // Unsaved start-date input per member; absent means "show the saved value".
  const [startDayDrafts, setStartDayDrafts] = useState<Record<string, string>>({});
  const [savingLastDay, setSavingLastDay] = useState<string | null>(null);

  const todaysHoliday = holidayForDate(holidays, selectedDate);
  // People who've left drop off from the day after their last working day, and new joiners
  // only appear from their start date; past dates still list leavers.
  const dayMembers = useMemo(
    () => activeMembersOn(members, memberLastDays, selectedDate, memberStartDays),
    [members, memberLastDays, selectedDate, memberStartDays]
  );

  const dayEntries = useMemo(
    () => entriesForDate(entries, selectedDate),
    [entries, selectedDate]
  );
  // Recent workdays (logged or not) plus recently logged dates, so forgotten days show up.
  const todayKey = todayIso();
  const recentDates = useMemo(
    () => scrumDateStrip(entries, holidays, todayKey),
    [entries, holidays, todayKey]
  );
  // Incomplete workdays (from saved data) for the strip's red dots and the selected-date hint.
  const dayGaps = useMemo(() => {
    const opts = {
      members,
      entries,
      holidays,
      today: todayKey,
      lastDays: memberLastDays,
      startDays: memberStartDays,
    };
    const map = new Map<string, ReturnType<typeof scrumDayGap>>();
    for (const date of new Set([...recentDates, selectedDate])) {
      map.set(date, scrumDayGap(date, opts));
    }
    return map;
  }, [members, entries, holidays, todayKey, memberLastDays, memberStartDays, recentDates, selectedDate]);
  const selectedGap = dayGaps.get(selectedDate) ?? null;

  const monthKey = format(selectedMonth, "yyyy-MM");
  const monthOptions = useMemo(() => {
    const currentKey = format(new Date(), "yyyy-MM");
    return [...new Set([currentKey, monthKey, ...listAttendanceMonths(entries)])].sort().reverse();
  }, [entries, monthKey]);
  const monthEntries = useMemo(() => entriesForMonth(entries, monthKey), [entries, monthKey]);
  const insights = useMemo(
    // Members with no attended scrums (null rate) sort after everyone with a rate.
    () =>
      computeScrumInsights(
        insightMembersForMonth(members, memberLastDays, monthKey, memberStartDays),
        monthEntries
      ).sort((a, b) => {
        if (a.onTimeRate === null || b.onTimeRate === null) {
          return (a.onTimeRate === null ? 1 : 0) - (b.onTimeRate === null ? 1 : 0);
        }
        return b.onTimeRate - a.onTimeRate;
      }),
    [members, memberLastDays, memberStartDays, monthKey, monthEntries]
  );

  useEffect(() => {
    if (selectedMember && insights.some((i) => i.member === selectedMember)) return;
    setSelectedMember(insights[0]?.member ?? null);
  }, [insights, selectedMember]);

  const calendarEntries = useMemo(
    () =>
      selectedMember
        ? entriesByDateForMember(entries, selectedMember)
        : new Map<string, ScrumAttendanceEntry>(),
    [entries, selectedMember]
  );
  // Missing-data dots only count days on/after a member's effective start (start date,
  // else first entry, else today), so recent joiners aren't flagged on older days.
  const earliestEntries = useMemo(() => earliestEntryDates(entries), [entries]);
  const expectedOpts = useMemo(
    () => ({ lastDays: memberLastDays, startDays: memberStartDays, today: todayKey }),
    [memberLastDays, memberStartDays, todayKey]
  );
  const calendarWeeks = useMemo(() => buildWorkWeeks(selectedMonth), [selectedMonth]);

  // Latest drafts for the seeding effect, which must not re-run on every keystroke.
  const draftRef = useRef(draft);
  const draftNotesRef = useRef(draftNotes);
  const draftHalfDaysRef = useRef(draftHalfDays);
  useEffect(() => {
    draftRef.current = draft;
    draftNotesRef.current = draftNotes;
    draftHalfDaysRef.current = draftHalfDays;
  }, [draft, draftNotes, draftHalfDays]);

  // Seed drafts from saved entries when the date changes, or when the saved entries
  // for this date change while there are no unsaved edits. Store reloads (poller,
  // other mutations) hand us a new entries array and must not wipe the team's drafts.
  const seededRef = useRef<{ date: string; entries: ScrumAttendanceEntry[] } | null>(null);
  useEffect(() => {
    const prev = seededRef.current;
    seededRef.current = { date: selectedDate, entries: dayEntries };
    if (prev && prev.date === selectedDate) {
      if (scrumEntriesSignature(prev.entries) === scrumEntriesSignature(dayEntries)) return;
      // Keep the draft only if it differs from both the old and the new saved state
      // (after our own save it equals the new saved state, so it is re-seeded).
      const hasUnsaved =
        isScrumDraftDirty(draftRef.current, draftNotesRef.current, prev.entries, draftHalfDaysRef.current) &&
        isScrumDraftDirty(draftRef.current, draftNotesRef.current, dayEntries, draftHalfDaysRef.current);
      if (hasUnsaved) return;
    }
    const next: Record<string, ScrumStatus> = {};
    const nextHalfDays: Record<string, ScrumHalfDay | undefined> = {};
    const nextNotes: Record<string, string> = {};
    for (const entry of dayEntries) {
      next[entry.member] = entry.status;
      if (entry.halfDay) nextHalfDays[entry.member] = entry.halfDay;
      if (entry.note) nextNotes[entry.member] = entry.note;
    }
    setDraft(next);
    setDraftHalfDays(nextHalfDays);
    setDraftNotes(nextNotes);
    setError(null);
    setSaveError(null);
  }, [dayEntries, selectedDate]);

  function shiftDate(days: number) {
    const current = parseISO(selectedDate);
    if (!isValid(current)) return;
    setSelectedDate(format(addDays(current, days), "yyyy-MM-dd"));
  }

  async function handleSave() {
    // Entries for members removed from the roster stay in the draft (they're on this date's
    // saved data) but the server only accepts roster members, so leave them out of the save.
    // Same for members past their last working day on this date.
    const roster = new Set(dayMembers.map((m) => m.toLowerCase()));
    const toSave = Object.entries(draft)
      .filter(([member]) => roster.has(member.toLowerCase()))
      .map(([member, status]) => ({
        member,
        status,
        halfDay: draftHalfDays[member],
        note: status === "other" ? draftNotes[member]?.trim() || undefined : undefined,
      }));
    if (toSave.length === 0) return;
    setSaving(true);
    setError(null);
    setSaveError(null);
    try {
      await upsertScrumAttendance(selectedDate, toSave);
      onChanged();
      notifyStoreUpdated();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save attendance");
    } finally {
      setSaving(false);
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    const name = newMember.trim();
    if (!name) return;
    setAddingMember(true);
    setError(null);
    try {
      await addScrumMember(name);
      setNewMember("");
      onChanged();
      notifyStoreUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add member");
    } finally {
      setAddingMember(false);
    }
  }

  async function handleSetLastDay(member: string, lastDay: string | null) {
    setSavingLastDay(member);
    setError(null);
    try {
      await setScrumMemberLastDay(member, lastDay);
      setLastDayDrafts((prev) => {
        const next = { ...prev };
        delete next[member];
        return next;
      });
      onChanged();
      notifyStoreUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update last working day");
    } finally {
      setSavingLastDay(null);
    }
  }

  async function handleSetStartDay(member: string, startDay: string | null) {
    setSavingLastDay(member);
    setError(null);
    try {
      await setScrumMemberStartDay(member, startDay);
      setStartDayDrafts((prev) => {
        const next = { ...prev };
        delete next[member];
        return next;
      });
      onChanged();
      notifyStoreUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update start date");
    } finally {
      setSavingLastDay(null);
    }
  }

  async function handleRemoveMember(member: string) {
    if (
      !window.confirm(
        `Remove ${member} from the roster and delete all of their logged attendance? This can't be undone.`
      )
    ) {
      return;
    }
    setSavingLastDay(member);
    setError(null);
    try {
      await removeScrumMember(member, { deleteAttendance: true });
      onChanged();
      notifyStoreUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove member");
    } finally {
      setSavingLastDay(null);
    }
  }

  async function handleAddHoliday(e: React.FormEvent) {
    e.preventDefault();
    setSavingHoliday(true);
    setError(null);
    try {
      await addScrumHoliday(holidayDate, holidayLabel.trim() || undefined);
      setHolidayLabel("");
      setAddingHoliday(false);
      onChanged();
      notifyStoreUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add holiday");
    } finally {
      setSavingHoliday(false);
    }
  }

  async function handleRemoveHoliday(date: string) {
    setError(null);
    try {
      await removeScrumHoliday(date);
      onChanged();
      notifyStoreUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove holiday");
    }
  }

  const dirty = useMemo(
    () => isScrumDraftDirty(draft, draftNotes, dayEntries, draftHalfDays),
    [draft, draftNotes, dayEntries, draftHalfDays]
  );

  return (
    <div className="space-y-5">
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <Button variant="ghost" size="icon" onClick={() => shiftDate(-1)} aria-label="Previous day">
              <ChevronLeft />
            </Button>
            <Input
              size="sm"
              type="date"
              aria-label="Attendance date"
              value={selectedDate}
              onChange={(e) => {
                // Clearing the input yields "" — keep the current date instead of an invalid one.
                if (e.target.value && isValid(parseISO(e.target.value))) {
                  setSelectedDate(e.target.value);
                }
              }}
              className="w-auto"
            />
            <Button variant="ghost" size="icon" onClick={() => shiftDate(1)} aria-label="Next day">
              <ChevronRight />
            </Button>
            {selectedDate !== todayIso() && (
              <Button variant="ghost" size="sm" onClick={() => setSelectedDate(todayIso())}>
                Today
              </Button>
            )}
          </div>
          <Button size="sm" onClick={handleSave} disabled={saving || !dirty || !!todaysHoliday}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>

        {saveError && (
          <FieldError className="mb-3 mt-0">{saveError}</FieldError>
        )}

        {selectedGap && (
          <p className="-mt-1 mb-3 flex items-center gap-1.5 text-xs font-medium text-danger">
            <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />
            {selectedGap.nothingLogged
              ? "Nothing logged for this day"
              : `Not logged yet: ${selectedGap.missing.join(", ")}`}
          </p>
        )}

        {recentDates.length > 0 && (
          <div className="no-scrollbar mb-4 flex gap-1.5 overflow-x-auto">
            {recentDates.map((date) => {
              const label = format(parseISO(date), "d MMM");
              const gap = dayGaps.get(date);
              const gapLabel = gap
                ? `${label} — ${gap.nothingLogged ? "nothing logged" : `missing: ${gap.missing.join(", ")}`}`
                : undefined;
              return (
                <button
                  key={date}
                  type="button"
                  onClick={() => setSelectedDate(date)}
                  aria-pressed={date === selectedDate}
                  aria-label={gapLabel}
                  title={gapLabel}
                  className={cn(
                    "relative h-7 shrink-0 rounded-full px-3 text-[11px] font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal",
                    date === selectedDate
                      ? "bg-accent text-on-fill"
                      : "bg-surface-2 text-muted ring-1 ring-inset ring-border hover:text-foreground"
                  )}
                >
                  {label}
                  {gap && (
                    <span
                      aria-hidden
                      className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-danger ring-2 ring-card"
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {todaysHoliday ? (
          <Alert
            tone="pop"
            icon={PartyPopper}
            className="mb-3 items-center"
            action={
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleRemoveHoliday(selectedDate)}
                className="-my-1 h-7 shrink-0 text-pop-ink hover:bg-pop/15 hover:text-pop-ink"
              >
                Unmark
              </Button>
            }
          >
            {todaysHoliday.label || "Holiday"} — no attendance is tracked on this date.
          </Alert>
        ) : addingHoliday ? (
          <form
            onSubmit={handleAddHoliday}
            className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-surface-2/70 p-2.5"
          >
            <Input
              size="sm"
              type="date"
              aria-label="Holiday date"
              value={holidayDate}
              onChange={(e) => setHolidayDate(e.target.value)}
              className="w-auto"
            />
            <Input
              size="sm"
              value={holidayLabel}
              onChange={(e) => setHolidayLabel(e.target.value)}
              placeholder="Label (optional)"
              aria-label="Holiday label"
              className="min-w-0 flex-1"
            />
            <Button type="submit" size="sm" disabled={savingHoliday}>
              {savingHoliday ? "Saving…" : "Mark holiday"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setAddingHoliday(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => {
              setHolidayDate(selectedDate);
              setAddingHoliday(true);
            }}
            className="mb-3 rounded-md text-xs font-medium text-muted transition-colors hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
          >
            + Mark this date as a holiday (clears any attendance logged for it)
          </button>
        )}

        {todaysHoliday ? null : members.length === 0 ? (
          <EmptyState
            compact
            icon={Users}
            title="No teammates yet"
            description="Add teammates below to start logging daily scrum attendance."
          />
        ) : dayMembers.length === 0 ? (
          <p className="py-2 text-sm text-muted">
            No one on the roster is active on this date (not started yet or already left).
          </p>
        ) : (
          // One grid for the whole list (name | Scrum | divider | Leaves | comment) so the
          // header row's headings line up with every member's buttons; rows use subgrid.
          <ul className="divide-y divide-border sm:grid sm:grid-cols-[minmax(0,10rem)_auto_1px_auto_minmax(0,1fr)] sm:gap-x-4">
            <li
              aria-hidden
              className="hidden pb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted sm:col-span-full sm:grid sm:grid-cols-subgrid"
            >
              <span />
              <span>Scrum</span>
              <span />
              <span>Leaves</span>
            </li>
            {dayMembers.map((member) => (
              <li
                key={member}
                className="flex flex-wrap items-center gap-2 py-2.5 sm:col-span-full sm:grid sm:grid-cols-subgrid sm:gap-x-4"
              >
                <span className="w-32 shrink-0 truncate text-sm font-semibold text-foreground sm:w-auto">
                  {member}
                </span>
                <StatusPills
                  value={{ status: draft[member], halfDay: draftHalfDays[member] }}
                  date={selectedDate}
                  onChange={(next) => {
                    if (next.status) {
                      const status = next.status;
                      setDraft((prev) => ({ ...prev, [member]: status }));
                    }
                    setDraftHalfDays((prev) => {
                      const updated = { ...prev };
                      if (next.halfDay) updated[member] = next.halfDay;
                      else delete updated[member];
                      return updated;
                    });
                  }}
                />
                {draft[member] === "other" && (
                  <Input
                    size="sm"
                    aria-label={`Comment for ${member}`}
                    value={draftNotes[member] ?? ""}
                    onChange={(e) =>
                      setDraftNotes((prev) => ({ ...prev, [member]: e.target.value }))
                    }
                    placeholder="Comment, e.g. Workshop"
                    className="min-w-[10rem] flex-1 sm:min-w-0"
                  />
                )}
              </li>
            ))}
          </ul>
        )}

        {error && <FieldError className="mt-2">{error}</FieldError>}

        <form onSubmit={handleAddMember} className="mt-4 flex gap-2 border-t border-border pt-4">
          <Input
            value={newMember}
            onChange={(e) => setNewMember(e.target.value)}
            placeholder="Add teammate to roster"
            aria-label="Add teammate to roster"
            className="min-w-0 flex-1"
          />
          <Button type="submit" variant="secondary" disabled={addingMember || !newMember.trim()}>
            <Plus />
            Add
          </Button>
        </form>

        {members.length > 0 && (
          <div className="mt-3">
            <button
              type="button"
              onClick={() => setShowLastDays((v) => !v)}
              aria-expanded={showLastDays}
              className="rounded-md text-xs font-medium text-muted transition-colors hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
            >
              {showLastDays ? "Hide" : "+ Set start / last working day or remove a teammate"}
            </button>
            {showLastDays && (
              <ul className="mt-2 divide-y divide-border rounded-xl bg-surface-2/70 px-2.5">
                {members.map((member) => {
                  const saved = lastDayFor(memberLastDays, member);
                  const value = lastDayDrafts[member] ?? saved ?? "";
                  const canSave =
                    !!value && value !== saved && isValid(parseISO(value)) && savingLastDay !== member;
                  const savedStart = startDayFor(memberStartDays, member);
                  const startValue = startDayDrafts[member] ?? savedStart ?? "";
                  const canSaveStart =
                    !!startValue &&
                    startValue !== savedStart &&
                    isValid(parseISO(startValue)) &&
                    savingLastDay !== member;
                  return (
                    <li key={member} className="flex flex-wrap items-center gap-2 py-2">
                      <span className="min-w-0 flex-1 basis-full truncate text-sm text-foreground sm:basis-auto">
                        {member}
                        {savedStart && (
                          <span className="ml-2 text-xs text-muted">
                            Starts {format(parseISO(savedStart), "d MMM")}
                          </span>
                        )}
                        {saved && (
                          <span className="ml-2 text-xs text-muted">
                            Last day {format(parseISO(saved), "d MMM")}
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-muted">Start</span>
                        <Input
                          size="sm"
                          type="date"
                          aria-label={`Start date for ${member}`}
                          value={startValue}
                          max={saved}
                          onChange={(e) =>
                            setStartDayDrafts((prev) => ({ ...prev, [member]: e.target.value }))
                          }
                          className="w-auto"
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!canSaveStart}
                          onClick={() => handleSetStartDay(member, startValue)}
                          aria-label={`Set start date for ${member}`}
                        >
                          Set
                        </Button>
                        {savedStart && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={savingLastDay === member}
                            onClick={() => handleSetStartDay(member, null)}
                            aria-label={`Clear start date for ${member}`}
                          >
                            Clear
                          </Button>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-muted">Last day</span>
                        <Input
                          size="sm"
                          type="date"
                          aria-label={`Last working day for ${member}`}
                          value={value}
                          min={savedStart}
                          onChange={(e) =>
                            setLastDayDrafts((prev) => ({ ...prev, [member]: e.target.value }))
                          }
                          className="w-auto"
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!canSave}
                          onClick={() => handleSetLastDay(member, value)}
                          aria-label={`Set last working day for ${member}`}
                        >
                          Set
                        </Button>
                        {saved && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={savingLastDay === member}
                            onClick={() => handleSetLastDay(member, null)}
                            aria-label={`Clear last working day for ${member}`}
                          >
                            Clear
                          </Button>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={savingLastDay === member}
                        onClick={() => handleRemoveMember(member)}
                        aria-label={`Remove ${member}`}
                        className="hover:bg-danger-soft hover:text-danger"
                      >
                        Remove
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          module="scrum"
          icon={BarChart3}
          title="Individual insights"
          action={
          <Select
            size="sm"
            aria-label="Month"
            value={monthKey}
            onChange={(e) => setSelectedMonth(parseISO(`${e.target.value}-01`))}
            className="w-auto"
          >
            {monthOptions.map((key) => (
              <option key={key} value={key}>
                {format(parseISO(`${key}-01`), "MMMM yyyy")}
              </option>
            ))}
          </Select>
          }
        />
        {insights.length === 0 ? (
          <EmptyState compact icon={BarChart3} title="No attendance logged this month." />
        ) : (
          <div className={tableClasses.wrapper}>
            <table className="w-full min-w-[480px] text-left text-xs">
              <thead>
                <tr className={tableClasses.headRow}>
                  <th rowSpan={2} className={cn(tableClasses.cell, "align-bottom")}>Member</th>
                  <th colSpan={2} scope="colgroup" className={cn(tableClasses.cell, "border-l border-border text-center")}>
                    Scrum
                  </th>
                  <th colSpan={3} scope="colgroup" className={cn(tableClasses.cell, "border-l border-border text-center")}>
                    Leaves
                  </th>
                </tr>
                <tr className={cn(tableClasses.headRow, "border-t border-border")}>
                  <th className={cn(tableClasses.cell, "border-l border-border text-right")}>On time</th>
                  <th className={cn(tableClasses.cell, "text-right")}>Late</th>
                  <th className={cn(tableClasses.cell, "border-l border-border text-right")}>Leave</th>
                  <th className={cn(tableClasses.cell, "text-right")}>1st half</th>
                  <th className={cn(tableClasses.cell, "text-right")}>2nd half</th>
                </tr>
              </thead>
              <tbody>
                {insights.map((row) => (
                  <tr
                    key={row.member}
                    onClick={() => setSelectedMember(row.member)}
                    aria-selected={selectedMember === row.member}
                    className={cn(
                      tableClasses.row,
                      "cursor-pointer",
                      selectedMember === row.member && tableClasses.selectedRow
                    )}
                  >
                    <td className={cn(tableClasses.cell, "font-semibold text-foreground")}>{row.member}</td>
                    <td
                      className={cn(tableClasses.cell, "border-l border-border text-right font-semibold tabular-nums text-success")}
                      title={row.onTimeRate === null ? "No scrums attended" : undefined}
                    >
                      {row.onTimeRate === null ? "—" : `${row.onTimeRate}%`}
                    </td>
                    <td className={cn(tableClasses.cell, "text-right tabular-nums text-muted")}>
                      {row.attendedDays > 0 ? `${row.late}/${row.attendedDays}` : "—"}
                    </td>
                    <td className={cn(tableClasses.cell, "border-l border-border text-right tabular-nums text-muted")}>
                      {row.leave}/{row.totalDays}
                    </td>
                    <td className={cn(tableClasses.cell, "text-right tabular-nums text-muted")}>
                      {row.firstHalfOff}/{row.totalDays}
                    </td>
                    <td className={cn(tableClasses.cell, "text-right tabular-nums text-muted")}>
                      {row.secondHalfOff}/{row.totalDays}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {selectedMember && (
        <Card className="overflow-hidden p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2.5 sm:px-4">
            <div className="flex min-w-0 items-center gap-0.5">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setSelectedMonth((m) => shiftCalendarMonth(m, -1))}
                aria-label="Previous month"
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setSelectedMonth((m) => shiftCalendarMonth(m, 1))}
                aria-label="Next month"
              >
                <ChevronRight />
              </Button>
              <h2 className="ml-1.5 font-display text-base font-semibold text-foreground">
                {selectedMember} · {format(selectedMonth, "MMMM yyyy")}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted">
              {SCRUM_STATUSES.map((status) => (
                <span key={status} className="flex items-center gap-1">
                  <span
                    className={cn("h-2 w-3.5 rounded-sm", CALENDAR_STATUS_CLASSES[status])}
                    aria-hidden
                  />
                  {SCRUM_STATUS_LABELS[status]}
                </span>
              ))}
              <span className="flex items-center gap-1">
                <span className="h-2 w-3.5 rounded-sm bg-pop-soft ring-1 ring-pop/30" aria-hidden />
                Holiday
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-3.5 rounded-sm bg-surface-2 ring-1 ring-border" aria-hidden />
                NA
              </span>
            </div>
          </div>

          <div className="scroll-fade-x overflow-x-auto">
            <div className="min-w-[28rem]">
              <div className="grid grid-cols-5 border-b border-border bg-surface-2">
                {["Mon", "Tue", "Wed", "Thu", "Fri"].map((label) => (
                  <div
                    key={label}
                    className="border-r border-border py-2 text-center text-[11px] font-semibold uppercase tracking-[0.06em] text-muted last:border-r-0"
                  >
                    {label}
                  </div>
                ))}
              </div>

              {calendarWeeks.map((week) => (
                <div
                  key={week.weekLabel}
                  className="grid grid-cols-5 border-b border-border last:border-b-0"
                >
                  {week.days.map((day) => {
                    const dayEntry = calendarEntries.get(day.key);
                    const holiday = holidayForDate(holidays, day.key);
                    const today = isCalendarDayToday(day);
                    const mutedOutOfMonth = !day.inMonth;
                    // Workday the member was on the team for but has no entry.
                    const missing =
                      !mutedOutOfMonth &&
                      !dayEntry &&
                      isScrumWorkday(day.key, holidays, todayKey) &&
                      isMemberExpectedOn(selectedMember, day.key, entries, expectedOpts, earliestEntries);

                    return (
                      <div
                        key={day.key}
                        title={dayEntry?.note ?? holiday?.label ?? (missing ? "Not logged" : undefined)}
                        className={cn(
                          "relative flex min-h-[3.25rem] flex-col gap-1 border-r border-border p-1.5 last:border-r-0",
                          mutedOutOfMonth ? "bg-surface-2/40" : "bg-card",
                          today && "bg-pop-soft/50"
                        )}
                      >
                        <span
                          className={cn(
                            "text-[11px] leading-5",
                            mutedOutOfMonth && "text-subtle",
                            day.inMonth && "font-medium text-foreground",
                            today &&
                              "grid h-5 w-5 place-items-center rounded-full bg-accent font-semibold leading-none text-on-fill"
                          )}
                        >
                          {format(day.date, "d")}
                        </span>
                        {missing && (
                          <span
                            role="img"
                            aria-label="Not logged"
                            className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-danger"
                          />
                        )}
                        {!mutedOutOfMonth && (
                          <span
                            className={cn(
                              "inline-flex w-fit items-center rounded-chip px-1.5 py-0.5 text-[11px] font-semibold",
                              dayEntry
                                ? CALENDAR_STATUS_CLASSES[dayEntry.status]
                                : holiday
                                  ? "bg-pop-soft text-pop-ink"
                                  : "bg-surface-2 text-subtle"
                            )}
                          >
                            {dayEntry
                              ? scrumDayLabel(dayEntry)
                              : holiday
                                ? "Holiday"
                                : "NA"}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
