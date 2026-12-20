export function looksLikeHtmlResponse(rawText: string): boolean {
  const trimmed = rawText.trimStart();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('<') &&
    /^<(?:!doctype|html|head|body|title|pre|h1|h2|div|p|script)\b/i.test(trimmed)
  );
}

export function extractHtmlTitleOrSummary(rawHtml: string): string | null {
  const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) {
    const clean = titleMatch[1].replace(/\s+/g, ' ').trim();
    if (clean && clean.toLowerCase() !== 'error') {
      return clean;
    }
  }
  const h1Match = rawHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match?.[1]) {
    const clean = h1Match[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (clean) return clean;
  }
  return null;
}

export type SafeJsonParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; isHtml: boolean };

export function safeParseJsonText<T = unknown>(
  rawText: string,
  options?: { fallbackMessage?: string; status?: number }
): SafeJsonParseResult<T> {
  const trimmed = rawText.trim();
  const statusTag = options?.status ? ` (HTTP ${options.status})` : '';
  const fallback = options?.fallbackMessage || `Server returned an invalid response${statusTag}.`;

  if (!trimmed) {
    return { ok: false, error: fallback, isHtml: false };
  }

  if (looksLikeHtmlResponse(trimmed) || trimmed.startsWith('<')) {
    const summary = extractHtmlTitleOrSummary(trimmed);
    const error = summary
      ? `${summary}${statusTag}`
      : options?.status === 413
      ? 'Media payload is too large for this server endpoint (HTTP 413).'
      : `Service temporarily returned an HTML page instead of JSON${statusTag}.`;
    return { ok: false, error, isHtml: true };
  }

  try {
    return { ok: true, data: JSON.parse(trimmed) as T };
  } catch {
    return { ok: false, error: fallback, isHtml: false };
  }
}

export interface SafeResponseJsonResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  isHtml: boolean;
}

export async function safeReadResponseJson<T = unknown>(
  res: Response,
  contextLabel = 'Server request'
): Promise<SafeResponseJsonResult<T>> {
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return {
      ok: false,
      status: res.status || 0,
      error: `${contextLabel} failed while reading response${res.status ? ` (HTTP ${res.status})` : ''}.`,
      isHtml: false,
    };
  }

  const fallbackMsg =
    res.status === 429
      ? 'Server rate limit reached temporarily (HTTP 429).'
      : `${contextLabel} returned non-JSON data${res.status ? ` (HTTP ${res.status})` : ''}.`;

  const parsed = safeParseJsonText<T>(rawText, {
    status: res.status,
    fallbackMessage: fallbackMsg,
  });

  if (!parsed.ok) {
    return {
      ok: false,
      status: res.status,
      error: parsed.error,
      isHtml: parsed.isHtml,
    };
  }

  const record = parsed.data as Record<string, unknown> | null;
  const serverErr =
    record && typeof record === 'object' && typeof record.error === 'string'
      ? record.error
      : undefined;

  return {
    ok: res.ok,
    status: res.status,
    data: parsed.data,
    error: !res.ok ? serverErr || `${contextLabel} failed (HTTP ${res.status}).` : serverErr,
    isHtml: false,
  };
}

export function formatFriendlyNetworkError(err: unknown, fallbackMessage: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const trimmed = raw.trim();
  if (!trimmed) return fallbackMessage;

  if (
    /unexpected token\s*['"]?</i.test(trimmed) ||
    /not valid json/i.test(trimmed) ||
    looksLikeHtmlResponse(trimmed)
  ) {
    return fallbackMessage;
  }

  return trimmed;
}
