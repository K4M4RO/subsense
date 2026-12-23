import { KIND_LABELS } from '../core/deck-model';
import { formatTimecode } from '../core/srt-parser';
import type { DeckItem, ProviderName } from '../core/types';
import type { RuntimeRequest, RuntimeResponse } from '../shared/messages';
import type { SyncResult } from '../google/sync';
import { deckToCsv, getDeck } from '../storage/deck';
import { getSessionDocState } from '../storage/session-doc';
import { getApiKeys, getSettings, saveApiKeys, saveSettings } from '../storage/settings';
import { clearAllSrt, listCachedSrt } from '../storage/srt-cache';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Les écritures du Deck passent par le service worker (seul écrivain). */
async function request<T>(req: RuntimeRequest): Promise<T> {
  const res = (await chrome.runtime.sendMessage(req)) as RuntimeResponse<T> | undefined;
  if (!res) throw new Error('Pas de réponse du service worker.');
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

async function loadForm(): Promise<void> {
  const [settings, keys] = await Promise.all([getSettings(), getApiKeys()]);
  $<HTMLInputElement>('key-groq').value = keys.groq;
  $<HTMLInputElement>('key-mistral').value = keys.mistral;
  $<HTMLInputElement>('key-opensubtitles').value = keys.opensubtitles;
  $<HTMLSelectElement>('provider').value = settings.provider;
  $<HTMLInputElement>('groq-model').value = settings.groqModel;
  $<HTMLInputElement>('mistral-model').value = settings.mistralModel;
  $<HTMLInputElement>('language').value = settings.subtitleLanguage;
  $<HTMLInputElement>('auto-pause').checked = settings.autoPause;
  $<HTMLInputElement>('show-button').checked = settings.showButton;
  $<HTMLInputElement>('google-client-id').value = settings.googleClientId;
  $('redirect-uri').textContent = chrome.identity.getRedirectURL();
}

async function saveForm(e: SubmitEvent): Promise<void> {
  e.preventDefault();
  await saveApiKeys({
    groq: $<HTMLInputElement>('key-groq').value.trim(),
    mistral: $<HTMLInputElement>('key-mistral').value.trim(),
    opensubtitles: $<HTMLInputElement>('key-opensubtitles').value.trim(),
  });
  await saveSettings({
    provider: $<HTMLSelectElement>('provider').value as ProviderName,
    groqModel: $<HTMLInputElement>('groq-model').value.trim(),
    mistralModel: $<HTMLInputElement>('mistral-model').value.trim(),
    subtitleLanguage: $<HTMLInputElement>('language').value.trim().toLowerCase() || 'en',
    autoPause: $<HTMLInputElement>('auto-pause').checked,
    showButton: $<HTMLInputElement>('show-button').checked,
    googleClientId: $<HTMLInputElement>('google-client-id').value.trim(),
  });
  const saved = $('saved');
  saved.hidden = false;
  setTimeout(() => (saved.hidden = true), 1800);
}

function cell(text: string, className?: string): HTMLTableCellElement {
  const td = document.createElement('td');
  td.textContent = text;
  if (className) td.className = className;
  return td;
}

function table(headers: string[], rows: HTMLTableRowElement[]): HTMLTableElement {
  const t = document.createElement('table');
  const head = t.createTHead().insertRow();
  for (const label of headers) {
    const th = document.createElement('th');
    th.textContent = label;
    head.append(th);
  }
  t.createTBody().append(...rows);
  return t;
}

function empty(text: string): HTMLElement {
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = text;
  return p;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Colonne « À apprendre » : terme + type + sens + règle, ou l'état de l'analyse. */
function learnCell(item: DeckItem): HTMLTableCellElement {
  const td = el('td', 'learn');
  if (item.enrichment === 'done' && item.term) {
    const head = el('div', 'term-row');
    head.append(el('span', 'term', item.term));
    if (item.kind) head.append(el('span', `kind kind-${item.kind}`, KIND_LABELS[item.kind]));
    td.append(head);
    if (item.meaning) td.append(el('div', 'meaning', item.meaning));
    if (item.note) td.append(el('div', 'note', item.note));
  } else if (item.enrichment === 'failed') {
    const retry = el('button', 'retry', '⚠ Réessayer');
    retry.type = 'button';
    retry.title = item.enrichError ?? 'Analyse échouée';
    retry.addEventListener('click', () => void request({ type: 'deck:retry', id: item.id }).catch(showDeckError));
    td.append(retry);
  } else {
    td.append(el('span', 'pending', '⏳ analyse…'));
  }
  return td;
}

function showDeckError(err: unknown): void {
  const status = $('deck-status');
  status.textContent = err instanceof Error ? err.message : String(err);
  status.hidden = false;
}

async function renderDeck(): Promise<void> {
  const deck = await getDeck();
  $('deck-count').textContent = `(${deck.length})`;
  const pending = deck.filter((d) => d.enrichment !== 'done' && d.enrichment !== 'failed').length;
  const failed = deck.filter((d) => d.enrichment === 'failed').length;
  $('deck-progress').textContent = [
    pending ? `${pending} en cours d’analyse` : '',
    failed ? `${failed} en échec` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  $('retry-all').hidden = failed === 0;
  const container = $('deck');
  if (deck.length === 0) {
    container.replaceChildren(empty('Aucun élément. Utilisez « + Deck » dans l’overlay.'));
    return;
  }
  const rows = [...deck].reverse().map((item) => {
    const tr = document.createElement('tr');
    const del = el('button', undefined, '✕');
    del.type = 'button';
    del.title = 'Supprimer';
    del.addEventListener('click', () => void request({ type: 'deck:remove', id: item.id }).catch(showDeckError));
    const actions = el('td');
    actions.append(del);

    const cue = el('td', 'cue');
    cue.append(el('div', undefined, item.cueText));
    if (item.explanation) {
      const details = el('details');
      details.append(el('summary', undefined, 'explication'), el('div', 'exp', item.explanation));
      cue.append(details);
    }
    tr.append(
      learnCell(item),
      cue,
      cell(item.origin === 'gemini' ? 'Gemini' : `${item.episodeTitle ?? item.episodeId}\n${formatTimecode(item.timecode)}`, 'ep'),
      actions,
    );
    return tr;
  });
  container.replaceChildren(table(['À apprendre', 'Réplique', 'Épisode', ''], rows));
}

function setGdocStatus(text: string, kind: '' | 'ok' | 'error' = ''): void {
  const status = $('gdoc-status');
  status.textContent = text;
  status.className = `muted ${kind}`.trim();
}

async function renderGdoc(): Promise<void> {
  const state = await getSessionDocState();
  const link = $<HTMLAnchorElement>('gdoc-link');
  if (!state) {
    link.hidden = true;
    setGdocStatus('Pas encore de Doc : le premier clic le crée dans votre Drive.');
    return;
  }
  link.href = `https://docs.google.com/document/d/${state.documentId}/edit`;
  link.hidden = false;
  setGdocStatus(
    state.lastSyncAt ? `Dernière mise à jour : ${new Date(state.lastSyncAt).toLocaleString('fr-FR')}` : 'Doc créé.',
  );
}

async function syncGdoc(button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  setGdocStatus('Mise à jour en cours… (une fenêtre de connexion Google peut s’ouvrir)');
  try {
    const r = await request<SyncResult>({ type: 'gdoc:sync' });
    await renderGdoc();
    const parts = [
      r.created ? 'Doc créé' : 'Doc mis à jour',
      `${r.written} élément${r.written === 1 ? '' : 's'} écrit${r.written === 1 ? '' : 's'}`,
      r.imported ? `${r.imported} mot${r.imported === 1 ? '' : 's'} de Gemini importé${r.imported === 1 ? '' : 's'}` : '',
    ].filter(Boolean);
    setGdocStatus(`✓ ${parts.join(' · ')}`, 'ok');
  } catch (err) {
    setGdocStatus(err instanceof Error ? err.message : String(err), 'error');
  } finally {
    button.disabled = false;
  }
}

async function renderCache(): Promise<void> {
  const entries = await listCachedSrt();
  const container = $('cache');
  if (entries.length === 0) {
    container.replaceChildren(empty('Aucun sous-titre en cache.'));
    return;
  }
  const rows = entries.map((e) => {
    const tr = document.createElement('tr');
    tr.append(
      cell(e.episodeId),
      cell(e.title ?? e.fileName ?? '—'),
      cell({ download: 'OpenSubtitles', local: 'Fichier local', library: 'Bibliothèque' }[e.source]),
      cell(`${e.sizeKb} Ko`),
      cell(new Date(e.savedAt).toLocaleDateString('fr-FR')),
    );
    return tr;
  });
  container.replaceChildren(table(['Netflix ID', 'Fichier', 'Source', 'Taille', 'Date'], rows));
}

async function exportCsv(): Promise<void> {
  const csv = deckToCsv(await getDeck());
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `subsense-deck-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

document.addEventListener('DOMContentLoaded', () => {
  void loadForm();
  void renderDeck();
  void renderCache();
  void renderGdoc();
  const syncButton = $<HTMLButtonElement>('gdoc-sync');
  syncButton.addEventListener('click', () => void syncGdoc(syncButton));
  $<HTMLFormElement>('settings-form').addEventListener('submit', (e) => void saveForm(e));
  $('export-csv').addEventListener('click', () => void exportCsv());
  $('retry-all').addEventListener('click', () => void request({ type: 'deck:retry' }).catch(showDeckError));
  // Reprend l'analyse des éléments restés en attente (clé ajoutée entre-temps, quota revenu…).
  void request({ type: 'deck:enrich' }).catch(() => {});
  $('clear-cache').addEventListener('click', async () => {
    if (!confirm('Supprimer tous les sous-titres en cache ?')) return;
    await clearAllSrt();
    await renderCache();
  });
  document.querySelectorAll<HTMLButtonElement>('[data-reveal]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const input = $<HTMLInputElement>(btn.dataset.reveal!);
      input.type = input.type === 'password' ? 'text' : 'password';
    }),
  );
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.deck) void renderDeck();
    if (Object.keys(changes).some((k) => k.startsWith('srt:'))) void renderCache();
  });
});
