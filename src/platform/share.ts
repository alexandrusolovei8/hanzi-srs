// Getting a file out of the app: the system share sheet where it can take files (iOS: "Save to
// Files", AirDrop, Mail…), otherwise a regular download. Browser APIs are injected for tests.

export type ShareOutcome =
  /** The share sheet completed. */
  | 'shared'
  /** A download was started (no way to know whether the user kept it). */
  | 'downloaded'
  /** The user closed the share sheet: nothing was saved. */
  | 'cancelled'
  /**
   * The browser refused to open the share sheet because the tap that started the export is too
   * old (Safari requires a recent user gesture). Ask for another tap and call again with
   * `retry: true`.
   */
  | 'needs-tap';

export interface ShareEnv {
  readonly canShare: ((data: ShareData) => boolean) | undefined;
  readonly share: ((data: ShareData) => Promise<void>) | undefined;
  readonly download: (file: File) => void;
}

function errorName(e: unknown): string | undefined {
  return e instanceof Error || e instanceof DOMException ? e.name : undefined;
}

export async function shareOrDownload(
  file: File,
  { retry = false }: { readonly retry?: boolean } = {},
  env: ShareEnv = browserShareEnv(),
): Promise<ShareOutcome> {
  const data: ShareData = { files: [file], title: file.name };
  if (env.share && env.canShare?.(data)) {
    try {
      await env.share(data);
      return 'shared';
    } catch (e) {
      const name = errorName(e);
      if (name === 'AbortError') return 'cancelled';
      if (name === 'NotAllowedError' && !retry) return 'needs-tap';
      // Any other failure (or a second refusal): fall back to a download.
    }
  }
  env.download(file);
  return 'downloaded';
}

function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  // Revoking immediately can cancel the download in some browsers.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

export function browserShareEnv(): ShareEnv {
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return {
    canShare: nav && 'canShare' in nav ? (data) => nav.canShare(data) : undefined,
    share: nav && 'share' in nav ? (data) => nav.share(data) : undefined,
    download: downloadFile,
  };
}
