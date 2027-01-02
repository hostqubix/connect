<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useData, withBase } from 'vitepress';

interface HeroSlide {
  id: string;
  label: string;
  caption: string;
  darkSrc: string;
  lightSrc: string;
  alt: string;
}

const slides: HeroSlide[] = [
  {
    id: 'overview',
    label: 'Overview',
    caption: 'Unified Control Center Dashboard',
    darkSrc: '/screenshots/overview/dashboard-dark.png',
    lightSrc: '/screenshots/overview/dashboard-light.png',
    alt: 'HostQubix Connect control center overview dashboard',
  },
  {
    id: 'email-overview',
    label: 'Email Overview',
    caption: 'Connect Mail V2 — Native Local SMTP',
    darkSrc: '/screenshots/email/overview-dark.png',
    lightSrc: '/screenshots/email/overview-light.png',
    alt: 'HostQubix Connect Mail V2 overview',
  },
  {
    id: 'mailboxes',
    label: 'Mailboxes',
    caption: 'Independent Multi-Mailbox Inboxes',
    darkSrc: '/screenshots/email/mailboxes-dark.png',
    lightSrc: '/screenshots/email/mailboxes-light.png',
    alt: 'HostQubix Connect multi-mailbox management table',
  },
  {
    id: 'messages',
    label: 'Messages',
    caption: 'Captured Email Inspector & Search',
    darkSrc: '/screenshots/email/messages-dark.png',
    lightSrc: '/screenshots/email/messages-light.png',
    alt: 'HostQubix Connect captured messages view',
  },
  {
    id: 'smtp-settings',
    label: 'SMTP Settings',
    caption: 'Localhost SMTP, Routing & Relay',
    darkSrc: '/screenshots/email/settings-dark.png',
    lightSrc: '/screenshots/email/settings-light.png',
    alt: 'HostQubix Connect SMTP capture settings',
  },
];

const { isDark } = useData();
const domDark = ref(true);
const activeIndex = ref(0);
const paused = ref(false);
const zoomed = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;
let themeObserver: MutationObserver | null = null;

const effectiveDark = computed(() => (typeof document === 'undefined' ? isDark.value : domDark.value));
const currentSlide = computed(() => slides[activeIndex.value] ?? slides[0]!);
const currentSrc = computed(() =>
  withBase(effectiveDark.value ? currentSlide.value.darkSrc : currentSlide.value.lightSrc),
);

function goTo(index: number) {
  activeIndex.value = (index + slides.length) % slides.length;
}

function next() {
  goTo(activeIndex.value + 1);
}

function prev() {
  goTo(activeIndex.value - 1);
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowRight') next();
  else if (e.key === 'ArrowLeft') prev();
  else if (e.key === 'Escape' && zoomed.value) zoomed.value = false;
}

function startTimer() {
  stopTimer();
  timer = setInterval(() => {
    if (!paused.value && !zoomed.value) {
      next();
    }
  }, 4500);
}

function stopTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function syncTheme() {
  if (typeof document !== 'undefined') {
    domDark.value = document.documentElement.classList.contains('dark');
  }
}

onMounted(() => {
  syncTheme();
  themeObserver = new MutationObserver(syncTheme);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  startTimer();
});

onUnmounted(() => {
  stopTimer();
  themeObserver?.disconnect();
  themeObserver = null;
});
</script>

<template>
  <div
    class="hqx-hero-slider"
    role="region"
    aria-roledescription="carousel"
    aria-label="HostQubix Connect dashboard screenshots"
    tabindex="0"
    @mouseenter="paused = true"
    @mouseleave="paused = false"
    @focusin="paused = true"
    @focusout="paused = false"
    @keydown="onKeydown"
  >
    <div class="hqx-hero-frame">
      <div class="hqx-hero-chrome">
        <div class="hqx-hero-dots" aria-hidden="true">
          <span class="hqx-dot hqx-dot-red" />
          <span class="hqx-dot hqx-dot-yellow" />
          <span class="hqx-dot hqx-dot-green" />
        </div>
        <div class="hqx-hero-url">
          <span class="hqx-hero-label">{{ currentSlide.label }}</span>
          <span class="hqx-hero-sep">·</span>
          <span class="hqx-hero-caption">{{ currentSlide.caption }}</span>
        </div>
        <div class="hqx-hero-counter" aria-live="polite">
          {{ activeIndex + 1 }} / {{ slides.length }}
        </div>
      </div>

      <div class="hqx-hero-viewport" @click="zoomed = true" :title="`Click to expand: ${currentSlide.caption}`">
        <transition name="hqx-fade" mode="out-in">
          <img
            :key="`${currentSlide.id}-${effectiveDark ? 'dark' : 'light'}`"
            :src="currentSrc"
            :alt="currentSlide.alt"
            class="hqx-hero-img"
            loading="eager"
          />
        </transition>

        <button
          type="button"
          class="hqx-slider-arrow hqx-slider-prev"
          aria-label="Previous screenshot"
          @click.stop="prev"
        >
          ‹
        </button>
        <button
          type="button"
          class="hqx-slider-arrow hqx-slider-next"
          aria-label="Next screenshot"
          @click.stop="next"
        >
          ›
        </button>
      </div>
    </div>

    <div class="hqx-slider-controls" role="tablist" aria-label="Select dashboard screenshot">
      <button
        v-for="(slide, idx) in slides"
        :key="slide.id"
        type="button"
        role="tab"
        :aria-selected="idx === activeIndex"
        :aria-label="`Show ${slide.label} screenshot`"
        class="hqx-slider-pill"
        :class="{ active: idx === activeIndex }"
        @click="goTo(idx)"
      >
        {{ slide.label }}
      </button>
    </div>

    <div
      v-if="zoomed"
      class="hqx-lightbox"
      role="dialog"
      aria-modal="true"
      :aria-label="currentSlide.caption"
      @click="zoomed = false"
    >
      <img :src="currentSrc" :alt="currentSlide.alt" @click.stop />
    </div>
  </div>
</template>
