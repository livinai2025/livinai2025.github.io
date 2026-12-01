/* Livinai website: shared behaviour for every site page.
   - header gets .scrolled once the page scrolls (a hairline and soft shadow)
   - phone menu: #menuBtn opens and closes #mnav
   - .reveal elements fade in when they scroll into view
   - [data-offscreen-pause] elements get .is-off (animations paused) while off screen
   - [data-year] shows the current year
   Load with <script src="/assets/js/livinai.js?v=2" defer>. Page scripts handle the rest. */
(function () {
  var doc = document.documentElement;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Header scroll state
  var hdr = document.querySelector('.hdr');
  if (hdr) {
    var onScroll = function () { hdr.classList.toggle('scrolled', window.scrollY > 8); };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // Phone menu
  var btn = document.getElementById('menuBtn');
  var menu = document.getElementById('mnav');
  if (btn && menu) {
    var isOpen = function () { return menu.classList.contains('open'); };
    var setMenu = function (open) {
      menu.classList.toggle('open', open);
      menu.inert = !open;
      btn.setAttribute('aria-expanded', String(open));
      btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    };
    setMenu(false);
    btn.addEventListener('click', function () { setMenu(!isOpen()); });
    // Choosing a link, pressing Escape or tapping outside closes it.
    menu.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && isOpen()) { setMenu(false); btn.focus(); } });
    document.addEventListener('pointerdown', function (e) {
      if (isOpen() && !menu.contains(e.target) && !btn.contains(e.target)) setMenu(false);
    });
    // Close it when the page grows past the phone layout (the menu button is hidden then).
    window.addEventListener('resize', function () {
      if (isOpen() && getComputedStyle(btn).display === 'none') setMenu(false);
    });
  }

  // Reveal on scroll (everything simply shows when motion is reduced)
  var items = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window && items.length && !reduce) {
    doc.classList.add('js');
    items.forEach(function (el) { if (el.getBoundingClientRect().top < window.innerHeight) el.classList.add('in'); });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    items.forEach(function (el) { io.observe(el); });
  }

  // Looping animations (marquees, floating cards) pause while off screen
  var loops = document.querySelectorAll('[data-offscreen-pause]');
  if ('IntersectionObserver' in window && loops.length) {
    var lo = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { en.target.classList.toggle('is-off', !en.isIntersecting); });
    });
    loops.forEach(function (el) { lo.observe(el); });
  }

  // Footer year
  document.querySelectorAll('[data-year]').forEach(function (el) { el.textContent = new Date().getFullYear(); });
})();
