export type TaskStatus = "todo" | "in_progress" | "done" | "blocked";
export type TaskPriority = "low" | "medium" | "high" | "urgent";
export type TaskSource = "manual" | "slack" | "mail" | "planning" | "outing";

export interface Task {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  priority: TaskPriority;
  source: TaskSource;
  dueDate?: string;
  reminderAt?: string;
  tags: string[];
  owner?: string;
  slackTs?: string;
  /** Id of the recurring rule that created this row. Set only by the generator. */
  recurringId?: string;
  createdAt: string;
  updatedAt: string;
}

export type RecurringCadence = "daily" | "weekly" | "monthly";
export type RecurringMonthlyMode = "weekday_of_month" | "day_of_month";
export type RecurringWeekOfMonth = 1 | 2 | 3 | 4 | "last";

/** A repeat rule that creates one ordinary Task per matching day (see docs/specs/recurring-tasks.md). */
export interface RecurringTask {
  id: string;
  title: string;
  comment?: string;
  cadence: RecurringCadence;
  /** 0-6, Sun = 0 (date-fns `getDay`). Used by weekly and monthly "weekday of month". */
  weekdays?: number[];
  monthlyMode?: RecurringMonthlyMode;
  weekOfMonth?: RecurringWeekOfMonth;
  /** 1-31; 29-31 clamp to the month's last day. */
  dayOfMonth?: number;
  /** yyyy-MM-dd */
  startDate: string;
  endDate?: string;
  active: boolean;
  /** High-water mark: the last day already considered for this rule. Only moves forward on generation. */
  generatedThrough?: string;
  createdAt: string;
  updatedAt: string;
}

export type ReleasePlatform = "android" | "ios";

export type ReleaseFunctionRole =
  | "product"
  | "ux"
  | "designer"
  | "art"
  | "tech_art"
  | "devs"
  | "qa";

export interface ReleaseFunctionCost {
  role: ReleaseFunctionRole;
  involved: boolean;
  /** Estimated effort in person-days */
  effortDays?: number;
  /** Actual effort in person-days (for est vs actual tracking) */
  actualEffortDays?: number;
}

/** MoM / scope discussion note for a feature. */
export interface FeatureDiscussionNote {
  id: string;
  /** Date of the discussion (YYYY-MM-DD). */
  date: string;
  content: string;
  createdAt: string;
}

export interface Feature {
  id: string;
  title: string;
  /** When scope tracking / discussions begin. */
  startDate?: string;
  /** All scope discussions and decisions should be finalized by this date. */
  scopeClosureDate?: string;
  /** When scope closure was marked complete. */
  scopeClosureCompletedAt?: string;
  /** Team commitment to complete pre-production by this date. */
  preProductionClosureDate?: string;
  /** When internal spec review was marked complete. */
  specReviewCompletedAt?: string;
  /** Target release / ship date for this feature. */
  releaseDate?: string;
  /** Per-function effort estimates and actuals (person-days). */
  functionCosts?: ReleaseFunctionCost[];
  discussionNotes: FeatureDiscussionNote[];
  createdAt: string;
  updatedAt: string;
}

/** 2027 Planning — Capacity Plan (docs/specs/planning-2027.md §6). Computed values are never stored. */
export interface CapacityHeadcount {
  product: number;
  design: number;
  ux: number;
  uiArt: number;
  animUi: number;
  dev: number;
  qa: number;
}

export interface CapacityMonth {
  /** Label as in the sheet (e.g. "Sept"). */
  label: string;
  workingDays: number;
  holidays: number;
  leaves: number;
}

export interface CapacityPlan {
  year: number;
  headcount: CapacityHeadcount;
  months: CapacityMonth[];
  updatedAt: string;
}

export type SwagFunction = "spec" | "ux" | "art" | "ta" | "dev" | "qa";
export type SwagTab = "lrp" | "adhoc";

/** One function's costing: T-shirt size (sheet values like "XS(0-2)", free text accepted) + days. Blank = missing. */
export interface SwagCost {
  size?: string;
  days?: number;
}

/** 2027 Planning — one Swag Costing row. Total and ROI are computed, never stored. */
export interface SwagCostingRow {
  id: string;
  tab: SwagTab;
  order: number;
  owner?: string;
  featureName: string;
  onePager?: string;
  /** EO as a percent number: "0.46%" is stored as 0.46. */
  eoPercent?: number;
  costs: Record<SwagFunction, SwagCost>;
  priority?: string;
  createdAt: string;
  updatedAt: string;
}

/** Release Calendar snapshot, mirrored read-only from the WP sheet (docs/specs/release-calendar-sheet.md §7). */
export interface ReleaseCalendarEntryGroup {
  /** Release line that starts the group, e.g. "Release 1.204". Unset for lines before any heading. */
  heading?: string;
  /** Heading cell text is struck through in the sheet. Unset in older snapshots. */
  headingStruck?: boolean;
  items: string[];
  /** Indexes into `items` that are struck through in the sheet. Unset in older snapshots. */
  struckItems?: number[];
}

export interface ReleaseCalendarDay {
  /** yyyy-MM-dd */
  date: string;
  /** Raw header text, e.g. "Mon, October 12". */
  label: string;
  groups: ReleaseCalendarEntryGroup[];
}

export interface ReleaseCalendarWeek {
  /** Raw column A text of the header row; may be "". */
  label: string;
  weekNumber?: number;
  note?: string;
  days: ReleaseCalendarDay[];
}

export interface ReleaseCalendarSnapshot {
  spreadsheetId: string;
  sheetGid: number;
  sheetTitle: string;
  /** Last successful sync. */
  syncedAt?: string;
  lastAttemptAt?: string;
  lastError?: string;
  weeks: ReleaseCalendarWeek[];
  warnings: string[];
}

/** Feature or work item to remember for a future release sprint. */
export interface PlotBacklogItem {
  id: string;
  title: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface OutingAttendee {
  name: string;
  confirmed: boolean;
}

export type OutingExpenseType = "outing" | "follow_up";

export interface OutingExpense {
  id: string;
  title: string;
  amount: number;
  date?: string;
  type: OutingExpenseType;
  notes?: string;
  /** People covered by this expense (mainly for follow-up snack orders) */
  attendeeCount?: number;
}

export interface Outing {
  id: string;
  title: string;
  destination?: string;
  date?: string;
  budget: number;
  budgetPerPerson?: number;
  /** @deprecated Use expenses — kept for legacy stores */
  spent?: number;
  expenses: OutingExpense[];
  /** Roster / who attended the main outing */
  attendees: OutingAttendee[];
  /** Who shares the leftover snack / follow-up budget (often a subset of outing attendees) */
  followUpAttendees?: OutingAttendee[];
  notes?: string;
  /** When true, outing moves to past even before date logic */
  completed?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SlackItem {
  id: string;
  channel: string;
  summary: string;
  action: "follow_up" | "reply" | "remind" | "review";
  priority: TaskPriority;
  dueDate?: string;
  threadUrl?: string;
  slackTs?: string;
  source?: "manual" | "slack";
  completed: boolean;
  createdAt: string;
}

export interface MailItem {
  id: string;
  subject: string;
  from: string;
  category: "support" | "leave" | "meeting" | "sprint" | "other";
  summary: string;
  status: "unread" | "needs_reply" | "drafted" | "done";
  receivedAt: string;
  followUpDate?: string;
  source?: "manual" | "gmail";
  gmailId?: string;
}

export type ScrumStatus = "on_time" | "late" | "leave" | "first_half_off" | "second_half_off" | "other";

/** Half day off that can sit alongside a scrum status (on_time / late / other). */
export type ScrumHalfDay = "first_half_off" | "second_half_off";

export interface ScrumAttendanceEntry {
  id: string;
  /** Scrum date (YYYY-MM-DD) */
  date: string;
  member: string;
  status: ScrumStatus;
  /**
   * Half day taken off on a day the member also attended scrum (e.g. on time, then 2nd half off).
   * Only set when status is on_time, late, or other; leave-only days use `status` alone.
   */
  halfDay?: ScrumHalfDay;
  /** Free-form comment, mainly used to explain an "other" status (e.g. "Workshop"). */
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScrumHoliday {
  /** Holiday date (YYYY-MM-DD) — applies to everyone, not a specific member. */
  date: string;
  label?: string;
}

export type SprintApprovalParty = "gm" | "dev" | "qa";

export interface SprintApproval {
  id: string;
  /** Legacy link to a removed Planning release. Ignored; kept so old approvals load unchanged. */
  releaseId?: string;
  /** Sprint costing mail subject, e.g. "Android 1.180" */
  title: string;
  platform?: ReleasePlatform;
  /** When the approval mail was sent */
  sentAt?: string;
  approvals: Record<SprintApprovalParty, boolean>;
  /** Parties the user ticked/unticked by hand — mail auto-detection never touches these. */
  overrides?: Partial<Record<SprintApprovalParty, boolean>>;
  /** Parties ticked automatically from synced mail (shown with a subtle marker). */
  autoApproved?: Partial<Record<SprintApprovalParty, true>>;
  /** sentAt was set from the build's mail thread rather than by the user. */
  autoSent?: true;
  /** User marked mail sent/unsent by hand — mail detection never sets sentAt again. */
  sentOverride?: boolean;
  /** "mail" = created from a Gmail build thread (never pruned); unset/"release" = from Planning. */
  source?: "release" | "mail";
  createdAt: string;
  updatedAt: string;
}

export type ProjectResourceType = "doc" | "figma" | "link" | "sheets" | "slides";

export interface ProjectResource {
  id: string;
  title: string;
  url: string;
  type: ProjectResourceType;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SlackIntegration {
  connected: boolean;
  userId?: string;
  teamName?: string;
  lastSyncedAt?: string;
  lastSyncError?: string;
}

export interface GmailIntegration {
  connected: boolean;
  email?: string;
  lastSyncedAt?: string;
  lastSyncError?: string;
}

export interface ScrumSheetIntegration {
  connected: boolean;
  email?: string;
  spreadsheetId?: string;
  spreadsheetUrl?: string;
  lastSyncedAt?: string;
  lastSyncError?: string;
}

export interface UserProfile {
  name: string;
  role: string;
  company: string;
}

export interface DashboardStore {
  profile: UserProfile;
  tasks: Task[];
  outings: Outing[];
  slackItems: SlackItem[];
  mailItems: MailItem[];
  sprintApprovals: SprintApproval[];
  projectResources: ProjectResource[];
  plotBacklog: PlotBacklogItem[];
  features: Feature[];
  scrumMembers: string[];
  scrumAttendance: ScrumAttendanceEntry[];
  scrumHolidays: ScrumHoliday[];
  /** member name -> last working day (YYYY-MM-DD). Optional so older stores load; `readStore` always returns an object. */
  scrumMemberLastDays?: Record<string, string>;
  /** member name -> start date (YYYY-MM-DD). Optional so older stores load; `readStore` always returns an object. */
  scrumMemberStartDays?: Record<string, string>;
  /** Optional so older stores load; `readStore` always returns an array. */
  recurringTasks?: RecurringTask[];
  /** 2027 Planning. Seeded once from the LRP sheet export when missing. */
  capacityPlan?: CapacityPlan;
  swagCosting?: SwagCostingRow[];
  integrations?: {
    gmail?: GmailIntegration;
    slack?: SlackIntegration;
    scrumSheet?: ScrumSheetIntegration;
  };
  lastUpdated: string;
}

export type ModuleId =
  | "home"
  | "tasks"
  | "scrum"
  | "slack"
  | "mail"
  | "planning"
  | "lrp2027"
  | "features"
  | "resources"
  | "outings"
  | "settings";

export interface NavChildItem {
  id: string;
  label: string;
  href: string;
}

export interface NavItem {
  id: ModuleId;
  label: string;
  href: string;
  description: string;
  /** Grouped nav: the parent row toggles the group instead of linking. */
  children?: NavChildItem[];
}
