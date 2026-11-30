import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import PptxGenJS from 'pptxgenjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface TextBlock {
  id: string;
  zh: string;
  en: string;
  x: number;
  y: number;
  w: number;
  h: number;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  bgColor: string;
  textColor: string;
  fontSizePx: number;
  align: 'left' | 'center' | 'right';
  enabled: boolean;
}

interface RawFragment {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
  centerY: number;
}

interface SlideItem {
  pageNum: number;
  width: number;
  height: number;
  origCanvas: HTMLCanvasElement;
  origImageDataUrl: string;
  cleanImageDataUrl: string;
  compositeImageDataUrl: string;
  viewMode: 'translated' | 'original';
  detectionMode: 'native' | 'vision_fallback';
  selectedBlockId: string | null;
  status: 'idle' | 'translating' | 'done' | 'error';
  errorMessage?: string;
  blocks: TextBlock[];
}

const STORAGE_KEYS = {
  accessCode: 'pdf_en_access_code',
  domainContext: 'pdf_en_domain_context',
  customBaseUrl: 'pdf_en_custom_base_url',
  customApiKey: 'pdf_en_custom_api_key',
  customModel: 'pdf_en_custom_model',
} as const;

const CJK_REGEX = /[\u4e00-\u9fa5]/;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function median(values: number[]): number {
  if (values.length === 0) return 255;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function extractMergedChineseBlocks(
  items: Array<Record<string, unknown>>,
  viewport: pdfjsLib.PageViewport
): TextBlock[] {
  const fragments: RawFragment[] = [];

  for (const raw of items) {
    if (typeof raw.str !== 'string' || !raw.str.trim()) continue;
    const transform = raw.transform as number[] | undefined;
    if (!Array.isArray(transform) || transform.length < 6) continue;

    const tx = pdfjsLib.Util.transform(viewport.transform, transform);
    const rawH = typeof raw.height === 'number' ? raw.height * viewport.scale : 0;
    const rawW = typeof raw.width === 'number' ? raw.width * viewport.scale : 0;
    const fontHeight = Math.hypot(tx[2], tx[3]) || rawH || 12;
    const h = Math.max(8, fontHeight * 1.18);
    const w = Math.max(4, rawW);
    const x = clamp(tx[4], 0, Math.max(0, viewport.width - 2));
    const y = clamp(tx[5] - fontHeight * 0.9, 0, Math.max(0, viewport.height - 2));

    fragments.push({
      str: raw.str,
      x,
      y,
      w: Math.min(w, viewport.width - x),
      h: Math.min(h, viewport.height - y),
      centerY: y + h / 2,
    });
  }

  // Group fragments into horizontal rows
  fragments.sort((a, b) => a.centerY - b.centerY || a.x - b.x);
  const rows: RawFragment[][] = [];

  for (const frag of fragments) {
    let matchedRow: RawFragment[] | null = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      const ref = row[0];
      const avgH = (ref.h + frag.h) / 2;
      if (Math.abs(frag.centerY - ref.centerY) < avgH * 0.4) {
        matchedRow = row;
        break;
      }
      if (frag.centerY - ref.centerY > avgH * 1.5) break;
    }
    if (matchedRow) {
      matchedRow.push(frag);
    } else {
      rows.push([frag]);
    }
  }

  const mergedGroups: Array<{ text: string; x: number; y: number; w: number; h: number }> = [];

  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let current = { ...row[0] };

    for (let i = 1; i < row.length; i++) {
      const next = row[i];
      const avgH = (current.h + next.h) / 2;
      const gap = next.x - (current.x + current.w);

      if (gap < avgH * 1.2) {
        const lastChar = current.str.slice(-1);
        const firstChar = next.str.slice(0, 1);
        const needSpace =
          gap > avgH * 0.22 && !CJK_REGEX.test(lastChar) && !CJK_REGEX.test(firstChar);
        const nextRight = Math.max(current.x + current.w, next.x + next.w);
        const nextTop = Math.min(current.y, next.y);
        const nextBottom = Math.max(current.y + current.h, next.y + next.h);

        current.str = `${current.str}${needSpace ? ' ' : ''}${next.str}`;
        current.x = Math.min(current.x, next.x);
        current.y = nextTop;
        current.w = nextRight - current.x;
        current.h = nextBottom - nextTop;
      } else {
        mergedGroups.push({
          text: current.str.trim(),
          x: current.x,
          y: current.y,
          w: current.w,
          h: current.h,
        });
        current = { ...next };
      }
    }

    mergedGroups.push({
      text: current.str.trim(),
      x: current.x,
      y: current.y,
      w: current.w,
      h: current.h,
    });
  }

  // Keep only blocks containing Chinese characters
  const chineseBlocks = mergedGroups.filter((g) => CJK_REGEX.test(g.text));

  return chineseBlocks.map((g, idx) => {
    const xPct = Number(((g.x / viewport.width) * 100).toFixed(2));
    const yPct = Number(((g.y / viewport.height) * 100).toFixed(2));
    const wPct = Number(((g.w / viewport.width) * 100).toFixed(2));
    const hPct = Number(((g.h / viewport.height) * 100).toFixed(2));

    return {
      id: `b${idx + 1}`,
      zh: g.text,
      en: '',
      x: g.x,
      y: g.y,
      w: g.w,
      h: g.h,
      xPct,
      yPct,
      wPct,
      hPct,
      bgColor: 'rgb(255, 255, 255)',
      textColor: '#111827',
      fontSizePx: Math.max(10, Math.round(g.h * 0.72)),
      align: 'left',
      enabled: true,
    };
  });
}

function sampleSurroundingBg(
  imageData: ImageData,
  bx: number,
  by: number,
  bw: number,
  bh: number
): { bgColor: string; textColor: string } {
  const { width, height, data } = imageData;
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  const pushPixel = (px: number, py: number) => {
    const cx = clamp(Math.round(px), 0, width - 1);
    const cy = clamp(Math.round(py), 0, height - 1);
    const offset = (cy * width + cx) * 4;
    rs.push(data[offset]);
    gs.push(data[offset + 1]);
    bs.push(data[offset + 2]);
  };

  const stepX = Math.max(1, Math.floor(bw / 18));
  const stepY = Math.max(1, Math.floor(bh / 10));

  // Sample outer perimeter ring 3px ~ 5px away from the bounding box
  for (const d of [3, 4, 5]) {
    for (let x = bx; x <= bx + bw; x += stepX) {
      pushPixel(x, by - d);
      pushPixel(x, by + bh + d);
    }
    for (let y = by; y <= by + bh; y += stepY) {
      pushPixel(bx - d, y);
      pushPixel(bx + bw + d, y);
    }
  }

  const r = median(rs);
  const g = median(gs);
  const b = median(bs);
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;

  return {
    bgColor: `rgb(${r}, ${g}, ${b})`,
    textColor: luminance > 152 ? '#111827' : '#FFFFFF',
  };
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let currentLine = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${currentLine} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        currentLine = candidate;
      } else {
        lines.push(currentLine);
        currentLine = words[i];
      }
    }
    lines.push(currentLine);
  }

  return lines.length > 0 ? lines : [text];
}

function autoFitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  boxW: number,
  boxH: number,
  isBold: boolean
): number {
  const startPx = Math.max(10, Math.round(boxH * 0.72));
  const minPx = 8;
  const maxW = Math.max(16, boxW * 1.04);
  const maxH = Math.max(12, boxH * 1.18);

  for (let size = startPx; size >= minPx; size -= 1) {
    ctx.font = `${isBold ? 600 : 500} ${size}px Inter, Arial, sans-serif`;
    const lines = wrapTextLines(ctx, text, maxW);
    const lineHeight = size * 1.18;
    const totalH = lines.length * lineHeight;
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width), 0);
    if (totalH <= maxH && widest <= maxW) {
      return size;
    }
  }

  return minPx;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
  ctx.fill();
}

function rebuildSlideVisuals(item: SlideItem, recalcFont = false): void {
  const { width, height, origCanvas } = item;
  const origCtx = origCanvas.getContext('2d');
  if (!origCtx) return;

  const origImageData = origCtx.getImageData(0, 0, width, height);

  // 1. Clean erased canvas
  const cleanCanvas = document.createElement('canvas');
  cleanCanvas.width = width;
  cleanCanvas.height = height;
  const cleanCtx = cleanCanvas.getContext('2d');
  if (!cleanCtx) return;

  cleanCtx.drawImage(origCanvas, 0, 0);

  for (const block of item.blocks) {
    const sample = sampleSurroundingBg(origImageData, block.x, block.y, block.w, block.h);
    block.bgColor = sample.bgColor;
    block.textColor = sample.textColor;

    if (recalcFont && block.en.trim()) {
      const isBold = block.h / height > 0.032;
      block.fontSizePx = autoFitFontSize(cleanCtx, block.en, block.w, block.h, isBold);
    }

    if (block.enabled) {
      const pad = 2;
      const rx = clamp(block.x - pad, 0, width);
      const ry = clamp(block.y - pad, 0, height);
      const rw = Math.min(width - rx, block.w + pad * 2);
      const rh = Math.min(height - ry, block.h + pad * 2);
      const radius = Math.min(8, Math.max(2, block.h * 0.18));

      cleanCtx.fillStyle = block.bgColor;
      drawRoundedRect(cleanCtx, rx, ry, rw, rh, radius);
    }
  }

  item.cleanImageDataUrl = cleanCanvas.toDataURL('image/jpeg', 0.9);

  // 2. Full composite canvas (for 16:9 print PDF export)
  const compCanvas = document.createElement('canvas');
  compCanvas.width = width;
  compCanvas.height = height;
  const compCtx = compCanvas.getContext('2d');
  if (!compCtx) return;

  compCtx.drawImage(cleanCanvas, 0, 0);

  for (const block of item.blocks) {
    if (!block.enabled || !block.en.trim()) continue;
    const isBold = block.h / height > 0.032;
    const fontSize = Math.max(8, block.fontSizePx);
    compCtx.font = `${isBold ? 600 : 500} ${fontSize}px Inter, Arial, sans-serif`;
    compCtx.fillStyle = block.textColor;
    compCtx.textBaseline = 'middle';

    const lines = wrapTextLines(compCtx, block.en, Math.max(16, block.w * 1.06));
    const lineHeight = fontSize * 1.18;
    const totalTextH = lines.length * lineHeight;
    const startY = block.y + block.h / 2 - totalTextH / 2 + lineHeight / 2;

    if (block.align === 'center') {
      compCtx.textAlign = 'center';
    } else if (block.align === 'right') {
      compCtx.textAlign = 'right';
    } else {
      compCtx.textAlign = 'left';
    }

    const drawX =
      block.align === 'center'
        ? block.x + block.w / 2
        : block.align === 'right'
          ? block.x + block.w
          : block.x;

    lines.forEach((line, idx) => {
      compCtx.fillText(line, drawX, startY + idx * lineHeight);
    });
  }

  item.compositeImageDataUrl = compCanvas.toDataURL('image/jpeg', 0.92);
}

export function initPdfTranslator(): void {
  const root = document.getElementById('pdf-en-app');
  if (!root || root.dataset.initialized === 'true') return;
  root.dataset.initialized = 'true';

  const dropzone = document.getElementById('pdf-dropzone') as HTMLElement | null;
  const fileInput = document.getElementById('pdf-file-input') as HTMLInputElement | null;
  const fileMetaEl = document.getElementById('pdf-file-meta') as HTMLElement | null;
  const accessCodeInput = document.getElementById('access-code-input') as HTMLInputElement | null;
  const domainContextInput = document.getElementById('domain-context-input') as HTMLInputElement | null;
  const customBaseUrlInput = document.getElementById('custom-base-url') as HTMLInputElement | null;
  const customApiKeyInput = document.getElementById('custom-api-key') as HTMLInputElement | null;
  const customModelInput = document.getElementById('custom-model') as HTMLInputElement | null;
  const startBtn = document.getElementById('start-translate-btn') as HTMLButtonElement | null;
  const exportPptxBtn = document.getElementById('export-pptx-btn') as HTMLButtonElement | null;
  const exportPdfBtn = document.getElementById('export-pdf-btn') as HTMLButtonElement | null;
  const progressWrap = document.getElementById('translate-progress-wrap') as HTMLElement | null;
  const progressText = document.getElementById('translate-progress-text') as HTMLElement | null;
  const progressPct = document.getElementById('translate-progress-pct') as HTMLElement | null;
  const progressBar = document.getElementById('translate-progress-bar') as HTMLElement | null;
  const workspaceEl = document.getElementById('slides-workspace') as HTMLElement | null;
  const emptyWorkspaceEl = document.getElementById('empty-workspace') as HTMLElement | null;
  const printDeckEl = document.getElementById('print-slides-deck') as HTMLElement | null;

  if (!dropzone || !fileInput || !startBtn || !workspaceEl || !exportPptxBtn || !exportPdfBtn) {
    return;
  }

  let currentFileName = 'catalog';
  let totalPages = 0;
  let items: SlideItem[] = [];
  let isRunning = false;

  if (accessCodeInput) accessCodeInput.value = localStorage.getItem(STORAGE_KEYS.accessCode) ?? '';
  if (domainContextInput) {
    domainContextInput.value =
      localStorage.getItem(STORAGE_KEYS.domainContext) ||
      'Shared E-Bike / Hardware Product Specification';
  }
  if (customBaseUrlInput) customBaseUrlInput.value = localStorage.getItem(STORAGE_KEYS.customBaseUrl) ?? '';
  if (customApiKeyInput) customApiKeyInput.value = localStorage.getItem(STORAGE_KEYS.customApiKey) ?? '';
  if (customModelInput) customModelInput.value = localStorage.getItem(STORAGE_KEYS.customModel) ?? '';

  const bindPersist = (el: HTMLInputElement | null, key: string) => {
    el?.addEventListener('input', () => localStorage.setItem(key, el.value));
  };
  bindPersist(accessCodeInput, STORAGE_KEYS.accessCode);
  bindPersist(domainContextInput, STORAGE_KEYS.domainContext);
  bindPersist(customBaseUrlInput, STORAGE_KEYS.customBaseUrl);
  bindPersist(customApiKeyInput, STORAGE_KEYS.customApiKey);
  bindPersist(customModelInput, STORAGE_KEYS.customModel);

  const getSelectedMode = (): 'preview3' | 'all' => {
    const checked = document.querySelector('input[name="translate-scope"]:checked') as HTMLInputElement | null;
    return checked?.value === 'preview3' ? 'preview3' : 'all';
  };

  const updateProgress = (completed: number, total: number, label: string) => {
    if (!progressWrap || !progressText || !progressPct || !progressBar) return;
    progressWrap.classList.remove('hidden');
    const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
    progressText.textContent = label;
    progressPct.textContent = `${pct}%`;
    progressBar.style.width = `${pct}%`;
  };

  const syncExportButtons = () => {
    const hasDone = items.some((it) => it.status === 'done');
    exportPptxBtn.disabled = !hasDone || isRunning;
    exportPdfBtn.disabled = !hasDone || isRunning;
    startBtn.disabled = items.length === 0 || isRunning;
  };

  const getRequestConfig = () => ({
    domainContext:
      domainContextInput?.value.trim() || 'Shared E-Bike / Hardware Product Specification',
    accessCode: accessCodeInput?.value.trim() || '',
    customApi: {
      baseUrl: customBaseUrlInput?.value.trim() || undefined,
      apiKey: customApiKeyInput?.value.trim() || undefined,
      model: customModelInput?.value.trim() || undefined,
    },
  });

  async function requestSlideTranslation(item: SlideItem): Promise<void> {
    const cfg = getRequestConfig();
    const textBlocksPayload = item.blocks.map((b) => ({
      id: b.id,
      text: b.zh,
      x: b.xPct,
      y: b.yPct,
      w: b.wPct,
      h: b.hPct,
    }));

    const res = await fetch('/api/translate-slide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: item.origImageDataUrl,
        textBlocks: textBlocksPayload,
        pageNum: item.pageNum,
        totalPages,
        domainContext: cfg.domainContext,
        accessCode: cfg.accessCode,
        customApi:
          cfg.customApi.apiKey || cfg.customApi.baseUrl || cfg.customApi.model
            ? cfg.customApi
            : undefined,
      }),
    });

    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody.error) msg = errBody.error;
      } catch {
        if (res.status === 404) {
          msg = '接口 /api/translate-slide 未找到（本地请用 npx wrangler pages dev dist 或部署到 Cloudflare Pages）';
        }
      }
      throw new Error(msg);
    }

    const data = (await res.json()) as {
      mode?: 'text_blocks' | 'vision_fallback';
      translations?: Array<{ id: string; en: string }>;
      detectedBlocks?: Array<{ id: string; zh: string; en: string; x: number; y: number; w: number; h: number }>;
    };

    if (data.mode === 'vision_fallback' && Array.isArray(data.detectedBlocks)) {
      item.detectionMode = 'vision_fallback';
      item.blocks = data.detectedBlocks.map((db, idx) => {
        const x = (db.x / 100) * item.width;
        const y = (db.y / 100) * item.height;
        const w = (db.w / 100) * item.width;
        const h = (db.h / 100) * item.height;
        return {
          id: db.id || `v${idx + 1}`,
          zh: db.zh,
          en: db.en,
          x,
          y,
          w,
          h,
          xPct: db.x,
          yPct: db.y,
          wPct: db.w,
          hPct: db.h,
          bgColor: 'rgb(255, 255, 255)',
          textColor: '#111827',
          fontSizePx: Math.max(10, Math.round(h * 0.72)),
          align: 'left',
          enabled: true,
        };
      });
    } else if (Array.isArray(data.translations)) {
      const map = new Map(data.translations.map((t) => [t.id, t.en]));
      item.blocks.forEach((b) => {
        const en = map.get(b.id);
        if (typeof en === 'string' && en.trim()) {
          b.en = en.trim();
        }
      });
    }

    if (!item.selectedBlockId && item.blocks.length > 0) {
      item.selectedBlockId = item.blocks[0].id;
    }

    rebuildSlideVisuals(item, true);
  }

  function renderSlideCard(item: SlideItem): HTMLElement {
    const card = document.createElement('article');
    card.dataset.page = String(item.pageNum);
    card.className =
      'rounded-2xl border border-zinc-200/90 dark:border-white/[0.08] bg-white/95 dark:bg-[#111115]/90 p-4 sm:p-6 shadow-sm shadow-zinc-200/40 dark:shadow-none';

    const statusBadge = (() => {
      if (item.status === 'translating') {
        return '<span class="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-300"><span class="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse"></span>原位翻译中...</span>';
      }
      if (item.status === 'done') {
        const activeCount = item.blocks.filter((b) => b.enabled).length;
        return `<span class="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"><span class="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>已替换 ${activeCount}/${item.blocks.length} 块 · 点击画布文本可直接微调</span>`;
      }
      if (item.status === 'error') {
        return '<span class="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-0.5 text-[11px] font-medium text-red-600 dark:text-red-400">识别失败</span>';
      }
      return `<span class="inline-flex items-center gap-1.5 rounded-full border border-zinc-300/80 dark:border-white/[0.1] bg-zinc-100 dark:bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">${
        item.blocks.length > 0 ? `已提取 ${item.blocks.length} 个中文块` : '纯图页（翻译时将启用视觉定位兜底）'
      }</span>`;
    })();

    const selectedBlock =
      item.blocks.find((b) => b.id === item.selectedBlockId) ?? item.blocks[0] ?? null;

    card.innerHTML = `
      <!-- Card Header -->
      <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-200/70 dark:border-white/[0.07]">
        <div class="flex flex-wrap items-center gap-2.5">
          <span class="font-mono text-xs font-semibold text-zinc-900 dark:text-white">
            Slide ${String(item.pageNum).padStart(2, '0')} / ${String(totalPages).padStart(2, '0')}
          </span>
          ${statusBadge}
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <div class="inline-flex rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-100/80 dark:bg-white/[0.04] p-0.5 text-[11px]">
            <button
              type="button"
              data-view-mode="translated"
              class="rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                item.viewMode === 'translated'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }"
            >
              原位英文预览
            </button>
            <button
              type="button"
              data-view-mode="original"
              class="rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                item.viewMode === 'original'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }"
            >
              原图对比
            </button>
          </div>

          <button
            type="button"
            data-retry-page="${item.pageNum}"
            class="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-3 py-1.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-300 hover:border-emerald-500/50 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors cursor-pointer disabled:opacity-40"
            ${item.status === 'translating' ? 'disabled' : ''}
          >
            <span>↻ 单页重试</span>
          </button>
        </div>
      </div>

      ${
        item.status === 'error'
          ? `
        <div class="mt-4 rounded-xl border border-red-500/30 bg-red-500/[0.06] px-4 py-3 text-xs text-red-700 dark:text-red-300">
          <span class="font-semibold">翻译失败：</span>${escapeHtml(item.errorMessage || '未知错误')}
        </div>
      `
          : ''
      }

      <!-- Full-Width 16:9 In-Place Canvas Stage -->
      <div class="mt-4">
        <div
          class="relative w-full overflow-hidden rounded-xl border border-zinc-200/90 dark:border-white/[0.1] bg-zinc-100 dark:bg-black/40 shadow-inner"
          style="aspect-ratio: ${item.width} / ${item.height}; container-type: size;"
          data-stage
        >
          <img
            src="${item.viewMode === 'original' ? item.origImageDataUrl : item.cleanImageDataUrl || item.origImageDataUrl}"
            alt="Slide ${item.pageNum}"
            class="block h-full w-full object-fill select-none pointer-events-none"
          />

          ${
            item.viewMode === 'translated'
              ? item.blocks
                  .map((block) => {
                    const isSelected = selectedBlock?.id === block.id;
                    const fontCqh = ((block.fontSizePx / Math.max(1, item.height)) * 100).toFixed(3);
                    const isBold = block.h / Math.max(1, item.height) > 0.032;
                    const alignClass =
                      block.align === 'center'
                        ? 'text-center justify-center'
                        : block.align === 'right'
                          ? 'text-right justify-end'
                          : 'text-left justify-start';

                    if (!block.enabled) {
                      return `
                        <button
                          type="button"
                          data-select-block="${block.id}"
                          title="已取消替换（点击可恢复）：${escapeHtml(block.zh)}"
                          style="left:${block.xPct}%;top:${block.yPct}%;width:${block.wPct}%;height:${block.hPct}%;"
                          class="absolute flex items-center rounded border border-dashed ${
                            isSelected
                              ? 'border-amber-400 bg-amber-500/15'
                              : 'border-amber-400/40 hover:border-amber-400 bg-transparent'
                          } cursor-pointer transition-colors"
                        ></button>
                      `;
                    }

                    const displayText = block.en || (item.status === 'done' ? block.zh : '');

                    return `
                      <div
                        data-select-block="${block.id}"
                        data-block-box="${block.id}"
                        role="button"
                        tabindex="0"
                        title="${escapeHtml(block.zh)}"
                        style="left:${block.xPct}%;top:${block.yPct}%;width:${block.wPct}%;min-height:${block.hPct}%;color:${block.textColor};font-size:${fontCqh}cqh;line-height:1.18;"
                        class="absolute flex items-center ${alignClass} rounded px-[2px] ${
                          isBold ? 'font-semibold' : 'font-medium'
                        } cursor-pointer transition-shadow ${
                          isSelected
                            ? 'ring-2 ring-emerald-400 ring-offset-1 ring-offset-transparent bg-emerald-500/[0.08]'
                            : 'hover:ring-1 hover:ring-emerald-400/70'
                        }"
                      >
                        <span class="w-full break-words">${escapeHtml(displayText)}</span>
                      </div>
                    `;
                  })
                  .join('')
              : ''
          }
        </div>
      </div>

      <!-- Selected Block Inline Inspector -->
      ${
        selectedBlock
          ? `
        <div class="mt-4 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/90 dark:bg-white/[0.025] p-3.5 sm:p-4" data-inspector>
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-200/70 dark:border-white/[0.06]">
            <div class="flex items-center gap-2 min-w-0">
              <span class="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                ${escapeHtml(selectedBlock.id)}
              </span>
              <span class="truncate text-xs text-zinc-500 dark:text-zinc-400">
                原文：<strong class="font-medium text-zinc-800 dark:text-zinc-200">${escapeHtml(selectedBlock.zh)}</strong>
              </span>
            </div>

            <label class="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                data-toggle-skip="${selectedBlock.id}"
                ${!selectedBlock.enabled ? 'checked' : ''}
                class="accent-amber-500 rounded"
              />
              <span>取消替换此块（保留原图文字）</span>
            </label>
          </div>

          <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-center">
            <div class="sm:col-span-7">
              <input
                type="text"
                data-edit-en="${selectedBlock.id}"
                value="${escapeHtml(selectedBlock.en)}"
                placeholder="输入英文译文（点击右侧按钮可调字号）..."
                class="w-full rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-black/40 px-3 py-1.5 text-xs font-medium text-zinc-950 dark:text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div class="sm:col-span-5 flex flex-wrap items-center justify-between sm:justify-end gap-2">
              <div class="inline-flex items-center rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-black/30">
                <button type="button" data-font-delta="-1" class="px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-emerald-500 cursor-pointer">A-</button>
                <span class="px-2 font-mono text-[11px] text-zinc-500 dark:text-zinc-400" data-font-readout>${selectedBlock.fontSizePx}px</span>
                <button type="button" data-font-delta="1" class="px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-emerald-500 cursor-pointer">A+</button>
              </div>

              <div class="inline-flex rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-black/30 p-0.5 text-[11px]">
                <button type="button" data-align="left" class="px-2 py-0.5 rounded ${selectedBlock.align === 'left' ? 'bg-zinc-200 dark:bg-white/15 font-semibold' : ''} cursor-pointer">左</button>
                <button type="button" data-align="center" class="px-2 py-0.5 rounded ${selectedBlock.align === 'center' ? 'bg-zinc-200 dark:bg-white/15 font-semibold' : ''} cursor-pointer">中</button>
                <button type="button" data-align="right" class="px-2 py-0.5 rounded ${selectedBlock.align === 'right' ? 'bg-zinc-200 dark:bg-white/15 font-semibold' : ''} cursor-pointer">右</button>
              </div>
            </div>
          </div>

          ${
            item.blocks.length > 1
              ? `
            <div class="mt-3 pt-2.5 border-t border-zinc-200/60 dark:border-white/[0.06] flex flex-wrap items-center gap-1.5">
              <span class="font-mono text-[10px] text-zinc-400 mr-1">快速切换块：</span>
              ${item.blocks
                .map(
                  (b) => `
                <button
                  type="button"
                  data-select-block="${b.id}"
                  class="rounded px-1.5 py-0.5 font-mono text-[10px] border transition-colors cursor-pointer ${
                    b.id === selectedBlock.id
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold'
                      : b.enabled
                        ? 'border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.03] text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 line-through'
                  }"
                >
                  ${escapeHtml(b.id)}
                </button>
              `
                )
                .join('')}
            </div>
          `
              : ''
          }
        </div>
      `
          : ''
      }
    `;

    // Bind events
    card.querySelectorAll('[data-view-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        item.viewMode = (btn as HTMLElement).dataset.viewMode === 'original' ? 'original' : 'translated';
        refreshSingleCard(item);
      });
    });

    card.querySelector(`[data-retry-page="${item.pageNum}"]`)?.addEventListener('click', () => {
      void translateSingleItem(item);
    });

    card.querySelectorAll('[data-select-block]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const blockId = (el as HTMLElement).dataset.selectBlock || null;
        if (blockId && blockId !== item.selectedBlockId) {
          item.selectedBlockId = blockId;
          refreshSingleCard(item);
        }
      });
    });

    const editInput = card.querySelector('[data-edit-en]') as HTMLInputElement | null;
    editInput?.addEventListener('input', () => {
      if (!selectedBlock) return;
      selectedBlock.en = editInput.value;
      const overlaySpan = card.querySelector(`[data-block-box="${selectedBlock.id}"] span`);
      if (overlaySpan) {
        overlaySpan.textContent = selectedBlock.en || selectedBlock.zh;
      }
      rebuildSlideVisuals(item, false);
    });

    const skipCheckbox = card.querySelector('[data-toggle-skip]') as HTMLInputElement | null;
    skipCheckbox?.addEventListener('change', () => {
      if (!selectedBlock) return;
      selectedBlock.enabled = !skipCheckbox.checked;
      rebuildSlideVisuals(item, false);
      refreshSingleCard(item);
    });

    card.querySelectorAll('[data-font-delta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!selectedBlock) return;
        const delta = Number((btn as HTMLElement).dataset.fontDelta) || 0;
        selectedBlock.fontSizePx = clamp(selectedBlock.fontSizePx + delta, 8, 96);
        rebuildSlideVisuals(item, false);
        refreshSingleCard(item);
      });
    });

    card.querySelectorAll('[data-align]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!selectedBlock) return;
        const align = (btn as HTMLElement).dataset.align as TextBlock['align'];
        selectedBlock.align = align || 'left';
        rebuildSlideVisuals(item, false);
        refreshSingleCard(item);
      });
    });

    return card;
  }

  function refreshSingleCard(item: SlideItem) {
    const existing = workspaceEl?.querySelector(`[data-page="${item.pageNum}"]`);
    const nextCard = renderSlideCard(item);
    if (existing) {
      existing.replaceWith(nextCard);
    } else {
      workspaceEl?.appendChild(nextCard);
    }
  }

  async function translateSingleItem(item: SlideItem) {
    item.status = 'translating';
    item.errorMessage = undefined;
    refreshSingleCard(item);
    syncExportButtons();

    try {
      await requestSlideTranslation(item);
      item.status = 'done';
    } catch (err) {
      item.status = 'error';
      item.errorMessage = err instanceof Error ? err.message : '翻译请求异常';
    }

    refreshSingleCard(item);
    syncExportButtons();
  }

  async function handlePdfFile(file: File) {
    if (!file || (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf'))) {
      alert('请上传有效的 .pdf 文件');
      return;
    }

    currentFileName = file.name.replace(/\.pdf$/i, '');
    items = [];
    workspaceEl!.innerHTML = '';
    emptyWorkspaceEl?.classList.add('hidden');
    if (fileMetaEl) {
      fileMetaEl.textContent = `正在本地解析 ${file.name}...`;
      fileMetaEl.classList.remove('hidden');
    }

    const buffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
    totalPages = pdf.numPages;

    if (fileMetaEl) {
      fileMetaEl.textContent = `已加载：${file.name}（共 ${totalPages} 页）`;
    }

    updateProgress(0, totalPages, `正在提取原图与文本坐标（0 / ${totalPages} 页）...`);

    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetScale = Math.min(2.2, 1600 / Math.max(1, baseViewport.width));
      const viewport = page.getViewport({ scale: targetScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      const origImageDataUrl = canvas.toDataURL('image/jpeg', 0.9);

      const textContent = await page.getTextContent();
      const blocks = extractMergedChineseBlocks(
        textContent.items as Array<Record<string, unknown>>,
        viewport
      );

      const slideItem: SlideItem = {
        pageNum,
        width: canvas.width,
        height: canvas.height,
        origCanvas: canvas,
        origImageDataUrl,
        cleanImageDataUrl: origImageDataUrl,
        compositeImageDataUrl: origImageDataUrl,
        viewMode: 'translated',
        detectionMode: blocks.length > 0 ? 'native' : 'vision_fallback',
        selectedBlockId: blocks[0]?.id ?? null,
        status: 'idle',
        blocks,
      };

      items.push(slideItem);
      refreshSingleCard(slideItem);
      updateProgress(pageNum, totalPages, `已完成解析第 ${pageNum} / ${totalPages} 页`);
    }

    updateProgress(
      totalPages,
      totalPages,
      `本地解析完成：共 ${totalPages} 页，点击「开始翻译」即可执行原位替换`
    );
    syncExportButtons();
  }

  async function runTranslationQueue() {
    if (isRunning || items.length === 0) return;
    isRunning = true;
    syncExportButtons();

    const scope = getSelectedMode();
    const limit = scope === 'preview3' ? Math.min(3, items.length) : items.length;
    const targets = items.slice(0, limit);
    let completed = 0;
    let cursor = 0;

    updateProgress(0, targets.length, `准备并发翻译第 1 / ${targets.length} 页...`);

    const worker = async () => {
      while (cursor < targets.length) {
        const idx = cursor;
        cursor += 1;
        const item = targets[idx];
        updateProgress(completed, targets.length, `正在原位翻译第 ${item.pageNum} / ${targets.length} 页...`);
        await translateSingleItem(item);
        completed += 1;
        updateProgress(completed, targets.length, `已完成 ${completed} / ${targets.length} 页原位替换`);
      }
    };

    const concurrency = Math.min(2, targets.length);
    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    isRunning = false;
    syncExportButtons();
  }

  async function exportPptx() {
    const translated = items.filter((it) => it.status === 'done');
    if (translated.length === 0) return;

    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_16x9'; // 10" x 5.625" (405pt height)
    pptx.author = '小赵 · Personal Hub';
    pptx.subject = `${currentFileName} - In-Place English Catalog`;
    pptx.title = `${currentFileName} (EN)`;

    for (const item of translated) {
      rebuildSlideVisuals(item, false);
      const slide = pptx.addSlide();

      // Full-bleed clean background with Chinese erased
      slide.addImage({
        data: item.cleanImageDataUrl,
        x: 0,
        y: 0,
        w: '100%',
        h: '100%',
      });

      // Overlay native editable English text boxes at exact normalized percentages
      for (const block of item.blocks) {
        if (!block.enabled || !block.en.trim()) continue;
        const fontSizePt = Math.max(
          6,
          Math.min(54, Math.round((block.fontSizePx / Math.max(1, item.height)) * 405 * 0.88))
        );
        const isBold = block.h / Math.max(1, item.height) > 0.032;

        slide.addText(block.en, {
          x: `${block.xPct}%`,
          y: `${block.yPct}%`,
          w: `${Math.max(block.wPct, 5)}%`,
          h: `${Math.max(block.hPct, 3)}%`,
          fontSize: fontSizePt,
          color: block.textColor.replace('#', ''),
          align: block.align,
          valign: 'middle',
          bold: isBold,
          fontFace: 'Arial',
          margin: 0,
          wrap: true,
        });
      }
    }

    await pptx.writeFile({ fileName: `${currentFileName}-EN.pptx` });
  }

  function buildPrintDeckAndPrint() {
    if (!printDeckEl) return;
    const translated = items.filter((it) => it.status === 'done');
    if (translated.length === 0) return;

    translated.forEach((item) => rebuildSlideVisuals(item, false));

    printDeckEl.innerHTML = translated
      .map(
        (item) => `
        <section class="print-slide">
          <img src="${item.compositeImageDataUrl}" alt="Slide ${item.pageNum}" />
        </section>
      `
      )
      .join('');

    window.print();
  }

  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('border-emerald-500', 'bg-emerald-500/[0.06]');
  });
  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('border-emerald-500', 'bg-emerald-500/[0.06]');
  });
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('border-emerald-500', 'bg-emerald-500/[0.06]');
    const file = e.dataTransfer?.files?.[0];
    if (file) void handlePdfFile(file);
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) void handlePdfFile(file);
  });

  startBtn.addEventListener('click', () => void runTranslationQueue());
  exportPptxBtn.addEventListener('click', () => void exportPptx());
  exportPdfBtn.addEventListener('click', buildPrintDeckAndPrint);

  syncExportButtons();
}
