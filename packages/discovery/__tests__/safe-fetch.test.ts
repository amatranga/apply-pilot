import { describe, expect, it, vi } from 'vitest';
import {
  fetchPublicJobPage,
  publicIPv4,
  validateFetchUrl,
} from '../src/imports/safe-fetch';

const ok = {
  status: 200,
  contentType: 'text/html; charset=utf-8',
  body: '<html>job</html>',
};
const addr = { address: '8.8.8.8', family: 4 };
describe('bounded public-only import retrieval', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '172.16.2.1',
    '192.168.1.2',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '198.18.0.1',
    '192.0.2.3',
    '203.0.113.2',
    '198.51.100.4',
    '::1',
    '::ffff:127.0.0.1',
  ])('rejects nonpublic IP %s', (ip) => expect(publicIPv4(ip)).toBe(false));
  it.each([
    'file:///etc/passwd',
    'http://localhost',
    'http://127.0.0.1',
    'http://2130706433',
    'https://[::1]',
    'http://example.com:8080',
    'https://user:pass@example.com',
    'http://a.local',
    'http://host.internal',
  ])('rejects unsafe fetch URL %s', (url) =>
    expect(() => validateFetchUrl(url)).toThrow()
  );
  it('pins a checked public address and revalidates the redirect host', async () => {
    const resolve = vi
      .fn()
      .mockResolvedValueOnce([addr])
      .mockResolvedValueOnce([{ address: '1.1.1.1', family: 4 }]);
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        status: 302,
        contentType: '',
        body: '',
        location: 'https://second.example/job/123',
      })
      .mockResolvedValueOnce(ok);
    const result = await fetchPublicJobPage('https://first.example/job/123', {
      resolve,
      request,
    });
    expect(request.mock.calls.map((c) => [c[0].hostname, c[1]])).toEqual([
      ['first.example', '8.8.8.8'],
      ['second.example', '1.1.1.1'],
    ]);
    expect(result.finalUrl).toBe('https://second.example/job/123');
  });
  it('blocks mixed DNS answers and private redirects before making a connection', async () => {
    const request = vi.fn().mockResolvedValue({
      status: 302,
      contentType: '',
      body: '',
      location: 'http://private.example/job',
    });
    const resolve = vi
      .fn()
      .mockResolvedValueOnce([addr])
      .mockResolvedValueOnce([{ address: '10.0.0.1', family: 4 }]);
    await expect(
      fetchPublicJobPage('https://example.com', { resolve, request })
    ).rejects.toThrow('non-public');
    expect(request).toHaveBeenCalledTimes(1);
    request.mockClear();
    resolve.mockResolvedValue([addr, { address: '127.0.0.1', family: 4 }]);
    await expect(
      fetchPublicJobPage('https://example.com', { resolve, request })
    ).rejects.toThrow('non-public');
    expect(request).not.toHaveBeenCalled();
  });
  it('limits redirects, non-HTML content and oversized responses', async () => {
    const resolve = vi.fn().mockResolvedValue([addr]);
    const request = vi.fn().mockResolvedValue({
      status: 302,
      contentType: '',
      body: '',
      location: '/again',
    });
    await expect(
      fetchPublicJobPage('https://example.com', { resolve, request })
    ).rejects.toThrow('redirect limit');
    expect(request).toHaveBeenCalledTimes(4);
    request.mockResolvedValue({ ...ok, contentType: 'application/json' });
    await expect(
      fetchPublicJobPage('https://example.com', { resolve, request })
    ).rejects.toThrow('Unsupported');
    request.mockResolvedValue({ ...ok, body: 'a'.repeat(2_000_001) });
    await expect(
      fetchPublicJobPage('https://example.com', { resolve, request })
    ).rejects.toThrow('oversized');
  });
});
