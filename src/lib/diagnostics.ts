// Only fixed fields and narrowly validated dependency metadata enter operational logs.
export function dependencyCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(code) ? code : null;
}

export function dependencyStatus(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? status : null;
}

export function logDiagnostic(fields: Record<string, string | number | null>): void {
  // eslint-disable-next-line no-console
  console.error(JSON.stringify(fields));
}
