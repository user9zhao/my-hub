import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import PptxGenJS from 'pptxgenjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface TranslatedBullet {
  heading?: string;
  text: string;
}

export interface TranslatedTable {
  headers: string[];
  rows: string[][];
}

export interface TranslatedSlide {
  pageType: 'cover' | 'feature' | 'spec_table' | 'scene';
  badge: string;
  title: string;
  subtitle: string;
  bullets: TranslatedBullet[];
  table: TranslatedTable | null;
  imageNotes: string[];
}

interface SlideItem {
  pageNum: number;
  width: number;
  height: number;
  imageDataUrl: string;
  status: 'idle' | 'translating' | 'done' | 'error';
  errorMessage?: string;
  slide: TranslatedSlide | null;
}

const STORAGE_KEYS = {
  accessCode: 'pdf_en_access_code',
  domainContext: 'pdf_en_domain_context',
  customBaseUrl: 'pdf_en_custom_base_url',
  customApiKey: 'pdf_en_custom_api_key',
  customModel: 'pdf_en_custom_model',
} as const;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function createEmptySlide(): TranslatedSlide {
  return {
    pageType: 'feature',
    badge: '',
    title: '',
    subtitle: '',
    bullets: [],
    table: null,
    imageNotes: [],
  };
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
  const lightboxEl = document.getElementById('image-lightbox') as HTMLElement | null;
  const lightboxImg = document.getElementById('lightbox-img') as HTMLImageElement | null;
  const lightboxCaption = document.getElementById('lightbox-caption') as HTMLElement | null;
  const lightboxClose = document.getElementById('lightbox-close') as HTMLButtonElement | null;

  if (!dropzone || !fileInput || !startBtn || !workspaceEl || !exportPptxBtn || !exportPdfBtn) {
    return;
  }

  let currentFileName = 'catalog';
  let totalPages = 0;
  let items: SlideItem[] = [];
  let isRunning = false;

  // Restore saved preferences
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
    el?.addEventListener('input', () => {
      localStorage.setItem(key, el.value);
    });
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
    const hasDone = items.some((it) => it.status === 'done' && it.slide);
    exportPptxBtn.disabled = !hasDone || isRunning;
    exportPdfBtn.disabled = !hasDone || isRunning;
    startBtn.disabled = items.length === 0 || isRunning;
  };

  const openLightbox = (src: string, caption: string) => {
    if (!lightboxEl || !lightboxImg || !lightboxCaption) return;
    lightboxImg.src = src;
    lightboxCaption.textContent = caption;
    lightboxEl.classList.remove('hidden');
    lightboxEl.classList.add('flex');
  };

  const closeLightbox = () => {
    if (!lightboxEl) return;
    lightboxEl.classList.add('hidden');
    lightboxEl.classList.remove('flex');
  };

  lightboxClose?.addEventListener('click', closeLightbox);
  lightboxEl?.addEventListener('click', (e) => {
    if (e.target === lightboxEl) closeLightbox();
  });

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

  async function requestSlideTranslation(item: SlideItem): Promise<TranslatedSlide> {
    const cfg = getRequestConfig();
    const payload = {
      imageBase64: item.imageDataUrl,
      pageNum: item.pageNum,
      totalPages,
      domainContext: cfg.domainContext,
      accessCode: cfg.accessCode,
      customApi: cfg.customApi.apiKey || cfg.customApi.baseUrl || cfg.customApi.model ? cfg.customApi : undefined,
    };

    const res = await fetch('/api/translate-slide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody.error) msg = errBody.error;
      } catch {
        if (res.status === 404) {
          msg = '接口 /api/translate-slide 未找到（本地请使用 npx wrangler pages dev dist 或部署到 Cloudflare Pages）';
        }
      }
      throw new Error(msg);
    }

    const data = (await res.json()) as { slide: TranslatedSlide };
    return data.slide;
  }

  function renderSlideCard(item: SlideItem): HTMLElement {
    const card = document.createElement('article');
    card.dataset.page = String(item.pageNum);
    card.className =
      'rounded-2xl border border-zinc-200/90 dark:border-white/[0.08] bg-white/95 dark:bg-[#111115]/90 p-5 sm:p-6 shadow-sm shadow-zinc-200/40 dark:shadow-none';

    const statusBadge = (() => {
      if (item.status === 'translating') {
        return '<span class="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-300"><span class="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse"></span>翻译中...</span>';
      }
      if (item.status === 'done') {
        return '<span class="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"><span class="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>已完成 · 可直接编辑</span>';
      }
      if (item.status === 'error') {
        return '<span class="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-0.5 text-[11px] font-medium text-red-600 dark:text-red-400">识别失败</span>';
      }
      return '<span class="inline-flex items-center gap-1.5 rounded-full border border-zinc-300/80 dark:border-white/[0.1] bg-zinc-100 dark:bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">待翻译</span>';
    })();

    card.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-200/70 dark:border-white/[0.07]">
        <div class="flex items-center gap-2.5">
          <span class="font-mono text-xs font-semibold text-zinc-900 dark:text-white">Slide ${String(item.pageNum).padStart(2, '0')} / ${String(totalPages).padStart(2, '0')}</span>
          ${statusBadge}
        </div>
        <button
          type="button"
          data-retry-page="${item.pageNum}"
          class="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-3 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:border-emerald-500/50 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors cursor-pointer disabled:opacity-40"
          ${item.status === 'translating' ? 'disabled' : ''}
        >
          <span>↻ 单页重试</span>
        </button>
      </div>

      <div class="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <!-- Left: Original PDF Render -->
        <div class="lg:col-span-5">
          <div class="group relative overflow-hidden rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-100 dark:bg-black/40">
            <img
              src="${item.imageDataUrl}"
              alt="第 ${item.pageNum} 页原始画册渲染图"
              data-zoom-page="${item.pageNum}"
              class="w-full h-auto object-contain cursor-zoom-in transition-transform duration-200 group-hover:scale-[1.01]"
            />
            <span class="pointer-events-none absolute bottom-2 right-2 rounded-md bg-black/65 px-2 py-0.5 font-mono text-[10px] text-white opacity-80">
              点击放大原图
            </span>
          </div>
        </div>

        <!-- Right: Editable Structured English Result -->
        <div class="lg:col-span-7" data-editor-slot></div>
      </div>
    `;

    const zoomImg = card.querySelector(`[data-zoom-page="${item.pageNum}"]`) as HTMLImageElement | null;
    zoomImg?.addEventListener('click', () => {
      openLightbox(item.imageDataUrl, `Slide ${item.pageNum} / ${totalPages} · 原始中文页`);
    });

    const retryBtn = card.querySelector(`[data-retry-page="${item.pageNum}"]`) as HTMLButtonElement | null;
    retryBtn?.addEventListener('click', async () => {
      await translateSingleItem(item);
    });

    const slot = card.querySelector('[data-editor-slot]') as HTMLElement;
    renderEditorSlot(slot, item);
    return card;
  }

  function renderEditorSlot(slot: HTMLElement, item: SlideItem): void {
    if (item.status === 'idle') {
      slot.innerHTML = `
        <div class="flex h-full min-h-[220px] flex-col items-center justify-center rounded-xl border border-dashed border-zinc-300/80 dark:border-white/[0.1] p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
          <p>点击上方「开始翻译」或右上角「单页重试」识别此页英文内容。</p>
        </div>
      `;
      return;
    }

    if (item.status === 'translating') {
      slot.innerHTML = `
        <div class="flex h-full min-h-[220px] flex-col items-center justify-center rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.02] p-6 text-center">
          <div class="h-6 w-6 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent"></div>
          <p class="mt-3 text-xs text-zinc-600 dark:text-zinc-300">正在调用视觉大模型识别图文与规格表...</p>
        </div>
      `;
      return;
    }

    if (item.status === 'error') {
      slot.innerHTML = `
        <div class="rounded-xl border border-red-500/30 bg-red-500/[0.06] p-4 text-xs text-red-700 dark:text-red-300">
          <p class="font-semibold">翻译失败</p>
          <p class="mt-1 leading-relaxed">${escapeHtml(item.errorMessage || '未知错误')}</p>
          <p class="mt-2 text-[11px] opacity-80">可检查访问口令或自定义 API 设置后，点击右上角「单页重试」。</p>
        </div>
      `;
      return;
    }

    const s = item.slide ?? createEmptySlide();
    item.slide = s;

    slot.innerHTML = `
      <div class="space-y-4">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label class="block font-mono text-[10px] uppercase tracking-wider text-zinc-400 mb-1">Page Type</label>
            <select data-field="pageType" class="w-full rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100">
              <option value="cover" ${s.pageType === 'cover' ? 'selected' : ''}>cover</option>
              <option value="feature" ${s.pageType === 'feature' ? 'selected' : ''}>feature</option>
              <option value="spec_table" ${s.pageType === 'spec_table' ? 'selected' : ''}>spec_table</option>
              <option value="scene" ${s.pageType === 'scene' ? 'selected' : ''}>scene</option>
            </select>
          </div>
          <div class="sm:col-span-2">
            <label class="block font-mono text-[10px] uppercase tracking-wider text-zinc-400 mb-1">Badge / Corner Label</label>
            <input type="text" data-field="badge" value="${escapeHtml(s.badge)}" placeholder="Optional badge..." class="w-full rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100" />
          </div>
        </div>

        <div>
          <label class="block font-mono text-[10px] uppercase tracking-wider text-zinc-400 mb-1">Main Title (EN)</label>
          <input type="text" data-field="title" value="${escapeHtml(s.title)}" class="w-full rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] px-3 py-2 text-sm font-semibold text-zinc-950 dark:text-white" />
        </div>

        <div>
          <label class="block font-mono text-[10px] uppercase tracking-wider text-zinc-400 mb-1">Subtitle / Slogan (EN)</label>
          <textarea rows="2" data-field="subtitle" class="w-full rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] px-3 py-1.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-200">${escapeHtml(s.subtitle)}</textarea>
        </div>

        <div>
          <div class="flex items-center justify-between mb-1.5">
            <label class="font-mono text-[10px] uppercase tracking-wider text-zinc-400">Key Selling Points (${s.bullets.length})</label>
            <button type="button" data-add-bullet class="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer">+ 添加卖点</button>
          </div>
          <div class="space-y-2" data-bullets-list>
            ${s.bullets
              .map(
                (b, idx) => `
              <div class="grid grid-cols-1 gap-1.5 rounded-lg border border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-white/[0.02] p-2.5 sm:grid-cols-12">
                <input type="text" data-bullet-heading="${idx}" value="${escapeHtml(b.heading || '')}" placeholder="Heading (optional)" class="sm:col-span-4 rounded border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-black/30 px-2 py-1 text-xs font-medium text-zinc-900 dark:text-zinc-100" />
                <input type="text" data-bullet-text="${idx}" value="${escapeHtml(b.text)}" placeholder="Selling point description" class="sm:col-span-7 rounded border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-black/30 px-2 py-1 text-xs text-zinc-700 dark:text-zinc-300" />
                <button type="button" data-del-bullet="${idx}" class="sm:col-span-1 text-xs text-zinc-400 hover:text-red-500 cursor-pointer" title="删除">✕</button>
              </div>
            `
              )
              .join('')}
          </div>
        </div>

        <div>
          <div class="flex items-center justify-between mb-1.5">
            <label class="font-mono text-[10px] uppercase tracking-wider text-zinc-400">Specification Table</label>
            ${
              s.table
                ? '<button type="button" data-add-row class="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer">+ 添加参数行</button>'
                : '<button type="button" data-init-table class="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer">+ 添加规格表</button>'
            }
          </div>
          ${
            s.table
              ? `
            <div class="overflow-x-auto rounded-lg border border-zinc-200 dark:border-white/[0.08]">
              <table class="w-full border-collapse text-xs">
                <thead>
                  <tr class="bg-zinc-100 dark:bg-white/[0.05]">
                    ${s.table.headers
                      .map(
                        (h, cIdx) => `
                      <th class="border-b border-zinc-200 dark:border-white/[0.08] p-1.5 text-left">
                        <input type="text" data-th="${cIdx}" value="${escapeHtml(h)}" class="w-full bg-transparent px-1.5 py-0.5 font-semibold text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-emerald-500/40 rounded" />
                      </th>
                    `
                      )
                      .join('')}
                  </tr>
                </thead>
                <tbody>
                  ${s.table.rows
                    .map(
                      (row, rIdx) => `
                    <tr class="border-b border-zinc-200/70 dark:border-white/[0.05] last:border-b-0">
                      ${row
                        .map(
                          (cell, cIdx) => `
                        <td class="p-1.5">
                          <input type="text" data-td="${rIdx}:${cIdx}" value="${escapeHtml(cell)}" class="w-full bg-transparent px-1.5 py-0.5 text-zinc-700 dark:text-zinc-300 focus:outline-none focus:ring-1 focus:ring-emerald-500/40 rounded" />
                        </td>
                      `
                        )
                        .join('')}
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          `
              : '<p class="text-[11px] text-zinc-400 dark:text-zinc-500">本页无参数表格</p>'
          }
        </div>

        <div>
          <label class="block font-mono text-[10px] uppercase tracking-wider text-zinc-400 mb-1">Image / Diagram Callouts (一行一条)</label>
          <textarea rows="2" data-field="imageNotes" placeholder="机身丝印或示意图补充翻译（如有）..." class="w-full rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-700 dark:text-zinc-300">${escapeHtml(s.imageNotes.join('\n'))}</textarea>
        </div>
      </div>
    `;

    // Bind two-way input updates
    const pageTypeEl = slot.querySelector('[data-field="pageType"]') as HTMLSelectElement | null;
    pageTypeEl?.addEventListener('change', () => {
      s.pageType = pageTypeEl.value as TranslatedSlide['pageType'];
    });

    const badgeEl = slot.querySelector('[data-field="badge"]') as HTMLInputElement | null;
    badgeEl?.addEventListener('input', () => {
      s.badge = badgeEl.value;
    });

    const titleEl = slot.querySelector('[data-field="title"]') as HTMLInputElement | null;
    titleEl?.addEventListener('input', () => {
      s.title = titleEl.value;
    });

    const subtitleEl = slot.querySelector('[data-field="subtitle"]') as HTMLTextAreaElement | null;
    subtitleEl?.addEventListener('input', () => {
      s.subtitle = subtitleEl.value;
    });

    const notesEl = slot.querySelector('[data-field="imageNotes"]') as HTMLTextAreaElement | null;
    notesEl?.addEventListener('input', () => {
      s.imageNotes = notesEl.value
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    });

    slot.querySelectorAll('[data-bullet-heading]').forEach((el) => {
      const input = el as HTMLInputElement;
      const idx = Number(input.dataset.bulletHeading);
      input.addEventListener('input', () => {
        if (s.bullets[idx]) s.bullets[idx].heading = input.value;
      });
    });

    slot.querySelectorAll('[data-bullet-text]').forEach((el) => {
      const input = el as HTMLInputElement;
      const idx = Number(input.dataset.bulletText);
      input.addEventListener('input', () => {
        if (s.bullets[idx]) s.bullets[idx].text = input.value;
      });
    });

    slot.querySelectorAll('[data-del-bullet]').forEach((btn) => {
      const idx = Number((btn as HTMLElement).dataset.delBullet);
      btn.addEventListener('click', () => {
        s.bullets.splice(idx, 1);
        renderEditorSlot(slot, item);
      });
    });

    slot.querySelector('[data-add-bullet]')?.addEventListener('click', () => {
      s.bullets.push({ heading: '', text: '' });
      renderEditorSlot(slot, item);
    });

    slot.querySelector('[data-init-table]')?.addEventListener('click', () => {
      s.table = { headers: ['Parameter', 'Specification'], rows: [['', '']] };
      renderEditorSlot(slot, item);
    });

    slot.querySelector('[data-add-row]')?.addEventListener('click', () => {
      if (!s.table) return;
      const cols = Math.max(2, s.table.headers.length);
      s.table.rows.push(Array(cols).fill(''));
      renderEditorSlot(slot, item);
    });

    slot.querySelectorAll('[data-th]').forEach((el) => {
      const input = el as HTMLInputElement;
      const cIdx = Number(input.dataset.th);
      input.addEventListener('input', () => {
        if (s.table) s.table.headers[cIdx] = input.value;
      });
    });

    slot.querySelectorAll('[data-td]').forEach((el) => {
      const input = el as HTMLInputElement;
      const [rIdx, cIdx] = (input.dataset.td || '0:0').split(':').map(Number);
      input.addEventListener('input', () => {
        if (s.table?.rows[rIdx]) s.table.rows[rIdx][cIdx] = input.value;
      });
    });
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
      const slide = await requestSlideTranslation(item);
      item.slide = slide;
      item.status = 'done';
    } catch (err) {
      item.status = 'error';
      item.errorMessage = err instanceof Error ? err.message : '翻译请求异常';
    }

    refreshSingleCard(item);
    syncExportButtons();
  }

  async function handlePdfFile(file: File) {
    if (!file || file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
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

    updateProgress(0, totalPages, `正在本地渲染画册页面（0 / ${totalPages} 页）...`);

    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetScale = Math.min(2, 1500 / Math.max(1, baseViewport.width));
      const viewport = page.getViewport({ scale: targetScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      const imageDataUrl = canvas.toDataURL('image/jpeg', 0.86);

      const slideItem: SlideItem = {
        pageNum,
        width: canvas.width,
        height: canvas.height,
        imageDataUrl,
        status: 'idle',
        slide: null,
      };

      items.push(slideItem);
      refreshSingleCard(slideItem);
      updateProgress(pageNum, totalPages, `已完成本地渲染第 ${pageNum} / ${totalPages} 页`);
    }

    updateProgress(totalPages, totalPages, `本地解析完成：共 ${totalPages} 页，点击「开始翻译」即可生成英文版`);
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
        updateProgress(completed, targets.length, `正在解析并翻译第 ${item.pageNum} / ${targets.length} 页...`);
        await translateSingleItem(item);
        completed += 1;
        updateProgress(completed, targets.length, `已完成 ${completed} / ${targets.length} 页翻译`);
      }
    };

    const concurrency = Math.min(2, targets.length);
    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    isRunning = false;
    syncExportButtons();
  }

  async function exportPptx() {
    const translated = items.filter((it) => it.status === 'done' && it.slide);
    if (translated.length === 0) return;

    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE'; // 13.333" x 7.5" (16:9)
    pptx.author = '小赵 · Personal Hub';
    pptx.subject = `${currentFileName} - English Product Catalog`;
    pptx.title = `${currentFileName} (EN)`;

    for (const item of translated) {
      const s = item.slide!;
      const slide = pptx.addSlide();
      slide.background = { color: s.pageType === 'cover' ? '0F172A' : 'FFFFFF' };

      const isDarkSlide = s.pageType === 'cover';
      const titleColor = isDarkSlide ? 'FFFFFF' : '0F172A';
      const subColor = isDarkSlide ? 'CBD5E1' : '475569';
      const accentColor = '10B981';

      const hasRichTable = Boolean(s.table && s.table.rows.length > 0);
      const isSpecFullWidth = s.pageType === 'spec_table' && hasRichTable && s.bullets.length <= 2;

      if (isSpecFullWidth && s.table) {
        // Full-width native editable specification table layout
        if (s.badge) {
          slide.addText(s.badge.toUpperCase(), {
            x: 0.6,
            y: 0.4,
            w: 12.1,
            h: 0.3,
            fontSize: 10,
            bold: true,
            color: accentColor,
            fontFace: 'Arial',
          });
        }

        slide.addText(s.title || `Slide ${item.pageNum}`, {
          x: 0.6,
          y: 0.7,
          w: 12.1,
          h: 0.55,
          fontSize: 24,
          bold: true,
          color: titleColor,
          fontFace: 'Arial',
        });

        if (s.subtitle) {
          slide.addText(s.subtitle, {
            x: 0.6,
            y: 1.28,
            w: 12.1,
            h: 0.4,
            fontSize: 12,
            color: subColor,
            fontFace: 'Arial',
          });
        }

        const tableData: PptxGenJS.TableRow[] = [];
        if (s.table.headers.length > 0) {
          tableData.push(
            s.table.headers.map((h) => ({
              text: h,
              options: {
                bold: true,
                color: 'FFFFFF',
                fill: { color: '0F172A' },
                fontSize: 10,
              },
            }))
          );
        }
        s.table.rows.forEach((row, rIdx) => {
          tableData.push(
            row.map((cell, cIdx) => ({
              text: cell,
              options: {
                bold: cIdx % 2 === 0,
                color: '1E293B',
                fill: { color: rIdx % 2 === 0 ? 'F8FAFC' : 'FFFFFF' },
                fontSize: 9.5,
              },
            }))
          );
        });

        slide.addTable(tableData, {
          x: 0.6,
          y: 1.8,
          w: 12.1,
          border: { pt: 0.5, color: 'CBD5E1' },
          margin: [4, 6, 4, 6],
          autoPage: false,
        });

        if (s.imageNotes.length > 0) {
          slide.addText(`Notes: ${s.imageNotes.join('  |  ')}`, {
            x: 0.6,
            y: 6.9,
            w: 12.1,
            h: 0.35,
            fontSize: 9,
            color: '64748B',
            fontFace: 'Arial',
          });
        }
      } else {
        // Two-column layout: Left original visual reference, Right editable English copy & table
        const imgAspect = item.width / Math.max(1, item.height);
        const maxImgW = 5.2;
        const maxImgH = 5.9;
        let drawW = maxImgW;
        let drawH = drawW / imgAspect;
        if (drawH > maxImgH) {
          drawH = maxImgH;
          drawW = drawH * imgAspect;
        }
        const imgX = 0.6 + (maxImgW - drawW) / 2;
        const imgY = 0.8 + (maxImgH - drawH) / 2;

        slide.addImage({
          data: item.imageDataUrl,
          x: imgX,
          y: imgY,
          w: drawW,
          h: drawH,
        });

        let cursorY = 0.65;
        const rightX = 6.2;
        const rightW = 6.55;

        if (s.badge) {
          slide.addText(s.badge.toUpperCase(), {
            x: rightX,
            y: cursorY,
            w: rightW,
            h: 0.28,
            fontSize: 10,
            bold: true,
            color: accentColor,
            fontFace: 'Arial',
          });
          cursorY += 0.34;
        }

        slide.addText(s.title || `Slide ${item.pageNum}`, {
          x: rightX,
          y: cursorY,
          w: rightW,
          h: 0.72,
          fontSize: s.pageType === 'cover' ? 28 : 22,
          bold: true,
          color: titleColor,
          fontFace: 'Arial',
          valign: 'top',
        });
        cursorY += 0.78;

        if (s.subtitle) {
          slide.addText(s.subtitle, {
            x: rightX,
            y: cursorY,
            w: rightW,
            h: 0.58,
            fontSize: 12.5,
            color: subColor,
            fontFace: 'Arial',
            valign: 'top',
          });
          cursorY += 0.66;
        }

        if (s.bullets.length > 0) {
          const bulletRows: PptxGenJS.TextProps[] = s.bullets.map((b) => ({
            text: b.heading ? `${b.heading}: ${b.text}` : b.text,
            options: {
              bullet: true,
              fontSize: 11.5,
              color: isDarkSlide ? 'E2E8F0' : '334155',
              paraSpaceAfter: 6,
            },
          }));
          const bulletsHeight = Math.min(2.8, 0.45 * s.bullets.length + 0.3);
          slide.addText(bulletRows, {
            x: rightX,
            y: cursorY,
            w: rightW,
            h: bulletsHeight,
            fontFace: 'Arial',
            valign: 'top',
          });
          cursorY += bulletsHeight + 0.15;
        }

        if (s.table && s.table.rows.length > 0) {
          const tableData: PptxGenJS.TableRow[] = [];
          if (s.table.headers.length > 0) {
            tableData.push(
              s.table.headers.map((h) => ({
                text: h,
                options: {
                  bold: true,
                  color: 'FFFFFF',
                  fill: { color: '0F172A' },
                  fontSize: 9,
                },
              }))
            );
          }
          s.table.rows.slice(0, 8).forEach((row, rIdx) => {
            tableData.push(
              row.map((cell, cIdx) => ({
                text: cell,
                options: {
                  bold: cIdx === 0,
                  color: '1E293B',
                  fill: { color: rIdx % 2 === 0 ? 'F8FAFC' : 'FFFFFF' },
                  fontSize: 8.5,
                },
              }))
            );
          });

          slide.addTable(tableData, {
            x: rightX,
            y: Math.min(cursorY, 4.6),
            w: rightW,
            border: { pt: 0.5, color: 'CBD5E1' },
            margin: [3, 5, 3, 5],
          });
        }

        if (s.imageNotes.length > 0) {
          slide.addText(`Diagram Notes: ${s.imageNotes.join(' · ')}`, {
            x: rightX,
            y: 6.75,
            w: rightW,
            h: 0.45,
            fontSize: 9,
            color: isDarkSlide ? '94A3B8' : '64748B',
            fontFace: 'Arial',
          });
        }
      }

      slide.addText(`Page ${item.pageNum} / ${totalPages}`, {
        x: 11.7,
        y: 7.05,
        w: 1.1,
        h: 0.25,
        fontSize: 8.5,
        align: 'right',
        color: isDarkSlide ? '64748B' : '94A3B8',
      });
    }

    await pptx.writeFile({ fileName: `${currentFileName}-EN.pptx` });
  }

  function buildPrintDeckAndPrint() {
    if (!printDeckEl) return;
    const translated = items.filter((it) => it.status === 'done' && it.slide);
    if (translated.length === 0) return;

    printDeckEl.innerHTML = translated
      .map((item) => {
        const s = item.slide!;
        const isCover = s.pageType === 'cover';
        const hasTable = Boolean(s.table && s.table.rows.length > 0);
        const isSpec = s.pageType === 'spec_table' && hasTable;

        return `
          <section class="print-slide ${isCover ? 'print-slide-cover' : ''}">
            <div class="print-slide-inner">
              ${
                isSpec && s.table
                  ? `
                <div class="print-full">
                  ${s.badge ? `<div class="print-badge">${escapeHtml(s.badge)}</div>` : ''}
                  <h2 class="print-title">${escapeHtml(s.title)}</h2>
                  ${s.subtitle ? `<p class="print-subtitle">${escapeHtml(s.subtitle)}</p>` : ''}
                  <table class="print-table">
                    ${
                      s.table.headers.length > 0
                        ? `<thead><tr>${s.table.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>`
                        : ''
                    }
                    <tbody>
                      ${s.table.rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}
                    </tbody>
                  </table>
                  ${s.imageNotes.length > 0 ? `<div class="print-notes">Notes: ${escapeHtml(s.imageNotes.join(' · '))}</div>` : ''}
                </div>
              `
                  : `
                <div class="print-two-col">
                  <div class="print-img-col">
                    <img src="${item.imageDataUrl}" alt="Slide ${item.pageNum}" />
                  </div>
                  <div class="print-text-col">
                    ${s.badge ? `<div class="print-badge">${escapeHtml(s.badge)}</div>` : ''}
                    <h2 class="print-title">${escapeHtml(s.title)}</h2>
                    ${s.subtitle ? `<p class="print-subtitle">${escapeHtml(s.subtitle)}</p>` : ''}
                    ${
                      s.bullets.length > 0
                        ? `<ul class="print-bullets">${s.bullets
                            .map(
                              (b) =>
                                `<li>${b.heading ? `<strong>${escapeHtml(b.heading)}:</strong> ` : ''}${escapeHtml(b.text)}</li>`
                            )
                            .join('')}</ul>`
                        : ''
                    }
                    ${
                      s.table && s.table.rows.length > 0
                        ? `<table class="print-table print-table-compact">
                            ${s.table.headers.length > 0 ? `<thead><tr>${s.table.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>` : ''}
                            <tbody>${s.table.rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody>
                          </table>`
                        : ''
                    }
                    ${s.imageNotes.length > 0 ? `<div class="print-notes">Diagram Notes: ${escapeHtml(s.imageNotes.join(' · '))}</div>` : ''}
                  </div>
                </div>
              `
              }
              <div class="print-footer">${escapeHtml(currentFileName)} · Slide ${item.pageNum} / ${totalPages}</div>
            </div>
          </section>
        `;
      })
      .join('');

    window.print();
  }

  // Dropzone events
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
