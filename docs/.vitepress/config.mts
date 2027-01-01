import { defineConfig } from 'vitepress';
import { navbar } from './navigation/navbar';
import { sidebar } from './navigation/sidebar';

const base = process.env.CONNECT_DOCS_BASE || '/connect/';
const siteUrl = 'https://hostqubix.github.io/connect/';

export default defineConfig({
  title: 'HostQubix Connect',
  description: 'The all-in-one local development control center.',
  lang: 'en-US',
  base,
  cleanUrls: false,
  lastUpdated: true,
  srcExclude: ['internal/**', 'README.md'],
  ignoreDeadLinks: [/^http:\/\/127\.0\.0\.1/, /^http:\/\/localhost/],
  sitemap: {
    hostname: siteUrl,
  },
  head: [
    ['link', { rel: 'icon', href: `${base}connect-logo.png`, type: 'image/png' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:title', content: 'HostQubix Connect Documentation' }],
    ['meta', { property: 'og:description', content: 'The all-in-one local development control center.' }],
    ['meta', { property: 'og:url', content: siteUrl }],
  ],
  themeConfig: {
    logo: '/connect-logo.png',
    siteTitle: 'HostQubix Connect',
    nav: navbar,
    sidebar,
    search: {
      provider: 'local',
    },
    editLink: {
      pattern: 'https://github.com/hostqubix/connect/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/hostqubix/connect' },
    ],
    footer: {
      message: 'HostQubix Connect — Local-first developer control center.',
      copyright: '© HostQubix',
    },
    outline: {
      level: [2, 3],
    },
  },
});
