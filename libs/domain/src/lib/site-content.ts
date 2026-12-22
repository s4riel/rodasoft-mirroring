/**
 * Content of the public website (HU-WEB-13…17, HU-TIE-04): banners, news, branches as the web shows them and the contact form.
 * The rules here are shared by the API, the web and the ERP editor.
 */

export type BannerPlacement = 'HOME' | 'NEWS' | 'ABOUT';
export const BANNER_PLACEMENTS: readonly BannerPlacement[] = ['HOME', 'NEWS', 'ABOUT'];

export const CONTENT_LIMITS = {
  title: 120,
  subtitle: 200,
  summary: 300,
  body: 20_000,
  linkLabel: 40,
  openingHours: 300,
  contactName: 80,
  contactMessage: 2_000,
  contactMessageMin: 10,
} as const;

// ── Public DTOs ─────────────────────────────────────────────────────────────

export interface PublicBranch {
  id: string;
  code: number;
  name: string;
  city: string;
  address: string | null;
  phone: string | null;
  whatsapp: string | null;
  openingHours: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface PublicBanner {
  id: string;
  title: string;
  subtitle: string | null;
  imageFile: string | null;
  linkUrl: string | null;
  linkLabel: string | null;
}

export interface PublicNewsSummary {
  slug: string;
  title: string;
  summary: string;
  imageFile: string | null;
  hasVideo: boolean;
  publishedAt: string;
}

export interface PublicNewsPost extends PublicNewsSummary {
  body: string;
  videoUrl: string | null;
}

export interface ContactInput {
  name: string;
  email?: string;
  phone?: string;
  message: string;
  /** honeypot: people never see this field, bots fill it in */
  website?: string;
}

// ── ERP DTOs ────────────────────────────────────────────────────────────────

export interface SaveBannerInput {
  placement: BannerPlacement;
  title: string;
  subtitle?: string | null;
  imageFile?: string | null;
  linkUrl?: string | null;
  linkLabel?: string | null;
  sortOrder?: number;
  isPublished?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
}

export interface BannerItem extends Required<SaveBannerInput> {
  id: string;
  updatedAt: string;
}

export interface SaveNewsInput {
  title: string;
  /** empty: built from the title */
  slug?: string;
  summary: string;
  body: string;
  imageFile?: string | null;
  videoUrl?: string | null;
  isPublished?: boolean;
}

export interface NewsItem {
  id: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  imageFile: string | null;
  videoUrl: string | null;
  isPublished: boolean;
  publishedAt: string | null;
  updatedAt: string;
}

export interface SaveBranchWebInput {
  isVisible: boolean;
  address: string | null;
  phone: string | null;
  latitude: string | null;
  longitude: string | null;
  whatsapp: string | null;
  openingHours: string | null;
}

export interface BranchWebItem extends SaveBranchWebInput {
  branchId: string;
  code: number;
  name: string;
  city: string;
}

export interface ContactMessageItem {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  message: string;
  createdAt: string;
}

// ── Rules ───────────────────────────────────────────────────────────────────

export type ContentBlock =
  { type: 'heading'; text: string } | { type: 'paragraph'; text: string } | { type: 'list'; items: string[] };

/**
 * The body of a news post is plain text with two marks: `## Heading` and `- item`; blank lines separate paragraphs. It is turned into
 * blocks that templates render as text, so no HTML is ever stored or injected.
 */
export function parseContent(text: string): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  let paragraph: string[] = [];
  let items: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'paragraph', text: paragraph.join(' ') });
    if (items.length) blocks.push({ type: 'list', items });
    paragraph = [];
    items = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      flush();
    } else if (line.startsWith('## ')) {
      flush();
      blocks.push({ type: 'heading', text: line.slice(3).trim() });
    } else if (line.startsWith('- ')) {
      if (paragraph.length) flush();
      items.push(line.slice(2).trim());
    } else {
      if (items.length) flush();
      paragraph.push(line);
    }
  }
  flush();
  return blocks;
}

/** The video id of a YouTube address (`watch?v=`, `youtu.be/`, `shorts/`, `embed/`); null for anything else. */
export function youtubeId(url: string): string | null {
  const match =
    /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&#][^\s]*)?$/.exec(
      url.trim(),
    );
  return match ? match[1] : null;
}

/** A banner link: a path of the site (`/productos`) or an `https` address. Never `javascript:` nor a protocol-relative one. */
export function isSafeLink(url: string): boolean {
  return /^\/(?![/\\])[^\s]*$/.test(url) || /^https:\/\/[^\s/]+[^\s]*$/.test(url);
}

/** Digits of a WhatsApp number with country code, as `wa.me` wants them. */
export const WHATSAPP_PATTERN = /^\d{8,15}$/;

export function whatsappUrl(number: string, message: string): string {
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

/** Files the content editor uploads are named `web-…`; only those are ever served to the public. */
export const CONTENT_FILE_PATTERN = /^web-[a-z0-9-]+_v\d+\.(jpg|png|webp)$/;
