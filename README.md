# subsense

*sub*titles + *sense*: understand every line of the series you watch, and keep what you learn.

A free and open-source Chrome / Edge extension (Manifest V3, TypeScript) for learning English with the series you watch on Netflix. Anyone can use it, adapt it or contribute: you bring your own API keys, and everything runs in your own browser.

Press `Alt+E` while watching and an overlay explains the current line of dialogue from a `.srt` file: a natural translation, what makes the line tricky (idiom, slang, joke, reference) and its register, in a few seconds, so you can get back to the episode. Lines you want to remember go to a **Deck**. An LLM pulls out the item worth learning (a word, an expression, or a sentence structure such as *"So do I"*), and the Deck can be synced to a **Google Doc** that an AI assistant (e.g. Gemini) uses to run English conversation practice sessions with you.

> **Language note:** the interface and the explanations are in **French**: the prompts target French speakers learning English. To use another language, edit the prompts in [`src/llm/prompt.ts`](src/llm/prompt.ts).

> Not affiliated with, endorsed by, or sponsored by Netflix.

## Features

- **Instant explanations** of the active subtitle line, streamed from **Groq** or **Mistral** (OpenAI-compatible APIs).
- **Navigation** between lines (`←` / `→`) without touching the video, plus optional auto-pause while the overlay is open.
- **Subtitles from three sources**, cached per episode:
  - a local library of `.srt` files bundled at build time (auto-detected by show / season / episode, no prompt);
  - a local `.srt` import;
  - an [OpenSubtitles](https://www.opensubtitles.com) download, only after you confirm it.
- **Enriched Deck**: `+ Deck` saves the line, then an LLM extracts the term, its type (word / expression / structure), a short French meaning and a usage note. CSV export for Anki.
- **Google Doc sync** for practice sessions with an AI assistant:
  - the extension creates its own Doc, with instructions for the assistant and a table of the words you are learning;
  - the assistant can add new words to a dedicated section, and the extension imports them into the Deck.

## What it does *not* do

- No video capture, no screen reading, no DRM circumvention, no modification of the Netflix player.
- The extension only **reads** `video.currentTime` and the episode title, and calls `pause()` / `play()` if auto-pause is on.
- Subtitles come only from `.srt` files **you** provide or explicitly download. They are never scraped from the page.

## Installation

Requirements: Node.js 20+ and a Chromium-based browser (Chrome, Edge…).

```bash
npm install
npm run build        # → dist/
```

1. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and select the `dist/` folder.
3. Click the extension icon to open the options page, then:
   - paste your API keys: [Groq](https://console.groq.com/keys) (free tier available) and/or [Mistral](https://console.mistral.ai/); optionally [OpenSubtitles](https://www.opensubtitles.com/consumers);
   - choose the provider;
   - click **Enregistrer** (Save).

If `Alt+E` is already taken in your browser, change it in `chrome://extensions/shortcuts`.

## Usage

| Action | Effect |
| --- | --- |
| New episode without subtitles | Prompt: download from OpenSubtitles (only after your click), import a local `.srt`, or skip |
| `Alt+E` or the small "E" button | Open / close the explanation of the current line |
| `←` / `→` | Previous / next line (the video does not move) |
| `Esc` | Close the overlay (and resume the video if it was auto-paused) |
| `+ Deck` | Save the line; the item to learn is extracted automatically |

### Bundled subtitle library (bring your own `.srt`)

Put your own, legally obtained `.srt` files in a `srt/` folder at the project root (sub-folders allowed), named with the show and episode:

```
srt/
  my-show-s01/
    My.Show.S01E01.en.srt
    My.Show.S01E02.en.srt
```

Run `npm run build` again: the files are copied into the extension and loaded automatically when the matching episode starts. The `srt/` folder is git-ignored. **Never commit subtitle files**: they are copyrighted.

### Google Doc sync (optional)

This lets an AI assistant run practice sessions from your Deck. You need your own Google OAuth client (free, about 20 minutes):

1. In [Google Cloud Console](https://console.cloud.google.com), create a project, then enable the **Google Docs API** and the **Google Drive API**.
2. Configure the **OAuth consent screen**:
   - audience: **External**;
   - add your own Google account as a **test user**.
3. Create an **OAuth client** of type **Web application**. As the authorized redirect URI, add the one shown in the extension's options page: `https://<your-extension-id>.chromiumapp.org/`.
4. Paste the **Client ID** in the options page and click **Enregistrer** (Save). The client secret is not needed.
5. Click **Mettre à jour le Doc** (Update the Doc).

The extension uses the `drive.file` scope: it can only access the files it creates itself, never the rest of your Drive.

The Doc has three parts:

- **Instructions for the assistant**: written once when the Doc is created. You can edit them freely.
- **1. Active Vocabulary**: rewritten from the Deck on every update.
- **2. Added by Gemini**: the assistant appends rows here. On the next update they are imported into the Deck, and only then is the section cleared.

A plain-text backup of the Doc is kept locally before each rewrite.

## Benchmark: Groq vs Mistral

```bash
cp .env.example .env   # then fill in GROQ_API_KEY and MISTRAL_API_KEY
npm run bench                         # 12 lines × 2 runs
npm run bench -- --runs 3 --show 3    # more runs + print the answers for the first 3 lines
npm run bench -- --groq-model a,b     # compare several models
```

For each provider and model, the benchmark reports:

- time to first token (median / p95);
- total latency (median / p95);
- characters per second;
- the share of answers that respect the short format.

## Development

```bash
npm run dev         # rebuild on change (reload the extension after each build)
npm test            # Vitest
npm run typecheck
```

```
src/core/        pure, tested logic: SRT parser, time lookup, navigation, episode state machine,
                 subtitle library, Deck model, enrichment queue, Google Doc structure
src/content/     content script: episode detection, video clock, keyboard, Shadow DOM UI
src/background/  service worker: the only context that reads API keys and makes network calls
src/llm/         provider interface + Groq / Mistral clients + prompts
src/google/      Google OAuth (chrome.identity) + Docs/Drive client + Doc sync
src/subtitles/   OpenSubtitles + local import
src/storage/     subtitle cache, Deck, settings, Doc state
src/options/     options page
scripts/         benchmark
```

## Security & privacy

- API keys are stored in `chrome.storage.local` and only used by the service worker. They are never exposed to the Netflix page.
- The Google access token is kept in session storage (memory only) and requested with the minimal `drive.file` scope.
- `.env` (used only by the benchmark) is git-ignored.
- No analytics and no third-party servers. The only network calls go to the APIs you configure: Groq, Mistral, OpenSubtitles and Google.

## License

[MIT](LICENSE)
