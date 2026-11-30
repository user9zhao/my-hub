interface Env {
  ACCESS_CODE?: string;
  LLM_BASE_URL?: string;
  LLM_API_KEY?: string;
  LLM_MODEL?: string;
}

interface PagesContext<E = Env> {
  request: Request;
  env: E;
}

type PagesFunction<E = Env> = (context: PagesContext<E>) => Response | Promise<Response>;

interface CustomApiConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

export interface InputTextBlock {
  id: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface TranslateSlideRequest {
  imageBase64?: string;
  textBlocks?: InputTextBlock[];
  pageNum?: number;
  totalPages?: number;
  domainContext?: string;
  accessCode?: string;
  customApi?: CustomApiConfig;
}

export interface TranslationEntry {
  id: string;
  en: string;
}

export interface DetectedBlock {
  id: string;
  zh: string;
  en: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const SYSTEM_PROMPT_BLOCKS = `你是一位精通消费电子、智能出行与 B2B 硬件外贸的专业产品画册翻译官。
用户将提供当前画册页面的整页缩略图（用于理解版式语境、产品图与表头关系），以及需要原位替换的中文文本块列表（含 id、原文 text 及归一化百分比坐标 x, y, w, h）。

请把每个 id 对应的中文翻译为**简洁、地道、长度尽量贴合原框宽度 w** 的商业英文，严格只输出以下合法 JSON（不要输出任何额外解释）：
{
  "translations": [
    { "id": "b1", "en": "Orderly parking" }
  ]
}

规则：
1. 必须覆盖请求中的每一个 id，id 必须与输入完全一致；
2. 英文表达尽量紧凑精炼（如菜单项、卖点短语、表头名词短语），避免在窄框中换行溢出；
3. 若原文中夹杂型号、参数或单位（如 36V 250W、25 km/h、IPX7、BLE 4.2），必须原样保留数值与单位；
4. 严格返回合法 JSON 对象本身。`;

const SYSTEM_PROMPT_VISION_FALLBACK = `你是一位精通消费电子、智能出行与 B2B 硬件外贸的专业产品画册翻译官。
当前页面为纯图片或扫描件（未提取到原生 PDF 文本坐标）。请识别图中所有主要的中文文字区域（大标题、卖点文案、角标及表格文字），将其翻译为简洁地道的商业英文，并估算每个文本块在整页图中的归一化百分比坐标 (0~100)。

严格只输出以下合法 JSON（不要输出任何额外解释）：
{
  "detectedBlocks": [
    { "id": "v1", "zh": "有序停放", "en": "Orderly parking", "x": 10, "y": 20, "w": 30, "h": 8 }
  ]
}

规则：
1. x、y 为左上角百分比坐标（0~100），w、h 为宽高百分比（0~100）；
2. 纯英文型号与数字单位无需替换，但若和中文混排则一并保留数值与单位；
3. 严格返回合法 JSON 对象本身。`;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

function clampPct(val: unknown, min = 0, max = 100): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Number(n.toFixed(2))));
}

export const onRequestOptions: PagesFunction = async () => {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  let body: TranslateSlideRequest;
  try {
    body = (await request.json()) as TranslateSlideRequest;
  } catch {
    return jsonResponse({ error: '请求体必须为合法 JSON' }, 400);
  }

  const rawImage = body.imageBase64?.trim() ?? '';
  if (!rawImage) {
    return jsonResponse({ error: '缺少 imageBase64 图片数据' }, 400);
  }

  const customKey = body.customApi?.apiKey?.trim();
  const requiredAccessCode = env.ACCESS_CODE?.trim();

  if (requiredAccessCode && !customKey) {
    const providedCode = body.accessCode?.trim() ?? '';
    if (providedCode !== requiredAccessCode) {
      return jsonResponse({ error: '口令校验失败（401），请检查访问口令或填写自定义 API Key' }, 401);
    }
  }

  const apiKey = customKey || env.LLM_API_KEY?.trim();
  if (!apiKey) {
    return jsonResponse(
      { error: '未检测到 LLM_API_KEY 环境变量，请在 Cloudflare Pages 配置或在高级设置中填写自定义 API Key' },
      500
    );
  }

  const baseUrl = (
    body.customApi?.baseUrl?.trim() ||
    env.LLM_BASE_URL?.trim() ||
    'https://dashscope.aliyuncs.com/compatible-mode/v1'
  ).replace(/\/+$/, '');
  const model = body.customApi?.model?.trim() || env.LLM_MODEL?.trim() || 'qwen-vl-plus';

  const pageNum = Number(body.pageNum) || 1;
  const totalPages = Number(body.totalPages) || 1;
  const domainContext = body.domainContext?.trim() || 'Shared E-Bike / Hardware Product Specification';
  const textBlocks = Array.isArray(body.textBlocks) ? body.textBlocks : [];
  const hasNativeBlocks = textBlocks.length > 0;

  const imageUrl = rawImage.startsWith('data:image/')
    ? rawImage
    : `data:image/jpeg;base64,${rawImage}`;

  const systemPrompt = hasNativeBlocks ? SYSTEM_PROMPT_BLOCKS : SYSTEM_PROMPT_VISION_FALLBACK;
  const userPrompt = hasNativeBlocks
    ? [
        `当前页面：第 ${pageNum} 页 / 共 ${totalPages} 页。`,
        `行业与产品语境：${domainContext}。`,
        `待原位翻译文本块列表（JSON）：\n${JSON.stringify(textBlocks)}`,
      ].join('\n\n')
    : [
        `当前页面：第 ${pageNum} 页 / 共 ${totalPages} 页（纯图片/扫描页兜底模式）。`,
        `行业与产品语境：${domainContext}。`,
        '请识别图片中的所有中文区域并给出英文译文及归一化坐标 (0~100)。',
      ].join('\n\n');

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.15,
        max_tokens: 2400,
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: [
              { type: 'text', text: userPrompt },
              { type: 'image_url', image_url: { url: imageUrl } },
            ],
          },
        ],
      }),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '网络请求失败';
    return jsonResponse({ error: `调用视觉大模型网关失败：${message}` }, 502);
  }

  if (!upstreamRes.ok) {
    const errorText = await upstreamRes.text().catch(() => '');
    return jsonResponse(
      {
        error: `视觉模型接口返回错误 (${upstreamRes.status})：${errorText.slice(0, 300) || upstreamRes.statusText}`,
      },
      upstreamRes.status >= 500 ? 502 : upstreamRes.status
    );
  }

  try {
    const data = (await upstreamRes.json()) as {
      choices?: Array<{
        message?: {
          content?: string | Array<{ type?: string; text?: string }>;
        };
      }>;
    };

    const rawContent = data.choices?.[0]?.message?.content;
    const textContent =
      typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent.map((part) => part.text ?? '').join('\n')
          : '';

    if (!textContent.trim()) {
      return jsonResponse({ error: '视觉模型未返回有效内容' }, 502);
    }

    const jsonText = extractJsonText(textContent);
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;

    if (hasNativeBlocks) {
      const rawTranslations = Array.isArray(parsed.translations) ? parsed.translations : [];
      const translations: TranslationEntry[] = rawTranslations
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          id: String(item.id ?? '').trim(),
          en: String(item.en ?? '').trim(),
        }))
        .filter((item) => item.id.length > 0);

      return jsonResponse({
        mode: 'text_blocks',
        pageNum,
        model,
        translations,
      });
    }

    const rawDetected = Array.isArray(parsed.detectedBlocks) ? parsed.detectedBlocks : [];
    const detectedBlocks: DetectedBlock[] = rawDetected
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item, idx) => ({
        id: String(item.id ?? `v${idx + 1}`).trim() || `v${idx + 1}`,
        zh: String(item.zh ?? '').trim(),
        en: String(item.en ?? '').trim(),
        x: clampPct(item.x, 0, 98),
        y: clampPct(item.y, 0, 98),
        w: clampPct(item.w, 2, 100),
        h: clampPct(item.h, 2, 100),
      }))
      .filter((item) => item.en.length > 0 || item.zh.length > 0);

    return jsonResponse({
      mode: 'vision_fallback',
      pageNum,
      model,
      detectedBlocks,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'JSON 解析失败';
    return jsonResponse({ error: `解析模型输出 JSON 失败：${message}` }, 502);
  }
};
