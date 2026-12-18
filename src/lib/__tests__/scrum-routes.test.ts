import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { DashboardStore } from "@/lib/types";

const stamp = "2026-10-01T00:00:00.000Z";

function makeStore(overrides: Partial<DashboardStore> = {}): DashboardStore {
  return {
    profile: { name: "Alex", role: "Producer", company: "Test Co" },
    tasks: [],
    outings: [],
    slackItems: [],
    mailItems: [],
    sprintApprovals: [],
    projectResources: [],
    plotBacklog: [],
    features: [],
    scrumMembers: [],
    scrumAttendance: [],
    scrumHolidays: [],
    lastUpdated: stamp,
    ...overrides,
  };
}

// Mirrors db.updateStore: apply the updater to the current store and keep the result.
let current: DashboardStore;
vi.mock("@/lib/db", () => ({
  updateStore: async (fn: (s: DashboardStore) => DashboardStore) => {
    current = fn(current);
    return current;
  },
}));

import { POST as postAttendance } from "@/app/api/scrum-attendance/route";
import {
  DELETE as deleteMember,
  PATCH as patchMember,
} from "@/app/api/scrum-attendance/members/route";

function postReq(body: unknown): NextRequest {
  return new NextRequest(new URL("/api/scrum-attendance", "http://localhost"), {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  current = makeStore({ scrumMembers: ["Pranav", "Vrushali"] });
});

describe("POST /api/scrum-attendance", () => {
  it("rejects duplicate members in one request with 400", async () => {
    const res = await postAttendance(
      postReq({
        date: "2026-10-02",
        entries: [
          { member: "Pranav", status: "on_time" },
          { member: "pranav", status: "late" },
        ],
      })
    );
    expect(res.status).toBe(400);
    expect(current.scrumAttendance).toEqual([]);
  });

  it("rejects members that are not on the roster with a clear message", async () => {
    const res = await postAttendance(
      postReq({ date: "2026-10-02", entries: [{ member: "Stranger", status: "on_time" }] })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Stranger.*roster/);
    expect(current.scrumAttendance).toEqual([]);
  });

  it("accepts roster members case-insensitively and stores the roster spelling", async () => {
    const res = await postAttendance(
      postReq({
        date: "2026-10-02",
        entries: [
          { member: "pranav", status: "on_time" },
          { member: "Vrushali", status: "leave" },
        ],
      })
    );
    expect(res.status).toBe(201);
    expect(current.scrumAttendance.map((e) => e.member).sort()).toEqual(["Pranav", "Vrushali"]);
  });

  it("stores halfDay alongside a scrum status and clears it on a later save without one", async () => {
    await postAttendance(
      postReq({ date: "2026-10-02", entries: [{ member: "Pranav", status: "on_time", halfDay: "second_half_off" }] })
    );
    expect(current.scrumAttendance[0]).toMatchObject({ status: "on_time", halfDay: "second_half_off" });

    const res = await postAttendance(
      postReq({ date: "2026-10-02", entries: [{ member: "Pranav", status: "leave" }] })
    );
    expect(res.status).toBe(201);
    expect(current.scrumAttendance).toHaveLength(1);
    expect(current.scrumAttendance[0].status).toBe("leave");
    expect(current.scrumAttendance[0].halfDay).toBeUndefined();
  });

  it("rejects halfDay alongside leave", async () => {
    const res = await postAttendance(
      postReq({ date: "2026-10-02", entries: [{ member: "Pranav", status: "leave", halfDay: "first_half_off" }] })
    );
    expect(res.status).toBe(400);
    expect(current.scrumAttendance).toEqual([]);
  });
});

describe("DELETE /api/scrum-attendance/members", () => {
  function del(name: string): NextRequest {
    return new NextRequest(
      new URL(`/api/scrum-attendance/members?name=${encodeURIComponent(name)}`, "http://localhost"),
      { method: "DELETE" }
    );
  }

  it("removes a member regardless of case", async () => {
    const res = await deleteMember(del("pRaNaV"));
    expect(res.status).toBe(200);
    expect(current.scrumMembers).toEqual(["Vrushali"]);
  });

  it("leaves the store untouched when nobody matches", async () => {
    const before = current;
    await deleteMember(del("Nobody"));
    expect(current).toBe(before);
  });
});

describe("DELETE /api/scrum-attendance/members — deleteAttendance", () => {
  const entry = (member: string, date: string) => ({
    id: `${member}-${date}`,
    date,
    member,
    status: "on_time" as const,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  });
  const url = (q: string) =>
    new NextRequest(new URL(`/api/scrum-attendance/members?${q}`, "http://localhost"), {
      method: "DELETE",
    });

  it("keeps attendance by default", async () => {
    current = makeStore({
      scrumMembers: ["Althmash", "Althamash"],
      scrumAttendance: [entry("Althmash", "2026-11-13"), entry("Althamash", "2026-11-16")],
    });
    await deleteMember(url("name=Althamash"));
    expect(current.scrumMembers).toEqual(["Althmash"]);
    expect(current.scrumAttendance).toHaveLength(2);
  });

  it("deletes only that member's attendance when asked", async () => {
    current = makeStore({
      scrumMembers: ["Althmash", "Althamash"],
      scrumAttendance: [entry("Althmash", "2026-11-13"), entry("Althamash", "2026-11-16")],
    });
    await deleteMember(url("name=althamash&deleteAttendance=1"));
    expect(current.scrumMembers).toEqual(["Althmash"]);
    expect(current.scrumAttendance.map((e) => e.member)).toEqual(["Althmash"]);
  });
});

describe("DELETE /api/scrum-attendance/members — last day cleanup", () => {
  it("drops the removed member's last day", async () => {
    current = makeStore({
      scrumMembers: ["Pranav", "Vrushali"],
      scrumMemberLastDays: { Vrushali: "2026-10-30", Pranav: "2026-12-01" },
    });
    await deleteMember(
      new NextRequest(
        new URL("/api/scrum-attendance/members?name=vrushali", "http://localhost"),
        { method: "DELETE" }
      )
    );
    expect(current.scrumMemberLastDays).toEqual({ Pranav: "2026-12-01" });
  });
});

describe("PATCH /api/scrum-attendance/members", () => {
  function patch(body: unknown): NextRequest {
    return new NextRequest(new URL("/api/scrum-attendance/members", "http://localhost"), {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });
  }

  it("sets a last day keyed by the roster spelling", async () => {
    const res = await patchMember(patch({ name: "vrushali", lastDay: "2026-10-30" }));
    expect(res.status).toBe(200);
    expect(current.scrumMemberLastDays).toEqual({ Vrushali: "2026-10-30" });
    expect(current.scrumMembers).toEqual(["Pranav", "Vrushali"]);
  });

  it("clears a last day with null", async () => {
    current = makeStore({
      scrumMembers: ["Pranav", "Vrushali"],
      scrumMemberLastDays: { Vrushali: "2026-10-30" },
    });
    const res = await patchMember(patch({ name: "Vrushali", lastDay: null }));
    expect(res.status).toBe(200);
    expect(current.scrumMemberLastDays).toEqual({});
  });

  it("returns 404 for someone not on the roster", async () => {
    const res = await patchMember(patch({ name: "Stranger", lastDay: "2026-10-30" }));
    expect(res.status).toBe(404);
    expect(current.scrumMemberLastDays).toBeUndefined();
  });

  it("returns 400 for a malformed date", async () => {
    const res = await patchMember(patch({ name: "Pranav", lastDay: "30/10/2026" }));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/scrum-attendance — last working day", () => {
  beforeEach(() => {
    current = makeStore({
      scrumMembers: ["Pranav", "Vrushali"],
      scrumMemberLastDays: { Vrushali: "2026-10-30" },
    });
  });

  it("rejects an entry after the member's last day with a clear message", async () => {
    const res = await postAttendance(
      postReq({
        date: "2026-10-31",
        entries: [
          { member: "Pranav", status: "on_time" },
          { member: "vrushali", status: "on_time" },
        ],
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Vrushali.*last day 2026-10-30/);
    expect(current.scrumAttendance).toEqual([]);
  });

  it("accepts an entry on the last day itself", async () => {
    const res = await postAttendance(
      postReq({ date: "2026-10-30", entries: [{ member: "Vrushali", status: "late" }] })
    );
    expect(res.status).toBe(201);
    expect(current.scrumAttendance).toHaveLength(1);
  });
});

describe("PATCH /api/scrum-attendance/members — start date", () => {
  function patch(body: unknown): NextRequest {
    return new NextRequest(new URL("/api/scrum-attendance/members", "http://localhost"), {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });
  }

  it("sets a start date keyed by the roster spelling, leaving the last day alone", async () => {
    current = makeStore({
      scrumMembers: ["Pranav", "Vrushali"],
      scrumMemberLastDays: { Vrushali: "2026-12-31" },
    });
    const res = await patchMember(patch({ name: "vrushali", startDay: "2026-11-10" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      startDays: { Vrushali: "2026-11-10" },
      lastDays: { Vrushali: "2026-12-31" },
    });
    expect(current.scrumMemberStartDays).toEqual({ Vrushali: "2026-11-10" });
  });

  it("clears a start date with null", async () => {
    current = makeStore({
      scrumMembers: ["Pranav", "Vrushali"],
      scrumMemberStartDays: { Vrushali: "2026-11-10" },
    });
    const res = await patchMember(patch({ name: "Vrushali", startDay: null }));
    expect(res.status).toBe(200);
    expect(current.scrumMemberStartDays).toEqual({});
  });

  it("keeps a start date when only the last day changes", async () => {
    current = makeStore({
      scrumMembers: ["Pranav", "Vrushali"],
      scrumMemberStartDays: { Vrushali: "2026-11-10" },
    });
    const res = await patchMember(patch({ name: "Vrushali", lastDay: "2026-12-31" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ Vrushali: "2026-12-31" });
    expect(current.scrumMemberStartDays).toEqual({ Vrushali: "2026-11-10" });
  });

  it("rejects a start date after the existing last day with 400", async () => {
    current = makeStore({
      scrumMembers: ["Pranav", "Vrushali"],
      scrumMemberLastDays: { Vrushali: "2026-10-30" },
    });
    const before = current;
    const res = await patchMember(patch({ name: "Vrushali", startDay: "2026-11-01" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/2026-11-01.*2026-10-30/);
    expect(current).toBe(before);
  });

  it("rejects a last day before the existing start date with 400", async () => {
    current = makeStore({
      scrumMembers: ["Pranav", "Vrushali"],
      scrumMemberStartDays: { Vrushali: "2026-11-10" },
    });
    const res = await patchMember(patch({ name: "Vrushali", lastDay: "2026-11-09" }));
    expect(res.status).toBe(400);
    expect(current.scrumMemberLastDays).toBeUndefined();
  });

  it("accepts both in one request and allows start == last day", async () => {
    const res = await patchMember(
      patch({ name: "Pranav", startDay: "2026-11-10", lastDay: "2026-11-10" })
    );
    expect(res.status).toBe(200);
    expect(current.scrumMemberStartDays).toEqual({ Pranav: "2026-11-10" });
    expect(current.scrumMemberLastDays).toEqual({ Pranav: "2026-11-10" });
  });

  it("returns 400 when neither field is given, or for a malformed date", async () => {
    expect((await patchMember(patch({ name: "Pranav" }))).status).toBe(400);
    expect((await patchMember(patch({ name: "Pranav", startDay: "10/11/2026" }))).status).toBe(400);
  });

  it("returns 404 for someone not on the roster", async () => {
    const res = await patchMember(patch({ name: "Stranger", startDay: "2026-11-10" }));
    expect(res.status).toBe(404);
  });
});

describe("DELETE /api/scrum-attendance/members — start date cleanup", () => {
  it("drops the removed member's start date", async () => {
    current = makeStore({
      scrumMembers: ["Pranav", "Vrushali"],
      scrumMemberStartDays: { Vrushali: "2026-11-10", Pranav: "2026-01-01" },
    });
    await deleteMember(
      new NextRequest(
        new URL("/api/scrum-attendance/members?name=vrushali", "http://localhost"),
        { method: "DELETE" }
      )
    );
    expect(current.scrumMemberStartDays).toEqual({ Pranav: "2026-01-01" });
  });
});

describe("POST /api/scrum-attendance — start date", () => {
  beforeEach(() => {
    current = makeStore({
      scrumMembers: ["Pranav", "Vrushali"],
      scrumMemberStartDays: { Vrushali: "2026-11-10" },
    });
  });

  it("rejects an entry before the member's start date with a clear message", async () => {
    const res = await postAttendance(
      postReq({
        date: "2026-11-09",
        entries: [
          { member: "Pranav", status: "on_time" },
          { member: "vrushali", status: "on_time" },
        ],
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Vrushali.*starts 2026-11-10/);
    expect(current.scrumAttendance).toEqual([]);
  });

  it("accepts an entry on the start date itself", async () => {
    const res = await postAttendance(
      postReq({ date: "2026-11-10", entries: [{ member: "Vrushali", status: "late" }] })
    );
    expect(res.status).toBe(201);
    expect(current.scrumAttendance).toHaveLength(1);
  });
});
