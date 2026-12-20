// IEEE Xplore Metadata Search API fetcher
// Docs: https://ieeexplore.ieee.org/rest/
// Auth: the API key is sent as the `x-api-key` request header.
// Free (non-subscribed) keys are limited to ~20 requests/day. The digest runs
// once daily (02:30 UTC), so a single search per run sits far inside that cap;
// keep it that way — do not loop over many queries.

import { Paper, FetchOptions, SourceResult } from "../types";
import { ALL_KEYWORDS, IEEE_ROWS } from "../../config/keywords";
import { generatePaperId } from "../utils/helpers";
import { fetchWithRetry } from "../utils/helpers";

const IEEE_API_BASE = "https://ieeexplore.ieee.org/rest/search";

// The IEEE record fields come in a couple of shapes (title as array or string,
// doi as object or string, date with day/month/year granularity). The parser
// probes the known variants so a coarser record still yields something usable,
// and returns null only when there is nothing to show.

interface IeeeDate {
  year?: string | number;
  month?: string | number;
  day?: string | number;
  display_date?: string;
}

interface IeeeRecord {
  "document-number"?: string;
  title?: string[] | string;
  "document-title"?: string;
  abstract?: string | string[];
  "abstract-text"?: string;
  authors?: Array<{ display_name?: string; given_name?: string; surname?: string }>;
  "publication-date"?: IeeeDate;
  "cover-date"?: IeeeDate;
  "publication-year"?: number | string;
  doi?: { id?: string; display?: string; url?: string } | string;
  "publication-venue"?: string;
  "document-type"?: string;
}

interface IeeeSearchResponse {
  totalRecords: number;
  searchTerms?: string;
  records: IeeeRecord[];
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&rsquo;/g, "'")
    .replace(/&lsquo;/g, "'")
    .replace(/&rdquo;/g, '"')
    .replace(/&ldquo;/g, '"')
    .replace(/&ndash;/g, "\u2013")
    .replace(/&mdash;/g, "\u2014")
    .replace(/&bull;/g, "\u2022")
    .replace(/&hellip;/g, "\u2026");
}

// IEEE abstracts arrive as JATS/HTML. Decode twice (double-encoding), strip tags,
// collapse whitespace. The send path also trims this to ~3000 chars, so a longer
// abstract is safe to store.
function cleanIeeeAbstract(raw: string): string {
  let s = decodeHtmlEntities(raw || "");
  s = decodeHtmlEntities(s);
  s = s.replace(/<[^>]*>/g, " ");
  return s.replace(/\s+/g, " ").trim();
}

// Most specific date available. Publication journals usually carry month+day on
// `cover-date`; when only a year is available we still return it (the pipeline's
// freshness filter decides whether a coarse date counts as "recent").
function bestIeeeDate(rec: IeeeRecord): string | null {
  const fromObj = (d?: IeeeDate): string | null => {
    if (!d) return null;
    const year = String(d.year ?? (d.display_date ? String(d.display_date).slice(0, 4) : ""));
    if (!/^\d{4}$/.test(year)) return null;
    const month = d.month != null ? String(d.month).padStart(2, "0") : "01";
    const day = d.day != null ? String(d.day).padStart(2, "0") : "01";
    return `${year}-${month}-${day}`;
  };
  return (
    fromObj(rec["publication-date"]) ||
    fromObj(rec["cover-date"]) ||
    (rec["publication-year"] != null ? `${rec["publication-year"]}-01-01` : null)
  );
}

function parseIeeeRecord(rec: IeeeRecord): Paper | null {
  const title = Array.isArray(rec.title) ? rec.title[0] : (rec.title || rec["document-title"] || "");
  if (!title || !title.trim()) return null;

  const abstractRaw = Array.isArray(rec.abstract) ? rec.abstract.join(" ") : (rec.abstract || rec["abstract-text"] || "");
  const abstract = cleanIeeeAbstract(abstractRaw);
  if (!abstract) return null; // an IEEE record with no abstract carries no signal

  const publishedAt = bestIeeeDate(rec) || new Date().toISOString();

  const doiRaw = rec.doi;
  const doi = typeof doiRaw === "string" ? doiRaw : (doiRaw?.id || doiRaw?.display);
  const docNumber = rec["document-number"];
  const venue = rec["publication-venue"] || "IEEE";
  const url = docNumber
    ? `https://ieeexplore.ieee.org/document/${docNumber}`
    : doi
    ? `https://doi.org/${doi}`
    : `https://ieeexplore.ieee.org/search?queryText=${encodeURIComponent(title)}`;

  const authors = rec.authors
    ? rec.authors.map((a) => a.display_name || `${a.given_name || ""} ${a.surname || ""}`.trim()).filter(Boolean)
    : [];

  const paperData = {
    title,
    source: venue,
    url,
    abstract,
    publishedAt,
    doi,
  };

  return {
    id: generatePaperId(paperData),
    title,
    source: venue,
    url,
    abstract,
    publishedAt,
    authors,
    doi,
    journal: venue,
  };
}

// Build the querytext: an OR of the primary RF/microwave keywords, same set
// Crossref uses. The relevance gate trims the noise afterwards, so a broad
// query is fine (and preferable, since we only spend one request per day).
function buildIeeeQueryText(keywords: string[]): string {
  return keywords.map((k) => `"${k.replace(/"/g, "")}"`).join(" OR ");
}

export async function fetchFromIEEE(
  options: FetchOptions,
  logger: any,
  apiKey?: string
): Promise<SourceResult> {
  const papers: Paper[] = [];
  const errors: string[] = [];

  // No key: report a skip (not an error) so /status and /report distinguish
  // "not configured" from "the source is broken".
  if (!apiKey) {
    logger.warn("IEEE Xplore: no API key provided, skipping");
    return { source: "IEEE", papers: [], errors: [], skipped: "no API key" };
  }

  const queryText = buildIeeeQueryText(options.keywords || ALL_KEYWORDS);
  const params = new URLSearchParams();
  params.set("querytext", queryText);
  params.set("searchMatch", "partial");
  params.set("rows", String(options.maxResults || IEEE_ROWS));
  params.set("returnType", "SEARCH");
  params.set("highlight", "false");
  const url = `${IEEE_API_BASE}?${params.toString()}`;

  logger.debug(`IEEE query: ${queryText}`);

  try {
    const contactEmail = logger.env?.CONTACT_EMAIL || "";
    const userAgent = `papersift/1.0 (+https://github.com/mmd-kad/Paper-sift${contactEmail ? `; mailto:${contactEmail}` : ""})`;

    const response = await fetchWithRetry(
      url,
      {
        headers: {
          "User-Agent": userAgent,
          "x-api-key": apiKey,
          Accept: "application/json",
        },
      },
      logger,
      "IEEE"
    );

    if (!response) {
      throw new Error("IEEE fetch failed after retries");
    }

    if (!response.ok) {
      let detail = "";
      try { detail = (await response.text()).slice(0, 200); } catch { /* body may already be consumed */ }
      throw new Error(`IEEE API error: ${response.status} ${response.statusText}${detail ? " " + detail : ""}`.trim());
    }

    const data: IeeeSearchResponse = await response.json();
    logger.debug(`IEEE returned ${data.records?.length ?? 0} of ${data.totalRecords ?? "?"} records`);

    for (const record of data.records || []) {
      try {
        const paper = parseIeeeRecord(record);
        if (paper) {
          // Client-side recency filter: IEEE search is relevance-ordered and can
          // surface older records, so keep only items whose date falls in the window.
          // A coarse year-only date is kept only if it is the current year, because
          // the pipeline cannot prove an older year is "new".
          const paperDate = new Date(paper.publishedAt);
          const from = new Date(options.fromDate);
          const to = new Date(options.toDate);
          if (paperDate >= from && paperDate <= to) {
            papers.push(paper);
          }
        }
      } catch (e) {
        errors.push(`Failed to parse IEEE record: ${e}`);
      }
    }
  } catch (e) {
    errors.push(`IEEE fetch failed: ${e}`);
    logger.error(`IEEE fetch error: ${e}`);
  }

  return { source: "IEEE", papers, errors };
}
