import { fetchGitHubCSS } from './user-styles';

describe('GitHub stylesheet imports', () => {
  const raw = 'https://raw.githubusercontent.com/owner/repo/refs/heads/main/theme.css';
  const signal = new AbortController().signal;

  afterEach(() => vi.unstubAllGlobals());

  it('keeps theme diagnostics local and omits the private URL and exception', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const marker = 'private-token';
    try {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error(marker)));
      await expect(fetchGitHubCSS(raw + marker, signal)).rejects.toThrow();
      expect(warn).toHaveBeenCalledWith({ code: 'theme-rejected', time: expect.any(String) });
      expect(JSON.stringify(warn.mock.calls)).not.toContain(marker);
    } finally {
      warn.mockRestore();
    }
  });

  it('only requests public HTTPS raw GitHub files', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    for (const url of [
      'not a URL',
      raw.replace('https:', 'http:'),
      raw.replace('.com', '.com.example'),
      'https://raw.githubusercontent.com/owner/repo/main',
      'blob:' + raw,
      raw.replace('https://', 'https://user@'),
      raw + '?token=private',
    ]) {
      await expect(fetchGitHubCSS(url, signal)).rejects.toThrow('GitHub');
    }
    expect(request).not.toHaveBeenCalled();
  });

  it('reads UTF-8 CSS without credentials, redirects or a referrer', async () => {
    const css = '.preview { font-family: "日本語"; }';
    const request = vi.fn().mockResolvedValue(new Response(css));
    vi.stubGlobal('fetch', request);
    expect(await fetchGitHubCSS(raw, signal)).toBe(css);
    expect(request).toHaveBeenCalledWith(
      raw,
      expect.objectContaining({
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      }),
    );
  });

  it('rejects missing files and limits the response by bytes even without a length header', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('Missing', { status: 404 }))
        .mockResolvedValueOnce(new Response('é'.repeat(50001))),
    );
    await expect(fetchGitHubCSS(raw, signal)).rejects.toThrow('load');
    await expect(fetchGitHubCSS(raw, signal)).rejects.toThrow('100 KB');
  });
});
