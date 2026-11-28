/**
 * 计算中英文混排内容的预计阅读时间（分钟）
 * 中文按 ~350 字/分钟，英文按 ~200 词/分钟估算
 */
export function estimateReadingTime(rawContent: string = ''): number {
  const cleaned = rawContent
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[.*?\]\(.*?\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_~|-]/g, ' ');

  const cjkMatches = cleaned.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? [];
  const latinWords = cleaned
    .replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const minutes = cjkMatches.length / 350 + latinWords.length / 200;
  return Math.max(1, Math.ceil(minutes));
}

export function formatDateISO(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function formatDateReadable(date: Date): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(date)
    .replace(/\//g, '-');
}
