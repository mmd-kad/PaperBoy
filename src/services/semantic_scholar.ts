// Semantic Scholar API fetcher

import { Paper, FetchOptions, SourceResult } from "../types";
import { ALL_KEYWORDS } from "../../config/keywords";
import { generatePaperId } from "../utils/helpers";
import { fetchWithRetry } from "../utils/helpers";

const SEMANTIC_SCHOLAR_API_BASE = "https://api.semanticscholar.org/graph/v1";

interface SemanticScholarPaper {
  paperId: string;
  title: string;
  abstract: string | null;
  year: number | null;
  publicationDate: string | null;
  authors: Array<{ name?: string }>;
  url: string;
  venue: string | null;
  externalIds: { DOI?: string; ArXiv?: string } | null;
}

interface SemanticScholarResponse {
  data: SemanticScholarPaper[];
  total: number;
  next?: string;
}

function buildSemanticScholarQuery(keywords: string[], fromDate: string, toDate: string): string {
  // Semantic Scholar uses a different query syntax
  // We'll search for each keyword and combine results
  return keywords.map(k => `"${k}"`).join(" OR ");
}

function parseSemanticScholarPaper(paper: SemanticScholarPaper): Paper | null {
  if (!paper.abstract || !paper.abstract.trim()) {
    return null; // Skip papers without abstract
  }

  const publishedAt = paper.publicationDate || (paper.year ? `${paper.year}-01-01` : new Date().toISOString());
  const url = paper.url || `https://www.semanticscholar.org/paper/${paper.paperId}`;

  const journalName = paper.venue || "Semantic Scholar";
  const journalUrl = paper.venue
    ? `https://www.${paper.venue.toLowerCase().replace(/\s+/g, "").replace(/[^a-z0-9]/g, "")}.com`
    : undefined;

  const paperData = {
    title: paper.title,
    source: journalName,
    url,
    abstract: paper.abstract,
    publishedAt,
    doi: paper.externalIds?.DOI,
    arxivId: paper.externalIds?.ArXiv,
  };

  return {
    id: generatePaperId(paperData),
    title: paper.title,
    source: journalName,
    url,
    abstract: paper.abstract,
    publishedAt,
    authors: (paper.authors || []).map(a => (a?.name || "").trim()).filter(Boolean),
    doi: paper.externalIds?.DOI,
    arxivId: paper.externalIds?.ArXiv,
    journal: journalName,
    journalUrl,
  };
}

export async function fetchFromSemanticScholar(
  options: FetchOptions,
  logger: any,
  apiKey?: string
): Promise<SourceResult> {
  const papers: Paper[] = [];
  const errors: string[] = [];

  // Skip if no API key provided
  if (!apiKey) {
    logger.warn("Semantic Scholar: no API key provided, skipping");
    return { source: "Semantic Scholar", papers: [], errors: [], skipped: "no API key" };
  }

  const query = buildSemanticScholarQuery(options.keywords || ALL_KEYWORDS, options.fromDate, options.toDate);
  const fields = "paperId,title,abstract,year,publicationDate,authors,url,venue,externalIds";

  const url = `${SEMANTIC_SCHOLAR_API_BASE}/paper/search?query=${encodeURIComponent(query)}&limit=${options.maxResults || 100}&fields=${fields}`;

  logger.debug(`Semantic Scholar query: ${query}`);

  // Build User-Agent with contact email from environment
  const contactEmail = logger.env?.CONTACT_EMAIL || "";
  const userAgent = `paperboy/1.4 (+https://github.com/mmd-kad/PaperBoy${contactEmail ? `; mailto:${contactEmail}` : ""})`;

  const headers: Record<string, string> = {
    "User-Agent": userAgent,
    "x-api-key": apiKey,
  };

  try {
    const response = await fetchWithRetry(url, { headers }, logger, "Semantic Scholar");

    if (!response) {
      throw new Error("Semantic Scholar fetch failed after retries");
    }

    if (!response.ok) {
      throw new Error(`Semantic Scholar API error: ${response.status} ${response.statusText}`);
    }

    const data: SemanticScholarResponse = await response.json();
    logger.debug(`Semantic Scholar returned ${data.data.length} results`);

    for (const paper of data.data) {
      try {
        const parsed = parseSemanticScholarPaper(paper);
        if (parsed) {
          // Additional date filtering since API might return older papers
          const paperDate = new Date(parsed.publishedAt);
          const fromDate = new Date(options.fromDate);
          const toDate = new Date(options.toDate);
          if (paperDate >= fromDate && paperDate <= toDate) {
            papers.push(parsed);
          }
        }
      } catch (e) {
        errors.push(`Failed to parse Semantic Scholar paper: ${e}`);
      }
    }

  } catch (e) {
    errors.push(`Semantic Scholar fetch failed: ${e}`);
    logger.error(`Semantic Scholar fetch error: ${e}`);
  }

  return { source: "Semantic Scholar", papers, errors };
}
