import type {
  CapacityHeadcount,
  CapacityPlan,
  DashboardStore,
  MailItem,
  ProjectResourceType,
  ReleaseCalendarSnapshot,
  RecurringTask,
  ScrumAttendanceEntry,
  ScrumHalfDay,
  ScrumHoliday,
  ScrumStatus,
  SprintApprovalParty,
  SwagCostingRow,
  SwagTab,
  Task,
} from "@/lib/types";
import type { RecurringRuleFields, RecurringRulePatch } from "@/lib/recurrence";
import type { SwagRowPatch, SwagSavePayload } from "@/lib/swag-draft";

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  // No API key here: the browser authenticates with the site-auth session cookie.
  const headers = { "Content-Type": "application/json", ...init?.headers };
  return fetch(path, { ...init, headers });
}

export async function fetchStore(): Promise<DashboardStore> {
  const res = await apiFetch("/api/store");
  if (!res.ok) throw new Error("Failed to load dashboard");
  return res.json();
}

export async function createTask(partial: Partial<Task>): Promise<Task> {
  const res = await apiFetch("/api/tasks", {
    method: "POST",
    body: JSON.stringify(partial),
  });
  if (!res.ok) throw new Error("Failed to create task");
  return res.json();
}

export async function updateTask(
  id: string,
  updates: Partial<Omit<Task, "id" | "createdAt">>
): Promise<Task> {
  // JSON.stringify drops `undefined`, so an explicit `reminderAt: undefined` (clear) would never
  // reach the server. The PATCH schema treats null as "clear".
  const body: Record<string, unknown> = { id, ...updates };
  for (const key of ["dueDate", "reminderAt", "description", "owner"] as const) {
    if (key in updates && updates[key] === undefined) body[key] = null;
  }
  const res = await apiFetch("/api/tasks", {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error("Failed to update task");
  return res.json();
}

export async function deleteTask(id: string): Promise<void> {
  const res = await apiFetch(`/api/tasks?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Failed to delete task");
}

export interface RecurringRuleResult {
  rule: RecurringTask;
  created: number;
}

async function recurringResult(res: Response, fallback: string): Promise<RecurringRuleResult> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : fallback);
  return data;
}

/** `today` is the local yyyy-MM-dd; the server never decides it. */
export async function createRecurringTask(
  input: RecurringRuleFields,
  today: string
): Promise<RecurringRuleResult> {
  const res = await apiFetch("/api/recurring-tasks", {
    method: "POST",
    body: JSON.stringify({ ...input, today }),
  });
  return recurringResult(res, "Failed to save recurring task");
}

/** Edit, pause or resume (`active`). `null` clears an optional field. */
export async function updateRecurringTask(
  id: string,
  patch: RecurringRulePatch,
  today: string
): Promise<RecurringRuleResult> {
  const res = await apiFetch("/api/recurring-tasks", {
    method: "PATCH",
    body: JSON.stringify({ ...patch, id, today }),
  });
  return recurringResult(res, "Failed to update recurring task");
}

export async function deleteRecurringTask(id: string, today: string): Promise<void> {
  const res = await apiFetch(
    `/api/recurring-tasks?id=${encodeURIComponent(id)}&today=${encodeURIComponent(today)}`,
    { method: "DELETE" }
  );
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(typeof data.error === "string" ? data.error : "Failed to delete recurring task");
  }
}

/** Creates today's and tomorrow's rows for due rules; idempotent. */
export async function generateRecurring(today: string): Promise<{ created: number }> {
  const res = await apiFetch("/api/recurring-tasks/generate", {
    method: "POST",
    body: JSON.stringify({ today }),
  });
  if (!res.ok) throw new Error("Failed to create recurring tasks");
  return res.json();
}

export async function updateSlackItem(id: string, completed: boolean): Promise<void> {
  const res = await apiFetch("/api/slack", {
    method: "PATCH",
    body: JSON.stringify({ id, completed }),
  });
  if (!res.ok) throw new Error("Failed to update Slack item");
}

export async function updateMailItem(
  id: string,
  status: MailItem["status"]
): Promise<void> {
  const res = await apiFetch("/api/mail", {
    method: "PATCH",
    body: JSON.stringify({ id, status }),
  });
  if (!res.ok) throw new Error("Failed to update mail item");
}

export async function updateSprintApproval(
  id: string,
  party: SprintApprovalParty,
  approved: boolean
): Promise<void> {
  const res = await apiFetch("/api/mail/approvals", {
    method: "PATCH",
    body: JSON.stringify({ id, party, approved }),
  });
  if (!res.ok) throw new Error("Failed to update sprint approval");
}

export async function updateSprintApprovalMailSent(
  id: string,
  mailSent: boolean
): Promise<void> {
  const res = await apiFetch("/api/mail/approvals", {
    method: "PATCH",
    body: JSON.stringify({ id, mailSent }),
  });
  if (!res.ok) throw new Error("Failed to update sprint approval mail status");
}

export interface CreateProjectResourceInput {
  title: string;
  url: string;
  type: ProjectResourceType;
  description?: string;
}

export async function createProjectResource(input: CreateProjectResourceInput) {
  const res = await apiFetch("/api/resources", {
    method: "POST",
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to add resource");
  return data;
}

export async function deleteProjectResource(id: string): Promise<void> {
  const res = await apiFetch(`/api/resources?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Failed to delete resource");
}

export async function createPlotBacklogItem(input: { title: string; tags?: string[] }) {
  const res = await apiFetch("/api/plot-backlog", {
    method: "POST",
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to add plot item");
  return data;
}

export async function deletePlotBacklogItem(id: string): Promise<void> {
  const res = await apiFetch(`/api/plot-backlog?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Failed to remove plot item");
}

export async function reorderPlotBacklog(ids: string[]): Promise<void> {
  const res = await apiFetch("/api/plot-backlog", {
    method: "PATCH",
    body: JSON.stringify({ ids }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Failed to reorder plot backlog");
}

export interface CreateFeatureInput {
  title: string;
  startDate?: string;
  scopeClosureDate?: string;
  preProductionClosureDate?: string;
  releaseDate?: string;
  functionCosts?: Array<{
    role: string;
    involved: boolean;
    effortDays?: number;
    actualEffortDays?: number;
  }>;
}

export async function createFeature(input: CreateFeatureInput) {
  const res = await apiFetch("/api/features", {
    method: "POST",
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to create feature");
  return data;
}

export async function updateFeature(
  id: string,
  input: {
    title?: string;
    startDate?: string | null;
    scopeClosureDate?: string | null;
    preProductionClosureDate?: string | null;
    releaseDate?: string | null;
    scopeClosureCompleted?: boolean;
    specReviewCompleted?: boolean;
    addDiscussionNote?: { date: string; content: string };
    removeDiscussionNoteId?: string;
    functionCosts?: CreateFeatureInput["functionCosts"];
  }
) {
  const res = await apiFetch("/api/features", {
    method: "PATCH",
    body: JSON.stringify({ id, ...input }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to update feature");
  return data;
}

export async function deleteFeature(id: string): Promise<void> {
  const res = await apiFetch(`/api/features?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Failed to delete feature");
}

export async function updateProjectResource(
  id: string,
  input: Partial<CreateProjectResourceInput> & { description?: string | null }
): Promise<void> {
  const res = await apiFetch("/api/resources", {
    method: "PATCH",
    body: JSON.stringify({ id, ...input }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to update resource");
}

export interface CreateOutingInput {
  title: string;
  destination?: string;
  date?: string;
  budget?: number;
  budgetPerPerson?: number;
  members?: string[];
  /** Full team roster with attendance; takes precedence over `members` */
  attendees?: { name: string; confirmed: boolean }[];
  notes?: string;
}

export async function createOuting(input: CreateOutingInput) {
  const res = await apiFetch("/api/outings", {
    method: "POST",
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to create outing");
  return data;
}

export async function updateOuting(
  id: string,
  input: Partial<CreateOutingInput> & {
    destination?: string | null;
    date?: string | null;
    budgetPerPerson?: number | null;
    notes?: string | null;
  }
): Promise<void> {
  const res = await apiFetch("/api/outings", {
    method: "PATCH",
    body: JSON.stringify({ id, ...input }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to update outing");
}

export interface OutingExpenseInput {
  title: string;
  amount: number;
  type: "outing" | "follow_up";
  date?: string;
  notes?: string;
  attendeeCount?: number;
}

export async function createOutingExpense(outingId: string, input: OutingExpenseInput) {
  const res = await apiFetch("/api/outings/expenses", {
    method: "POST",
    body: JSON.stringify({ outingId, ...input }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to add expense");
  return data;
}

export async function updateOutingExpense(
  outingId: string,
  id: string,
  input: Partial<Omit<OutingExpenseInput, "date" | "notes" | "attendeeCount">> & {
    date?: string | null;
    notes?: string | null;
    attendeeCount?: number | null;
  }
): Promise<void> {
  const res = await apiFetch("/api/outings/expenses", {
    method: "PATCH",
    body: JSON.stringify({ outingId, id, ...input }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to update expense");
}

export async function deleteOutingExpense(outingId: string, id: string): Promise<void> {
  const res = await apiFetch("/api/outings/expenses", {
    method: "DELETE",
    body: JSON.stringify({ outingId, id }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to delete expense");
}

export async function upsertScrumAttendance(
  date: string,
  entries: { member: string; status: ScrumStatus; halfDay?: ScrumHalfDay; note?: string }[]
): Promise<ScrumAttendanceEntry[]> {
  const res = await apiFetch("/api/scrum-attendance", {
    method: "POST",
    body: JSON.stringify({ date, entries }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to save scrum attendance");
  return data;
}

export async function updateScrumAttendanceEntry(
  id: string,
  status: ScrumStatus
): Promise<void> {
  const res = await apiFetch("/api/scrum-attendance", {
    method: "PATCH",
    body: JSON.stringify({ id, status }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to update entry");
}

export async function deleteScrumAttendanceEntry(id: string): Promise<void> {
  const res = await apiFetch(`/api/scrum-attendance?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to delete entry");
}

export async function addScrumMember(name: string): Promise<string[]> {
  const res = await apiFetch("/api/scrum-attendance/members", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to add member");
  return data;
}

export async function fetchScrumSheetStatus() {
  const res = await apiFetch("/api/scrum-attendance/sheet/status");
  if (!res.ok) throw new Error("Failed to load Google Sheet status");
  return res.json();
}

export async function connectScrumSheet(url: string): Promise<{ spreadsheetId: string }> {
  const res = await apiFetch("/api/scrum-attendance/sheet/connect", {
    method: "POST",
    body: JSON.stringify({ url }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to connect spreadsheet");
  return data;
}

export async function syncScrumSheet(): Promise<{ ok: boolean; error?: string }> {
  const res = await apiFetch("/api/scrum-attendance/sheet/sync", { method: "POST" });
  const data = await res.json();
  if (!res.ok) return { ok: false, error: data.error ?? "Sync failed" };
  return { ok: true };
}

export async function disconnectScrumSheet(): Promise<void> {
  const res = await apiFetch("/api/scrum-attendance/sheet/disconnect", { method: "POST" });
  if (!res.ok) throw new Error("Failed to disconnect Google Sheet");
}

/** Sets a roster member's last working day (YYYY-MM-DD); null clears it. */
export async function setScrumMemberLastDay(
  name: string,
  lastDay: string | null
): Promise<Record<string, string>> {
  const res = await apiFetch("/api/scrum-attendance/members", {
    method: "PATCH",
    body: JSON.stringify({ name, lastDay }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to update last working day");
  return data;
}

/** Sets a roster member's start date (YYYY-MM-DD); null clears it. */
export async function setScrumMemberStartDay(
  name: string,
  startDay: string | null
): Promise<{ startDays: Record<string, string>; lastDays: Record<string, string> }> {
  const res = await apiFetch("/api/scrum-attendance/members", {
    method: "PATCH",
    body: JSON.stringify({ name, startDay }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to update start date");
  return data;
}

export async function removeScrumMember(
  name: string,
  options: { deleteAttendance?: boolean } = {}
): Promise<void> {
  const params = new URLSearchParams({ name });
  if (options.deleteAttendance) params.set("deleteAttendance", "1");
  const res = await apiFetch(
    `/api/scrum-attendance/members?${params.toString()}`,
    { method: "DELETE" }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to remove member");
}

export async function addScrumHoliday(date: string, label?: string): Promise<ScrumHoliday[]> {
  const res = await apiFetch("/api/scrum-attendance/holidays", {
    method: "POST",
    body: JSON.stringify({ date, label }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to add holiday");
  return data;
}

export async function removeScrumHoliday(date: string): Promise<void> {
  const res = await apiFetch(
    `/api/scrum-attendance/holidays?date=${encodeURIComponent(date)}`,
    { method: "DELETE" }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to remove holiday");
}

export async function updateProfile(profile: {
  name: string;
  role: string;
  company: string;
}): Promise<void> {
  const res = await apiFetch("/api/profile", {
    method: "PATCH",
    body: JSON.stringify(profile),
  });
  if (!res.ok) throw new Error("Failed to update profile");
}

export async function syncGmail(): Promise<{ ok: boolean; added?: number; error?: string }> {
  const res = await apiFetch("/api/gmail/sync", { method: "POST" });
  const data = await res.json();
  if (!res.ok) return { ok: false, error: data.error ?? "Sync failed" };
  return { ok: true, added: data.added };
}

export async function syncSlack(): Promise<Response> {
  return apiFetch("/api/slack/sync", { method: "POST" });
}

export async function disconnectSlack(): Promise<void> {
  const res = await apiFetch("/api/slack/disconnect", { method: "POST" });
  if (!res.ok) throw new Error("Failed to disconnect Slack");
}

export async function disconnectGmail(): Promise<void> {
  const res = await apiFetch("/api/gmail/disconnect", { method: "POST" });
  if (!res.ok) throw new Error("Failed to disconnect Gmail");
}

export async function fetchSlackStatus() {
  const res = await apiFetch("/api/slack/status");
  if (!res.ok) throw new Error("Failed to load Slack status");
  return res.json();
}

export async function fetchGmailStatus() {
  const res = await apiFetch("/api/gmail/status");
  if (!res.ok) throw new Error("Failed to load Gmail status");
  return res.json();
}


/* 2027 Planning (docs/specs/planning-2027.md) */

export interface CapacityPlanPatch {
  year?: number;
  headcount?: Partial<CapacityHeadcount>;
  month?: CapacityMonthPatch;
  months?: CapacityMonthPatch[];
}

export interface CapacityMonthPatch {
  index: number;
  workingDays?: number;
  holidays?: number;
  leaves?: number;
}

export async function updateCapacityPlan(patch: CapacityPlanPatch): Promise<CapacityPlan> {
  const res = await apiFetch("/api/lrp-2027", {
    method: "PATCH",
    body: JSON.stringify({ action: "capacity", ...patch }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Failed to save the capacity plan");
  return data;
}

export type { SwagRowPatch };

/** Swag Costing draft Save: one atomic request. Returns all rows as stored. */
export async function saveSwagDraft(payload: SwagSavePayload): Promise<SwagCostingRow[]> {
  const res = await apiFetch("/api/lrp-2027", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Failed to save Swag Costing");
  return data.rows;
}

export async function createSwagRow(
  input: SwagRowPatch & { tab: SwagTab; featureName: string }
): Promise<SwagCostingRow> {
  const res = await apiFetch("/api/lrp-2027", {
    method: "POST",
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Failed to add the row");
  return data;
}

export async function updateSwagRow(id: string, patch: SwagRowPatch): Promise<SwagCostingRow> {
  const res = await apiFetch("/api/lrp-2027", {
    method: "PATCH",
    body: JSON.stringify({ action: "row", id, ...patch }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Failed to save the row");
  return data;
}

export async function moveSwagRowToTab(
  id: string,
  tab: SwagTab,
  index?: number
): Promise<SwagCostingRow[]> {
  const res = await apiFetch("/api/lrp-2027", {
    method: "PATCH",
    body: JSON.stringify({ action: "move", id, tab, ...(index === undefined ? {} : { index }) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Failed to move the row");
  return data.rows;
}

export async function deleteSwagRow(id: string): Promise<void> {
  const res = await apiFetch(`/api/lrp-2027?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Failed to delete the row");
}

export interface ReleaseCalendarStatus {
  snapshot: ReleaseCalendarSnapshot | null;
  configured: boolean;
  connected: boolean;
  /** Share page path (no origin); null when RELEASE_CALENDAR_SHARE_TOKEN isn't set. */
  sharePath: string | null;
}

export async function fetchReleaseCalendar(): Promise<ReleaseCalendarStatus> {
  const res = await apiFetch("/api/release-calendar", { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Failed to load the release calendar");
  return data;
}

export interface ReleaseCalendarSyncResponse {
  ok: boolean;
  error?: string;
  synced: boolean;
  skipped?: string;
  notConnected: boolean;
  snapshot: ReleaseCalendarSnapshot | null;
}

export async function syncReleaseCalendar(force = false): Promise<ReleaseCalendarSyncResponse> {
  const res = await apiFetch("/api/release-calendar/sync", {
    method: "POST",
    body: JSON.stringify({ force }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Release calendar sync failed");
  return data;
}
