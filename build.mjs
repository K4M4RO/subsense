// Build de l'extension : un bundle IIFE par point d'entrée (les content scripts MV3
// ne peuvent pas être des modules ES), puis copie des fichiers statiques dans dist/.
// Le dossier srt/ (bibliothèque de sous-titres, ignoré par git) est copié dans dist/library/
// avec un index.json listant les fichiers .srt.
import { build, context } from 'esbuild';
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';

const watch = process.argv.includes('--watch');
const outdir = 'dist';
const librarySrc = 'srt';

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: {
    background: 'src/background/service-worker.ts',
    content: 'src/content/index.ts',
    options: 'src/options/options.ts',
  },
  outdir,
  bundle: true,
  format: 'iife',
  target: 'chrome110',
  loader: { '.css': 'text' },
  sourcemap: watch ? 'inline' : false,
  minify: !watch,
  logLevel: 'info',
};

async function copyLibrary() {
  const dest = `${outdir}/library`;
  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });
  let files = [];
  if (existsSync(librarySrc)) {
    await cp(librarySrc, dest, { recursive: true, filter: (src) => statSync(src).isDirectory() || src.toLowerCase().endsWith('.srt') });
    files = (await readdir(librarySrc, { recursive: true }))
      .map((f) => f.replace(/\\/g, '/'))
      .filter((f) => f.toLowerCase().endsWith('.srt'))
      .sort();
  }
  await writeFile(`${dest}/index.json`, JSON.stringify(files, null, 0));
  console.log(`  Bibliothèque : ${files.length} fichier(s) .srt intégré(s)`);
}

async function copyStatic() {
  await cp('public', outdir, { recursive: true });
  await cp('src/options/options.html', `${outdir}/options.html`);
  await copyLibrary();
}

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await copyStatic();

if (watch) {
  const ctx = await context({
    ...options,
    plugins: [{ name: 'copy-static', setup: (b) => b.onEnd(() => copyStatic()) }],
  });
  await ctx.watch();
  console.log('Watching… (rechargez l’extension dans chrome://extensions après chaque build)');
} else {
  await build(options);
}
