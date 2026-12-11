import { formatFriendlyNetworkError, safeReadResponseJson } from './safeJson';

export type StockMediaType = 'image' | 'video';
export type StockMediaFilterType = 'all' | StockMediaType;
export type StockLicenseMode = 'all' | 'cc0';

export interface StockMediaItem {
  id: string;
  type: StockMediaType;
  title: string;
  author: string;
  license: string;
  isPublicDomainZero: boolean;
  source: string;
  width: number;
  height: number;
  duration?: number;
  mimeType: string;
  suggestedFilename: string;
  thumbUrl: string;
  previewUrl: string;
  downloadUrl: string;
}

export interface StockSearchResponse {
  items: StockMediaItem[];
  page: number;
  hasMore: boolean;
  sources: string[];
  query: string;
}

export const STOCK_QUICK_CATEGORIES = [
  'Nature',
  'Ocean',
  'City',
  'Sunset',
  'Space',
  'Abstract',
  'Tech',
  'Mountains',
  'Sky',
  'Forest',
] as const;

export function sanitizeStockFilename(
  rawTitle: string,
  mimeType?: string,
  type: StockMediaType = 'image'
): string {
  const base = rawTitle
    .replace(/^File:/i, '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);

  const safeBase = base || (type === 'video' ? 'stock_video' : 'stock_image');
  const mime = (mimeType || '').toLowerCase();
  let ext = type === 'video' ? 'mp4' : 'jpg';
  if (mime.includes('webm')) ext = 'webm';
  else if (mime.includes('png')) ext = 'png';
  else if (mime.includes('webp')) ext = 'webp';
  else if (mime.includes('gif')) ext = 'gif';
  else if (mime.includes('mp4')) ext = 'mp4';

  return `${safeBase}.${ext}`;
}

export async function searchStockMedia(params: {
  query: string;
  type?: StockMediaFilterType;
  license?: StockLicenseMode;
  page?: number;
  signal?: AbortSignal;
}): Promise<StockSearchResponse> {
  const cleanQuery = params.query.trim() || 'nature';
  const sp = new URLSearchParams({
    q: cleanQuery,
    type: params.type ?? 'all',
    license: params.license ?? 'all',
    page: String(Math.max(1, Math.min(20, Math.round(params.page ?? 1)))),
  });

  try {
    const res = await fetch(`/api/stock/search?${sp.toString()}`, {
      signal: params.signal,
    });
    const parsed = await safeReadResponseJson<StockSearchResponse>(res, 'Stock media search');
    if (!parsed.ok || !parsed.data) {
      throw new Error(parsed.error || 'Could not load copyright-free stock media.');
    }
    return {
      items: Array.isArray(parsed.data.items) ? parsed.data.items : [],
      page: parsed.data.page ?? 1,
      hasMore: Boolean(parsed.data.hasMore),
      sources: Array.isArray(parsed.data.sources) ? parsed.data.sources : [],
      query: parsed.data.query || cleanQuery,
    };
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      throw err;
    }
    throw new Error(formatFriendlyNetworkError(err, 'Could not fetch free stock media right now.'));
  }
}

export async function downloadStockItemAsFile(item: StockMediaItem): Promise<File> {
  const res = await fetch(item.previewUrl);
  if (!res.ok) {
    const parsedErr = await safeReadResponseJson<{ error?: string }>(res, 'Stock media download').catch(
      () => null
    );
    throw new Error(
      parsedErr?.error || `Stock download failed (HTTP ${res.status}). Try another item.`
    );
  }

  const blob = await res.blob();
  if (blob.size <= 0) {
    throw new Error('Downloaded stock file was empty.');
  }

  const resolvedType =
    blob.type && (blob.type.startsWith('image/') || blob.type.startsWith('video/'))
      ? blob.type
      : item.mimeType || (item.type === 'video' ? 'video/mp4' : 'image/jpeg');

  const safeName = sanitizeStockFilename(item.suggestedFilename || item.title, resolvedType, item.type);
  return new File([blob], safeName, { type: resolvedType });
}

export function triggerBrowserStockDownload(item: StockMediaItem): void {
  const a = document.createElement('a');
  a.href = item.downloadUrl;
  a.download = item.suggestedFilename;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
