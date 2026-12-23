/** Ouvre un sélecteur de fichier .srt et retourne son contenu (aucun appel réseau). */
export function pickLocalSrt(): Promise<{ text: string; fileName: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.srt,application/x-subrip,text/plain';
    input.style.display = 'none';
    input.addEventListener(
      'change',
      async () => {
        const file = input.files?.[0];
        input.remove();
        if (!file) return resolve(null);
        resolve({ text: await readTextWithFallback(file), fileName: file.name });
      },
      { once: true },
    );
    input.addEventListener('cancel', () => {
      input.remove();
      resolve(null);
    });
    document.body.appendChild(input);
    input.click();
  });
}

/** UTF-8 par défaut ; bascule en Windows-1252 si le fichier contient des caractères invalides. */
async function readTextWithFallback(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8').decode(buf);
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(buf) : utf8;
}
