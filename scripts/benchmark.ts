/**
 * Benchmark de latence (et de conformité au format court) Groq vs Mistral sur un jeu de répliques test.
 *
 *   npm run bench                                   # modèles par défaut, 2 passes
 *   npm run bench -- --runs 3 --lines 6             # options
 *   npm run bench -- --only groq                    # un seul fournisseur
 *   npm run bench -- --groq-model a,b --mistral-model c,d   # comparer plusieurs modèles
 *   npm run bench -- --show 2                       # affiche les réponses des 2 premières répliques
 *
 * Les clés sont lues dans .env par ce script (process.loadEnvFile) et ne sont jamais affichées.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { ProviderName } from '../src/core/types';
import { createProvider } from '../src/llm/factory';
import { LlmError } from '../src/llm/provider';
import type { ExplainInput, ExplainProvider } from '../src/llm/provider';
import { checkFormat, percentile, median } from './bench-stats';

const here = dirname(fileURLToPath(import.meta.url));

const { values: args } = parseArgs({
  options: {
    runs: { type: 'string', default: '2' },
    lines: { type: 'string' },
    only: { type: 'string' },
    delay: { type: 'string', default: '300' },
    show: { type: 'string' },
    'groq-model': { type: 'string' },
    'mistral-model': { type: 'string' },
  },
});

try {
  process.loadEnvFile(join(here, '..', '.env'));
} catch {
  console.error('✗ Fichier .env introuvable. Copiez .env.example en .env et renseignez vos clés.');
  process.exit(1);
}

const lines: ExplainInput[] = JSON.parse(readFileSync(join(here, 'fixtures', 'bench-lines.json'), 'utf8'));
const sample = args.lines ? lines.slice(0, Number(args.lines)) : lines;
const runs = Math.max(1, Number(args.runs));
const delayMs = Math.max(0, Number(args.delay));
const showCount = args.show === undefined ? 0 : Math.max(1, Number(args.show) || 1);

const configs: Array<{ name: ProviderName; env: string; modelEnv: string; cli?: string }> = [
  { name: 'groq', env: 'GROQ_API_KEY', modelEnv: 'GROQ_MODEL', cli: args['groq-model'] },
  { name: 'mistral', env: 'MISTRAL_API_KEY', modelEnv: 'MISTRAL_MODEL', cli: args['mistral-model'] },
];

const providers: ExplainProvider[] = [];
for (const c of configs) {
  if (args.only && args.only !== c.name) continue;
  const key = process.env[c.env]?.trim();
  if (!key) {
    console.warn(`⚠ ${c.env} vide dans .env — ${c.name} ignoré.`);
    continue;
  }
  const models = (c.cli ?? process.env[c.modelEnv] ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  for (const model of models.length ? models : [undefined]) providers.push(createProvider(c.name, key, model));
}
if (providers.length === 0) {
  console.error('✗ Aucun fournisseur configuré.');
  process.exit(1);
}

const label = (p: ExplainProvider) => `${p.name}/${p.model}`;

interface Sample {
  ttftMs: number;
  totalMs: number;
  chars: number;
  formatOk: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Un appel, avec une seule nouvelle tentative en cas de 429 (limite de débit). */
async function call(p: ExplainProvider, input: ExplainInput): Promise<{ sample: Sample; text: string }> {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await p.explain(input);
      return {
        sample: { ttftMs: r.ttftMs, totalMs: r.totalMs, chars: r.text.length, formatOk: checkFormat(r.text).ok },
        text: r.text,
      };
    } catch (err) {
      if (err instanceof LlmError && err.status === 429 && attempt === 0) {
        process.stdout.write(` [429 → pause 10 s] `);
        await sleep(10_000);
        continue;
      }
      throw err;
    }
  }
}

const results = new Map<string, { samples: Sample[]; errors: string[]; examples: Map<number, string> }>();
for (const p of providers) results.set(label(p), { samples: [], errors: [], examples: new Map() });

console.log(
  `\nBenchmark : ${providers.map(label).join(' vs ')}\n` +
    `${sample.length} répliques × ${runs} passes, appels séquentiels, ordre alterné.\n`,
);

// Échauffement (non mesuré) : connexion TLS, DNS, cold start.
for (const p of providers) {
  process.stdout.write(`Échauffement ${label(p)}… `);
  try {
    await p.explain(sample[0]!);
    console.log('ok');
  } catch (err) {
    console.log(`échec (${err instanceof Error ? err.message : err})`);
  }
}

let step = 0;
for (let run = 0; run < runs; run++) {
  for (const [i, input] of sample.entries()) {
    // Ordre tournant à chaque réplique pour ne pas avantager systématiquement un modèle.
    const shift = step++ % providers.length;
    const order = [...providers.slice(shift), ...providers.slice(0, shift)];
    process.stdout.write(`\rPasse ${run + 1}/${runs} · réplique ${i + 1}/${sample.length}   `);
    for (const p of order) {
      const bucket = results.get(label(p))!;
      try {
        const { sample: s, text } = await call(p, input);
        bucket.samples.push(s);
        if (!bucket.examples.has(i)) bucket.examples.set(i, text);
      } catch (err) {
        bucket.errors.push(err instanceof Error ? err.message : String(err));
      }
      if (delayMs) await sleep(delayMs);
    }
  }
}
console.log('\n');

const fmt = (ms: number) => (Number.isFinite(ms) ? `${Math.round(ms)} ms` : '—');
const table = providers.map((p) => {
  const r = results.get(label(p))!;
  const ttft = r.samples.map((s) => s.ttftMs);
  const total = r.samples.map((s) => s.totalMs);
  const charsPerSec = r.samples.map((s) => (s.chars / s.totalMs) * 1000);
  return {
    label: label(p),
    provider: p.name,
    model: p.model,
    ok: `${r.samples.length}/${r.samples.length + r.errors.length}`,
    ttftMed: median(ttft),
    ttftP95: percentile(ttft, 95),
    totalMed: median(total),
    totalP95: percentile(total, 95),
    cps: median(charsPerSec),
    format: r.samples.length ? Math.round((r.samples.filter((s) => s.formatOk).length / r.samples.length) * 100) : 0,
  };
});

console.table(
  Object.fromEntries(
    table.map((t) => [
      t.label,
      {
        succès: t.ok,
        '1er token (méd.)': fmt(t.ttftMed),
        '1er token (p95)': fmt(t.ttftP95),
        'total (méd.)': fmt(t.totalMed),
        'total (p95)': fmt(t.totalP95),
        'car./s': Number.isFinite(t.cps) ? Math.round(t.cps) : '—',
        'format court': `${t.format} %`,
      },
    ]),
  ),
);

for (const t of table) {
  const r = results.get(t.label)!;
  if (r.errors.length) console.log(`\n${t.label} : ${r.errors.length} erreur(s). Première : ${r.errors[0]}`);
}

const valid = table.filter((t) => Number.isFinite(t.totalMed));
if (valid.length >= 2) {
  const byTotal = [...valid].sort((a, b) => a.totalMed - b.totalMed);
  const byTtft = [...valid].sort((a, b) => a.ttftMed - b.ttftMed);
  const fast = byTotal[0]!;
  const slow = byTotal[byTotal.length - 1]!;
  const gain = Math.round((1 - fast.totalMed / slow.totalMed) * 100);
  console.log(`\n🏁 Le plus rapide (latence totale médiane) : ${fast.label} — ${gain} % plus rapide que ${slow.label}.`);
  console.log(`   Premier token le plus rapide : ${byTtft[0]!.label} (${fmt(byTtft[0]!.ttftMed)}).`);
} else if (valid.length === 1) {
  console.log(`\nUn seul modèle mesuré : ${valid[0]!.label} (${fmt(valid[0]!.totalMed)} médiane).`);
}

for (let i = 0; i < Math.min(showCount, sample.length); i++) {
  console.log(`\n════ Réplique ${i + 1} : « ${sample[i]!.line} » ════`);
  for (const p of providers) {
    const ex = results.get(label(p))!.examples.get(i);
    if (ex) console.log(`\n── ${label(p)} ──\n${ex}`);
  }
}
