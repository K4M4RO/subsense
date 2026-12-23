/**
 * Parser minimal de flux Server-Sent Events au format OpenAI ("data: {...}" / "data: [DONE]").
 * Accepte des fragments arbitraires (coupés au milieu d'une ligne).
 */
export function createSseParser(onData: (payload: string) => void): {
  push(chunk: string): void;
  end(): void;
  readonly done: boolean;
} {
  let buffer = '';
  let done = false;

  const handleLine = (rawLine: string) => {
    const line = rawLine.replace(/\r$/, '');
    if (done || !line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') {
      done = true;
      return;
    }
    if (payload) onData(payload);
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const l of lines) handleLine(l);
    },
    end() {
      if (buffer) handleLine(buffer);
      buffer = '';
    },
    get done() {
      return done;
    },
  };
}

/** Extrait le fragment de texte d'un chunk JSON chat.completion.chunk (OpenAI, Groq, Mistral). */
export function extractDelta(payload: string): string {
  try {
    const json = JSON.parse(payload) as { choices?: Array<{ delta?: { content?: unknown } }> };
    const content = json.choices?.[0]?.delta?.content;
    return typeof content === 'string' ? content : '';
  } catch {
    return '';
  }
}
