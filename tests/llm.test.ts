import { describe, expect, it, vi } from 'vitest';
import { createProvider } from '../src/llm/factory';
import { GROQ_ENDPOINT } from '../src/llm/groq';
import { MISTRAL_ENDPOINT } from '../src/llm/mistral';
import { ENRICH_SYSTEM_PROMPT, SYSTEM_PROMPT, buildEnrichPrompt, buildUserPrompt } from '../src/llm/prompt';
import { LlmError } from '../src/llm/provider';
import { createSseParser, extractDelta } from '../src/llm/sse';
import { checkFormat, median, percentile } from '../scripts/bench-stats';
import { renderExplanationHtml } from '../src/content/ui/format';
import { isToggleShortcut } from '../src/content/keyboard';

function sseResponse(chunks: string[], status = 200): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
  return new Response(body, { status, headers: { 'Content-Type': 'text/event-stream' } });
}

const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

describe('createSseParser', () => {
  it('reconstitue les événements coupés entre fragments et s’arrête à [DONE]', () => {
    const got: string[] = [];
    const p = createSseParser((d) => got.push(d));
    p.push('data: {"a"');
    p.push(':1}\n\ndata: {"b":2}\n');
    p.push('\ndata: [DONE]\n\ndata: {"c":3}\n\n');
    p.end();
    expect(got).toEqual(['{"a":1}', '{"b":2}']);
    expect(p.done).toBe(true);
  });

  it('extractDelta ignore les chunks sans contenu', () => {
    expect(extractDelta('{"choices":[{"delta":{"role":"assistant"}}]}')).toBe('');
    expect(extractDelta('not json')).toBe('');
    expect(extractDelta('{"choices":[{"delta":{"content":"hi"}}]}')).toBe('hi');
  });
});

describe('fournisseurs Groq / Mistral (interface commune)', () => {
  it.each([
    ['groq', GROQ_ENDPOINT],
    ['mistral', MISTRAL_ENDPOINT],
  ] as const)('%s : appelle le bon endpoint, streame les tokens et mesure la latence', async (name, endpoint) => {
    const fetchImpl = vi.fn(async () => sseResponse([delta('1. **Sens**'), delta(' — ok'), 'data: [DONE]\n\n']));
    const provider = createProvider(name, 'sk-test', undefined, fetchImpl);
    const tokens: string[] = [];
    const r = await provider.explain({ line: 'Hold your horses.' }, { onToken: (t) => tokens.push(t) });

    expect(r.text).toBe('1. **Sens** — ok');
    expect(tokens).toEqual(['1. **Sens**', ' — ok']);
    expect(r.provider).toBe(name);
    expect(r.ttftMs).toBeGreaterThanOrEqual(0);
    expect(r.totalMs).toBeGreaterThanOrEqual(r.ttftMs);

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(endpoint);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    const body = JSON.parse(init.body as string);
    expect(body.stream).toBe(true);
    expect(body.messages[0]).toEqual({ role: 'system', content: SYSTEM_PROMPT });
  });

  it('erreur HTTP → LlmError avec statut, sans fuite de la clé', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 401 }));
    const provider = createProvider('groq', 'sk-secret', undefined, fetchImpl);
    const err = await provider.explain({ line: 'x' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).status).toBe(401);
    expect((err as LlmError).message).toContain('Invalid API key');
    expect((err as LlmError).message).not.toContain('sk-secret');
  });

  it('complete() : appel non streamé, renvoie le contenu du message', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ choices: [{ message: { content: '  {"term":"x"}  ' } }] }), { status: 200 }),
    );
    const provider = createProvider('mistral', 'sk-test', undefined, fetchImpl);
    const out = await provider.complete('SYS', 'USER', { maxTokens: 150, temperature: 0.2 });
    expect(out).toBe('{"term":"x"}');
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.stream).toBe(false);
    expect(body.max_tokens).toBe(150);
    expect(body.messages).toEqual([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: 'USER' },
    ]);
  });

  it('complete() : garde la marge de raisonnement de gpt-oss', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] })));
    const provider = createProvider('groq', 'sk-test', 'openai/gpt-oss-120b', fetchImpl);
    await provider.complete('S', 'U', { maxTokens: 150 });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string).max_tokens).toBe(550);
  });

  it('complete() : erreur HTTP → LlmError avec statut', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":{"message":"Rate limit"}}', { status: 429 }));
    const provider = createProvider('groq', 'sk-secret', undefined, fetchImpl);
    const err = await provider.complete('S', 'U').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).status).toBe(429);
    expect((err as LlmError).message).not.toContain('sk-secret');
  });

  it('clé manquante → erreur explicite', () => {
    expect(() => createProvider('mistral', '')).toThrow(/Clé API mistral manquante/);
  });
});

describe('prompt', () => {
  it('format court : traduction + sens + registre, sans prononciation ni exemple', () => {
    expect(SYSTEM_PROMPT).toMatch(/\*\*Traduction :\*\*/);
    expect(SYSTEM_PROMPT).toMatch(/\*\*Sens :\*\*/);
    expect(SYSTEM_PROMPT).toMatch(/Registre :/);
    expect(SYSTEM_PROMPT).toMatch(/35 mots maximum/);
    expect(SYSTEM_PROMPT).toMatch(/Pas de prononciation, pas d'exemple/);
  });
  it('inclut le contexte et aplatit les retours à la ligne', () => {
    const p = buildUserPrompt({ line: 'Hold your\nhorses.', prevLine: 'Is it open?', title: 'Heist' });
    expect(p).toContain('Série : Heist');
    expect(p).toContain('Réplique précédente : « Is it open? »');
    expect(p).toContain('Réplique à expliquer : « Hold your horses. »');
    expect(p).not.toContain('suivante');
  });
});

describe('prompt d’analyse du Deck', () => {
  it('demande un JSON avec les trois types', () => {
    expect(ENRICH_SYSTEM_PROMPT).toMatch(/UNIQUEMENT avec un objet JSON/);
    expect(ENRICH_SYSTEM_PROMPT).toContain('word|expression|structure');
  });
  it('inclut la réplique, la série et l’explication éventuelle', () => {
    const p = buildEnrichPrompt({ cueText: 'So do\nI.', title: 'The Mentalist', explanation: '**Traduction :** Moi aussi.' });
    expect(p).toContain('Série : The Mentalist');
    expect(p).toContain('Réplique : « So do I. »');
    expect(p).toContain('Moi aussi.');
    expect(buildEnrichPrompt({ cueText: 'Hi.' })).not.toContain('Explication');
  });
});

describe('bench-stats', () => {
  it('médiane et percentile', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(percentile([10, 20, 30, 40, 50], 95)).toBeCloseTo(48);
    expect(Number.isNaN(median([]))).toBe(true);
  });
  it('checkFormat valide le format court et rejette IPA, extras et réponses trop longues', () => {
    const good = '**Traduction :** « Du calme, je m’en occupe. »\n**Sens :** *hold your horses* = patiente, calme-toi.\nRegistre : familier';
    expect(checkFormat(good).ok).toBe(true);
    expect(checkFormat('**Traduction :** « Salut. »').ok).toBe(true); // réplique simple : traduction seule
    expect(checkFormat(good + ' /ˈhɔːsɪz/').ok).toBe(false);
    expect(checkFormat(good + '\n**Prononciation :** HOR-ses').ok).toBe(false);
    expect(checkFormat('**Sens :** sans traduction').ok).toBe(false);
    expect(checkFormat('**Traduction :** ' + 'mot '.repeat(60)).ok).toBe(false);
  });
});

describe('UI helpers', () => {
  it('renderExplanationHtml échappe le HTML et ne garde que le gras', () => {
    const html = renderExplanationHtml('1. **Sens** <img src=x onerror=alert(1)>\n\n2. ok');
    expect(html).toBe('<p>1. <strong>Sens</strong> &lt;img src=x onerror=alert(1)&gt;</p><p>2. ok</p>');
  });
  it('renderExplanationHtml transforme la ligne Registre en étiquette discrète', () => {
    expect(renderExplanationHtml('**Traduction :** Salut.\nRegistre : familier')).toBe(
      '<p><strong>Traduction :</strong> Salut.</p><p class="tag">familier</p>',
    );
    expect(renderExplanationHtml('**Registre :** argot, ironique')).toBe('<p class="tag">argot, ironique</p>');
    expect(renderExplanationHtml('Registre : <b>x</b>')).toBe('<p class="tag">&lt;b&gt;x&lt;/b&gt;</p>');
  });
  it('isToggleShortcut ne réagit qu’à Alt+E', () => {
    const base = { altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, code: 'KeyE' };
    expect(isToggleShortcut(base)).toBe(true);
    expect(isToggleShortcut({ ...base, ctrlKey: true })).toBe(false);
    expect(isToggleShortcut({ ...base, altKey: false })).toBe(false);
    expect(isToggleShortcut({ ...base, code: 'KeyR' })).toBe(false);
  });
});
