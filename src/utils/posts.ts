/**
 * 统计中英文混排内容的纯文本字数（中文按字、英文按词）及预计阅读时间
 */
export function getContentStats(rawContent: string = ''): {
  wordCount: number;
  readingMinutes: number;
} {
  const cleaned = rawContent
    .replace(/import\s+.*?from\s+['"].*?['"];?/g, ' ')
    .replace(/<[^>]+>/g, ' ')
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

  const wordCount = cjkMatches.length + latinWords.length;
  const readingMinutes = Math.max(1, Math.ceil(cjkMatches.length / 350 + latinWords.length / 200));

  return { wordCount, readingMinutes };
}

export function estimateReadingTime(rawContent: string = ''): number {
  return getContentStats(rawContent).readingMinutes;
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
