// OpenAlex API fetcher

import { Paper, FetchOptions, SourceResult } from "../types";
import { ALL_KEYWORDS } from "../../config/keywords";
import { generatePaperId } from "../utils/helpers";
import { fetchWithRetry } from "../utils/helpers";

const OPENALEX_API_BASE = "https://api.openalex.org/works";

interface OpenAlexWork {
  id: string;
  doi: string | null;
  title: string;
  publication_year: number;
  publication_date: string;
  abstract_inverted_index: Record<string, number[]> | null;
  authorships: Array<{ author: { display_name: string } }>;
  primary_location: { source: { display_name: string }; landing_page_url: string | null } | null;
  locations: Array<{ source: { display_name: string }; landing_page_url: string | null }>;
  cited_by_count: number;
}

interface OpenAlexResponse {
  results: OpenAlexWork[];
  meta: { count: number; page: number; per_page: number };
}

function buildOpenAlexFilter(keywords: string[], fromDate: string, toDate: string): string {
  // OpenAlex OR syntax: multiple values for ONE filter key are separated by "|".
  // (Comma separates DIFFERENT filters and means AND, so repeating the key with
  // commas — the previous approach — returned zero results.)
  // The correct field is `title_and_abstract.search`; `title_abstract.search`
  // is not a valid field and the API answers 400 Bad Request.
  // Multi-word phrases must be quoted so they are matched as a phrase.
  const terms = keywords
    .map(k => k.trim())
    .filter(Boolean)
    .map(k => (k.includes(" ") ? `"${k}"` : k))
    .join("|");

  // Date filter
  const from = fromDate.substring(0, 10);
  const to = toDate.substring(0, 10);
  const dateFilter = `from_publication_date:${from},to_publication_date:${to}`;

  // Combine filters
  return `title_and_abstract.search:${terms},${dateFilter}`;
}

function parseOpenAlexWork(work: OpenAlexWork): Paper | null {
  if (!work.abstract_inverted_index) {
    return null; // Skip papers without abstract
  }

  const abstract = reconstructOpenAlexAbstract(work.abstract_inverted_index);
  if (!abstract.trim()) return null;

  const url = work.primary_location?.landing_page_url
    || work.locations.find(l => l.landing_page_url)?.landing_page_url
    || `https://doi.org/${work.doi}`;

  const journalName = work.primary_location?.source?.display_name
    || work.locations[0]?.source?.display_name
    || "OpenAlex";

  // Try to construct journal URL from source name
  const journalUrl = work.primary_location?.source?.display_name
    ? `https://www.${work.primary_location.source.display_name.toLowerCase().replace(/\s+/g, "").replace(/[^a-z0-9]/g, "")}.com`
    : undefined;

  const paperData = {
    title: work.title,
    source: journalName,
    url,
    abstract,
    publishedAt: work.publication_date,
    doi: work.doi || undefined,
  };

  return {
    id: generatePaperId(paperData),
    title: work.title,
    source: journalName,
    url,
    abstract,
    publishedAt: work.publication_date,
    authors: (work.authorships || []).map(a => (a?.author?.display_name || "").trim()).filter(Boolean),
    doi: work.doi || undefined,
    journal: journalName,
    journalUrl,
  };
}

export async function fetchFromOpenAlex(
  options: FetchOptions,
  logger: any,
  _apiKey?: string
): Promise<SourceResult> {
  const papers: Paper[] = [];
  const errors: string[] = [];

  const filter = buildOpenAlexFilter(
    options.keywords || ALL_KEYWORDS,
    options.fromDate,
    options.toDate
  );

  // Add mailto parameter for polite pool
  const contactEmail = logger.env?.CONTACT_EMAIL || "";
  const mailtoParam = contactEmail ? `&mailto=${encodeURIComponent(contactEmail)}` : "";
  const url = `${OPENALEX_API_BASE}?filter=${encodeURIComponent(filter)}&per-page=${options.maxResults || 100}&sort=publication_date:desc${mailtoParam}`;

  logger.debug(`OpenAlex query: ${filter}`);

  try {
    // Build User-Agent with contact email from environment
    const userAgent = `paperboy/1.4 (+https://github.com/mmd-kad/PaperBoy${contactEmail ? `; mailto:${contactEmail}` : ""})`;

    const response = await fetchWithRetry(url, {
      headers: { "User-Agent": userAgent },
    }, logger, "OpenAlex");

    if (!response) {
      throw new Error("OpenAlex fetch failed after retries");
    }

    if (!response.ok) {
      throw new Error(`OpenAlex API error: ${response.status} ${response.statusText}`);
    }

    const data: OpenAlexResponse = await response.json();
    logger.debug(`OpenAlex returned ${data.results.length} results`);

    for (const work of data.results) {
      try {
        const paper = parseOpenAlexWork(work);
        if (paper) {
          papers.push(paper);
        }
      } catch (e) {
        errors.push(`Failed to parse OpenAlex work: ${e}`);
      }
    }

  } catch (e) {
    errors.push(`OpenAlex fetch failed: ${e}`);
    logger.error(`OpenAlex fetch error: ${e}`);
  }

  return { source: "OpenAlex", papers, errors };
}

// Re-export for helpers to use
export function reconstructOpenAlexAbstract(invertedIndex: Record<string, number[]> | null): string {
  if (!invertedIndex) return "";
  const wordPositions: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) {
      wordPositions.push([pos, word]);
    }
  }
  wordPositions.sort((a, b) => a[0] - b[0]);
  return wordPositions.map(([, word]) => word).join(" ");
}
