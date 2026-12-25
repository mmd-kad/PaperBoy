// arXiv API fetcher

import { Paper, FetchOptions, SourceResult } from "../types";
import { ARXIV_CATEGORIES, ALL_KEYWORDS } from "../../config/keywords";
import { generatePaperId, decodeHtmlEntities } from "../utils/helpers";
import { ARXIV_PAGE_SIZE, ARXIV_MAX_PAGES, ARXIV_POLITE_DELAY_MS } from "../../config/keywords";
import { fetchWithRetry, sleep } from "../utils/helpers";

// Must be https: arXiv redirects http:// away for API clients, which yielded a
// body with zero <entry> elements and made arXiv look permanently empty.
const ARXIV_API_BASE = "https://export.arxiv.org/api/query";

export function buildArxivQuery(keywords: string[], categories: string[], fromDate: string, toDate: string): string {
  // Single combined query: (keywords OR categories) AND date range
  // arXiv search uses "all:" for keywords and "cat:" for categories
  const parts: string[] = [];
  if (keywords.length > 0) parts.push(`(${keywords.map(k => `all:"${k}"`).join(" OR ")})`);
  if (categories.length > 0) parts.push(`(${categories.map(c => `cat:${c}`).join(" OR ")})`);

  // Combine with OR: (keywords) OR (categories). Either side may be empty
  // (a keyword-only search for a custom taxonomy).
  const combinedQuery = parts.join(" OR ");

  // Date range: submittedDate:[YYYYMMDD TO YYYYMMDD]
  const from = fromDate.replace(/-/g, "").substring(0, 8);
  const to = toDate.replace(/-/g, "").substring(0, 8);
  const dateQuery = `submittedDate:[${from} TO ${to}]`;

  // Combine all with AND
  return `(${combinedQuery}) AND ${dateQuery}`;
}

function extractXmlContent(xml: string, tag: string): string | null {
  const regex = new RegExp("<" + tag + "[^>]*>(.*?)</" + tag + ">", "is");
  const match = xml.match(regex);
  if (!match) return null;
  // arXiv XML-escapes text (&amp; for &, &lt; for <): without decoding, a
  // title with "&" reached readers as "&amp;". CDATA sections are literal.
  const cdata = match[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (cdata ? cdata[1] : decodeHtmlEntities(match[1])).trim();
}

/** Venue named in an arXiv comment, e.g. "Accepted to ICASSP 2026" -> "ICASSP 2026". */
export function venueFromComment(comment: string | null): string | undefined {
  if (!comment) return undefined;
  const m = comment.match(/(?:accepted(?:\s+for\s+publication)?\s+(?:to|at|in)|to appear in|published in|forthcoming in|in proceedings of)\s+([^.;\n]{3,120})/i);
  if (!m) return undefined;
  const venue = m[1].replace(/\s+/g, " ").replace(/[,\s]+$/, "").trim();
  return venue.length >= 3 ? venue : undefined;
}

export function parseArxivEntry(entryXml: string): Paper | null {
  const title = extractXmlContent(entryXml, "title");
  const summary = extractXmlContent(entryXml, "summary");
  const published = extractXmlContent(entryXml, "published");
  const id = extractXmlContent(entryXml, "id");
  const journalRef = extractXmlContent(entryXml, "arxiv:journal_ref") || extractXmlContent(entryXml, "journal_ref");
  const comment = extractXmlContent(entryXml, "arxiv:comment") || extractXmlContent(entryXml, "comment");
  const primaryCategory = extractXmlContent(entryXml, "arxiv:primary_category");
  // <arxiv:primary_category> is self-closing, so the value lives in the term attribute.
  const categoryMatch = entryXml.match(/<arxiv:primary_category[^>]*term=["']([^"']+)["']/i);
  const category = categoryMatch ? decodeHtmlEntities(categoryMatch[1]) : undefined;

  if (!title || !summary || !published || !id) {
      return null;
    }

  if (!summary.trim()) {
    return null; // Skip papers without abstract
  }

  // Extract arXiv ID from URL like http://arxiv.org/abs/2301.12345v1
  const arxivIdMatch = id.match(/arxiv\.org\/abs\/([^\/]+)/);
  const arxivId = arxivIdMatch ? arxivIdMatch[1] : undefined;

  // Find PDF link - parse link elements
  const linkRegex = /<link[^>]*href=["']([^"']*)["'][^>]*rel=["']([^"']*)["'][^>]*>/gi;
  let linkMatch;
  let pdfUrl = "";
  let alternateUrl = "";

  while ((linkMatch = linkRegex.exec(entryXml)) !== null) {
    const href = linkMatch[1];
    const rel = linkMatch[2];
    const typeMatch = entryXml.substring(linkMatch.index).match(/type=["']([^"']*)["']/);
    const type = typeMatch ? typeMatch[1] : "";

    if (type === "application/pdf" || rel === "alternate") {
      if (type === "application/pdf") {
        pdfUrl = href;
      } else if (!pdfUrl) {
        alternateUrl = href;
      }
    }
  }

  const url = decodeHtmlEntities(pdfUrl || alternateUrl || id);

  // Extract authors (inside author tags)
  const authors: string[] = [];
  const authorRegex = /<author[^>]*>[\s\S]*?<name[^>]*>([^<]*)<\/name>/gi;
  let authorMatch;
  while ((authorMatch = authorRegex.exec(entryXml)) !== null) {
    const name = decodeHtmlEntities(authorMatch[1]).replace(/\s+/g, " ").trim();
    if (name) authors.push(name);
  }

  // Determine journal/conference info. Before formal publication the venue often
  // lives only in the arXiv comment ("Accepted to NeurIPS 2026", "To appear in ...").
  const journalName = journalRef || venueFromComment(comment) || (category ? `arXiv: ${category}` : "arXiv");
  const journalUrl = journalRef ? undefined : `https://arxiv.org/abs/${arxivId}`;

  const paperData = {
    title,
    source: journalName,
    url,
    abstract: summary,
    publishedAt: published,
    arxivId,
  };

  return {
    id: generatePaperId(paperData),
    title: title.replace(/\s+/g, " ").trim(),
    source: journalName,
    url,
    abstract: summary.replace(/\s+/g, " ").trim(),
    publishedAt: published,
    authors,
    arxivId,
        category,
        journal: journalName,
    journalUrl,
  };
}

export async function fetchFromArxiv(
  options: FetchOptions,
  logger: any,
  _apiKey?: string
): Promise<SourceResult> {
  const papers: Paper[] = [];
  const errors: string[] = [];
  let exhausted = false;

  const query = buildArxivQuery(
    options.keywords || ALL_KEYWORDS,
    options.categories || ARXIV_CATEGORIES,
    options.fromDate,
    options.toDate
  );

  try {
    // Build User-Agent with contact email from environment
    const contactEmail = logger.env?.CONTACT_EMAIL || "";
    const userAgent = `paperboy/1.4 (+https://github.com/mmd-kad/PaperBoy${contactEmail ? `; mailto:${contactEmail}` : ""})`;

    const seen = new Set<string>();
    const maxPages = options.maxPages ?? logger.arxivPages ?? ARXIV_MAX_PAGES;
    let totalEntries = 0;
    const startPage = options.startPage ?? 0;
    const endPage = startPage + maxPages;

    for (let page = startPage; page < endPage; page++) {
      if (logger.deadlineAt && Date.now() > logger.deadlineAt) {
        logger.warn(`arXiv stopped before page ${page + 1} — fetch budget reached`);
        break;
      }
      const start = page * ARXIV_PAGE_SIZE;
      const url = `${ARXIV_API_BASE}?search_query=${encodeURIComponent(query)}&start=${start}` +
        `&max_results=${ARXIV_PAGE_SIZE}&sortBy=submittedDate&sortOrder=descending`;

      const response = await fetchWithRetry(url, {
        headers: { "User-Agent": userAgent },
      }, logger, `arXiv page ${page + 1}`);

      if (!response) {
        const why = logger.lastFetchError ? ` (${logger.lastFetchError})` : "";
        errors.push(`arXiv page ${page + 1} failed after retries${why}`);
        return { source: "arXiv", papers, errors, retryable: true };
      }
      if (!response.ok) {
        errors.push(`arXiv API error on page ${page + 1}: ${response.status} ${response.statusText}`);
        break;
      }

      const text = await response.text();
      const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
      let entryMatch;
      let pageEntries = 0;

      while ((entryMatch = entryRegex.exec(text)) !== null) {
        pageEntries++;
        totalEntries++;
        try {
          const paper = parseArxivEntry(entryMatch[1]);
          if (paper && !seen.has(paper.id)) {
            seen.add(paper.id);
            papers.push(paper);
          }
        } catch (e) {
          errors.push(`Failed to parse arXiv entry: ${e}`);
        }
      }

      logger.debug(`arXiv page ${page + 1}: ${pageEntries} entries, ${papers.length} papers so far`);

      // A short page means the result set is exhausted.
      if (pageEntries < ARXIV_PAGE_SIZE) {
        exhausted = true;
        break;
      }

      // Stop early if the run's fetch slice is spent, so later sources (and the
      // report) still get their time.
      if (logger.deadlineAt && Date.now() > logger.deadlineAt) {
        logger.warn(`arXiv stopped at page ${page + 1} — fetch budget reached`);
        break;
      }

      // Respect arXiv's 1 request / 3 s guidance between pages.
      if (page < endPage - 1) await sleep(ARXIV_POLITE_DELAY_MS);
    }

    logger.info(`arXiv: ${papers.length} papers from ${totalEntries} entries`);

  } catch (e) {
    errors.push(`arXiv fetch failed: ${e}`);
    logger.error(`arXiv fetch error: ${e}`);
  }

  return { source: "arXiv", papers, errors, exhausted };
}
