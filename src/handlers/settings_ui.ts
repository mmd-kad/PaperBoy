// Pure builders for the onboarding and /settings screens (text + inline keyboards).
// No I/O here, so the flow can be unit tested.

import { PRESETS, PRESET_IDS, FieldId } from "../../config/presets";
import { Settings, DeliveryTarget, formatUtcOffset, scheduleOf, deliveryHours, WEEKDAY_NAMES, MAX_ALLOWED_USERS, sanitizeAllowedUserIds } from "../services/settings";
import { escapeHtml } from "../utils/helpers";
import type { InlineKeyboard } from "../services/telegram_api";
import { cloudflareTokenUrl } from "../services/cf_update";

export type OnboardingStep = "updates" | "topics" | "delivery" | "period" | "weekday" | "offset" | "hour" | "max" | "done";

export const ONBOARDING_STEPS = 5;

/** Which first-run question comes next. Only used while settings.onboarded === false. */
export function nextOnboardingStep(settings: Settings): OnboardingStep {
  if (!settings.updatesAsked) return "updates";
  if (!settings.topicsAsked) return "topics";
  if (!settings.delivery) return "delivery";
  if (!settings.period) return "period";
  if (settings.period === "weekly" && typeof settings.weekday !== "number") return "weekday";
  if (typeof settings.utcOffsetMinutes !== "number") return "offset";
  if (typeof settings.hour !== "number") return "hour";
  if (typeof settings.maxPapers !== "number") return "max";
  return "done";
}

/** "Step 2 of 5" number shown on each first-run screen. */
export function stepNumber(step: OnboardingStep): number {
  if (step === "updates") return 1;
  if (step === "topics") return 2;
  if (step === "delivery") return 3;
  if (step === "max") return 5;
  return 4;
}

/** Settings fields cleared by "Back" so the flow shows that step again. */
export const BACK_CLEARS: Record<string, Array<keyof Settings>> = {
  updates: ["updatesAsked"],
  topics: ["topicsAsked"],
  delivery: ["delivery"],
  period: ["period", "weekday"],
  offset: ["utcOffsetMinutes"],
  hour: ["hour"],
};

function stepTitle(step: OnboardingStep | undefined, title: string): string {
  return step ? `<b>Step ${stepNumber(step)} of ${ONBOARDING_STEPS} \u00B7 ${title}</b>\n` : `<b>${title}</b>\n`;
}

function backRow(onboarding: boolean, to: string): InlineKeyboard["inline_keyboard"] {
  return onboarding ? [[{ text: "\u2B05 Back", callback_data: `s|bk|${to}` }]] : [[{ text: "\u2B05 Settings", callback_data: "s|m|menu" }]];
}

export const COMMON_OFFSETS: number[] = [-480, -300, -180, 0, 60, 120, 180, 210, 240, 270, 330, 480];

export function fieldLabel(field: FieldId | undefined): string {
  if (!field) return "RF / microwave / radar (default)";
  if (field === "custom") return "Your own list (topics.txt)";
  return PRESETS[field].name;
}

/** Topics: the .txt template, or a ready list to start from. */
export function topicsScreen(onboarding: boolean, keywordCount?: number): { text: string; keyboard: InlineKeyboard } {
  const current = !onboarding && typeof keywordCount === "number" ? `<b>Topic terms now:</b> ${keywordCount}\n\n` : "";
  const rows: InlineKeyboard["inline_keyboard"] = [
    [
      { text: "RF / radar", callback_data: "s|p|rf" },
      { text: "Machine learning", callback_data: "s|p|ml" },
      { text: "Biomedical", callback_data: "s|p|biomedical" },
    ],
  ];
  if (onboarding) {
    rows.push([{ text: "Skip for now", callback_data: "s|tskip" }]);
    rows.push(...backRow(true, "updates"));
  } else {
    rows.push([{ text: "\u{1F4C4} Send me my topic file", callback_data: "s|tx" }]);
    rows.push([{ text: "Start empty (Blank)", callback_data: "s|p|blank" }]);
    rows.push(...backRow(false, ""));
  }
  return {
    text:
      stepTitle(onboarding ? "topics" : undefined, "Your topics") +
      current +
      (onboarding
        ? "I've sent you a topics file (<b>topics.txt</b>). Open it, write your keywords under <b>[include.keywords]</b>, one per line, and <b>send the file back</b> here.\n\n"
        : "To change your topics, send me an edited <b>.txt</b> file at any time. Tap below to get your current one.\n\n") +
      "Or start from a ready list (I'll send it as a .txt so you can edit it):",
    keyboard: { inline_keyboard: rows },
  };
}

/** Kept for older callers: the settings Topics page. */
export function fieldScreen(): { text: string; keyboard: InlineKeyboard } {
  return topicsScreen(false);
}

export function presetConfirmScreen(presetId: string, currentTerms: number): { text: string; keyboard: InlineKeyboard } {
  const name = (PRESETS as any)[presetId]?.name || presetId;
  return {
    text:
      `Switch to <b>${escapeHtml(name)}</b>?\n\n` +
      `This replaces your current topic list (${currentTerms} terms). ` +
      "Send /export first if you want to keep a copy.",
    keyboard: {
      inline_keyboard: [
        [
          { text: "Replace it", callback_data: `s|pc|${presetId}` },
          { text: "Cancel", callback_data: "s|m|menu" },
        ],
      ],
    },
  };
}

export function deliveryScreen(onboarding: boolean, channelTitle?: string): { text: string; keyboard: InlineKeyboard } {
  const prefix = stepTitle(onboarding ? "delivery" : undefined, "Where to send papers");
  const channelLine = channelTitle
    ? `\n<i>Channel already connected: ${escapeHtml(channelTitle)}</i>`
    : "";
  return {
    text:
      prefix +
      "• <b>This chat</b> — I send papers right here. Nothing else to set up.\n" +
      "• <b>A channel</b> — I post to a Telegram channel you own (handy for sharing with a group)." +
      channelLine,
    keyboard: {
      inline_keyboard: [
        [
          { text: "This chat", callback_data: "s|d|chat" },
          { text: "A channel", callback_data: "s|d|channel" },
        ],
        ...backRow(onboarding, "topics"),
      ],
    },
  };
}

export function periodScreen(onboarding: boolean): { text: string; keyboard: InlineKeyboard } {
  return {
    text: stepTitle(onboarding ? "period" : undefined, "How often") + "How often should I send you new papers?",
    keyboard: {
      inline_keyboard: [
        [
          { text: "Every day", callback_data: "s|pr|daily" },
          { text: "Twice a day", callback_data: "s|pr|twice" },
          { text: "Every week", callback_data: "s|pr|weekly" },
        ],
        ...backRow(onboarding, "delivery"),
      ],
    },
  };
}

export function weekdayScreen(onboarding: boolean): { text: string; keyboard: InlineKeyboard } {
  const order = [1, 2, 3, 4, 5, 6, 0];
  return {
    text: stepTitle(onboarding ? "weekday" : undefined, "Which day") + "Which day of the week?",
    keyboard: {
      inline_keyboard: [
        order.slice(0, 4).map(d => ({ text: WEEKDAY_NAMES[d].slice(0, 3), callback_data: `s|wd|${d}` })),
        order.slice(4).map(d => ({ text: WEEKDAY_NAMES[d].slice(0, 3), callback_data: `s|wd|${d}` })),
        ...backRow(onboarding, "period"),
      ],
    },
  };
}

export function channelInstructions(botUsername: string | undefined): string {
  const who = botUsername ? `@${escapeHtml(botUsername)}` : "this bot";
  return (
    "\u{1F4E2} <b>Connect your channel</b>\n" +
    `Open your channel → <b>Administrators</b> → <b>Add admin</b> → search ${who} → allow <b>Post messages</b>.\n\n` +
    "I'll notice it automatically and confirm here — no channel ID needed. Until then, papers come to this chat."
  );
}

export function offsetScreen(onboarding = false): { text: string; keyboard: InlineKeyboard } {
  const prefix = stepTitle(onboarding ? "offset" : undefined, "Your time zone");
  const rows: InlineKeyboard["inline_keyboard"] = [];
  for (let i = 0; i < COMMON_OFFSETS.length; i += 4) {
    rows.push(
      COMMON_OFFSETS.slice(i, i + 4).map(min => ({
        text: min === 0 ? "UTC" : formatUtcOffset(min).replace("UTC", ""),
        callback_data: `s|o|${min}`,
      }))
    );
  }
  return {
    text: prefix + "Your time zone (UTC offset).\n<i>Not listed? Type it, e.g. <code>+3:30</code>, <code>-5</code> or <code>+5:45</code>.</i>",
    keyboard: { inline_keyboard: [...rows, ...backRow(onboarding, "period")] },
  };
}

export function hourScreen(offsetMinutes: number, settings: Settings = {}, onboarding = false): { text: string; keyboard: InlineKeyboard } {
  const rows: InlineKeyboard["inline_keyboard"] = [];
  for (let start = 0; start < 24; start += 6) {
    const row = [];
    for (let h = start; h < start + 6; h++) {
      row.push({ text: `${String(h).padStart(2, "0")}:00`, callback_data: `s|h|${h}` });
    }
    rows.push(row);
  }
  const what =
    settings.period === "twice"
      ? "the <b>first</b> delivery time; the second comes 12 hours later"
      : settings.period === "weekly"
        ? `the time on ${escapeHtml(WEEKDAY_NAMES[scheduleOf(settings).weekday])}`
        : "the time of day";
  return {
    text: stepTitle(onboarding ? "hour" : undefined, "Delivery time") + `Pick ${what} (your time, ${escapeHtml(formatUtcOffset(offsetMinutes))}):`,
    keyboard: { inline_keyboard: [...rows, ...backRow(onboarding, "offset")] },
  };
}

export function maxPapersScreen(onboarding: boolean): { text: string; keyboard: InlineKeyboard } {
  return {
    text:
      stepTitle(onboarding ? "max" : undefined, "Papers per delivery") +
      "At most how many papers per delivery? The best matches come first; the rest wait for the next one.",
    keyboard: {
      inline_keyboard: [
        [
          { text: "10", callback_data: "s|mx|10" },
          { text: "20", callback_data: "s|mx|20" },
          { text: "All", callback_data: "s|mx|0" },
        ],
        ...backRow(onboarding, "hour"),
      ],
    },
  };
}

export function describeDelivery(settings: Settings, target: DeliveryTarget | null): string {
  if (!target) return "nowhere yet (claim the bot first)";
  if (target.kind === "channel") return settings.channelTitle ? `channel “${escapeHtml(settings.channelTitle)}”` : "your channel";
  if (target.fallback) return "this chat (waiting for you to add me to a channel)";
  return "this chat";
}

export function describeSchedule(settings: Settings): string {
  const { offset, period, weekday } = scheduleOf(settings);
  const times = deliveryHours(settings).map(h => `${String(h).padStart(2, "0")}:00`).join(" and ");
  const when = period === "weekly" ? `every ${WEEKDAY_NAMES[weekday]} at ${times}` : period === "twice" ? `twice a day, ${times}` : `every day at ${times}`;
  return `${when} (${formatUtcOffset(offset)})`;
}

export function describeMaxPapers(settings: Settings): string {
  return settings.maxPapers ? `up to ${settings.maxPapers}` : "all (up to the free-plan limit)";
}

export function settingsMenu(settings: Settings, target: DeliveryTarget | null, note = ""): { text: string; keyboard: InlineKeyboard } {
  return {
    text:
      (note ? note + "\n\n" : "") +
      "\u2699\uFE0F <b>Settings</b>\n" +
      `<b>Topics:</b> ${escapeHtml(fieldLabel(settings.field))}\n` +
      `<b>Papers go to:</b> ${describeDelivery(settings, target)}\n` +
      `<b>Schedule:</b> ${escapeHtml(describeSchedule(settings))}\n` +
      `<b>Per delivery:</b> ${escapeHtml(describeMaxPapers(settings))}\n` +
      `<b>Allowed users:</b> ${sanitizeAllowedUserIds(settings.allowedUserIds).length} of ${MAX_ALLOWED_USERS}`,
    keyboard: {
      inline_keyboard: [
        [
          { text: "Topics", callback_data: "s|m|field" },
          { text: "Delivery", callback_data: "s|m|delivery" },
        ],
        [
          { text: "Schedule", callback_data: "s|m|time" },
          { text: "Papers per delivery", callback_data: "s|m|max" },
        ],
        [{ text: "\u{1F465} Allowed users", callback_data: "s|m|users" }],
        [{ text: "\u{1F50D} Run a scan now", callback_data: "s|scan" }],
        [{ text: "\u{1F4E6} Backup & restore", callback_data: "b|menu" }],
      ],
    },
  };
}

/** Step 1. With a Cloudflare token already connected (setup form): keep it or not. */
export function updatesStepScreen(connected: boolean): { text: string; keyboard: InlineKeyboard } {
  if (connected) {
    return {
      text:
        stepTitle("updates", "Updates") +
        "When I get a new version, I can install it myself with one tap, using the Cloudflare token you gave at install.\n\n" +
        "Keep one-tap updates on?\n\n" +
        "<i>If you say no, I forget the token and only tell you when a new version is out. You can turn it back on in /settings → Updates.</i>",
      keyboard: {
        inline_keyboard: [
          [{ text: "Yes, keep it", callback_data: "s|upd|keep" }],
          [{ text: "No, just notify me", callback_data: "s|upd|drop" }],
        ],
      },
    };
  }
  return {
    text:
      stepTitle("updates", "Updates") +
      "Want new versions installed with one tap? Send me a Cloudflare API token once.\n\n" +
      "1. Tap <b>Create token on Cloudflare</b> (log in if asked). Everything is pre-filled.\n" +
      "2. Scroll down, tap <b>Continue to summary</b>, then <b>Create Token</b>.\n" +
      "3. Copy the token and paste it here. I delete your message right away.\n\n" +
      "<i>The token can only edit your Workers. Skip this and I'll just tell you when there's a new version; you can turn it on later in /settings → Updates.</i>",
    keyboard: {
      inline_keyboard: [
        [{ text: "Create token on Cloudflare", url: cloudflareTokenUrl("update") }],
        [{ text: "Skip for now", callback_data: "s|upd|skip" }],
      ],
    },
  };
}

export interface DoneInfo {
  updates: string;
  keywords: number;
  blank: boolean;
}

export function doneScreen(settings: Settings, target: DeliveryTarget | null, info: DoneInfo): { text: string; keyboard: InlineKeyboard } {
  const summary =
    "\u2705 <b>All set! Here's your setup:</b>\n" +
    `<b>Updates:</b> ${escapeHtml(info.updates)}\n` +
    `<b>Topics:</b> ${escapeHtml(fieldLabel(settings.field))}${info.keywords ? ` · ${info.keywords} terms` : ""}\n` +
    `<b>Papers go to:</b> ${describeDelivery(settings, target)}\n` +
    `<b>Schedule:</b> ${escapeHtml(describeSchedule(settings))}\n` +
    `<b>Per delivery:</b> ${escapeHtml(describeMaxPapers(settings))}\n\n` +
    "Change any of this with /settings. /help lists every command.";
  const change = [{ text: "Change something", callback_data: "s|m|menu" }];
  if (info.blank) {
    return {
      text: summary + "\n\n<b>No topics yet.</b> Send me a .txt with your keywords, or pick a ready list in /settings → Topics.",
      keyboard: { inline_keyboard: [change] },
    };
  }
  return {
    text: summary,
    keyboard: { inline_keyboard: [[{ text: "\u{1F50D} Run first scan", callback_data: "s|scan" }], change] },
  };
}

export const NO_TOPICS_MESSAGE =
  "\u{1F4ED} <b>No topics yet.</b>\nPick a ready list in /settings → Topics, or /export the topic file, fill it in and send it back as a .txt.";

/** 👥 Allowed users (owner-only screen): who may use buttons + read commands. */
export function allowedUsersScreen(settings: Settings, note = ""): { text: string; keyboard: InlineKeyboard } {
  const ids = sanitizeAllowedUserIds(settings.allowedUserIds);
  const rows: InlineKeyboard["inline_keyboard"] = [];
  for (const id of ids) {
    rows.push([{ text: `\u{1F5D1} Remove ${id}`, callback_data: `s|au|rm|${id}` }]);
  }
  if (ids.length < MAX_ALLOWED_USERS) {
    rows.push([{ text: "\u2795 Add a user", callback_data: "s|au|add" }]);
  }
  rows.push(...backRow(false, ""));
  const list = ids.length
    ? ids.map(id => `• <code>${id}</code>`).join("\n")
    : "<i>Nobody yet — only you can use the bot.</i>";
  return {
    text:
      (note ? note + "\n\n" : "") +
      "\u{1F465} <b>Allowed users</b> (" + ids.length + " of " + MAX_ALLOWED_USERS + ")\n\n" +
      "People you add can tap 👍 👎 ➕ ⭐ 📰 under papers (in your channel too) and use /saved (their own list), /recent, /stats, /version and /help. " +
      "They <b>cannot</b> change topics or settings, run scans, update, back up, or add people — that stays yours alone. Everyone else still gets no reply at all.\n\n" +
      list + "\n\n" +
      `<i>At most ${MAX_ALLOWED_USERS} people plus you: each tap is only a few Worker/KV operations, so that stays comfortably inside the free plan.</i>`,
    keyboard: { inline_keyboard: rows },
  };
}
