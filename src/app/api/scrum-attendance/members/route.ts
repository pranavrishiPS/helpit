import { NextRequest, NextResponse } from "next/server";
import { updateStore } from "@/lib/db";
import {
  lastDayFor,
  startDayFor,
  withoutLastDay,
  withoutStartDay,
} from "@/lib/scrum-attendance";
import {
  addScrumMemberSchema,
  parseBody,
  removeScrumMemberSchema,
  setScrumMemberDaysSchema,
} from "@/lib/validation";
import { isErrorResponse, parseJsonBody, guardMutation } from "@/lib/request";

export async function POST(request: NextRequest) {
  const body = await parseJsonBody(request);
  if (isErrorResponse(body)) return body;
  const parsed = parseBody(addScrumMemberSchema, body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const name = parsed.data.name.trim();
  let duplicate = false;

  const updated = await updateStore((s) => {
    duplicate = false; // reset: the updater re-runs on optimistic retries
    const existing = s.scrumMembers ?? [];
    if (existing.some((m) => m.toLowerCase() === name.toLowerCase())) {
      duplicate = true;
      return s;
    }
    return { ...s, scrumMembers: [...existing, name] };
  });

  if (duplicate) {
    return NextResponse.json({ error: "Member already exists" }, { status: 400 });
  }

  return NextResponse.json(updated.scrumMembers, { status: 201 });
}

/**
 * Sets (or clears, with null) a roster member's start date and/or last working day.
 * A key left out of the body is unchanged. Rejects a start date after the last day.
 * Responds with the last-day map (as before) when only lastDay is sent; otherwise with
 * `{ startDays, lastDays }`.
 */
export async function PATCH(request: NextRequest) {
  // parseJsonBody runs the same mutation checks as guardMutation.
  const body = await parseJsonBody(request);
  if (isErrorResponse(body)) return body;
  const parsed = parseBody(setScrumMemberDaysSchema, body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const target = parsed.data.name.trim().toLowerCase();
  const { lastDay, startDay } = parsed.data;
  let found = false;
  // Assigned inside the updater; the cast stops TS narrowing it to `null` here.
  let conflict = null as { startDay: string; lastDay: string } | null;

  const updated = await updateStore((s) => {
    // reset: the updater re-runs on optimistic retries
    found = false;
    conflict = null;
    const member = (s.scrumMembers ?? []).find((m) => m.trim().toLowerCase() === target);
    if (!member) return s;
    found = true;
    // Key by the roster's spelling; drop any other-cased duplicates.
    const restLast = withoutLastDay(s.scrumMemberLastDays, member);
    const restStart = withoutStartDay(s.scrumMemberStartDays, member);
    const nextLast =
      lastDay === undefined ? lastDayFor(s.scrumMemberLastDays, member) : lastDay ?? undefined;
    const nextStart =
      startDay === undefined ? startDayFor(s.scrumMemberStartDays, member) : startDay ?? undefined;
    if (nextStart && nextLast && nextStart > nextLast) {
      conflict = { startDay: nextStart, lastDay: nextLast };
      return s;
    }
    return {
      ...s,
      scrumMemberLastDays: nextLast ? { ...restLast, [member]: nextLast } : restLast,
      scrumMemberStartDays: nextStart ? { ...restStart, [member]: nextStart } : restStart,
    };
  });

  if (!found) {
    return NextResponse.json({ error: "Not on the scrum roster" }, { status: 404 });
  }

  if (conflict) {
    const { startDay: s, lastDay: l } = conflict;
    return NextResponse.json(
      { error: `Start date ${s} is after the last working day ${l}.` },
      { status: 400 }
    );
  }

  if (startDay === undefined) return NextResponse.json(updated.scrumMemberLastDays ?? {});
  return NextResponse.json({
    startDays: updated.scrumMemberStartDays ?? {},
    lastDays: updated.scrumMemberLastDays ?? {},
  });
}

export async function DELETE(request: NextRequest) {
  const guard = guardMutation(request);
  if (guard) return guard;
  const name = request.nextUrl.searchParams.get("name");
  const parsed = parseBody(removeScrumMemberSchema, { name });
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  // Case-insensitive, matching how POST dedupes names
  const target = parsed.data.name.trim().toLowerCase();
  // ?deleteAttendance=1 also deletes the member's logged attendance (e.g. a duplicate name).
  const deleteAttendance = request.nextUrl.searchParams.get("deleteAttendance") === "1";
  await updateStore((s) => {
    const existing = s.scrumMembers ?? [];
    const next = existing.filter((m) => m.trim().toLowerCase() !== target);
    const attendance = s.scrumAttendance ?? [];
    const keptAttendance = deleteAttendance
      ? attendance.filter((e) => e.member.trim().toLowerCase() !== target)
      : attendance;
    if (next.length === existing.length && keptAttendance.length === attendance.length) return s;
    return {
      ...s,
      scrumMembers: next,
      scrumAttendance: keptAttendance,
      scrumMemberLastDays: withoutLastDay(s.scrumMemberLastDays, target),
      scrumMemberStartDays: withoutStartDay(s.scrumMemberStartDays, target),
    };
  });

  return NextResponse.json({ success: true });
}
