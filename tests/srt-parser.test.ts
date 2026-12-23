import { describe, expect, it } from 'vitest';
import { cleanCueText, formatTimecode, parseSrt } from '../src/core/srt-parser';

const BASIC = `1
00:00:01,600 --> 00:00:04,200
Hello there.

2
00:00:05,900 --> 00:00:07,999
General Kenobi!
You are a bold one.

3
00:01:02,000 --> 00:01:03,500
Bye.
`;

describe('parseSrt', () => {
  it('parse les blocs, les temps en secondes et le texte multi-lignes', () => {
    const cues = parseSrt(BASIC);
    expect(cues).toHaveLength(3);
    expect(cues[0]).toEqual({ index: 0, start: 1.6, end: 4.2, text: 'Hello there.' });
    expect(cues[1]!.text).toBe('General Kenobi!\nYou are a bold one.');
    expect(cues[1]!.end).toBeCloseTo(7.999);
    expect(cues[2]!.start).toBe(62);
  });

  it('gère le BOM UTF-8 et les fins de ligne CRLF', () => {
    const cues = parseSrt('﻿' + BASIC.replace(/\n/g, '\r\n'));
    expect(cues).toHaveLength(3);
    expect(cues[0]!.text).toBe('Hello there.');
  });

  it('retire les balises HTML, les tags ASS et décode les entités', () => {
    const srt = `1\n00:00:01,000 --> 00:00:02,000\n{\\an8}<i>Rock &amp; roll</i>\n<font color="#ff0">baby</font>\n`;
    expect(parseSrt(srt)[0]!.text).toBe('Rock & roll\nbaby');
  });

  it('accepte le séparateur "." et les millisecondes courtes', () => {
    const cues = parseSrt('1\n0:00:01.5 --> 0:00:02.25\nShort ms\n');
    expect(cues[0]!.start).toBe(1.5);
    expect(cues[0]!.end).toBe(2.25);
  });

  it('accepte les blocs sans ligne vide de séparation ni index', () => {
    const srt = `00:00:01,000 --> 00:00:02,000\nA\n2\n00:00:03,000 --> 00:00:04,000\nB`;
    const cues = parseSrt(srt);
    expect(cues.map((c) => c.text)).toEqual(['A', 'B']);
  });

  it('ignore les coordonnées après le timecode', () => {
    const cues = parseSrt('1\n00:00:01,000 --> 00:00:02,000 X1:100 X2:200 Y1:10 Y2:20\nPositioned\n');
    expect(cues[0]!.text).toBe('Positioned');
  });

  it('ignore les blocs vides ou mal formés et trie par début', () => {
    const srt = `1\n00:00:10,000 --> 00:00:11,000\nLater\n\n2\nnot a timecode\nJunk\n\n3\n00:00:05,000 --> 00:00:06,000\n<i></i>\n\n4\n00:00:01,000 --> 00:00:02,000\nFirst\n`;
    const cues = parseSrt(srt);
    expect(cues.map((c) => c.text)).toEqual(['First', 'Later']);
    expect(cues.map((c) => c.index)).toEqual([0, 1]);
  });

  it('retourne une liste vide pour une entrée vide ou invalide', () => {
    expect(parseSrt('')).toEqual([]);
    expect(parseSrt('hello\nworld')).toEqual([]);
  });
});

describe('cleanCueText', () => {
  it('supprime les lignes devenues vides', () => {
    expect(cleanCueText('<i></i>\n  Hi  \n')).toBe('Hi');
  });
});

describe('formatTimecode', () => {
  it('formate en HH:MM:SS', () => {
    expect(formatTimecode(0)).toBe('00:00:00');
    expect(formatTimecode(754.9)).toBe('00:12:34');
    expect(formatTimecode(3723)).toBe('01:02:03');
    expect(formatTimecode(-5)).toBe('00:00:00');
  });
});
