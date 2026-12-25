// Crossref API fetcher

import { Paper, FetchOptions, SourceResult } from "../types";
import { ALL_KEYWORDS } from "../../config/keywords";
import { generatePaperId } from "../utils/helpers";
import { fetchWithRetry } from "../utils/helpers";

const CROSSREF_API_BASE = "https://api.crossref.org/works";

interface CrossrefWork {
  DOI: string;
  title: string[];
  abstract: string | null;
  published: { "date-parts": number[][] } | null;
  "published-print": { "date-parts": number[][] } | null;
  "published-online": { "date-parts": number[][] } | null;
  author: Array<{ given: string; family: string }>;
  // When Crossref first received the record ("created") and when it was last
  // (re)deposited. Recency is judged on these, not the publication date.
  created?: { "date-time": string; timestamp?: number } | null;
  deposited?: { "date-time": string; timestamp?: number } | null;
  URL: string | null;
  "container-title": string[];
  type: string;
  publisher?: string;
  event?: { name?: string };
  "short-container-title"?: string[];
}

interface CrossrefResponse {
  message: {
    items: CrossrefWork[];
    "total-results": number;
    "items-per-page": number;
  };
}

function parseDate(dateObj: { "date-parts": number[][] } | null): string {
  if (!dateObj || !dateObj["date-parts"] || dateObj["date-parts"].length === 0 || dateObj["date-parts"][0].length === 0) {
    return new Date().toISOString();
  }
  const [year, month = 1, day = 1] = dateObj["date-parts"][0];
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function buildCrossrefQuery(keywords: string[], fromDate: string, toDate: string): string {
  const query = keywords.join(" OR ");
  return query;
}

function decodeHtmlEntities(str: string): string {
  return str
    // Numeric entities first: &#123; or &#x1F;
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    // Named entities - amp MUST come first to not break lt/gt
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/"/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&rsquo;/g, "'")
    .replace(/&lsquo;/g, "'")
    .replace(/&rdquo;/g, '"')
    .replace(/&ldquo;/g, '"')
    .replace(/&ndash;/g, "–")
    .replace(/&mdash;/g, "—")
    .replace(/&bull;/g, "•")
    .replace(/&hellip;/g, "…")
    .replace(/&copy;/g, "©")
    .replace(/&reg;/g, "®")
    .replace(/&trade;/g, "™");
}

export function parseCrossrefWork(work: CrossrefWork): Paper | null {
  // No abstract is not a reason to drop the paper: IEEE and Springer Nature do
  // not deposit abstracts for much of their catalogue, so requiring one silently
  // removed exactly those publishers. Title/venue scoring still applies, with
  // the empty-abstract penalty in the relevance gate.
  let abstract = decodeHtmlEntities(work.abstract || "");
  // Second pass for double-encoding
  abstract = decodeHtmlEntities(abstract);
  // Now remove XML/HTML tags (now literal < >)
  abstract = abstract.replace(/<[^>]*>/g, " ");
  // Collapse whitespace
  abstract = abstract.replace(/\s+/g, " ").trim();


  if (!work.title || work.title.length === 0) {
    return null;
  }

  const publishedAt = parseDate(work.published || work["published-online"] || work["published-print"]);
  // Displayed date stays the publication date; indexedAt (first deposit at
  // Crossref) is what recency/freshness checks use. A month-only publication
  // date parses as the 1st and used to fall outside the window even when the
  // record had only just been deposited.
  const indexedAt = work.created?.["date-time"] || work.deposited?.["date-time"] || undefined;
  const url = work.URL || `https://doi.org/${work.DOI}`;
  const journalName = work.event?.name || work["container-title"]?.[0] || work["short-container-title"]?.[0] || "Crossref";
  const journalUrl = work.publisher ? `https://www.${work.publisher.toLowerCase().replace(/\s+/g, "").replace(/[^a-z0-9]/g, "")}.com` : undefined;

  const paperData = {
    title: work.title[0] || "",
    source: journalName,
    url,
    abstract,
    publishedAt,
    doi: work.DOI,
  };

  return {
    id: generatePaperId(paperData),
    title: work.title[0] || "",
    source: journalName,
    url,
    abstract,
    publishedAt,
    indexedAt,
    authors: work.author?.map(a => `${a.given} ${a.family}`.trim()) || [],
    doi: work.DOI,
    journal: journalName,
    journalUrl,
  };
}

/** Only the fields parseCrossrefWork reads. */
export const CROSSREF_SELECT = "DOI,title,abstract,author,container-title,short-container-title,event,type,published,published-online,published-print,created,deposited,URL,publisher";

export async function fetchFromCrossref(
  options: FetchOptions,
  logger: any,
  _apiKey?: string
): Promise<SourceResult> {
  const papers: Paper[] = [];
  const errors: string[] = [];

  const query = buildCrossrefQuery(options.keywords || ALL_KEYWORDS, options.fromDate, options.toDate);
  const from = options.fromDate.substring(0, 10);
  const to = options.toDate.substring(0, 10);

  const contactEmail = logger.env?.CONTACT_EMAIL || "";
  const mailtoParam = contactEmail ? `&mailto=${encodeURIComponent(contactEmail)}` : "";
  // select keeps records small (full records were ~4x the bytes). No has-abstract
  // filter: see parseCrossrefWork.
  // Recency is when Crossref first received the record (from-created-date),
  // not the publication date: month-only publication dates read as the 1st of
  // the month and fell outside the window, and late-deposited papers were
  // missed entirely. Sorting by deposit keeps those papers from being buried
  // under the rows limit the same way.
  const url = `${CROSSREF_API_BASE}?query=${encodeURIComponent(query)}&filter=from-created-date:${from},until-created-date:${to}` +
    `&rows=${options.maxResults || 100}&sort=deposited&order=desc&select=${CROSSREF_SELECT}${mailtoParam}`;

  logger.debug(`Crossref query: ${query}`);

  try {
    const userAgent = `paperboy/1.4 (+https://github.com/mmd-kad/PaperBoy${contactEmail ? `; mailto:${contactEmail}` : ""})`;

    const response = await fetchWithRetry(url, {
      headers: {
        "User-Agent": userAgent,
        "Accept": "application/json",
      },
    }, logger, "Crossref");

    if (!response) {
      throw new Error("Crossref fetch failed after retries");
    }

    if (!response.ok) {
      throw new Error(`Crossref API error: ${response.status} ${response.statusText}`);
    }

    const data: CrossrefResponse = await response.json();
    logger.debug(`Crossref returned ${data.message.items.length} results`);

    for (const work of data.message.items) {
      try {
        const paper = parseCrossrefWork(work);
        if (!paper) continue;
        // Belt and braces with the from-created-date filter above: a record
        // first deposited outside the window is not new, whatever its
        // publication date says. No created date in the record: keep it and
        // let the server-side filter be the judge.
        const indexedDay = paper.indexedAt?.substring(0, 10);
        if (indexedDay && (indexedDay < from || indexedDay > to)) continue;
        papers.push(paper);
      } catch (e) {
        errors.push(`Failed to parse Crossref work: ${e}`);
      }
    }

  } catch (e) {
    errors.push(`Crossref fetch failed: ${e}`);
    logger.error(`Crossref fetch error: ${e}`);
  }

  return { source: "Crossref", papers, errors };
}