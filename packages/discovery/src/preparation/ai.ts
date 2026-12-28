import { z } from 'zod';

export const aiModel = () => process.env.OPENAI_MODEL || 'gpt-4.1-mini';
export async function extractJson<T>(
  system: string,
  source: string,
  schema: z.ZodType<T>,
  model = aiModel()
) {
  if (!process.env.OPENAI_API_KEY) throw new Error('Configure OPENAI_API_KEY');
  const start = Date.now();
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(90000),
    body: JSON.stringify({
      model,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: source },
      ],
    }),
  });
  if (!response.ok)
    throw new Error(`Extraction provider failed (${response.status})`);
  const result = await response.json();
  if (result.choices?.[0]?.finish_reason !== 'stop')
    throw new Error('Incomplete extraction');
  return {
    data: schema.parse(JSON.parse(result.choices[0].message.content)),
    usage: result.usage ?? null,
    durationMs: Date.now() - start,
  };
}
export function normalizeEvidence(value: string) {
  return value
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐‑‒–—]/g, '-')
    .replace(/[•●▪◦]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
export function verifyEvidence(source: string, evidence: string) {
  const normalized = normalizeEvidence(evidence);
  return (
    normalized.length > 0 && normalizeEvidence(source).includes(normalized)
  );
}
