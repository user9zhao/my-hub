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

export const SITE = {
  title: 'Kaelen · Personal Hub',
  shortTitle: 'Kaelen',
  description: '后端架构师与 AI 工程实践者的个人数字大本营：记录独立开发作品、技术架构思考与商业复盘。',
  /** 部署后请替换为你的正式域名（用于 Canonical URL、OG 标签与 Sitemap / RSS） */
  url: 'https://your-domain.com',
  locale: 'zh-CN',
  author: 'Kaelen',
  /** 默认 OG 分享图（可选，放在 public/ 下；若无则省略或使用纯文本卡片） */
  ogImage: '',
} as const;

export const PROFILE = {
  /** 替换为你的英文名 / 网名 / 代号 */
  name: 'Kaelen',
  /** 一句话个人定位 */
  tagline: '后端架构师 / AI 工程实践者 / Build in Public',
  /** 2~3 句简洁介绍 */
  bio: [
    '拥有多年高并发分布式系统与云原生后端架构经验，目前专注将工程化思维带入 AI 应用与独立产品开发。',
    '信奉「少即是多」的软件美学，持续用最小可行产品（MVP）验证真实需求，并在此公开记录技术拆解与商业复盘。',
  ],
  location: 'Shanghai / Remote',
  availability: '开放技术咨询与独立产品交流',
} as const;

export const SOCIALS: SocialLink[] = [
  {
    name: 'GitHub',
    href: 'https://github.com/your-handle',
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
