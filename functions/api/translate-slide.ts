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

interface TranslateSlideRequest {
  imageBase64?: string;
  pageNum?: number;
  totalPages?: number;
  domainContext?: string;
  accessCode?: string;
  customApi?: CustomApiConfig;
}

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

const SYSTEM_PROMPT = `你是一位精通消费电子、智能出行与 B2B 硬件外贸的专业产品画册翻译官。
请识别整页图片中的所有中文（包括压在背景图/产品图上的大字、角标和密集规格表），翻译为地道、简洁、符合海外商业审美的高级英文，严格只输出以下合法 JSON（不要包裹 markdown 代码块以外的多余说明）：

{
  "pageType": "cover | feature | spec_table | scene",
  "badge": "顶部或角落标签英文（如 Recommended Scenario: Campus，没有则留空字符串）",
  "title": "本页主标题英文",
  "subtitle": "副标题或核心 Slogan 英文",
  "bullets": [
    { "heading": "卖点小标题（可选）", "text": "对应英文卖点描述" }
  ],
  "table": {
    "headers": ["表头1", "表头2"],
    "rows": [["参数名英文", "参数值英文"]]
  },
  "imageNotes": ["图片机身/示意图内文字的补充翻译（如有，如换电步骤 1/2/3）"]
}

严格规则：
1. 如果某页没有表格，"table" 必须返回 null；
2. 如果包含密集参数表（如双栏或四栏参数表），务必将所有参数成对完整还原进 "table.rows"，严禁错行或漏掉单位（如 36V 250W、25 km/h、IPX7）；
3. 保留型号编码、认证标识（CE、UL、EN15194 等）及数字精度；
4. 只返回合法 JSON 对象本身，不要添加任何解释性文字。`;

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

function normalizeSlide(raw: Record<string, unknown>): TranslatedSlide {
  const validTypes = new Set(['cover', 'feature', 'spec_table', 'scene']);
  const pageType =
    typeof raw.pageType === 'string' && validTypes.has(raw.pageType)
      ? (raw.pageType as TranslatedSlide['pageType'])
      : 'feature';

  const bullets: TranslatedBullet[] = Array.isArray(raw.bullets)
    ? raw.bullets
        .map((item) => {
          if (typeof item === 'string') {
            return { text: item };
          }
          if (item && typeof item === 'object') {
            const obj = item as Record<string, unknown>;
            const heading = typeof obj.heading === 'string' ? obj.heading.trim() : undefined;
            const text = typeof obj.text === 'string' ? obj.text.trim() : '';
            if (text || heading) {
              return heading ? { heading, text } : { text };
            }
          }
          return null;
        })
        .filter((b): b is TranslatedBullet => b !== null)
    : [];

  let table: TranslatedTable | null = null;
  if (raw.table && typeof raw.table === 'object') {
    const tbl = raw.table as Record<string, unknown>;
    const headers = Array.isArray(tbl.headers) ? tbl.headers.map((h) => String(h ?? '').trim()) : [];
    const rows = Array.isArray(tbl.rows)
      ? tbl.rows
          .filter((r) => Array.isArray(r))
          .map((r) => (r as unknown[]).map((cell) => String(cell ?? '').trim()))
      : [];
    if (headers.length > 0 || rows.length > 0) {
      table = { headers, rows };
    }
  }

  const imageNotes = Array.isArray(raw.imageNotes)
    ? raw.imageNotes.map((n) => String(n ?? '').trim()).filter(Boolean)
    : [];

  return {
    pageType,
    badge: typeof raw.badge === 'string' ? raw.badge.trim() : '',
    title: typeof raw.title === 'string' ? raw.title.trim() : '',
    subtitle: typeof raw.subtitle === 'string' ? raw.subtitle.trim() : '',
    bullets,
    table,
    imageNotes,
  };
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
  const imageUrl = rawImage.startsWith('data:image/')
    ? rawImage
    : `data:image/jpeg;base64,${rawImage}`;

  const userPrompt = [
    `当前页面：第 ${pageNum} 页 / 共 ${totalPages} 页。`,
    `行业与产品语境：${domainContext}。`,
    '请完整识别页面所有中文并翻译为专业商业英文，严格按指定 JSON 结构输出。',
  ].join('\n');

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
        max_tokens: 2048,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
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
    const normalized = normalizeSlide(parsed);

    return jsonResponse({
      pageNum,
      model,
      slide: normalized,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'JSON 解析失败';
    return jsonResponse({ error: `解析模型输出 JSON 失败：${message}` }, 502);
  }
};
