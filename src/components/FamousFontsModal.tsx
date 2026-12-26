import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { BUILTIN_FONT_FAMILIES, CustomFont } from '../types/editor';
import { AutoFontCategory, FAMOUS_FONTS_CATALOG } from '../utils/autoFonts';

interface FamousFontsModalProps {
  isOpen: boolean;
  onClose: () => void;
  customFonts: CustomFont[];
  hasSelectedTitle: boolean;
  onDownloadAutoFont: (familyOrUrl: string) => Promise<CustomFont | null>;
  onImportFonts?: (files: FileList) => Promise<CustomFont | null>;
  onRemoveCustomFont?: (fontId: string) => Promise<void> | void;
  onUseFont: (family: string) => void;
}

type FontTab = 'All' | 'Favorites' | 'My Fonts' | AutoFontCategory;

const FONT_FAVORITES_STORAGE_KEY = 'hblvidedit.fontFavorites.v1';

const CATEGORIES: FontTab[] = [
  'All',
  'Favorites',
  'My Fonts',
  'Display',
  'Sans',
  'Serif',
  'Script',
  'Mono',
  'Urdu & Arabic',
  'All Languages',
];

export function FamousFontsModal({
  isOpen,
  onClose,
  customFonts,
  hasSelectedTitle,
  onDownloadAutoFont,
  onImportFonts,
  onRemoveCustomFont,
  onUseFont,
}: FamousFontsModalProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<FontTab>('All');
  const [downloadingSet, setDownloadingSet] = useState<Set<string>>(new Set());
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [isImportingFiles, setIsImportingFiles] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [favoriteFontKeys, setFavoriteFontKeys] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(FONT_FAVORITES_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === 'string')
        : [];
    } catch {
      return [];
    }
  });
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(FONT_FAVORITES_STORAGE_KEY, JSON.stringify(favoriteFontKeys));
    } catch {
      // ignore storage quota errors
    }
  }, [favoriteFontKeys]);

  const favoriteSet = useMemo(() => new Set(favoriteFontKeys), [favoriteFontKeys]);

  const isFavoriteFont = (family: string) => favoriteSet.has(family.trim().toLowerCase());

  const toggleFavoriteFont = (family: string) => {
    const key = family.trim().toLowerCase();
    if (!key) return;
    setFavoriteFontKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const installedLower = useMemo(() => {
    const s = new Set<string>();
    for (const f of BUILTIN_FONT_FAMILIES) s.add(f.toLowerCase());
    for (const f of customFonts) s.add(f.family.toLowerCase());
    return s;
  }, [customFonts]);

  const filtered = useMemo(() => {
    if (category === 'My Fonts') return [];
    const q = search.trim().toLowerCase();
    return FAMOUS_FONTS_CATALOG.filter((item) => {
      if (category === 'Favorites') {
        if (!favoriteSet.has(item.family.toLowerCase())) return false;
      } else if (category !== 'All' && item.category !== category) {
        return false;
      }
      if (!q) return true;
      return (
        item.family.toLowerCase().includes(q) ||
        item.tag.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [search, category, favoriteSet]);

  const catalogLower = useMemo(
    () => new Set(FAMOUS_FONTS_CATALOG.map((item) => item.family.toLowerCase())),
    []
  );

  const favoriteExtraCustomFonts = useMemo(() => {
    if (category !== 'Favorites') return [];
    const q = search.trim().toLowerCase();
    const seen = new Set<string>();
    return customFonts.filter((f) => {
      const key = f.family.toLowerCase();
      if (catalogLower.has(key) || !favoriteSet.has(key) || seen.has(key)) return false;
      seen.add(key);
      if (!q) return true;
      return f.family.toLowerCase().includes(q) || f.fileName.toLowerCase().includes(q);
    });
  }, [category, search, customFonts, catalogLower, favoriteSet]);

  const filteredCustomFonts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customFonts;
    return customFonts.filter(
      (f) =>
        f.family.toLowerCase().includes(q) ||
        f.fileName.toLowerCase().includes(q)
    );
  }, [customFonts, search]);

  const unInstalledInView = useMemo(
    () => filtered.filter((item) => !installedLower.has(item.family.toLowerCase())),
    [filtered, installedLower]
  );

  // Lazily preview visible category fonts via Google Fonts stylesheet while modal is open
  useEffect(() => {
    if (!isOpen || filtered.length === 0) return;
    const familiesToPreview = filtered.slice(0, 18).map((f) => f.family);
    const params = familiesToPreview
      .map((name) => `family=${encodeURIComponent(name).replace(/%20/g, '+')}`)
      .join('&');
    const href = `https://fonts.googleapis.com/css2?${params}&display=swap`;

    let link = document.getElementById('framecut-font-preview-css') as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.id = 'framecut-font-preview-css';
      link.rel = 'stylesheet';
      document.head.appendChild(link);
    }
    if (link.href !== href) {
      link.href = href;
    }
  }, [isOpen, filtered]);

  if (!isOpen) return null;

  const handleSingleDownload = async (familyOrUrl: string, autoApply = false) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const key = familyOrUrl.trim().toLowerCase();
    setDownloadingSet((prev) => new Set(prev).add(key));
    try {
      const saved = await onDownloadAutoFont(familyOrUrl);
      if (saved) {
        setStatusMsg(`Downloaded & added "${saved.family}".`);
        if (autoApply) {
          onUseFont(saved.family);
          onClose();
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Failed to download ${familyOrUrl}`);
    } finally {
      setDownloadingSet((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const handleLocalFontFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !onImportFonts) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setIsImportingFiles(true);
    try {
      const added = await onImportFonts(fileList);
      if (added) {
        setStatusMsg(`Added "${added.family}" to My Fonts.`);
        setCategory('My Fonts');
      } else {
        setErrorMsg('Please select valid .ttf, .otf, .woff, or .woff2 font files.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not import font file.');
    } finally {
      setIsImportingFiles(false);
    }
  };

  const handleDownloadAllInView = async () => {
    if (unInstalledInView.length === 0 || batchProgress) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const queue = unInstalledInView.map((i) => i.family);
    setBatchProgress({ done: 0, total: queue.length });

    let done = 0;
    const batchSize = 3;
    for (let i = 0; i < queue.length; i += batchSize) {
      const chunk = queue.slice(i, i + batchSize);
      await Promise.all(
        chunk.map(async (fam) => {
          setDownloadingSet((prev) => new Set(prev).add(fam.toLowerCase()));
          try {
            await onDownloadAutoFont(fam);
          } catch {
            // continue remaining fonts
          } finally {
            setDownloadingSet((prev) => {
              const next = new Set(prev);
              next.delete(fam.toLowerCase());
              return next;
            });
            done++;
            setBatchProgress({ done, total: queue.length });
          }
        })
      );
    }

    setBatchProgress(null);
    setStatusMsg(`Finished downloading ${queue.length} fonts.`);
  };

  const trimmedSearch = search.trim();
  const isUrlInput = /^https?:\/\//i.test(trimmedSearch);
  const exactInCatalog =
    !isUrlInput &&
    FAMOUS_FONTS_CATALOG.some(
      (f) => f.family.toLowerCase() === trimmedSearch.toLowerCase()
    );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          if (onImportFonts && e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setIsDragOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDragOver(false);
          }
        }}
        onDrop={(e) => {
          setIsDragOver(false);
          if (onImportFonts && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            e.preventDefault();
            void handleLocalFontFiles(e.dataTransfer.files);
          }
        }}
        className={`w-full max-w-3xl max-h-[92dvh] bg-[#11141B] border rounded-xl shadow-2xl flex flex-col overflow-hidden transition-colors ${
          isDragOver ? 'border-cyan-400 ring-2 ring-cyan-400/40' : 'border-white/[0.1]'
        }`}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-blue-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                Fonts Library · Direct Download &amp; Add
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Download any Google Font or URL directly, or add local .ttf / .otf / .woff2 font files.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onImportFonts && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".ttf,.otf,.woff,.woff2"
                  className="hidden"
                  onChange={(e) => {
                    void handleLocalFontFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={isImportingFiles}
                  onClick={() => fileInputRef.current?.click()}
                  className="glow-btn px-3 py-1.5 rounded-lg text-xs font-medium text-cyan-200 hover:text-white bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 flex items-center gap-1.5 whitespace-nowrap"
                  title="Upload custom .ttf, .otf, .woff, or .woff2 font files"
                >
                  {isImportingFiles ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>Add Font File</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="glow-btn w-8 h-8 rounded-lg text-slate-400 hover:text-white border border-transparent flex items-center justify-center shrink-0"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search + Direct Download + Batch Action */}
        <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08] space-y-3 shrink-0 bg-[#0D1016]">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && trimmedSearch.length >= 2 && !exactInCatalog) {
                    e.preventDefault();
                    void handleSingleDownload(trimmedSearch, true);
                  }
                }}
                placeholder="Type any font name (e.g. Poppins, Gulzar) or paste font URL (.ttf/.woff2/Google Fonts)..."
                className="w-full pl-9 pr-3 py-2 text-xs text-slate-100 bg-[#0B0D11] border border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>

            {unInstalledInView.length > 0 && category !== 'My Fonts' && (
              <button
                type="button"
                onClick={() => void handleDownloadAllInView()}
                disabled={Boolean(batchProgress)}
                className="glow-btn-prism px-3.5 py-2 text-xs font-medium text-white disabled:opacity-60 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {batchProgress ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span className="font-mono">
                      {batchProgress.done}/{batchProgress.total}
                    </span>
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    <span>Download All ({unInstalledInView.length})</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Category Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto studio-scroll-thin pb-0.5">
            {CATEGORIES.map((cat) => {
              const active = category === cat;
              const isFavTab = cat === 'Favorites';
              const label =
                cat === 'My Fonts'
                  ? `My Fonts (${customFonts.length})`
                  : isFavTab
                    ? `Fav (${favoriteFontKeys.length})`
                    : cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`glow-btn px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 flex items-center gap-1 ${
                    active
                      ? isFavTab
                        ? 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                        : 'bg-[#1D2330] text-white border-transparent'
                      : isFavTab
                        ? 'text-amber-300/80 hover:text-amber-200 border-transparent'
                        : 'text-slate-400 hover:text-white border-transparent'
                  }`}
                >
                  {isFavTab && (
                    <Star
                      className={`w-3 h-3 ${
                        active || favoriteFontKeys.length > 0 ? 'fill-amber-400 text-amber-400' : ''
                      }`}
                    />
                  )}
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {statusMsg && (
            <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
              <span>{statusMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Font Grid */}
        <div className="flex-1 overflow-y-auto studio-scroll p-4 sm:p-5 space-y-3">
          {/* Direct Custom Google Font / URL lookup banner */}
          {trimmedSearch.length >= 2 && !exactInCatalog && (
            <div className="p-3 rounded-lg bg-blue-500/10 border border-blue-500/25 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-100 truncate">
                  {isUrlInput
                    ? `Direct Download from URL`
                    : `Direct Download “${trimmedSearch}”`}
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {isUrlInput
                    ? trimmedSearch
                    : 'Fetch directly from Google Fonts, save permanently & add to text'}
                </div>
              </div>
              {!isUrlInput && installedLower.has(trimmedSearch.toLowerCase()) ? (
                <button
                  type="button"
                  onClick={() => {
                    onUseFont(trimmedSearch);
                    onClose();
                  }}
                  className="glow-btn px-3 py-1.5 text-xs font-medium text-emerald-300 hover:text-white bg-emerald-500/15 border border-emerald-500/30 rounded-md shrink-0"
                >
                  {hasSelectedTitle ? 'Apply Font' : 'Add to Timeline'}
                </button>
              ) : (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={downloadingSet.has(trimmedSearch.toLowerCase())}
                    onClick={() => void handleSingleDownload(trimmedSearch, false)}
                    className="glow-btn px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white bg-[#0B0D11] border border-white/[0.12] disabled:opacity-60 rounded-md flex items-center gap-1.5 shrink-0"
                    title="Download and save to My Fonts"
                  >
                    {downloadingSet.has(trimmedSearch.toLowerCase()) ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    disabled={downloadingSet.has(trimmedSearch.toLowerCase())}
                    onClick={() => void handleSingleDownload(trimmedSearch, true)}
                    className="glow-btn-prism px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60 rounded-md flex items-center gap-1.5 shrink-0"
                    title="Download, add to library, and apply/insert immediately"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{hasSelectedTitle ? 'Download & Apply' : 'Download & Add'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {category === 'My Fonts' ? (
            filteredCustomFonts.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <p className="text-xs text-slate-400">
                  {trimmedSearch
                    ? `No saved fonts match "${trimmedSearch}".`
                    : 'No downloaded or uploaded fonts yet.'}
                </p>
                {onImportFonts && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="glow-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-cyan-200 bg-cyan-500/15 border border-cyan-400/30"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Add Font File (.ttf / .otf / .woff2)</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {filteredCustomFonts.map((font) => (
                  <div
                    key={font.id}
                    className="glow-card p-3 rounded-lg bg-[#161A23] border border-white/[0.07] flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div
                        className="text-sm font-medium text-slate-100 truncate"
                        style={{ fontFamily: `"${font.family}", sans-serif` }}
                      >
                        {font.family}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {font.fileName}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleFavoriteFont(font.family)}
                        title={isFavoriteFont(font.family) ? `Remove ${font.family} from favorites` : `Favorite ${font.family}`}
                        className={`glow-btn w-7 h-7 rounded-md border flex items-center justify-center shrink-0 ${
                          isFavoriteFont(font.family)
                            ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                            : 'bg-white/[0.04] text-slate-400 hover:text-amber-300 border-white/[0.08]'
                        }`}
                      >
                        <Star className={`w-3.5 h-3.5 ${isFavoriteFont(font.family) ? 'fill-amber-400 text-amber-400' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUseFont(font.family);
                          onClose();
                        }}
                        className="glow-btn px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:text-white bg-emerald-500/10 border border-emerald-500/25 rounded-md flex items-center gap-1 shrink-0"
                        title={hasSelectedTitle ? 'Apply to selected title' : 'Add title with this font'}
                      >
                        <Check className="w-3 h-3" />
                        <span>{hasSelectedTitle ? 'Apply' : 'Add'}</span>
                      </button>
                      {onRemoveCustomFont && (
                        <button
                          type="button"
                          onClick={() => void onRemoveCustomFont(font.id)}
                          title={`Remove ${font.family}`}
                          className="glow-btn w-7 h-7 rounded-md bg-white/[0.04] hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-white/[0.08] hover:border-rose-400/40 flex items-center justify-center shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : filtered.length === 0 && favoriteExtraCustomFonts.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              {category === 'Favorites'
                ? 'No favorite fonts yet. Click the ★ icon on any font to pin it here.'
                : `No matching presets. Use Direct Download above for "${trimmedSearch}", or click Add Font File.`}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {favoriteExtraCustomFonts.map((font) => (
                <div
                  key={`fav-custom-${font.id}`}
                  className="glow-card p-3 rounded-lg bg-[#161A23] border border-white/[0.07] flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className="text-sm font-medium text-slate-100 truncate"
                      style={{ fontFamily: `"${font.family}", sans-serif` }}
                    >
                      {font.family}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      My Fonts · {font.fileName}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleFavoriteFont(font.family)}
                      title={`Remove ${font.family} from favorites`}
                      className="glow-btn w-7 h-7 rounded-md bg-amber-500/20 text-amber-300 border border-amber-400/40 flex items-center justify-center shrink-0"
                    >
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onUseFont(font.family);
                        onClose();
                      }}
                      className="glow-btn px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:text-white bg-emerald-500/10 border border-emerald-500/25 rounded-md flex items-center gap-1 shrink-0"
                      title={hasSelectedTitle ? 'Apply to selected title' : 'Add title with this font'}
                    >
                      <Check className="w-3 h-3" />
                      <span>{hasSelectedTitle ? 'Apply' : 'Add'}</span>
                    </button>
                  </div>
                </div>
              ))}
              {filtered.map((item) => {
                const isInstalled = installedLower.has(item.family.toLowerCase());
                const isLoading = downloadingSet.has(item.family.toLowerCase());
                const isFav = isFavoriteFont(item.family);

                return (
                  <div
                    key={item.family}
                    className="glow-card p-3 rounded-lg bg-[#161A23] border border-white/[0.07] flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div
                        className="text-sm font-medium text-slate-100 truncate"
                        style={{ fontFamily: `"${item.family}", sans-serif` }}
                      >
                        {item.family}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {item.category} · {item.tag}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleFavoriteFont(item.family)}
                        title={isFav ? `Remove ${item.family} from favorites` : `Favorite ${item.family}`}
                        className={`glow-btn w-7 h-7 rounded-md border flex items-center justify-center shrink-0 ${
                          isFav
                            ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                            : 'bg-white/[0.04] text-slate-400 hover:text-amber-300 border-white/[0.08]'
                        }`}
                      >
                        <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
                      </button>

                      {isInstalled ? (
                        <button
                          type="button"
                          onClick={() => {
                            onUseFont(item.family);
                            onClose();
                          }}
                          className="glow-btn px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:text-white bg-emerald-500/10 border border-emerald-500/25 rounded-md flex items-center gap-1 shrink-0"
                          title={hasSelectedTitle ? 'Apply to selected title' : 'Add title with this font'}
                        >
                          <Check className="w-3 h-3" />
                          <span>{hasSelectedTitle ? 'Apply' : 'Add'}</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={isLoading}
                            onClick={() => void handleSingleDownload(item.family, false)}
                            className="glow-btn px-2 py-1.5 text-xs font-medium text-slate-200 bg-[#0B0D11] hover:text-white border border-white/[0.1] disabled:opacity-60 rounded-md flex items-center gap-1 shrink-0"
                            title={`Download ${item.family} and save permanently`}
                          >
                            {isLoading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            <span>{isLoading ? 'Saving' : 'Get'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isLoading}
                            onClick={() => void handleSingleDownload(item.family, true)}
                            className="glow-btn-prism px-2 py-1.5 text-xs font-medium text-white disabled:opacity-60 rounded-md flex items-center gap-1 shrink-0"
                            title={`Download & ${hasSelectedTitle ? 'apply' : 'add'} ${item.family}`}
                          >
                            <Plus className="w-3 h-3" />
                            <span>{hasSelectedTitle ? 'Apply' : 'Add'}</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
