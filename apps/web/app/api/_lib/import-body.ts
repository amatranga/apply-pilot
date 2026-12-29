import { ImportError } from '@applypilot/discovery/imports/import-service';

export async function readImportBody(request: Request) {
  if (!request.body) throw new ImportError(400, 'Missing import body.');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1_500_000) {
        await reader.cancel();
        throw new ImportError(413, 'Import input exceeds size limit.');
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}
