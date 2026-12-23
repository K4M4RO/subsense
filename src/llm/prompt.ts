import type { ExplainInput } from './provider';

/** Prompt système partagé par l'extension et le benchmark. */
export const SYSTEM_PROMPT = `Tu aides un francophone à comprendre une réplique de série en anglais, en pleine lecture : il doit comprendre en 3 secondes puis reprendre l'épisode.
Réponds en français, TRÈS court (35 mots maximum), sans introduction ni conclusion, exactement dans ce format :

**Traduction :** traduction naturelle de la réplique, comme un bon sous-titre (pas mot à mot).
**Sens :** une seule phrase courte qui explique ce qui rend la réplique difficile (expression, argot, blague, sous-entendu, référence). Omets entièrement cette ligne si la réplique est simple.
Registre : un ou deux mots seulement (ex. : familier, argot, vulgaire, ironique, soutenu, jargon médical). Omets entièrement cette ligne si le registre est neutre.

Pas de prononciation, pas d'exemple, pas de symboles phonétiques.`;

export function buildUserPrompt(input: ExplainInput): string {
  const parts: string[] = [];
  if (input.title) parts.push(`Série : ${input.title}`);
  if (input.prevLine) parts.push(`Réplique précédente : « ${oneLine(input.prevLine)} »`);
  parts.push(`Réplique à expliquer : « ${oneLine(input.line)} »`);
  if (input.nextLine) parts.push(`Réplique suivante : « ${oneLine(input.nextLine)} »`);
  return parts.join('\n');
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').trim();
}

export const GENERATION_PARAMS = { temperature: 0.3, maxTokens: 160 } as const;

/**
 * Deck enrichi : à partir d'une réplique sauvegardée, isole LE point d'anglais à apprendre
 * (mot, expression ou structure grammaticale).
 */
export const ENRICH_SYSTEM_PROMPT = `Tu aides un francophone qui apprend l'anglais grâce aux séries. Il a sauvegardé une réplique parce qu'elle contient quelque chose qu'il veut retenir.
Isole LE point d'anglais le plus utile à apprendre dans la réplique, parmi :
- "word" : un mot isolé peu courant ou piégeux (ex. : "hunch", "eerie") ;
- "expression" : une expression idiomatique, un phrasal verb ou une tournure figée (ex. : "call it a day", "figure out", "no way") ;
- "structure" : une façon de construire la phrase (ex. : "might + verbe", "So do I", "I wish I had…", "used to").
Si une explication est fournie, privilégie le point qu'elle met en avant.

Réponds UNIQUEMENT avec un objet JSON, sans texte autour :
{"term": "...", "kind": "word|expression|structure", "meaning": "...", "note": "..."}
- term : le terme en anglais, sous sa forme de base (infinitif, sans sujet), 6 mots maximum ; pour une structure, le schéma (ex. : "So do I", "might + verbe").
- meaning : le sens en français, 8 mots maximum.
- note : pour une structure, la règle d'usage en une phrase courte ; sinon une nuance utile en une phrase courte, ou "" si rien à ajouter.`;

export interface EnrichInput {
  cueText: string;
  explanation?: string;
  title?: string;
}

export function buildEnrichPrompt(input: EnrichInput): string {
  const parts: string[] = [];
  if (input.title) parts.push(`Série : ${input.title}`);
  parts.push(`Réplique : « ${oneLine(input.cueText)} »`);
  if (input.explanation) parts.push(`Explication déjà donnée :\n${input.explanation.trim()}`);
  return parts.join('\n');
}

export const ENRICH_PARAMS = { temperature: 0.2, maxTokens: 150 } as const;
