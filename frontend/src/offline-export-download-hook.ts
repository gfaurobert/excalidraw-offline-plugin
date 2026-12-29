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


type SavePickerOptions = {
  suggestedName?: string;
};

function abortError(): DOMException {
  return new DOMException("The user aborted a request.", "AbortError");
}

async function chunkToBlob(chunk: unknown): Promise<Blob> {
  if (chunk instanceof Blob) return chunk;
  if (typeof chunk === "string") return new Blob([chunk]);
  if (chunk instanceof ArrayBuffer) return new Blob([chunk]);
  if (ArrayBuffer.isView(chunk)) return new Blob([chunk as BlobPart]);
  if (chunk && typeof chunk === "object" && "data" in chunk) {
    return chunkToBlob((chunk as { data: unknown }).data);
  }
  throw new Error("unsupported export data");
}

function installSaveFilePickerShim(): void {
  const picker = async (options?: SavePickerOptions) => {
    const filename = options?.suggestedName?.trim() || "drawing.png";
    let pending: Blob | null = null;
    let closed = false;
    return {
      kind: "file" as const,
      name: filename,
      getFile: async () => new File([], filename),
      createWritable: async () => ({
        write: async (chunk: unknown) => {
          pending = await chunkToBlob(chunk);
        },
        close: async () => {
          if (closed) return;
          closed = true;
          const current = handlers;
          if (!current || !pending) throw new Error("export data missing");
          const result = await current.saveExportBlob({ filename, blob: pending });
          if (result.ok) current.onSaved?.(result.path);
          else if (result.cancelled) throw abortError();
          else throw new Error(result.message || "export failed");
        },
        abort: async () => {
          closed = true;
          pending = null;
        },
      }),
    };
  };
  Object.defineProperty(window, "showSaveFilePicker", {
    configurable: true,
    writable: true,
    value: picker,
  });
}

export function installExportDownloadHook(next: ExportSaveHandlers): void {
  handlers = next;
  installSaveFilePickerShim();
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
