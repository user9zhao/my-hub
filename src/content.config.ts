import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    tags: z.array(z.string()).default([]),
    draft: z.boolean().default(false),
    featured: z.boolean().default(false),
  }),
});

const projects = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/projects' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    painPoint: z.string().optional(),
    status: z.enum(['Live', 'Building', 'Idea']),
    tags: z.array(z.string()).default([]),
    url: z
      .string()
      .refine((v) => v.startsWith('/') || URL.canParse(v), {
        message: 'Must be a relative path or valid URL',
      })
      .optional(),
    repo: z.url().optional(),
    postSlug: z.string().optional(),
    isOpenSource: z.boolean().default(false),
    featured: z.boolean().default(false),
    order: z.number().default(100),
    mockupLabel: z.string().optional(),
  }),
});

export const collections = { posts, projects };
