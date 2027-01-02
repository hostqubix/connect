import { describe, expect, it } from 'vitest';
import {
  analyzeEmailMessage,
  buildSnippet,
  detectRemoteImages,
  sanitizeEmailHtml,
} from '@/server/mail/analyzer';
import { matchProjectForMessage, sanitizeAttachmentFilename } from '@/server/mail/settings';
import { buildFrameworkSnippet } from '@/components/mail/mail-testing-panel';

describe('Mail HTML sanitization & XSS prevention', () => {
  it('strips scripts, iframes, inline event handlers, and javascript: links', () => {
    const dirty = `
      <div>
        <script>alert('xss')</script>
        <iframe src="https://evil.test"></iframe>
        <a href="javascript:alert(1)" onclick="steal()">Click me</a>
        <img src="https://tracker.test/pixel.png" onerror="alert(2)" alt="Pixel" />
        <p style="color:red">Safe text</p>
      </div>
    `;
    const clean = sanitizeEmailHtml(dirty, { allowRemoteImages: false });
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain(' src="https://tracker.test/pixel.png"');
    expect(clean).toContain('data-blocked-src="https://tracker.test/pixel.png"');
    expect(clean).toContain('Safe text');
  });

  it('allows remote images only when allowRemoteImages=true', () => {
    const html = '<img src="https://example.test/logo.png" alt="Logo" />';
    const blocked = sanitizeEmailHtml(html, { allowRemoteImages: false });
    const allowed = sanitizeEmailHtml(html, { allowRemoteImages: true });
    expect(blocked).not.toContain(' src="https://example.test/logo.png"');
    expect(blocked).toContain('data-blocked-src="https://example.test/logo.png"');
    expect(allowed).toContain(' src="https://example.test/logo.png"');
  });

  it('maps inline cid: images to authenticated attachment download URLs', () => {
    const html = '<img src="cid:hero-logo@connect.test" alt="Hero" />';
    const clean = sanitizeEmailHtml(html, {
      attachments: [{ id: 'att-123', contentId: '<hero-logo@connect.test>', isInline: true }],
    });
    expect(clean).toContain('/api/mail/attachments/att-123?inline=1');
  });
});

describe('Mail analyzer & helpers', () => {
  it('flags missing subject, missing text alt, script tags, suspicious links, and missing alt', () => {
    const res = analyzeEmailMessage({
      subject: '',
      fromHeader: '',
      messageIdHeader: null,
      htmlBody: '<script>x</script><img src="https://a.test/1.png"><a href="http://1.2.3.4/login">Verify</a><table><tr><td>unclosed',
      textBody: null,
      attachmentTotalBytes: 12 * 1024 * 1024,
    });
    const codes = res.issues.map((i) => i.code);
    expect(codes).toContain('missing_subject');
    expect(codes).toContain('missing_from');
    expect(codes).toContain('missing_text_alt');
    expect(codes).toContain('script_tag_present');
    expect(codes).toContain('suspicious_links');
    expect(codes).toContain('missing_img_alt');
    expect(codes).toContain('remote_images');
    expect(codes).toContain('malformed_html_table');
    expect(codes).toContain('large_attachments');
    expect(res.score).toBeLessThan(40);
  });

  it('detects remote images and generates safe snippets', () => {
    expect(detectRemoteImages('<img src="https://cdn.example.test/a.png">')).toEqual([
      'https://cdn.example.test/a.png',
    ]);
    expect(buildSnippet(null, '<div>Hello <b>world</b>!</div>')).toBe('Hello world!');
  });

  it('sanitizes attachment filenames against path traversal', () => {
    expect(sanitizeAttachmentFilename('../../etc/passwd')).toBe('.._.._etc_passwd'.replace(/^\.+/, ''));
    expect(sanitizeAttachmentFilename('report\r\n.pdf')).toBe('report_.pdf');
    expect(sanitizeAttachmentFilename('')).toBe('attachment.bin');
  });

  it('matches project routing rules case-insensitively', () => {
    const matched = matchProjectForMessage({
      rules: [{ id: 'r1', projectId: 'proj-laravel', matchField: 'to', pattern: '@laravel.test' }],
      toHeader: 'User <user@LARAVEL.test>',
      fromHeader: 'a@b.test',
      subject: 'Welcome',
      envelopeTo: ['user@laravel.test'],
    });
    expect(matched).toBe('proj-laravel');
  });

  it('builds copy-ready framework snippets', () => {
    expect(buildFrameworkSnippet('laravel', null)).toContain('MAIL_HOST=127.0.0.1');
    expect(buildFrameworkSnippet('nodemailer', null)).toContain('nodemailer.createTransport');
    expect(buildFrameworkSnippet('django', null)).toContain('EMAIL_PORT = 1025');
  });
});
