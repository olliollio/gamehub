/*
 * All movement on the page lives here:
 * - Lenis: smooth scrolling (the page glides instead of jumping line by line)
 * - GSAP ScrollTrigger: animations tied to the scroll position
 *
 * If the visitor's system asks for less motion (prefers-reduced-motion), none of this runs:
 * the page scrolls normally and everything is shown in its final state.
 */
import Lenis from 'lenis';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll<T>(sel));

const navHeight = () => $('[data-nav]')?.offsetHeight ?? 0;

export function initMotion() {
  const motion = document.documentElement.classList.contains('motion');
  const lenis = motion ? startLenis() : null;

  setupJumpLinks(lenis);
  setupActiveLink();
  if (!motion) return;

  heroIntro();
  heroScroll();
  progressBar();
  navAutoHide(lenis!);
  marquee();
  statement();
  features();
  counters();
  reveals();
  gamesList();
  downloadFinale();

  // Opening an FAQ answer makes the page longer; later animations must know.
  $$('[data-faq]').forEach((d) => d.addEventListener('toggle', () => ScrollTrigger.refresh()));

  // Fonts and images change heights; measure again once everything is in.
  document.fonts?.ready.then(() => ScrollTrigger.refresh());
  window.addEventListener('load', () => ScrollTrigger.refresh());
}

/* ---------- Smooth scrolling ---------- */

function startLenis() {
  const lenis = new Lenis({
    lerp: 0.085, // lower = floatier
    wheelMultiplier: 1,
    touchMultiplier: 1.4,
  });
  // One clock for both: Lenis moves the page, ScrollTrigger reads the new position.
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((time) => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
  return lenis;
}

/** Links like href="#download" glide to their section (and stop below the nav bar). */
function setupJumpLinks(lenis: Lenis | null) {
  $$<HTMLAnchorElement>('a[href^="#"]').forEach((link) => {
    link.addEventListener('click', (e) => {
      const id = link.getAttribute('href')!;
      const target = id === '#top' ? document.body : $(id);
      if (!target) return;
      e.preventDefault();
      if (lenis) {
        lenis.scrollTo(id === '#top' ? 0 : target, {
          offset: -navHeight() + 1,
          duration: 1.6,
          easing: (t) => 1 - Math.pow(1 - t, 4),
        });
      } else {
        target.scrollIntoView();
      }
      history.replaceState(null, '', id === '#top' ? location.pathname : id);
    });
  });
}

/** Underlines the nav link of the section you are in. */
function setupActiveLink() {
  const links = $$<HTMLAnchorElement>('[data-nav-link]');
  links.forEach((link) => {
    const section = $(link.getAttribute('href')!);
    if (!section) return;
    ScrollTrigger.create({
      trigger: section,
      start: 'top 50%',
      end: 'bottom 50%',
      onToggle: ({ isActive }) => link.classList.toggle('is-active', isActive),
    });
  });
}

/* ---------- Hero ---------- */

function heroIntro() {
  gsap
    .timeline({ defaults: { ease: 'expo.out' }, delay: 0.15 })
    .to('[data-hero-line]', { y: 0, duration: 1.3, stagger: 0.12 })
    .to('[data-hero-fade]', { opacity: 1, y: 0, duration: 1, stagger: 0.08, startAt: { y: 24 } }, 0.35)
    .to('[data-hero-shot]', { opacity: 1, duration: 1.4, ease: 'power2.out' }, 0.6);
}

function heroScroll() {
  // The launcher screenshot starts tilted back and stands up as you scroll.
  gsap.fromTo(
    '[data-hero-shot]',
    { rotateX: 28, scale: 0.86, yPercent: 0 },
    {
      rotateX: 0,
      scale: 1,
      ease: 'none',
      scrollTrigger: { trigger: '[data-hero-shot-wrap]', start: 'top 92%', end: 'top 18%', scrub: true },
    },
  );
  // The big headline drifts up and fades a little faster than the page.
  gsap.to('[data-hero-title]', {
    yPercent: -28,
    opacity: 0.15,
    ease: 'none',
    scrollTrigger: { trigger: '.hero', start: 'top top', end: '60% top', scrub: true },
  });
  gsap.to('[data-hero-glow]', {
    scale: 1.4,
    opacity: 0.4,
    ease: 'none',
    scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true },
  });
}

/* ---------- Chrome ---------- */

function progressBar() {
  gsap.to('[data-progress]', {
    scaleX: 1,
    ease: 'none',
    scrollTrigger: { start: 0, end: 'max', scrub: 0.3 },
  });
}

function navAutoHide(lenis: Lenis) {
  const root = document.documentElement;
  lenis.on('scroll', ({ scroll, direction }: Lenis) => {
    root.classList.toggle('nav-hidden', direction === 1 && scroll > window.innerHeight * 0.6);
  });
}

/* ---------- Sections ---------- */

function marquee() {
  const section = $('[data-marquee]');
  if (!section) return;
  const scrub = { trigger: section, start: 'top bottom', end: 'bottom top', scrub: 0.6 };
  gsap.fromTo('[data-marquee-row="left"]', { xPercent: 0 }, { xPercent: -25, ease: 'none', scrollTrigger: scrub });
  gsap.fromTo('[data-marquee-row="right"]', { xPercent: -25 }, { xPercent: 0, ease: 'none', scrollTrigger: scrub });
}

function statement() {
  const words = $$('[data-statement] [data-word]');
  if (!words.length) return;
  gsap.to(words, {
    opacity: 1,
    ease: 'none',
    stagger: 0.1,
    scrollTrigger: { trigger: '[data-statement] .text', start: 'top 80%', end: 'bottom 45%', scrub: true },
  });
}

function features() {
  const section = $('[data-features]');
  const track = $('[data-features-track]');
  if (!section || !track) return;

  const mm = gsap.matchMedia();

  // Wide screens: pin the section and slide the panels sideways.
  mm.add('(min-width: 900px)', () => {
    const distance = () => track.scrollWidth - window.innerWidth;
    const slide = gsap.to(track, {
      x: () => -distance(),
      ease: 'none',
      scrollTrigger: {
        trigger: section,
        start: 'top top',
        end: () => '+=' + distance(),
        pin: true,
        scrub: 0.8,
        invalidateOnRefresh: true,
      },
    });

    $$('[data-feature]', section).forEach((panel) => {
      const img = $('[data-feature-img]', panel);
      const copy = $$('.num, .title, .text, .tags', panel);
      // The whole screenshot frame drifts a little against its panel (parallax). The frame moves,
      // not the picture inside it, so the screenshot is always shown in full.
      if (img) {
        gsap.fromTo(
          img,
          { xPercent: 6 },
          {
            xPercent: -6,
            ease: 'none',
            scrollTrigger: { trigger: panel, containerAnimation: slide, start: 'left right', end: 'right left', scrub: true },
          },
        );
      }
      gsap.from(copy, {
        y: 50,
        opacity: 0,
        stagger: 0.08,
        duration: 0.9,
        ease: 'expo.out',
        scrollTrigger: { trigger: panel, containerAnimation: slide, start: 'left 70%', toggleActions: 'play none none reverse' },
      });
    });
  });

  // Narrow screens: panels just rise into view one after another.
  mm.add('(max-width: 899px)', () => {
    $$('[data-feature]', section).forEach((panel) => {
      gsap.from(panel.children, {
        y: 60,
        opacity: 0,
        stagger: 0.1,
        duration: 1,
        ease: 'expo.out',
        scrollTrigger: { trigger: panel, start: 'top 80%' },
      });
    });
  });
}

function counters() {
  $$<HTMLElement>('[data-count]').forEach((el) => {
    const end = Number(el.dataset.count);
    if (!end) return; // nothing to count up to (e.g. a price of 0)
    const decimals = Number(el.dataset.decimals ?? 0);
    const state = { v: 0 };
    el.textContent = (0).toFixed(decimals);
    gsap.to(state, {
      v: end,
      duration: 2.2,
      ease: 'power3.out',
      scrollTrigger: { trigger: el, start: 'top 85%' },
      onUpdate: () => (el.textContent = state.v.toFixed(decimals)),
    });
  });
}

/** Anything marked data-reveal rises and fades in when it enters the screen. */
function reveals() {
  const items = $$('[data-reveal]');
  gsap.set(items, { y: 50, opacity: 0 });
  ScrollTrigger.batch(items, {
    start: 'top 88%',
    once: true,
    onEnter: (batch) => gsap.to(batch, { y: 0, opacity: 1, duration: 1.1, ease: 'expo.out', stagger: 0.1 }),
  });
}

function gamesList() {
  const rows = $$('[data-game-row]');
  if (!rows.length) return;
  gsap.from(rows, {
    xPercent: -8,
    opacity: 0,
    duration: 1,
    ease: 'expo.out',
    stagger: 0.08,
    scrollTrigger: { trigger: rows[0].parentElement, start: 'top 80%' },
  });
  const frame = $('#games [data-parallax]');
  if (frame) {
    gsap.fromTo(
      frame,
      { y: 80, rotate: 2 },
      { y: -40, rotate: 0, ease: 'none', scrollTrigger: { trigger: frame, start: 'top bottom', end: 'bottom top', scrub: true } },
    );
  }
}

function downloadFinale() {
  const title = $('[data-download-title]');
  if (!title) return;
  // The two lines start apart and slide together as you arrive.
  const [a, b] = Array.from(title.children);
  const st = { trigger: '[data-download-section]', start: 'top bottom', end: 'center center', scrub: true };
  gsap.fromTo(a, { xPercent: -18 }, { xPercent: 0, ease: 'none', scrollTrigger: st });
  gsap.fromTo(b, { xPercent: 18 }, { xPercent: 0, ease: 'none', scrollTrigger: st });
  gsap.fromTo(
    '[data-download-glow]',
    { opacity: 0, scale: 0.6 },
    { opacity: 1, scale: 1, ease: 'none', scrollTrigger: st },
  );
}
