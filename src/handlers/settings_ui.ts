// Pure builders for the onboarding and /settings screens (text + inline keyboards).
// No I/O here, so the flow can be unit tested.

import { PRESETS, PRESET_IDS, FieldId } from "../../config/presets";
import { Settings, DeliveryTarget, formatUtcOffset, scheduleOf } from "../services/settings";
import { escapeHtml } from "../utils/helpers";
import type { InlineKeyboard } from "../services/telegram_api";
import { cloudflareTokenUrl } from "../services/cf_update";

export type OnboardingStep = "field" | "delivery" | "offset" | "hour" | "updates" | "done";

/** Which first-run question comes next. Only used while settings.onboarded === false. */
export function nextOnboardingStep(settings: Settings): OnboardingStep {
  if (!settings.field) return "field";
  if (!settings.delivery) return "delivery";
  if (typeof settings.utcOffsetMinutes !== "number") return "offset";
  if (typeof settings.hour !== "number") return "hour";
  if (!settings.updatesAsked) return "updates";
  return "done";
}

export const COMMON_OFFSETS: number[] = [-480, -300, -180, 0, 60, 120, 180, 210, 240, 270, 330, 480];

export function fieldLabel(field: FieldId | undefined): string {
  if (!field) return "RF / microwave / radar (default)";
  if (field === "custom") return "Custom (imported taxonomy)";
  return PRESETS[field].name;
}

export function fieldScreen(step?: number): { text: string; keyboard: InlineKeyboard } {
  const prefix = step ? `<b>Step ${step}/3 · Your field</b>\n` : "<b>Your field</b>\n";
  const lines = PRESET_IDS.map(id => `• <b>${escapeHtml(PRESETS[id].name)}</b> — ${escapeHtml(PRESETS[id].description)}`);
  return {
    text:
      prefix +
      "Which papers should I look for?\n\n" +
      lines.join("\n") +
      "\n\n<i>You can fine-tune the topic list later: /export, edit the .txt, send it back.</i>",
    keyboard: {
      inline_keyboard: [
        [
          { text: "RF / radar", callback_data: "s|p|rf" },
          { text: "Machine learning", callback_data: "s|p|ml" },
        ],
        [
          { text: "Biomedical", callback_data: "s|p|biomedical" },
          { text: "Blank", callback_data: "s|p|blank" },
        ],
      ],
    },
  };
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

export function deliveryScreen(step?: number, channelTitle?: string): { text: string; keyboard: InlineKeyboard } {
  const prefix = step ? `<b>Step ${step}/3 · Where to send papers</b>\n` : "<b>Where to send papers</b>\n";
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

export function offsetScreen(step?: number): { text: string; keyboard: InlineKeyboard } {
  const prefix = step ? `<b>Step ${step}/3 · Daily time</b>\n` : "<b>Daily time</b>\n";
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
    text: prefix + "First, your time zone (UTC offset).\n<i>Not listed? Type it, e.g. <code>+3:30</code>, <code>-5</code> or <code>+5:45</code>.</i>",
    keyboard: { inline_keyboard: rows },
  };
}

export function hourScreen(offsetMinutes: number): { text: string; keyboard: InlineKeyboard } {
  const rows: InlineKeyboard["inline_keyboard"] = [];
  for (let start = 0; start < 24; start += 6) {
    const row = [];
    for (let h = start; h < start + 6; h++) {
      row.push({ text: `${String(h).padStart(2, "0")}:00`, callback_data: `s|h|${h}` });
    }
    rows.push(row);
  }
  return {
    text: `Now the hour for the daily digest (your time, ${escapeHtml(formatUtcOffset(offsetMinutes))}):`,
    keyboard: { inline_keyboard: rows },
  };
}

export function describeDelivery(settings: Settings, target: DeliveryTarget | null): string {
  if (!target) return "nowhere yet (claim the bot first)";
  if (target.kind === "channel") return settings.channelTitle ? `channel “${escapeHtml(settings.channelTitle)}”` : "your channel";
  if (target.fallback) return "this chat (waiting for you to add me to a channel)";
  return "this chat";
}

export function describeSchedule(settings: Settings): string {
  const { offset, hour } = scheduleOf(settings);
  return `${String(hour).padStart(2, "0")}:00 ${formatUtcOffset(offset)}`;
}

export function settingsMenu(settings: Settings, target: DeliveryTarget | null, note = ""): { text: string; keyboard: InlineKeyboard } {
  return {
    text:
      (note ? note + "\n\n" : "") +
      "\u2699\uFE0F <b>Settings</b>\n" +
      `<b>Field:</b> ${escapeHtml(fieldLabel(settings.field))}\n` +
      `<b>Papers go to:</b> ${describeDelivery(settings, target)}\n` +
      `<b>Daily digest:</b> ${escapeHtml(describeSchedule(settings))}`,
    keyboard: {
      inline_keyboard: [
        [
          { text: "Field", callback_data: "s|m|field" },
          { text: "Delivery", callback_data: "s|m|delivery" },
          { text: "Time", callback_data: "s|m|time" },
        ],
        [{ text: "\u{1F50D} Run a scan now", callback_data: "s|scan" }],
      ],
    },
  };
}

/** Optional last first-run step: send a Cloudflare token for one-tap updates, or skip. */
export function updatesStepScreen(): { text: string; keyboard: InlineKeyboard } {
  return {
    text:
      "<b>Optional · One-tap updates</b>\n" +
      "Send me a Cloudflare API token once, and every future update is a single tap. No GitHub needed.\n\n" +
      "1. Tap <b>Create token on Cloudflare</b> (log in if asked). Everything is pre-filled.\n" +
      "2. Scroll down, tap <b>Continue to summary</b>, then <b>Create Token</b>.\n" +
      "3. Copy the token and paste it here. I delete your message right away.\n\n" +
      "<i>The token can only edit your Workers. Skip this and I'll just tell you when there's a new version; you can turn it on later in /settings → Updates.</i>",
    keyboard: {
      inline_keyboard: [
        [{ text: "Create token on Cloudflare", url: cloudflareTokenUrl("update") }],
        [{ text: "Skip", callback_data: "s|upd|skip" }],
      ],
    },
  };
}

export function doneScreen(settings: Settings, target: DeliveryTarget | null, blank: boolean): { text: string; keyboard: InlineKeyboard } {
  const summary =
    "\u2705 <b>All set!</b>\n" +
    `<b>Field:</b> ${escapeHtml(fieldLabel(settings.field))}\n` +
    `<b>Papers go to:</b> ${describeDelivery(settings, target)}\n` +
    `<b>Daily digest:</b> ${escapeHtml(describeSchedule(settings))}\n\n` +
    "Change any of this with /settings. /help lists every command.";
  if (blank) {
    return {
      text:
        summary +
        "\n\n<b>No topics yet.</b> Pick a preset in /settings, or /export the blank file, fill it in and send it back as a .txt.",
      keyboard: { inline_keyboard: [[{ text: "Settings", callback_data: "s|m|menu" }]] },
    };
  }
  return {
    text: summary,
    keyboard: {
      inline_keyboard: [
        [{ text: "\u{1F50D} Run first scan", callback_data: "s|scan" }],
        [{ text: "Settings", callback_data: "s|m|menu" }],
      ],
    },
  };
}

export const NO_TOPICS_MESSAGE =
  "\u{1F4ED} <b>No topics yet.</b>\nChoose a field with /settings, or /export the topic file, fill it in and send it back as a .txt.";
