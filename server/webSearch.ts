import type { CitationSource } from '../src/types/tdbg.ts';

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  source: string;
  publishedAt?: string;
}

export interface LiveSearchResponse {
  contextText: string;
  sources: CitationSource[];
  results: WebSearchResult[];
}

const SEARCH_TIMEOUT_MS = 1600;
const SEARCH_CACHE_TTL_MS = 90_000;
const searchCache = new Map<string, { expiresAt: number; value: LiveSearchResponse }>();

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    })
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeHttpsUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    return null;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, timeoutMs = SEARCH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TDBG-AI-Search/2.0)',
        Accept: 'application/json, application/rss+xml, application/xml, text/xml;q=0.9',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function normalizeQuery(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

async function searchGoogleNewsRss(query: string, lang: string): Promise<WebSearchResult[]> {
  const locale =
    lang === 'en'
      ? { hl: 'en-US', gl: 'US', ceid: 'US:en' }
      : lang === 'es'
      ? { hl: 'es', gl: 'ES', ceid: 'ES:es' }
      : { hl: 'fr', gl: 'FR', ceid: 'FR:fr' };

  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${locale.hl}&gl=${locale.gl}&ceid=${locale.ceid}`;
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) return [];
  const xml = await resp.text();
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  const out: WebSearchResult[] = [];

  for (const item of items.slice(0, 6)) {
    const titleMatch = item.match(/<title>([\s\S]*?)<\/title>/);
    const linkMatch = item.match(/<link>([\s\S]*?)<\/link>/);
    const pubMatch = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
    const sourceMatch = item.match(/<source[^>]*>([\s\S]*?)<\/source>/);
    const descMatch = item.match(/<description>([\s\S]*?)<\/description>/);

    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
    const link = linkMatch ? safeHttpsUrl(decodeXmlEntities(linkMatch[1])) : null;
    if (!title || !link) continue;

    const sourceName = sourceMatch ? decodeXmlEntities(sourceMatch[1]) : 'Google Actualités';
    const rawDesc = descMatch ? decodeXmlEntities(descMatch[1]) : '';
    const publishedAt = pubMatch ? decodeXmlEntities(pubMatch[1]) : undefined;

    out.push({
      title,
      url: link,
      snippet: rawDesc && rawDesc !== title ? rawDesc.slice(0, 260) : title,
      source: sourceName,
      publishedAt,
    });
  }
  return out;
}

async function searchWikipedia(query: string, lang: string): Promise<WebSearchResult[]> {
  const host =
    lang === 'en'
      ? 'en.wikipedia.org'
      : lang === 'es'
      ? 'es.wikipedia.org'
      : 'fr.wikipedia.org';

  const url = `https://${host}/w/api.php?action=query&list=search&format=json&utf8=1&srlimit=4&srprop=snippet|timestamp&srsearch=${encodeURIComponent(query)}`;
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) return [];
  const data = (await resp.json()) as {
    query?: {
      search?: Array<{ title: string; snippet?: string; timestamp?: string }>;
    };
  };
  const hits = data.query?.search || [];
  if (hits.length === 0) return [];

  // Grab concise intro extract for the top match to boost factual precision
  let topExtract = '';
  try {
    const extUrl = `https://${host}/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&exsentences=4&format=json&titles=${encodeURIComponent(hits[0].title)}`;
    const extResp = await fetchWithTimeout(extUrl, 900);
    if (extResp.ok) {
      const extData = (await extResp.json()) as {
        query?: { pages?: Record<string, { extract?: string }> };
      };
      const firstPage = Object.values(extData.query?.pages || {})[0];
      topExtract = (firstPage?.extract || '').replace(/\s+/g, ' ').trim().slice(0, 520);
    }
  } catch {
    // Non-fatal; snippets are already available
  }

  return hits.map((hit, idx) => ({
    title: hit.title,
    url: `https://${host}/wiki/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`,
    snippet:
      idx === 0 && topExtract
        ? topExtract
        : decodeXmlEntities(hit.snippet || '').slice(0, 260),
    source: 'Wikipédia',
    publishedAt: hit.timestamp ? hit.timestamp.slice(0, 10) : undefined,
  }));
}

export async function performLiveWebSearch(
  rawQuery: string,
  lang = 'fr'
): Promise<LiveSearchResponse> {
  const query = normalizeQuery(rawQuery);
  if (!query) {
    return { contextText: '', sources: [], results: [] };
  }

  const normalizedLang = lang.startsWith('en') ? 'en' : lang.startsWith('es') ? 'es' : 'fr';
  const cacheKey = `${normalizedLang}:${query.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const [newsRes, wikiRes] = await Promise.allSettled([
    searchGoogleNewsRss(query, normalizedLang),
    searchWikipedia(query, normalizedLang),
  ]);

  const newsItems = newsRes.status === 'fulfilled' ? newsRes.value : [];
  const wikiItems = wikiRes.status === 'fulfilled' ? wikiRes.value : [];

  // Interleave top Wikipedia facts + recent news articles and deduplicate URLs
  const seen = new Set<string>();
  const combined: WebSearchResult[] = [];
  for (const item of [...newsItems.slice(0, 5), ...wikiItems.slice(0, 3)]) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    combined.push(item);
  }

  const sources: CitationSource[] = combined.slice(0, 6).map((r) => ({
    url: r.url,
    title: r.source ? `${r.source} · ${r.title}`.slice(0, 90) : r.title.slice(0, 90),
  }));

  const todayStr = new Date().toISOString().slice(0, 10);
  const contextText =
    combined.length > 0
      ? [
          `[RÉSULTATS DE RECHERCHE WEB EN DIRECT — date du jour : ${todayStr}]`,
          ...combined.map(
            (r, i) =>
              `${i + 1}. [${r.source}] ${r.title}${r.publishedAt ? ` (${r.publishedAt})` : ''}\n   ${r.snippet}\n   URL: ${r.url}`
          ),
          '',
          'Consigne : Appuie-toi strictement sur ces résultats actualisés pour répondre avec précision et rapidité en citant les sources pertinentes et leurs dates. Si une information récente manque dans les résultats, précise-le honnêtement sans inventer.',
        ].join('\n')
      : '';

  const response: LiveSearchResponse = { contextText, sources, results: combined };
  if (combined.length > 0) {
    if (searchCache.size >= 80) {
      const oldestKey = searchCache.keys().next().value;
      if (oldestKey) searchCache.delete(oldestKey);
    }
    searchCache.set(cacheKey, { expiresAt: Date.now() + SEARCH_CACHE_TTL_MS, value: response });
  }
  return response;
}
