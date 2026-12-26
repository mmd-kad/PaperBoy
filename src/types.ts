// Type definitions for the RF Paper Digest bot

export interface Paper {
  id: string;           // Unique identifier (DOI, arXiv ID, or normalized title hash)
  title: string;
  source: string;       // Source name (arXiv, OpenAlex, Semantic Scholar, Crossref)
  url: string;          // Link to paper
  abstract: string;
  publishedAt: string;  // ISO 8601 date string (the date shown to the owner)
  // When the source first indexed the paper (Crossref "created"), if known.
  // Freshness is judged on this, not publishedAt: a Crossref record deposited
  // today can carry a month-only publication date that reads as the 1st.
  indexedAt?: string;
  authors?: string[];
  doi?: string;
  arxivId?: string;
  journal?: string;     // Journal/conference name
    journalUrl?: string;  // Link to journal/conference website
    category?: string;    // arXiv primary category (e.g. "eess.SP") for the relevance gate
    keywords?: string[];  // source-provided subject terms; not scored today

    // Set by the relevance gate (src/services/relevance.ts)
    score?: number;
    decision?: "strong_accept" | "accept" | "review" | "reject";
    matchedGroups?: string[];
    reason?: string;
  }

export interface NormalizedPaper extends Paper {
  normalizedTitle: string;  // Lowercase, stripped for deduplication
}

export interface SourceResult {
  source: string;
  papers: Paper[];
  errors: string[];
  skipped?: string;  // Reason source was skipped (e.g., "no API key", "disabled in config")
  /** arXiv: the last page read was short, so later pages of this query are empty. */
  exhausted?: boolean;
  /** The request failed for a passing reason (timeout, 429, 5xx): worth trying again in a few minutes. */
  retryable?: boolean;
}

export interface FetchOptions {
  keywords: string[];
  categories?: string[];
  fromDate: string;  // ISO 8601
  toDate: string;    // ISO 8601
  maxResults?: number;
  /** arXiv only: pages to read for this request (default ARXIV_MAX_PAGES). */
  maxPages?: number;
  /** arXiv only: first page to read (0-based). Scan jobs read one page per step. */
  startPage?: number;
}

export interface TelegramMessage {
  chat_id: string | number;
  text: string;
  parse_mode?: "HTML" | "Markdown" | "MarkdownV2";
  disable_web_page_preview?: boolean;
  link_preview_options?: { is_disabled: boolean };
}

export interface TelegramResponse {
  ok: boolean;
  result?: any;
  error_code?: number;
  description?: string;
  parameters?: {
    retry_after?: number;
  };
}

export interface Env {
  PAPER_KV: KVNamespace;
  /** Optional Workers AI binding for the AI rescue layer; absent = layer off. */
  AI?: { run(model: string, input: { text: string[] }): Promise<any> };
  TELEGRAM_BOT_TOKEN: string;
  /** Comma-separated numeric Telegram user IDs allowed to operate the bot. */
  AUTHORIZED_USER_IDS?: string;
  /** Optional: the owner's numeric Telegram user ID. Locks the bot to it; no claim step. */
  OWNER_ID?: string;
  TELEGRAM_CHANNEL_ID?: string; // optional legacy fixed channel; normally set from /settings
  LOG_LEVEL?: string;
  RUN_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  SEMANTIC_SCHOLAR_API_KEY?: string;
  IEEE_API_KEY?: string;
  CONTACT_EMAIL?: string;
  /** Where updates come from (default mmd-kad/PaperBoy, branch main). */
  UPSTREAM_REPO?: string;
  UPSTREAM_BRANCH?: string;
  /** Optional alternative to pasting a token in Telegram: the owner's repo + a token for it. */
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
  /** Optional alternative to pasting a Cloudflare API token in Telegram (Settings → Updates). */
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  CF_SCRIPT_NAME?: string;
}

export interface ScheduledEvent {
  cron: string;
  scheduledTime: number;
}

export interface KVNamespace {
  get(key: string, type?: "text" | "json" | "arrayBuffer" | "stream"): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number; expiration?: number; metadata?: any }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<{ keys: Array<{ name: string; expiration?: number; metadata?: any }>; list_complete: boolean; cursor?: string }>;
}

// Run status stored in KV
export interface SourceRunStatus {
  source: string;
  papersFound: number;
  papersNew: number;
  errors: string[];
  skipped?: string;
  timestamp: string;
}

export interface LastRunData {
  runTime: string;
  totalPapersFound: number;
  totalPapersAccepted: number;   // passed the relevance gate
  totalPapersNew: number;
  totalSent: number;
  totalFailed: number;
  decisions: Record<string, number>;   // strong_accept/accept/review/reject tally
  sources: SourceRunStatus[];
  papers: Paper[];  // All papers from last run (for /recent)
}

export interface UserCooldown {
  userId: number;
  lastUsed: number;
}
