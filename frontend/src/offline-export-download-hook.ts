export interface ExportSaveHandlers {
  saveExportBlob: (input: { filename: string; blob: Blob }) => Promise<{ ok: true; path: string } | { ok: false; cancelled: boolean; message?: string }>;
  onSaved?: (path: string) => void;
  onError?: (message: string) => void;
}

let handlers: ExportSaveHandlers | null = null;
let installed = false;

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

export function installExportDownloadHook(next: ExportSaveHandlers): void {
  handlers = next;
  if (installed) return;
  installed = true;
  const origCreate = document.createElement.bind(document);
  document.createElement = ((tagName: string, options?: ElementCreationOptions) => {
    const el = origCreate(tagName, options);
    if (tagName.toLowerCase() !== "a" || !handlers) return el;
    const anchor = el as HTMLAnchorElement;
    const origClick = anchor.click.bind(anchor);
    anchor.click = () => {
      const name = anchor.download?.toLowerCase() ?? "";
      if ((name.endsWith(".png") || name.endsWith(".svg")) && anchor.href.startsWith("blob:")) {
        void (async () => {
          const current = handlers;
          if (!current) return;
          const blob = await (await fetch(anchor.href)).blob();
          const result = await current.saveExportBlob({ filename: anchor.download, blob });
          URL.revokeObjectURL(anchor.href);
          if (result.ok) current.onSaved?.(result.path);
          else if (!result.cancelled && result.message) current.onError?.(result.message);
        })();
        return;
      }
      origClick();
    };
    return el;
  }) as typeof document.createElement;
}

export { blobToBase64 };
