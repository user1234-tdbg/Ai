import type { CitationSource, SupportingImage } from '../src/types/tdbg.ts';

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

// Tuned for ultra-fast streaming: cache hits are <1ms, live lookups stay crisp and bounded.
const SEARCH_TIMEOUT_MS = 600;
const WIKI_EXTRACT_TIMEOUT_MS = 280;
const IMAGE_SEARCH_TIMEOUT_MS = 1650;
const SEARCH_CACHE_TTL_MS = 240_000;
const IMAGE_CACHE_TTL_MS = 900_000;

const searchCache = new Map<string, { expiresAt: number; value: LiveSearchResponse }>();
const imageCache = new Map<string, { expiresAt: number; value: SupportingImage[] }>();

const ALLOWED_WIKIMEDIA_HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);

const FRENCH_STOPWORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'd', 'au', 'aux', 'en', 'et', 'ou',
  'que', 'qui', 'quoi', 'dont', 'est', 'sont', 'etre', 'avoir', 'a', 'pour', 'par', 'sur',
  'dans', 'avec', 'sans', 'plus', 'moins', 'tres', 'bien', 'fait', 'faire', 'dit', 'dire',
  'moi', 'toi', 'lui', 'nous', 'vous', 'leur', 'leurs', 'mon', 'ton', 'son', 'mes', 'tes',
  'ses', 'ce', 'cet', 'cette', 'ces', 'ne', 'pas', 'peux', 'peut', 'veux', 'veut', 'sais',
  'parle', 'explique', 'montre', 'donne', 'resume', 'presente', 'comment', 'pourquoi',
  'quand', 'combien', 'quel', 'quelle', 'quels', 'quelles', 'fonctionne', 'marche',
  'histoire', 'origine', 'definition', 'caracteristiques', 'tout', 'tous', 'toute', 'toutes',
  'actualite', 'actualites', 'actu', 'info', 'infos', 'nouvelle', 'nouvelles', 'dernier',
  'derniere', 'derniers', 'dernieres', 'recent', 'recente', 'recents', 'recentes', 'aujourdhui',
  'aujourd', 'hui', 'maintenant', 'actuel', 'actuelle', 'detail', 'details', 'image', 'images',
  'photo', 'photos', 'site', 'web', 'lien', 'url', 'officiel', 'officielle', 'plateforme',
  'the', 'what', 'who', 'where', 'when', 'how', 'why', 'is', 'are', 'was', 'does', 'do',
  'latest', 'news', 'tell', 'me', 'about', 'please', 'explain', 'show', 'give', 'stp', 'svp',
  'capitale', 'president', 'pays', 'ville',
]);

// Hard-reject tragic, violent, administrative, or chart images unless explicitly requested by user.
const NEGATIVE_IMAGE_PATTERNS = [
  'attentat', 'attaque', 'attack', 'bombing', 'massacre', 'tuerie', 'meurtre', 'murder',
  'assassinat', 'death of', 'mort de', 'deces', 'accident', 'crash', 'incendie', 'fire',
  'catastrophe', 'guerre', 'war', 'scandale', 'scandal', 'proces', 'trial', 'arrestation',
  'prison', 'coup d etat', 'terroris', 'shooting', 'fusillade', 'victime', 'emeute', 'riot',
  'departement', 'arrondissement', 'canton', 'election', 'referendum', 'frequentation',
  'statistique', 'graphique', 'chart', 'schema', 'diagram', 'tableau', 'plaque', 'cimetiere',
  'tombe', 'grave', 'monnaie', 'billet', 'piece de', 'liste de', 'liste des', 'list of',
  'icon', 'icone', 'logo', 'emblem', 'embleme', 'blason', 'coat of arms', 'armoiries',
  'seal', 'sceau', 'signature', 'autograph', 'stamp', 'timbre', 'watermark', 'placeholder',
  'disambig', 'commons logo', 'pictogram', 'arrow', 'button', 'edit clear', 'nuvola',
  'gnome', 'crystal clear', 'sound icon', 'speaker', 'volume', 'chart icon', 'stub',
  'question mark', 'folder', 'check mark', 'red x', 'cancel', 'warning', 'padlock',
  'lock icon', 'magnify', 'search icon', 'audio', 'midi', 'pdf', 'djvu',
  'screenshot', 'capture d ecran', 'poster', 'affiche', 'cover', 'couverture', 'svg',
  'sleeping', 'grafiti', 'graffiti', 'street', 'rue', 'cascade', 'waterfall',
  'spectators', 'allonge', 'mushroom', 'champignon', 'insect', 'spider',
  'participants', 'colloque', 'conference', 'ouverture', 'ceremonie', 'inauguration',
  'ambigramme', 'ambigram', 'densite', 'trafic', 'traffic', 'sicss', 'meeting',
  'reunion', 'commemoration', 'manifestation', 'protest', 'demonstration', 'symposium',
  'workshop', 'seminaire', 'webinar', 'panneau', 'badge', 'diplome', 'certificat',
  'embassy', 'ambassade', 'jeep', 'marquage', 'fmac', 'buste', 'statue', 'chateau',
  'cimetiere', 'funerailles', 'funeral', 'memorial', 'musée', 'musee',
  'impasse', 'avenue', 'boulevard', 'cappuccino', 'cafe', 'lyre', 'amour',
];

const FLAG_MAP_PATTERNS = [
  'flag of', 'drapeau', 'bandera', 'location map', 'blank map', 'locator map',
  'map of', 'carte de', 'carte du', 'orthographic projection', 'outline map',
];

function stripAccentsLower(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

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

function safeWikimediaImageUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:') return null;
    if (!ALLOWED_WIKIMEDIA_HOSTS.has(u.hostname)) return null;
    const lower = u.pathname.toLowerCase();
    if (
      lower.endsWith('.svg') ||
      lower.endsWith('.svg.png') ||
      lower.endsWith('.pdf') ||
      lower.endsWith('.djvu') ||
      lower.endsWith('.tif') ||
      lower.endsWith('.tiff') ||
      lower.endsWith('.webm') ||
      lower.endsWith('.ogv') ||
      lower.endsWith('.ogg')
    ) {
      return null;
    }
    return u.toString();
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
        'User-Agent': 'TDBG-AI-Search/2.2 (https://tdbgai.vercel.app; contact@tdbgai.vercel.app)',
        Accept: 'application/json, application/rss+xml, application/xml, text/xml;q=0.9',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function normalizeQuery(raw: string): string {
  return raw
    .replace(/[?!«»"“”()[\]{}.,;:]+/g, ' ')
    .replace(
      /^(?:peux[- ]tu me dire|peux[- ]tu m[' ]expliquer|peux[- ]tu me donner|dis[- ]moi tout sur|dis[- ]moi|donne[- ]moi le lien (?:de|du|d[' ])|donne[- ]moi le site (?:de|du|d[' ]|officiel de|officiel du)|donne[- ]moi|explique[- ]moi|parle[- ]moi de|parle[- ]moi du|parle[- ]moi des|raconte[- ]moi|presente[- ]moi|decris[- ]moi|montre[- ]moi|c[' ]est quoi|qu[' ]est[- ]ce que|qu[' ]est[- ]ce qu[' ]|comment fonctionne|comment marche|comment acceder a|ou se trouve|qui est|qui sont|quel est le site (?:officiel )?(?:de|du|d[' ])|quel est le lien (?:de|du|d[' ])|quelle est l[' ]histoire de|sais[- ]tu|cite tes sources|avec sources|quels? sont|quelle est|quel est|what is|who is|tell me about|explain|how does|official website of|link to)\s+/gi,
      ''
    )
    .replace(/^(?:le|la|les|l[' ]|un|une|des|du|de la|de l[' ]|de|d[' ])\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

/** Extracts the crisp core entity/topic phrase for laser-accurate images and Wikipedia lookups */
function extractCoreSubject(raw: string): { phrase: string; tokens: string[] } {
  let cleaned = normalizeQuery(raw);
  // Strip trailing question tails like "en 2026", "s'il te plait", "avec des images", etc.
  cleaned = cleaned
    .replace(/\b(?:s[' ]?il te plait|stp|svp|merci|avec des? images?|avec sources?|en detail|simplement|brièvement|brievement|en 20\d{2})\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const words = stripAccentsLower(cleaned)
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !FRENCH_STOPWORDS.has(w));

  const tokens = words.slice(0, 4);
  // Preserve original casing/accents if the normalized phrase is already short (1-4 words)
  const rawWords = cleaned.split(/\s+/).filter(Boolean);
  const phrase = rawWords.length <= 4 && rawWords.length > 0 ? cleaned : tokens.join(' ');
  return { phrase: phrase.trim(), tokens };
}

function toKeywordsQuery(raw: string, maxWords = 5): string {
  const words = stripAccentsLower(raw)
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !FRENCH_STOPWORDS.has(w));
  return words.slice(0, maxWords).join(' ').trim();
}

/** Detects if the user is chatting about a website, domain, portal, online platform, or asking for a link */
export function isWebsiteOrLinkQuery(prompt: string): boolean {
  const p = stripAccentsLower(prompt);
  if (!p) return false;
  if (/https?:\/\/\S+/i.test(prompt)) return true;
  if (/\b[a-z0-9][a-z0-9-]{1,62}\.(?:com|org|net|fr|bf|io|ai|app|gov|edu|co|info|dev|me|tv|uk|de|ca|ch|be|sn|ci|ma)\b/i.test(prompt)) {
    return true;
  }
  return /\b(?:site web|site officiel|site internet|lien|url|adresse du site|portail|plateforme|application web|se connecter|connexion|inscription|s[' ]?inscrire|telecharger|acces a|acceder a|ouvrir le site|va sur|browser|navigateur|website|official site|homepage|login page)\b/.test(
    p
  );
}

/** Extracts any real URLs or domain names directly mentioned in the user's message */
export function extractMentionedSites(prompt: string): CitationSource[] {
  const found: CitationSource[] = [];
  const seen = new Set<string>();

  const fullUrlMatches = prompt.match(/https?:\/\/[^\s<>)"'»]+/gi) || [];
  for (const raw of fullUrlMatches) {
    const cleaned = raw.replace(/[.,;:!?]+$/, '');
    const safe = safeHttpsUrl(cleaned);
    if (!safe || seen.has(safe)) continue;
    seen.add(safe);
    try {
      const u = new URL(safe);
      found.push({ url: safe, title: `Site · ${u.hostname.replace(/^www\./, '')}` });
    } catch {
      // skip invalid
    }
    if (found.length >= 4) return found;
  }

  const domainRegex = /\b([a-z0-9][a-z0-9-]{1,62}\.(?:com|org|net|fr|bf|io|ai|app|gov|edu|co|info|dev|me|tv|uk|de|ca|ch|be|sn|ci|ma))\b/gi;
  let m: RegExpExecArray | null;
  while ((m = domainRegex.exec(prompt)) !== null) {
    const domain = m[1].toLowerCase();
    const url = `https://${domain}`;
    if (seen.has(url) || [...seen].some((u) => u.includes(`//${domain}`) || u.includes(`//www.${domain}`))) {
      continue;
    }
    seen.add(url);
    found.push({ url, title: `Site · ${domain}` });
    if (found.length >= 4) break;
  }

  return found;
}

/** Detects whether supporting visual photographs should accompany the reply (strictly on visual topics) */
export function shouldFetchSupportingImages(prompt: string): boolean {
  const raw = (prompt || '').trim();
  if (!raw || raw.length < 4) return false;
  const p = stripAccentsLower(raw);

  // Skip website/URL/login/download queries — user wants clickable site links, not random photos!
  if (isWebsiteOrLinkQuery(raw) && !/\b(?:photo|image|montre|ressemble|voir)\b/.test(p)) {
    return false;
  }

  // Skip greetings, short acknowledgments, and conversational fillers
  if (
    /^(?:bonjour|bonsoir|salut|coucou|hello|hi|hey|yo|merci|thanks|thank you|ok|okay|d[' ]?accord|super|genial|parfait|cool|oui|non|ca va|comment vas[- ]?tu|au revoir|bye|a bientot|bonne nuit|bonne journee)[\s!?.]*$/.test(
      p
    )
  ) {
    return false;
  }

  // Skip pure math / algebra / arithmetic / calculus requests
  if (
    /\b(?:resous|resoudre|equation|inequation|derivee|integrale|primitive|limite de|tableau de variation|tableau de signe|factorise|developpe|calcule|calculer|simplifie|pgcd|ppcm|systeme d[' ]?equation|matrice|polynome|suite arithmetique|suite geometrique|logarithme|trigonometrie|baccalaureat|exercice de math|devoir de math)\b/.test(
      p
    ) ||
    /^\s*[0-9\s+\-*/^=().,xXyY]+\s*[=?]?\s*$/.test(p)
  ) {
    return false;
  }

  // Skip pure coding / debugging / dev requests
  if (
    /```/.test(raw) ||
    /\b(?:code\b|script\b|fonction\s+(?:js|ts|python|php|java)|programme\b|html\b|css\b|javascript|typescript|react\b|nextjs|node\.?js|python\b|sql\b|regex\b|api\s+rest|bug\b|erreur\s+de\s+compilation|debug|refactor|algorithme\b|json\b|tailwind|git\b)\b/.test(
      p
    )
  ) {
    return false;
  }

  // Skip pure rewriting, translation, email drafting, poetry, fiction, or image generation
  if (
    /\b(?:traduis|traduire|translation|translate|reformule|corrige (?:l[' ]?orthographe|ce texte|ma phrase|la grammaire)|resume ce texte|ecris (?:un|une) (?:mail|email|lettre|cv|poeme|histoire|roman|discours|slogan|message|rapport|contrat|article)|redige (?:un|une) (?:mail|email|lettre|cv|contrat|memoire|dissertation)|genere (?:une|un) (?:image|photo|logo|affiche|illustration)|dessine|peins|cree (?:une|un) (?:image|photo|logo|illustration|affiche))\b/.test(
      p
    )
  ) {
    return false;
  }

  // Skip very short follow-up commands without a concrete subject
  if (
    p.split(/\s+/).length <= 2 &&
    /^(?:continue|suite|encore|plus|detaille|resume|pourquoi|comment|oui|non|exact|merci|ok|super|d[' ]?accord)$/.test(
      p
    )
  ) {
    return false;
  }

  const { tokens } = extractCoreSubject(raw);
  if (tokens.length === 0 || tokens.join('').length < 3) return false;

  return true;
}

function isBadImageText(text: string, userQueryNorm: string, allowFlagsAndMaps: boolean): boolean {
  const t = ` ${stripAccentsLower(text).replace(/[_\-.,()/]+/g, ' ')} `;
  for (const bad of NEGATIVE_IMAGE_PATTERNS) {
    // Allow negative words ONLY if the user explicitly typed them!
    if (userQueryNorm.includes(bad)) continue;
    const escaped = bad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`).test(t)) return true;
  }
  if (!allowFlagsAndMaps) {
    for (const pat of FLAG_MAP_PATTERNS) {
      if (t.includes(` ${pat} `)) return true;
    }
  }
  return false;
}

function cleanImageTitle(rawTitle: string): string {
  return rawTitle
    .replace(/^File:/i, '')
    .replace(/^Fichier:/i, '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\(\s*(?:cropped|edited|retouched|\d{5,}|[A-Z0-9-]{4,})\s*\)/gi, '')
    .replace(/\b(?:IMG|DSC|DSCF|PXL|DSC_?N?)\s*\d+\b/gi, '')
    .replace(/\bby\s+[A-Za-z0-9 ._-]{2,20}$/i, '')
    .replace(/\s+\d{1,2}$/, '')
    .replace(/\s*[-–]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 56);
}

/**
 * Computes strict relevance between a candidate image/page and the user's EXACT subject.
 * Returns -1 to reject off-topic candidates (e.g. "Blaise Compaoré" when asking about "Thomas Sankara").
 */
function scoreRelevance(
  subjectPhraseNorm: string,
  tokens: string[],
  candidateText: string,
  isExactWikiTitle: boolean
): number {
  const candNorm = stripAccentsLower(candidateText).replace(/[_\-.,()/]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!candNorm) return -1;

  if (isExactWikiTitle) return 100;

  let matched = 0;
  for (const tok of tokens) {
    if (tok.length >= 3 && candNorm.includes(tok)) {
      matched++;
    } else if (tok.length === 2 && new RegExp(`\\b${tok}\\b`).test(candNorm)) {
      matched++;
    }
  }

  // Require strict subject match:
  // - 1–2 word subject (e.g. "ouagadougou", "thomas sankara", "tour eiffel"): ALL tokens MUST match!
  // - 3+ word subject: at least 75% of tokens MUST match.
  const required = tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.75);
  if (matched < required) return -1;

  let score = matched * 20;
  if (subjectPhraseNorm.length >= 3 && candNorm.includes(subjectPhraseNorm)) {
    score += 35;
  }
  if (candNorm === subjectPhraseNorm) {
    score += 50;
  }
  // Prefer cleaner/shorter exact titles over noisy long sub-article names
  if (candNorm.length > 55) score -= 8;
  return score;
}

async function fetchExactWikipediaPageImage(
  phrase: string,
  host: string,
  userQueryNorm: string,
  allowFlagsAndMaps: boolean
): Promise<SupportingImage | null> {
  if (!phrase) return null;
  const url =
    `https://${host}/w/api.php?action=query&format=json&utf8=1&redirects=1&titles=${encodeURIComponent(phrase)}` +
    `&prop=pageimages|description|info&inprop=url&piprop=thumbnail|name&pithumbsize=720&pilicense=free`;

  const resp = await fetchWithTimeout(url, IMAGE_SEARCH_TIMEOUT_MS);
  if (!resp.ok) return null;
  const data = (await resp.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          missing?: boolean;
          title?: string;
          description?: string;
          fullurl?: string;
          thumbnail?: { source?: string; width?: number; height?: number };
          pageimage?: string;
        }
      >;
    };
  };

  const page = Object.values(data.query?.pages || {})[0];
  if (!page || page.missing || !page.thumbnail?.source) return null;
  const safeUrl = safeWikimediaImageUrl(page.thumbnail.source);
  if (!safeUrl) return null;
  const w = page.thumbnail.width ?? 0;
  const h = page.thumbnail.height ?? 0;
  if (w > 0 && h > 0 && (w < 220 || h < 150 || w / h > 3.2 || w / h < 0.35)) return null;

  const checkText = `${page.pageimage || ''} ${decodeURIComponent(safeUrl.split('/').pop() || '')}`;
  if (isBadImageText(checkText, userQueryNorm, allowFlagsAndMaps)) return null;

  const desc = typeof page.description === 'string' ? page.description.trim() : '';
  return {
    url: safeUrl,
    title: (page.title || phrase).slice(0, 82),
    sourceUrl:
      typeof page.fullurl === 'string' && /^https:\/\//i.test(page.fullurl)
        ? page.fullurl
        : `https://${host}/wiki/${encodeURIComponent((page.title || phrase).replace(/ /g, '_'))}`,
    credit: desc ? desc.slice(0, 64) : 'Wikipédia',
  };
}

async function fetchWikipediaImages(
  subjectPhraseNorm: string,
  tokens: string[],
  searchQuery: string,
  host: string,
  userQueryNorm: string,
  allowFlagsAndMaps: boolean,
  maxItems = 4
): Promise<Array<{ img: SupportingImage; score: number }>> {
  const url =
    `https://${host}/w/api.php?action=query&format=json&utf8=1&generator=search&gsrsearch=${encodeURIComponent(searchQuery)}` +
    `&gsrlimit=8&prop=pageimages|info&inprop=url&piprop=thumbnail|name&pithumbsize=720&pilicense=free`;

  const resp = await fetchWithTimeout(url, IMAGE_SEARCH_TIMEOUT_MS);
  if (!resp.ok) return [];

  const data = (await resp.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          index?: number;
          title?: string;
          fullurl?: string;
          thumbnail?: { source?: string; width?: number; height?: number };
          pageimage?: string;
        }
      >;
    };
  };

  const pages = Object.values(data.query?.pages || {}).sort(
    (a, b) => (a.index ?? 99) - (b.index ?? 99)
  );
  const out: Array<{ img: SupportingImage; score: number }> = [];
  for (const page of pages) {
    const thumb = page.thumbnail;
    if (!thumb?.source) continue;
    const safeUrl = safeWikimediaImageUrl(thumb.source);
    if (!safeUrl) continue;
    const w = thumb.width ?? 0;
    const h = thumb.height ?? 0;
    if (w > 0 && h > 0 && (w < 220 || h < 150 || w / h > 3.2 || w / h < 0.35)) continue;

    const pageTitle = page.title || '';
    const imgFile = `${page.pageimage || ''} ${decodeURIComponent(safeUrl.split('/').pop() || '')}`;
    if (isBadImageText(`${pageTitle} ${imgFile}`, userQueryNorm, allowFlagsAndMaps)) continue;

    const isExact = stripAccentsLower(pageTitle) === subjectPhraseNorm;
    const score = scoreRelevance(subjectPhraseNorm, tokens, pageTitle, isExact);
    if (score < 0) continue;

    out.push({
      score,
      img: {
        url: safeUrl,
        title: (pageTitle || cleanImageTitle(page.pageimage || '')).slice(0, 82),
        sourceUrl:
          typeof page.fullurl === 'string' && /^https:\/\//i.test(page.fullurl)
            ? page.fullurl
            : `https://${host}/wiki/${encodeURIComponent(pageTitle.replace(/ /g, '_'))}`,
        credit: 'Wikipédia',
      },
    });
    if (out.length >= maxItems * 2) break;
  }
  return out;
}

async function fetchWikimediaCommonsImages(
  subjectPhraseNorm: string,
  tokens: string[],
  searchQuery: string,
  userQueryNorm: string,
  allowFlagsAndMaps: boolean,
  maxItems = 4
): Promise<Array<{ img: SupportingImage; score: number }>> {
  // Query Commons using intitle match first for laser-precise photos of the exact subject!
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&format=json&utf8=1&generator=search` +
    `&gsrnamespace=6&gsrlimit=12&gsrsearch=${encodeURIComponent(`intitle:"${searchQuery}" filetype:bitmap`)}` +
    `&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=720`;

  const resp = await fetchWithTimeout(url, IMAGE_SEARCH_TIMEOUT_MS);
  if (!resp.ok) return [];

  const data = (await resp.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          index?: number;
          title?: string;
          imageinfo?: Array<{
            thumburl?: string;
            url?: string;
            thumbwidth?: number;
            thumbheight?: number;
            width?: number;
            height?: number;
            mime?: string;
            descriptionurl?: string;
          }>;
        }
      >;
    };
  };

  const pages = Object.values(data.query?.pages || {}).sort(
    (a, b) => (a.index ?? 99) - (b.index ?? 99)
  );
  const out: Array<{ img: SupportingImage; score: number }> = [];
  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info) continue;
    const mime = (info.mime || '').toLowerCase();
    if (!mime.startsWith('image/jpeg') && !mime.startsWith('image/png') && !mime.startsWith('image/webp')) {
      continue;
    }
    const rawTitle = page.title || '';
    const cleaned = cleanImageTitle(rawTitle);
    if (!cleaned) continue;
    if (isBadImageText(rawTitle, userQueryNorm, allowFlagsAndMaps)) continue;
    // Skip raw dated tourist snapshots / archive codes (e.g. "July 2004 Ouagadougou 6", "1963-001-IMG 7484")
    if (
      /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\s+(?:19|20)\d{2}\b/i.test(rawTitle) ||
      /\b(?:img|dsc|dscf|pxl|dscn)[_\s-]?\d{3,}\b/i.test(rawTitle) ||
      /\(\d{6,}\)/.test(rawTitle)
    ) {
      continue;
    }

    const score = scoreRelevance(subjectPhraseNorm, tokens, cleaned, false);
    if (score < 0) continue;

    const candidateUrl = info.thumburl || info.url;
    if (!candidateUrl) continue;
    const safeUrl = safeWikimediaImageUrl(candidateUrl);
    if (!safeUrl) continue;

    const w = info.thumbwidth || info.width || 0;
    const h = info.thumbheight || info.height || 0;
    if (w > 0 && h > 0 && (w < 240 || h < 160 || w / h > 3.0 || w / h < 0.35)) continue;

    out.push({
      score, // Authoritative Wikipedia photos always outrank raw Commons filenames
      img: {
        url: safeUrl,
        title: cleaned,
        sourceUrl:
          typeof info.descriptionurl === 'string' && /^https:\/\//i.test(info.descriptionurl)
            ? info.descriptionurl
            : undefined,
        credit: 'Wikimedia Commons',
      },
    });
    if (out.length >= maxItems * 2) break;
  }
  return out;
}

function dedupeAndRankImages(
  list: Array<{ img: SupportingImage; score: number }>,
  maxImages: number
): SupportingImage[] {
  const sorted = [...list].sort((a, b) => b.score - a.score);
  const seenUrls = new Set<string>();
  const seenNames = new Set<string>();
  const result: SupportingImage[] = [];
  for (const item of sorted) {
    const img = item.img;
    const normUrl = img.url.split('?')[0].toLowerCase();
    const normName = normUrl.split('/').pop()?.replace(/^\d+px-/, '') || normUrl;
    if (seenUrls.has(normUrl) || seenNames.has(normName)) continue;
    seenUrls.add(normUrl);
    seenNames.add(normName);
    result.push(img);
    if (result.length >= maxImages) break;
  }
  return result;
}

/**
 * Fetches crisp, real, LASER-RELEVANT supporting photographs tied to the exact topic or person.
 * When resolvedEntities are supplied by the fast context resolver, they are queried directly first.
 */
export async function fetchSupportingImages(
  rawQuery: string,
  lang = 'fr',
  maxImages = 3,
  resolvedEntities?: string[]
): Promise<SupportingImage[]> {
  const cleanEntities = (resolvedEntities || [])
    .map((e) => e.trim())
    .filter((e) => e.length >= 2 && e.length <= 70 && !/[<>{};=]/.test(e))
    .slice(0, 3);

  if (cleanEntities.length === 0 && /[<>{};=]/.test(rawQuery)) {
    return [];
  }

  const primaryQuery = cleanEntities[0] || rawQuery;
  const hasDisambiguation = /\([^)]+\)/.test(primaryQuery);
  const primaryCommonsTarget = primaryQuery.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim() || primaryQuery;
  const { phrase, tokens } = extractCoreSubject(primaryCommonsTarget);
  const searchQuery = cleanEntities[0] ? primaryCommonsTarget : phrase || tokens.join(' ');
  const allowBroadCommons = searchQuery.length >= 4 && !hasDisambiguation;
  const subjectPhraseNorm = stripAccentsLower(searchQuery).replace(/[_\-.,()/]+/g, ' ').replace(/\s+/g, ' ').trim();
  const effectiveTokens =
    cleanEntities[0]
      ? stripAccentsLower(primaryCommonsTarget)
          .replace(/[^a-z0-9\s-]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 2 && !FRENCH_STOPWORDS.has(w))
          .slice(0, 4)
      : tokens;

  if (!searchQuery || effectiveTokens.length === 0) return [];

  const cap = Math.max(1, Math.min(4, maxImages));
  const normalizedLang = lang.startsWith('en') ? 'en' : lang.startsWith('es') ? 'es' : 'fr';
  const cacheKey = `${normalizedLang}:${cap}:${cleanEntities.length ? cleanEntities.join('|').toLowerCase() : subjectPhraseNorm}`;
  const cached = imageCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value.slice(0, cap);
  }

  const userQueryNorm = stripAccentsLower(rawQuery);
  const allowFlagsAndMaps = /\b(?:drapeau|flag|carte|map|logo|blason|armoiries|embleme)\b/.test(userQueryNorm);
  const primaryHost =
    normalizedLang === 'en'
      ? 'en.wikipedia.org'
      : normalizedLang === 'es'
      ? 'es.wikipedia.org'
      : 'fr.wikipedia.org';

  const exactTargets = cleanEntities.length > 0 ? cleanEntities : [phrase];

  // 1. Always fetch the exact authoritative Wikipedia photo (+ Wikidata short description!)
  //    for EACH entity actually named in the answer (1, 2, or 3 exact matches!).
  const tasks: Array<Promise<Array<{ img: SupportingImage; score: number }>>> = exactTargets.map(
    (entity, idx) =>
      fetchExactWikipediaPageImage(entity, primaryHost, userQueryNorm, allowFlagsAndMaps)
        .then((img) => (img ? [{ img, score: 280 - idx * 15 }] : []))
        .catch(() => [])
  );

  // 2. Only fetch exact-subject Wikimedia Commons photos to fill up to 3 when fewer than 3 distinct entities exist
  //    and the primary title is long/unambiguous enough to avoid homonyms (e.g. "Tô (mets)" vs "Tô Lâm").
  if (cleanEntities.length < cap && allowBroadCommons) {
    tasks.push(
      fetchWikimediaCommonsImages(
        subjectPhraseNorm,
        effectiveTokens,
        searchQuery,
        userQueryNorm,
        allowFlagsAndMaps,
        Math.max(4, cap + 1)
      ).catch(() => [])
    );
    if (cleanEntities[1] && cleanEntities.length === 2 && !/\([^)]+\)/.test(cleanEntities[1]) && cleanEntities[1].length >= 4) {
      const secondNorm = stripAccentsLower(cleanEntities[1]).replace(/[_\-.,()/]+/g, ' ').replace(/\s+/g, ' ').trim();
      const secondTokens = secondNorm.split(/\s+/).filter((w) => w.length >= 2 && !FRENCH_STOPWORDS.has(w)).slice(0, 4);
      if (secondTokens.length > 0) {
        tasks.push(
          fetchWikimediaCommonsImages(
            secondNorm,
            secondTokens,
            cleanEntities[1],
            userQueryNorm,
            allowFlagsAndMaps,
            2
          ).catch(() => [])
        );
      }
    }
  }

  const settled = await Promise.all(tasks);
  const ranked: Array<{ img: SupportingImage; score: number }> = [];
  for (const batch of settled) ranked.push(...batch);

  let collected = dedupeAndRankImages(ranked, cap);

  // If fewer than requested (e.g. < 3), quickly supplement with English Wikipedia exact match & broader Commons exact phrase
  if (collected.length < cap) {
    const extraTasks: Array<Promise<Array<{ img: SupportingImage; score: number }>>> = [];
    if (primaryHost !== 'en.wikipedia.org') {
      extraTasks.push(
        fetchExactWikipediaPageImage(exactTargets[0], 'en.wikipedia.org', userQueryNorm, allowFlagsAndMaps)
          .then((img) => (img ? [{ img, score: 230 }] : []))
          .catch(() => [])
      );
    }
    if (allowBroadCommons) {
      extraTasks.push(
        fetchWithTimeout(
          `https://commons.wikimedia.org/w/api.php?action=query&format=json&utf8=1&generator=search` +
            `&gsrnamespace=6&gsrlimit=12&gsrsearch=${encodeURIComponent(`"${searchQuery}" filetype:bitmap`)}` +
            `&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=720`,
          IMAGE_SEARCH_TIMEOUT_MS
        )
        .then(async (resp) => {
          if (!resp.ok) return [];
          const data = (await resp.json()) as {
            query?: {
              pages?: Record<
                string,
                {
                  index?: number;
                  title?: string;
                  imageinfo?: Array<{
                    thumburl?: string;
                    url?: string;
                    thumbwidth?: number;
                    thumbheight?: number;
                    width?: number;
                    height?: number;
                    mime?: string;
                    descriptionurl?: string;
                  }>;
                }
              >;
            };
          };
          const out: Array<{ img: SupportingImage; score: number }> = [];
          for (const page of Object.values(data.query?.pages || {}).sort((a, b) => (a.index ?? 99) - (b.index ?? 99))) {
            const info = page.imageinfo?.[0];
            if (!info) continue;
            const mime = (info.mime || '').toLowerCase();
            if (!mime.startsWith('image/jpeg') && !mime.startsWith('image/png') && !mime.startsWith('image/webp')) continue;
            const rawTitle = page.title || '';
            const cleaned = cleanImageTitle(rawTitle);
            if (!cleaned || isBadImageText(rawTitle, userQueryNorm, allowFlagsAndMaps)) continue;
            if (/\b(?:img|dsc|dscf|pxl|dscn)[_\s-]?\d{3,}\b/i.test(rawTitle) || /\(\d{6,}\)/.test(rawTitle)) continue;
            const rel = scoreRelevance(subjectPhraseNorm, effectiveTokens, cleaned, false);
            if (rel < 0) continue;
            const safeUrl = safeWikimediaImageUrl(info.thumburl || info.url || '');
            if (!safeUrl) continue;
            const w = info.thumbwidth || info.width || 0;
            const h = info.thumbheight || info.height || 0;
            if (w > 0 && h > 0 && (w < 240 || h < 160 || w / h > 3.0 || w / h < 0.35)) continue;
            out.push({
              score: rel - 10,
              img: {
                url: safeUrl,
                title: cleaned,
                sourceUrl:
                  typeof info.descriptionurl === 'string' && /^https:\/\//i.test(info.descriptionurl)
                    ? info.descriptionurl
                    : undefined,
                credit: 'Wikimedia Commons',
              },
            });
            if (out.length >= 6) break;
          }
          return out;
        })
        .catch(() => [])
      );
    }

    if (extraTasks.length > 0) {
      const extraSettled = await Promise.all(extraTasks);
      for (const batch of extraSettled) ranked.push(...batch);
      collected = dedupeAndRankImages(ranked, cap);
    }
  }

  if (collected.length > 0) {
    if (imageCache.size >= 120) {
      const oldestKey = imageCache.keys().next().value;
      if (oldestKey) imageCache.delete(oldestKey);
    }
    imageCache.set(cacheKey, {
      expiresAt: Date.now() + IMAGE_CACHE_TTL_MS,
      value: collected,
    });
  }

  return collected;
}

/** Fetches the EXACT official website URL (Wikidata P856) for a Wikipedia article — zero news/search-engine noise! */
async function fetchOfficialExternalLinks(title: string, host: string): Promise<CitationSource[]> {
  if (!title) return [];
  try {
    const ppUrl =
      `https://${host}/w/api.php?action=query&format=json&utf8=1&redirects=1` +
      `&titles=${encodeURIComponent(title)}&prop=pageprops&ppprop=wikibase_item`;
    const ppResp = await fetchWithTimeout(ppUrl, WIKI_EXTRACT_TIMEOUT_MS);
    if (!ppResp.ok) return [];
    const ppData = (await ppResp.json()) as {
      query?: { pages?: Record<string, { pageprops?: { wikibase_item?: string } }> };
    };
    const qid = Object.values(ppData.query?.pages || {})[0]?.pageprops?.wikibase_item;
    if (!qid || !/^Q\d+$/.test(qid)) return [];

    const wdUrl =
      `https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${encodeURIComponent(qid)}` +
      `&property=P856&format=json`;
    const wdResp = await fetchWithTimeout(wdUrl, WIKI_EXTRACT_TIMEOUT_MS);
    if (!wdResp.ok) return [];
    const wdData = (await wdResp.json()) as {
      claims?: {
        P856?: Array<{ mainsnak?: { datavalue?: { value?: string } } }>;
      };
    };
    const claims = wdData.claims?.P856 || [];
    const out: CitationSource[] = [];
    const seenHosts = new Set<string>();
    for (const c of claims) {
      const rawUrl = c.mainsnak?.datavalue?.value || '';
      const safe = safeHttpsUrl(rawUrl);
      if (!safe) continue;
      let hostname = '';
      try {
        hostname = new URL(safe).hostname.toLowerCase().replace(/^www\./, '');
      } catch {
        continue;
      }
      if (!hostname || seenHosts.has(hostname)) continue;
      seenHosts.add(hostname);
      out.push({
        url: safe,
        title: `Site officiel · ${hostname}`,
      });
      if (out.length >= 2) break;
    }
    return out;
  } catch {
    return [];
  }
}

async function searchGoogleNewsRss(query: string, lang: string): Promise<WebSearchResult[]> {
  const locale =
    lang === 'en'
      ? { hl: 'en-US', gl: 'US', ceid: 'US:en' }
      : lang === 'es'
      ? { hl: 'es', gl: 'ES', ceid: 'ES:es' }
      : { hl: 'fr', gl: 'FR', ceid: 'FR:fr' };

  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${locale.hl}&gl=${locale.gl}&ceid=${locale.ceid}`;
  const resp = await fetchWithTimeout(url, SEARCH_TIMEOUT_MS);
  if (!resp.ok) return [];
  const xml = await resp.text();
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  const out: WebSearchResult[] = [];

  for (const item of items.slice(0, 5)) {
    const titleMatch = item.match(/<title>([\s\S]*?)<\/title>/);
    const linkMatch = item.match(/<link>([\s\S]*?)<\/link>/);
    const pubMatch = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
    const sourceMatch = item.match(/<source[^>]*>([\s\S]*?)<\/source>/);
    const descMatch = item.match(/<description>([\s\S]*?)<\/description>/);

    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
    const link = linkMatch ? safeHttpsUrl(decodeXmlEntities(linkMatch[1])) : null;
    if (!title || !link) continue;

    const sourceName = sourceMatch ? decodeXmlEntities(sourceMatch[1]) : 'Actualités';
    const rawDesc = descMatch ? decodeXmlEntities(descMatch[1]) : '';
    const publishedAt = pubMatch ? decodeXmlEntities(pubMatch[1]) : undefined;

    out.push({
      title,
      url: link,
      snippet: rawDesc && rawDesc !== title ? rawDesc.slice(0, 240) : title,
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

  const url = `https://${host}/w/api.php?action=query&list=search&format=json&utf8=1&srlimit=3&srprop=snippet|timestamp&srsearch=${encodeURIComponent(query)}`;
  const resp = await fetchWithTimeout(url, SEARCH_TIMEOUT_MS);
  if (!resp.ok) return [];
  const data = (await resp.json()) as {
    query?: {
      search?: Array<{ title: string; snippet?: string; timestamp?: string }>;
    };
  };
  const hits = data.query?.search || [];
  if (hits.length === 0) return [];

  // Grab concise intro extract in tight budget
  let topExtract = '';
  try {
    const extUrl = `https://${host}/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&exsentences=3&format=json&titles=${encodeURIComponent(hits[0].title)}`;
    const extResp = await fetchWithTimeout(extUrl, WIKI_EXTRACT_TIMEOUT_MS);
    if (extResp.ok) {
      const extData = (await extResp.json()) as {
        query?: { pages?: Record<string, { extract?: string }> };
      };
      const firstPage = Object.values(extData.query?.pages || {})[0];
      topExtract = (firstPage?.extract || '').replace(/\s+/g, ' ').trim().slice(0, 480);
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
        : decodeXmlEntities(hit.snippet || '').slice(0, 240),
    source: 'Wikipédia',
    publishedAt: hit.timestamp ? hit.timestamp.slice(0, 10) : undefined,
  }));
}

export async function performLiveWebSearch(
  rawQuery: string,
  lang = 'fr'
): Promise<LiveSearchResponse> {
  const query = normalizeQuery(rawQuery);
  const mentionedSites = extractMentionedSites(rawQuery);
  if (!query && mentionedSites.length === 0) {
    return { contextText: '', sources: [], results: [] };
  }

  const normalizedLang = lang.startsWith('en') ? 'en' : lang.startsWith('es') ? 'es' : 'fr';
  const wikiHost =
    normalizedLang === 'en'
      ? 'en.wikipedia.org'
      : normalizedLang === 'es'
      ? 'es.wikipedia.org'
      : 'fr.wikipedia.org';

  const cacheKey = `${normalizedLang}:${(query || rawQuery).toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const startedAt = Date.now();
  const searchTarget = query || toKeywordsQuery(rawQuery, 4);
  const wantsWebsiteLink = isWebsiteOrLinkQuery(rawQuery);

  const [newsRes, wikiRes] = await Promise.allSettled([
    searchTarget ? searchGoogleNewsRss(searchTarget, normalizedLang) : Promise.resolve([]),
    searchTarget ? searchWikipedia(searchTarget, normalizedLang) : Promise.resolve([]),
  ]);

  let newsItems = newsRes.status === 'fulfilled' ? newsRes.value : [];
  let wikiItems = wikiRes.status === 'fulfilled' ? wikiRes.value : [];

  // Only do a quick keyword retry if there is still plenty of latency budget left
  const kw = toKeywordsQuery(rawQuery, 4);
  if (Date.now() - startedAt < 450 && kw && kw !== searchTarget.toLowerCase() && (wikiItems.length === 0 || newsItems.length === 0)) {
    const [nr, wr] = await Promise.allSettled([
      newsItems.length === 0 ? searchGoogleNewsRss(kw, normalizedLang) : Promise.resolve(newsItems),
      wikiItems.length === 0 ? searchWikipedia(kw, normalizedLang) : Promise.resolve(wikiItems),
    ]);
    if (nr.status === 'fulfilled') newsItems = nr.value;
    if (wr.status === 'fulfilled') wikiItems = wr.value;
  }

  // Extract official website URLs from top Wikipedia article when chatting about sites/platforms/orgs!
  let officialLinks: CitationSource[] = [...mentionedSites];
  if (wikiItems.length > 0 && (wantsWebsiteLink || mentionedSites.length > 0)) {
    const ext = await fetchOfficialExternalLinks(wikiItems[0].title, wikiHost).catch(() => []);
    officialLinks = [...officialLinks, ...ext];
  }

  // Combine Wikipedia reference facts + recent news articles and deduplicate URLs
  const seen = new Set<string>();
  const combined: WebSearchResult[] = [];
  for (const item of [...wikiItems.slice(0, 3), ...newsItems.slice(0, 4)]) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    combined.push(item);
  }

  // Place official website links first so users immediately see clickable site links!
  const sources: CitationSource[] = [];
  const seenSrc = new Set<string>();
  const normalizeSourceKey = (rawUrl: string): string => {
    try {
      const u = new URL(rawUrl);
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      const path = u.pathname.replace(/\/+$/, '');
      return `${host}${path}${u.search}`;
    } catch {
      return rawUrl.toLowerCase();
    }
  };
  for (const s of [
    ...officialLinks,
    ...combined.slice(0, 5).map((r) => ({
      url: r.url,
      title: r.source ? `${r.source} · ${r.title}`.slice(0, 90) : r.title.slice(0, 90),
    })),
  ]) {
    const key = normalizeSourceKey(s.url);
    if (seenSrc.has(key)) continue;
    seenSrc.add(key);
    sources.push(s);
    if (sources.length >= 6) break;
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const contextLines: string[] = [];
  if (officialLinks.length > 0) {
    contextLines.push(
      '[LIENS OFFICIELS DE SITES WEB VÉRIFIÉS]',
      ...officialLinks.map((l) => `- ${l.title || l.url}: ${l.url}`),
      ''
    );
  }
  if (combined.length > 0) {
    contextLines.push(
      `[RÉSULTATS DE RECHERCHE WEB EN DIRECT — date du jour : ${todayStr}]`,
      ...combined.map(
        (r, i) =>
          `${i + 1}. [${r.source}] ${r.title}${r.publishedAt ? ` (${r.publishedAt})` : ''}\n   ${r.snippet}\n   URL: ${r.url}`
      ),
      '',
      'Consigne : Réponds immédiatement avec clarté et précision en t’appuyant sur ces données. Cite les sources avec [1], [2], etc. Si la question porte sur un site web, un portail ou une plateforme, affiche son lien cliquable en Markdown ([Nom du site](https://...)).'
    );
  }

  const response: LiveSearchResponse = {
    contextText: contextLines.join('\n'),
    sources,
    results: combined,
  };
  if (combined.length > 0 || officialLinks.length > 0) {
    if (searchCache.size >= 100) {
      const oldestKey = searchCache.keys().next().value;
      if (oldestKey) searchCache.delete(oldestKey);
    }
    searchCache.set(cacheKey, { expiresAt: Date.now() + SEARCH_CACHE_TTL_MS, value: response });
  }
  return response;
}
