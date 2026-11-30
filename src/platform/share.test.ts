import { describe, expect, it, vi } from 'vitest';
import { shareOrDownload, type ShareEnv } from './share.ts';

const file = () =>
  new File(['{}'], 'hanzi-srs-backup-2026-11-30.json', { type: 'application/json' });

function env(overrides: Partial<ShareEnv> = {}) {
  return {
    canShare: vi.fn(() => true),
    share: vi.fn(() => Promise.resolve()),
    download: vi.fn(),
    ...overrides,
  };
}

const rejectWith = (name: string) => () => Promise.reject(new DOMException('x', name));

describe('shareOrDownload', () => {
  it('uses the share sheet when it accepts files', async () => {
    const e = env();
    const f = file();
    expect(await shareOrDownload(f, {}, e)).toBe('shared');
    expect(e.share).toHaveBeenCalledWith({ files: [f], title: f.name });
    expect(e.download).not.toHaveBeenCalled();
  });

  it('downloads when the share sheet is missing or cannot take files', async () => {
    const noShare = env({ share: undefined, canShare: undefined });
    expect(await shareOrDownload(file(), {}, noShare)).toBe('downloaded');
    expect(noShare.download).toHaveBeenCalledOnce();

    const noFiles = env({ canShare: vi.fn(() => false) });
    expect(await shareOrDownload(file(), {}, noFiles)).toBe('downloaded');
    expect(noFiles.share).not.toHaveBeenCalled();
  });

  it('reports a cancelled share sheet and saves nothing', async () => {
    const e = env({ share: vi.fn(rejectWith('AbortError')) });
    expect(await shareOrDownload(file(), {}, e)).toBe('cancelled');
    expect(e.download).not.toHaveBeenCalled();
  });

  it('asks for another tap when the gesture expired, then falls back to a download', async () => {
    const e = env({ share: vi.fn(rejectWith('NotAllowedError')) });
    expect(await shareOrDownload(file(), {}, e)).toBe('needs-tap');
    expect(e.download).not.toHaveBeenCalled();
    expect(await shareOrDownload(file(), { retry: true }, e)).toBe('downloaded');
    expect(e.download).toHaveBeenCalledOnce();
  });

  it('falls back to a download on any other share failure', async () => {
    const e = env({ share: vi.fn(rejectWith('DataError')) });
    expect(await shareOrDownload(file(), {}, e)).toBe('downloaded');
  });
});
