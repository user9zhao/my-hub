export interface SocialLink {
  name: 'GitHub' | 'X' | 'Email' | 'RSS';
  href: string;
  label: string;
  external?: boolean;
}

export interface NavItem {
  label: string;
  href: string;
}

export interface TimelineItem {
  period: string;
  role: string;
  org: string;
  summary: string;
  highlights: string[];
}

export const SITE = {
  title: 'Kaelen · Personal Hub',
  shortTitle: 'Kaelen',
  description: '后端架构师与 AI 工程实践者的沉浸式数字大本营：聚焦分布式系统、AI 工程流水线与独立产品构建。',
  /** 部署后请替换为你的正式域名（用于 Canonical URL、OG 标签与 Sitemap / RSS） */
  url: 'https://your-domain.com',
  locale: 'zh-CN',
  author: 'Kaelen',
  ogImage: '',
} as const;

export const PROFILE = {
  /** 替换为你的英文名 / 网名 / 代号 */
  name: 'Kaelen',
  headline: 'Building Resilient Systems & AI-Native Products.',
  tagline: '后端架构师 / AI 工程实践者 / Build in Public',
  roles: ['Backend Architect', 'AI Engineering', 'Build in Public'],
  bio: [
    '深耕高并发分布式架构与边缘计算，当前专注将严谨的工程化约束带入大模型应用与独立 SaaS 产品开发。',
    '崇尚克制、高密度的软件美学，以最小可行产品（MVP）持续验证真实需求，并公开沉淀技术拆解与商业复盘。',
  ],
  location: 'Shanghai / Remote',
  availability: 'Open to Indie Collaborations & Architecture Consulting',
  currentlyBuilding: {
    name: 'EdgeKV Inspector v0.4',
    stage: 'Beta Testing',
    progress: 72,
    note: '正在完善 Cloudflare D1 / KV 跨环境数据快照 Diff 引擎与 CLI 导出能力。',
  },
  techRadar: [
    { name: 'Go / Rust', category: 'Core' },
    { name: 'TypeScript', category: 'Core' },
    { name: 'Cloudflare Edge', category: 'Infra' },
    { name: 'LLM Eval & Agents', category: 'AI' },
    { name: 'Distributed KV', category: 'Infra' },
    { name: 'Astro / Tailwind', category: 'Web' },
  ],
} as const;

export const SOCIALS: SocialLink[] = [
  {
    name: 'GitHub',
    href: 'https://github.com/user9zhao',
    label: 'GitHub',
    external: true,
  },
  {
    name: 'X',
    href: 'https://x.com/your-handle',
    label: 'X (Twitter)',
    external: true,
  },
  {
    name: 'Email',
    href: 'mailto:hello@your-domain.com',
    label: '发送邮件',
    external: false,
  },
  {
    name: 'RSS',
    href: '/rss.xml',
    label: 'RSS 订阅',
    external: false,
  },
];

export const NAV_ITEMS: NavItem[] = [
  { label: '首页', href: '/' },
  { label: '作品', href: '/projects' },
  { label: '文章', href: '/posts' },
  { label: '关于', href: '/about' },
];

export const TIMELINE: TimelineItem[] = [
  {
    period: '2025 — Present',
    role: 'Independent Maker & AI Systems Engineer',
    org: 'Build in Public',
    summary: '专注用极简边缘架构打造面向开发者的 AI 工程工具与轻量 SaaS 产品。',
    highlights: [
      '发布 PromptEval CLI，构建基于确定性契约的 LLM 回归测试流',
      '启动个人数字大本营与深度技术写作，沉淀工程与商业复盘',
    ],
  },
  {
    period: '2022 — 2025',
    role: 'Senior Backend & Distributed Systems Architect',
    org: 'Cloud Infrastructure Team',
    summary: '主导高并发 API 网关、多区域配置中心与低延迟可观测性链路建设。',
    highlights: [
      '将核心网关 P99 延迟从 68ms 压降至 19ms，支撑日均十亿级边缘请求',
      '设计轻量流式日志索引架构，降低 45% 存储与检索成本',
    ],
  },
  {
    period: '2019 — 2022',
    role: 'Backend Software Engineer',
    org: 'FinTech & Data Platform',
    summary: '负责高可靠交易清结算微服务、分布式任务调度与数据一致性保障。',
    highlights: [
      '构建基于事件溯源的幂等状态机，实现关键链路零资金差错',
    ],
  },
];

/**
 * Giscus 评论系统配置（占位配置）
 * 前往 https://giscus.app 获取仓库参数后，将 enabled 改为 true 即可在文章底部激活评论区
 */
export const GISCUS = {
  enabled: false,
  repo: 'user9zhao/my-hub',
  repoId: 'YOUR_REPO_ID',
  category: 'Announcements',
  categoryId: 'YOUR_CATEGORY_ID',
  mapping: 'pathname',
  lang: 'zh-CN',
} as const;
