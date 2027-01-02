import sanitizeHtml from 'sanitize-html';
import type { MailAnalysisIssue, MailAnalysisResult, MailAttachmentInfo } from './types';

export function buildSnippet(textBody: string | null, htmlBody: string | null, maxLen = 140): string {
  const source = (textBody && textBody.trim()) ||
    (htmlBody
      ? sanitizeHtml(htmlBody, { allowedTags: [], allowedAttributes: {} })
      : '');
  const collapsed = source.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, maxLen - 1).trimEnd()}…`;
}

export function sanitizeEmailHtml(
  rawHtml: string | null | undefined,
  options: {
    allowRemoteImages?: boolean;
    attachments?: Array<Pick<MailAttachmentInfo, 'id' | 'contentId' | 'isInline'>>;
  } = {},
): string {
  if (!rawHtml) return '';
  const allowRemoteImages = Boolean(options.allowRemoteImages);
  const cidMap = new Map<string, string>();
  for (const att of options.attachments || []) {
    if (att.contentId) {
      const normalized = att.contentId.replace(/^<|>$/g, '').trim().toLowerCase();
      cidMap.set(normalized, `/api/mail/attachments/${encodeURIComponent(att.id)}?inline=1`);
    }
  }

  return sanitizeHtml(rawHtml, {
    allowedTags: [
      'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'code', 'col', 'colgroup',
      'dd', 'del', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'h1', 'h2',
      'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li', 'ol', 'p', 'pre', 'q',
      's', 'section', 'small', 'span', 'strong', 'sub', 'sup', 'table', 'tbody',
      'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'article', 'header', 'footer',
      'center', 'font',
    ],
    allowedAttributes: {
      '*': ['style', 'class', 'dir', 'lang', 'align', 'valign', 'bgcolor', 'color', 'width', 'height', 'title'],
      a: ['href', 'name', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height', 'border', 'data-blocked-src'],
      table: ['border', 'cellpadding', 'cellspacing', 'role'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan', 'scope'],
      font: ['face', 'size', 'color'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel', 'data', 'cid'],
    allowedSchemesAppliedToAttributes: ['href', 'src'],
    disallowedTagsMode: 'discard',
    transformTags: {
      a: (_tagName, attribs) => {
        const href = (attribs.href || '').trim();
        const safeHref = /^https?:|^mailto:|^tel:|^#/i.test(href) ? href : '#';
        return {
          tagName: 'a',
          attribs: {
            ...attribs,
            href: safeHref,
            target: '_blank',
            rel: 'noopener noreferrer nofollow',
          },
        };
      },
      img: (_tagName, attribs) => {
        const rawSrc = (attribs.src || '').trim();
        if (rawSrc.toLowerCase().startsWith('cid:')) {
          const cidKey = rawSrc.slice(4).replace(/^<|>$/g, '').trim().toLowerCase();
          const mapped = cidMap.get(cidKey);
          return {
            tagName: 'img',
            attribs: {
              ...attribs,
              src: mapped || '',
            },
          };
        }
        if (/^https?:\/\//i.test(rawSrc) && !allowRemoteImages) {
          return {
            tagName: 'img',
            attribs: {
              alt: attribs.alt || 'Remote image blocked',
              'data-blocked-src': rawSrc,
              style: 'display:inline-block;border:1px dashed #64748b;padding:4px 8px;font-size:11px;color:#64748b;',
            },
          };
        }
        if (/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(rawSrc)) {
          return { tagName: 'img', attribs };
        }
        if (/^https?:\/\//i.test(rawSrc) && allowRemoteImages) {
          return { tagName: 'img', attribs };
        }
        return { tagName: 'img', attribs: { alt: attribs.alt || 'Blocked image' } };
      },
    },
  });
}

export function detectRemoteImages(htmlBody: string | null | undefined): string[] {
  if (!htmlBody) return [];
  const matches: string[] = [];
  const re = /<img[^>]+src\s*=\s*["']?\s*(https?:\/\/[^"'\s>]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(htmlBody)) !== null) {
    if (m[1]) matches.push(m[1]);
  }
  return Array.from(new Set(matches));
}

export function analyzeEmailMessage(params: {
  subject: string;
  fromHeader: string;
  messageIdHeader: string | null;
  htmlBody: string | null;
  textBody: string | null;
  attachmentTotalBytes: number;
}): MailAnalysisResult {
  const issues: MailAnalysisIssue[] = [];
  const html = params.htmlBody || '';
  const text = params.textBody || '';
  const hasHtml = html.trim().length > 0;
  const hasText = text.trim().length > 0;
  const htmlSizeBytes = Buffer.byteLength(html, 'utf8');
  const textSizeBytes = Buffer.byteLength(text, 'utf8');

  if (!params.subject.trim()) {
    issues.push({ code: 'missing_subject', severity: 'warning', message: 'Email is missing a Subject header.' });
  }
  if (!params.fromHeader.trim()) {
    issues.push({ code: 'missing_from', severity: 'error', message: 'Email is missing a From header.' });
  }
  if (!params.messageIdHeader) {
    issues.push({ code: 'missing_message_id', severity: 'info', message: 'Email is missing a Message-ID header.' });
  }
  if (hasHtml && !hasText) {
    issues.push({
      code: 'missing_text_alt',
      severity: 'warning',
      message: 'HTML message has no plain-text alternative (multipart/alternative recommended).',
    });
  }
  if (htmlSizeBytes > 102 * 1024) {
    issues.push({
      code: 'large_html',
      severity: 'warning',
      message: `HTML body is ${(htmlSizeBytes / 1024).toFixed(1)} KiB (clients like Gmail clip messages over ~102 KiB).`,
    });
  }
  if (params.attachmentTotalBytes > 10 * 1024 * 1024) {
    issues.push({
      code: 'large_attachments',
      severity: 'warning',
      message: `Total attachment size is ${(params.attachmentTotalBytes / (1024 * 1024)).toFixed(1)} MiB.`,
    });
  }

  // Image inspection
  const imgTagMatches = html.match(/<img\b[^>]*>/gi) || [];
  const remoteImages = detectRemoteImages(html);
  let missingAltCount = 0;
  for (const tag of imgTagMatches) {
    if (!/\balt\s*=/i.test(tag)) missingAltCount++;
  }
  if (missingAltCount > 0) {
    issues.push({
      code: 'missing_img_alt',
      severity: 'info',
      message: `${missingAltCount} image(s) are missing alt text for accessibility.`,
    });
  }
  if (remoteImages.length > 0) {
    issues.push({
      code: 'remote_images',
      severity: 'info',
      message: `Contains ${remoteImages.length} remote image reference(s) (blocked by default in preview).`,
    });
  }

  // Script & suspicious link checks
  if (/<script\b/i.test(html)) {
    issues.push({
      code: 'script_tag_present',
      severity: 'error',
      message: 'HTML contains <script> tag(s) (stripped in preview).',
    });
  }

  const linkMatches = Array.from(html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)).map((m) => m[1] || '');
  const suspiciousLinks: string[] = [];
  for (const link of linkMatches) {
    const trimmed = link.trim();
    if (/^(javascript|vbscript|data):/i.test(trimmed)) {
      suspiciousLinks.push(trimmed);
    } else if (/^https?:\/\/\d{1,3}(?:\.\d{1,3}){3}(?:[:/]|$)/i.test(trimmed)) {
      suspiciousLinks.push(trimmed);
    }
  }
  if (suspiciousLinks.length > 0) {
    issues.push({
      code: 'suspicious_links',
      severity: 'warning',
      message: `Detected ${suspiciousLinks.length} potentially suspicious link(s) (script scheme or raw IP URL).`,
    });
  }

  // Simple HTML balance check
  const openTables = (html.match(/<table\b/gi) || []).length;
  const closeTables = (html.match(/<\/table>/gi) || []).length;
  if (openTables !== closeTables) {
    issues.push({
      code: 'malformed_html_table',
      severity: 'warning',
      message: `Unbalanced <table> tags (${openTables} open, ${closeTables} close).`,
    });
  }

  const penalty = issues.reduce(
    (sum, i) => sum + (i.severity === 'error' ? 20 : i.severity === 'warning' ? 10 : 3),
    0,
  );
  const score = Math.max(0, Math.min(100, 100 - penalty));

  return {
    score,
    hasHtml,
    hasText,
    htmlSizeBytes,
    textSizeBytes,
    attachmentTotalBytes: params.attachmentTotalBytes,
    imageCount: imgTagMatches.length,
    remoteImageCount: remoteImages.length,
    missingAltCount,
    linkCount: linkMatches.length,
    suspiciousLinks: Array.from(new Set(suspiciousLinks)).slice(0, 20),
    issues,
  };
}
