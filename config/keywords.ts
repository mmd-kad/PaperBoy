// RF/Microwave Paper Keywords Configuration
// Expand sensibly - keep all keywords in one place

export const PRIMARY_KEYWORDS: string[] = [
  "radar",
  "FMCW radar",
  "mmWave radar",
  "millimeter-wave radar",
  "microwave",
  "MIMO radar",
  "SAR",
  "synthetic aperture radar",
  "phased array",
  "beamforming",
  "antenna",
  "antenna array",
  "metasurface",
  "RF front-end",
  "LNA",
  "low noise amplifier",
  "mixer",
  "waveguide",
  "THz",
  "terahertz",
];

export const RELATED_KEYWORDS: string[] = [
  "radio frequency",
  "RF circuit",
  "RFIC",
  "mmIC",
  "millimeter-wave",
  "microwave circuit",
  "microwave device",
  "radar signal processing",
  "radar imaging",
  "Doppler radar",
  "pulse radar",
  "CW radar",
  "FMCW",
  "frequency modulated continuous wave",
  "MIMO",
  "multiple input multiple output",
  "phased array antenna",
  "beam steering",
  "beam forming",
  "antenna design",
  "antenna array design",
  "metamaterial",
  "metasurface antenna",
  "RF amplifier",
  "power amplifier",
  "low noise amplifier design",
  "mixer design",
  "waveguide component",
  "THz technology",
  "sub-terahertz",
  "sub-THz",
  "6G",
  "5G mmWave",
  "automotive radar",
  "radar cross section",
  "RCS",
  "radar target detection",
  "radar clutter",
  "SAR imaging",
  "ISAR",
  "inverse synthetic aperture radar",
  "polarimetric radar",
  "polarimetric SAR",
  "interferometric SAR",
  "InSAR",
  "radar remote sensing",
  "microwave remote sensing",
];

export const ALL_KEYWORDS: string[] = PRIMARY_KEYWORDS; // Use only primary for now (avoid query length limits)

export const ARXIV_CATEGORIES: string[] = [
  "eess.SP",
  "cs.IT",
  "physics.app-ph",
  "eess.SY",
  "physics.acc-ph",
  "physics.ins-det",
];

export interface SourceConfig {
  enabled: boolean;
  priority: number;
  rate_limit: string;
  note?: string;
}

export const SOURCES: Record<string, SourceConfig> = {
  arxiv: {
    enabled: true,
    priority: 1,
    rate_limit: "1 request per 3 seconds",
  },
  openalex: {
      // DISABLED: OpenAlex answers HTTP 429 on every attempt from Cloudflare's shared
      // egress IPs (verified with `wrangler tail`; the identical request from a home
      // connection returns 200). Honouring Retry-After cost 2x60s per run and HTTP-
      // triggered runs (/scan) were killed before they could finish or report.
      // Re-enable only after confirming a 200 from inside the Worker.
      enabled: false,
      priority: 2,
      rate_limit: "100k requests/day",
      note: "429 rate-limited from Cloudflare egress IPs — disabled until it responds 200 from the Worker",
    },
  semantic_scholar: {
    enabled: true,
    priority: 3,
    rate_limit: "100 requests/5 min (with API key)",
  },
  crossref: {
    enabled: true,
    priority: 4,
    rate_limit: "50 requests/second (polite pool)",
  },
  ieee_xplore: {
    // DISABLED from the Worker: IEEE Xplore's WAF answers with the web login
    // page (HTTP 403, ~17KB HTML) instead of the REST API when the request
    // comes from Cloudflare's shared egress IPs — verified live via a
    // token-protected probe (GET/POST on /rest/search, key present). Same
    // class of block as OpenAlex's 429s: not fixable at the request level.
    // The code (src/services/ieee.ts) is complete and correct; flip this to
    // true once the request is routed through a residential endpoint
    // (e.g. a Cloudflare Tunnel on a home machine) or IEEE allows CF IPs.
    enabled: false,
    priority: 5,
    rate_limit: "~20 requests/day on a free key; one search per daily run",
    note: "IEEE Xplore Metadata Search API (x-api-key = env.IEEE_API_KEY); 403 from Cloudflare egress IPs — re-enable once reachable",
  },
};

// Both windows must cover the SOURCES' INDEXING LAG, not just their publication dates.
// arXiv filters on submittedDate but its index trails submission by ~3 days: a paper
// submitted 5 Nov only appears in the API around 8 Nov, so a 48h window asks for
// [6 Nov..8 Nov] and matches nothing. Observed outcome: two days of an empty digest
// while both sources were perfectly healthy. Dedupe KV (30d TTL) is what prevents
// re-sends, so a generous window costs nothing but catches late-indexed papers.
// Keep FRESHNESS_HOURS >= QUERY_WINDOW_HOURS.
export const FRESHNESS_HOURS = 168;   // 7 days
export const QUERY_WINDOW_HOURS = 168;
export const TELEGRAM_MAX_LENGTH = 4096;
export const MESSAGE_DELAY_MS = 1000;
export const KV_TTL_DAYS = 30;
export const KV_KEY_PREFIX = "sent:";
export const LAST_RUN_KEY = "last_run";
export const LAST_RUN_STATUS_KEY = "last_run_status";
export const COOLDOWN_PREFIX = "cooldown:";
export const COOLDOWN_SECONDS = 30;
// /scan hits 4 external APIs, so it gets its own, longer cooldown.
export const SCAN_COOLDOWN_SECONDS = 120;
// HTTP-triggered runs (/scan, /fetch) have a much smaller time budget than the cron
// trigger, so cap how many messages they attempt — the send loop is 1s/message and
// was able to push a manual run past the limit. The rest arrives on the next cron.
export const MANUAL_MAX_PAPERS = 10;
// Cron runs may send up to this many (Workers free plan: 50 subrequests/invocation).
export const SCHEDULED_MAX_PAPERS = 38; // leaves room for ≤9 search requests + the update check (50-subrequest free plan)
// Abort a single HTTP attempt after this long so one hung source cannot stall a run.
export const REQUEST_TIMEOUT_MS = 12000;
// Total pipeline time allowed for an HTTP-triggered run, leaving headroom for the
// report message. Cloudflare kills HTTP invocations well before a cron's 15 minutes,
// which is what silently truncated /scan runs before they could report.
export const MANUAL_RUN_BUDGET_MS = 28000;
// Cap on papers scored per run, keeping the gate's CPU cost bounded.
export const MAX_SCORED_PAPERS = 400;
// arXiv in pages instead of one huge response: a 200-entry page is ~470KB and could
// exceed a per-attempt timeout, while the 48h window can hold 240+ entries. Paging
// gets everything without any single response being large.
export const ARXIV_PAGE_SIZE = 100;
export const ARXIV_MAX_PAGES = 5;
// arXiv asks for 1 request / 3 s between calls.
export const ARXIV_POLITE_DELAY_MS = 3000;

// IEEE Xplore Metadata Search API — free keys allow ~20 requests/day, and the
// digest runs once a day, so we spend exactly one search per run.
export const IEEE_ROWS = 100;
// Persistence for the 2-week review (Worker Logs retains only ~3 days on free)
export const REVIEW_KEY = "last_review";
export const RUN_LOG_PREFIX = "runlog:";
export const RUN_LOG_TTL_DAYS = 60;
export const FEEDBACK_MAP_PREFIX = "fbmap:";
export const FEEDBACK_AGG_KEY = "fb_agg";
export const FEEDBACK_RECENT_CAP = 100;
export const BOOKMARKS_KEY = "bookmarks:list";
export const BOOKMARKS_CAP = 200;
export const REVIEW_LIST_CAP = 25;
export const ABSTRACT_MAX_CHARS = 3000;
export const MAX_RETRIES = 2;
export const RETRY_BASE_DELAY_MS = 1000;
export const SOURCE_DELAY_MS = 2000;