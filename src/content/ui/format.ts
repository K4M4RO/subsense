const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Ligne « Registre : familier » (éventuellement en gras) → petite étiquette discrète. */
const REGISTER_RE = /^\**\s*Registre\s*:?\s*\**\s*:?\s*(.+)$/i;

/**
 * Rendu minimal et sûr de la réponse du LLM : tout est échappé d'abord,
 * puis seuls **gras**, les sauts de ligne et l'étiquette de registre sont convertis.
 */
export function renderExplanationHtml(markdown: string): string {
  const escaped = markdown.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
  return escaped
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const reg = REGISTER_RE.exec(line);
      if (reg) return `<p class="tag">${reg[1]!.replace(/\*+/g, '').trim()}</p>`;
      return `<p>${line.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')}</p>`;
    })
    .join('');
}
