export const reply = <T>(body: T, options?: { status: number }) => ({
  body,
  status: options?.status ?? 200,
});
export const error = (message: string, status: number) =>
  reply({ error: message }, { status });
