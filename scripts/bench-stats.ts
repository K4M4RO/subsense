/** Utilitaires statistiques et de contrôle de format pour le benchmark (testables sans réseau). */

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (rank - lo);
}

export function median(values: readonly number[]): number {
  return percentile(values, 50);
}

/** Symboles typiques de l'alphabet phonétique international, interdits dans la réponse. */
const IPA_RE = /[ˈˌːəɪʊæɑɒɔʃʒθðŋɛʌɜɐɚɝ]/;

/** Plafond de mots toléré (le prompt demande 35 ; marge pour les guillemets et étiquettes). */
export const MAX_WORDS = 45;

/** Vérifie le format court : ligne « Traduction », pas d'IPA, pas de prononciation/exemple, ≤ MAX_WORDS mots. */
export function checkFormat(text: string): { ok: boolean; translation: boolean; ipa: boolean; extras: boolean; words: number } {
  const translation = /^\s*\**\s*Traduction\s*:/im.test(text);
  const ipa = IPA_RE.test(text);
  const extras = /Prononciation|EN\s*:\s*«/i.test(text);
  const words = text.replace(/\*\*/g, '').split(/\s+/).filter(Boolean).length;
  return { ok: translation && !ipa && !extras && words <= MAX_WORDS, translation, ipa, extras, words };
}
