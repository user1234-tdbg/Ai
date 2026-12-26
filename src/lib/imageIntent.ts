/**
 * Detects whether a user message asks for image generation (pure image OR illustrated explanation).
 * Avoids false positives on coding/how-to questions or image analysis requests.
 */
const CODE_OR_ANALYSIS_EXCLUDE =
  /\b(analyse|analyser|analyze|lis|lire|read|décris|décrire|describe|code|script|python|javascript|typescript|react|html|css|fonction|comment\s+(?:créer|générer|faire|dessiner|afficher)\s+(?:une\s+image\s+)?(?:en|avec|dans)|how\s+to\s+(?:generate|create|draw|render))\b/i;

const IMAGE_REQUEST_RE =
  /(?:\b(?:gén[èe]re|genere|cr[ée]e|cree|fais(?:-moi)?|dessine|illustre|peins|produis|rends|imagine|montre-moi|generate|create|make\s+me|draw|paint|render|illustrate|genera|crea|dibuja)(?:\s+moi)?(?:\s+une?|\s+des|\s+l['’]|\s+a|\s+an|\s+the)?(?:\s+(?:tr[èe]s|hyper|ultra|super|magnifique|jolie?|belle?|beau|superbe|réaliste|realiste|photoréaliste|photorealiste|cinématographique|realistic|photorealistic|cinematic|4k|8k|hd|en\s+3d|3d|2d|moderne|minimaliste|pédagogique|coloré|colorée))*\s+(?:image|photo|photographie|illustration|dessin|portrait|paysage|sc[èe]ne|affiche|poster|logo|avatar|ic[ôo]ne|sch[ée]ma|diagramme|art|artwork|picture|painting|sketch|wallpaper|fond\s+d['’][ée]cran|banner|banni[èe]re|visuel|rendu|imagen|foto|ilustraci[óo]n))/i;

const DIRECT_PREFIX_RE =
  /^\s*(?:\/image|\/img|image\s*:|photo\s*:|dessine\s*:|génère\s*:|schéma\s*:|illustre\s*:)\s+\S+/i;

const ILLUSTRATED_EXPLANATION_RE =
  /(?:\b(?:explique|expliquer|explain|détaille|décris|présente|rédige|écris|résume|cours|fiche|leçon|comment\s+fonctionne|c['’]est\s+quoi|qu['’]est-ce\s+que)\b[\s\S]*\b(?:sch[ée]ma|diagramme|illustr[ée]?[es]?|image|dessin|visuel|avec\s+un[e]?\s+(?:image|photo|illustration|dessin|sch[ée]ma|diagramme|visuel)|en\s+image|visuellement|with\s+a\s+(?:diagram|illustration|image|visual))\b|\b(?:sch[ée]ma|illustration|visuel)\b[\s\S]*\b(?:expliq|détail|rédig|texte|résum|cours|fiche))/i;

const SHORT_VISUAL_NOUN_START_RE =
  /^\s*(?:une?\s+)?(?:image|photo|illustration|dessin|portrait|affiche|poster|logo|sch[ée]ma|visuel)\s+(?:de|d['’]|du|des|sur|pour|representing|of)\s+\S+/i;

export function isIllustratedExplanationPrompt(rawText: string): boolean {
  const text = rawText.trim();
  if (text.length < 10) return false;
  if (DIRECT_PREFIX_RE.test(text)) return false;
  if (CODE_OR_ANALYSIS_EXCLUDE.test(text)) return false;
  return ILLUSTRATED_EXPLANATION_RE.test(text);
}

export function isImageGenerationPrompt(rawText: string): boolean {
  const text = rawText.trim();
  if (text.length < 6) return false;
  if (DIRECT_PREFIX_RE.test(text)) return true;
  if (CODE_OR_ANALYSIS_EXCLUDE.test(text)) return false;
  if (ILLUSTRATED_EXPLANATION_RE.test(text)) return false;
  return IMAGE_REQUEST_RE.test(text) || SHORT_VISUAL_NOUN_START_RE.test(text);
}

export function cleanImagePrompt(rawText: string): string {
  return rawText
    .replace(/^\s*(?:\/image|\/img|image\s*:|photo\s*:|dessine\s*:|génère\s*:|schéma\s*:|illustre\s*:)\s+/i, '')
    .trim();
}
