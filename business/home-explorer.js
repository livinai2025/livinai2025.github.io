/* Home explorer (#explore): the sample apartment from above. Clicking a room opens
   a card with a slider from the 3D model to the same view styled by Livinai. */
(() => {
  const root = document.getElementById('hx');
  if (!root) return;
  const $ = (s) => root.querySelector(s);
  const $$ = (s) => [...root.querySelectorAll(s)];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const rooms = [
    { key: 'living', name: 'Living room', text: 'A corner sofa, a round coffee table and a wide sea view, styled in Japandi.' },
    { key: 'bedroom', name: 'Bedroom', text: 'The same bed, wardrobe and window, now with linen, oak and soft light.' },
    { key: 'kitchen', name: 'Kitchen', text: 'Galley kitchen with oak fronts, warm stone and lights under the cabinets.' },
    { key: 'bathroom', name: 'Bathroom', text: 'Walk-in shower and marble basin, finished in calm stone and brass.' },
  ];

  const card = $('#hxCard'), ba = $('#hxBa'), range = $('input', ba);
  const after = $('img.after', ba), before = $('img.before', ba);
  const pins = $$('[data-room]');
  let current = -1, sweep = 0, opener = null;

  const setPos = (v) => { range.value = v; ba.style.setProperty('--pos', v + '%'); };
  range.addEventListener('input', () => { cancelAnimationFrame(sweep); ba.style.setProperty('--pos', range.value + '%'); ba.classList.add('touched'); });

  const src = (key, kind, w) => `img/home/${key}-${kind}-${w}.webp`;
  const srcset = (key, kind) => `${src(key, kind, 640)} 640w, ${src(key, kind, 1024)} 1024w`;
  const sizes = '(max-width:880px) calc(100vw - 72px), 700px';
  const loaded = (img) => (img.complete && img.naturalWidth ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = () => r(); }));

  // Opens on the 3D model, then wipes across to show the styled room.
  function reveal() {
    cancelAnimationFrame(sweep);
    if (reduce) { setPos(50); return; }
    setPos(100);
    let t0;
    const step = (ts) => {
      t0 ??= ts;
      const p = Math.min(1, (ts - t0 - 350) / 1100);
      if (p > 0) setPos(100 - 50 * (1 - Math.pow(1 - p, 3)));
      if (p < 1) sweep = requestAnimationFrame(step);
    };
    sweep = requestAnimationFrame(step);
  }

  function show(i) {
    current = (i + rooms.length) % rooms.length;
    const r = rooms[current];
    for (const [img, kind, alt] of [[after, 'after', `${r.name} styled by Livinai`], [before, '3d', `${r.name} in the 3D model`]]) {
      img.sizes = sizes; img.srcset = srcset(r.key, kind); img.src = src(r.key, kind, 1024); img.alt = alt;
    }
    $('#hxNum').textContent = `Room ${String(current + 1).padStart(2, '0')} of ${String(rooms.length).padStart(2, '0')}`;
    $('#hxTitle').textContent = r.name;
    $('#hxText').textContent = r.text;
    ba.classList.remove('touched');
    setPos(100);
    Promise.all([loaded(after), loaded(before)]).then(reveal);
    // Warm the next room so the arrows feel instant.
    const n = rooms[(current + 1) % rooms.length];
    [new Image(), new Image()].forEach((img, k) => { img.src = src(n.key, k ? '3d' : 'after', 1024); });
  }

  function open(i, from) {
    opener = from || null;
    show(i);
    root.classList.add('open');
    if (matchMedia('(max-width:880px)').matches) root.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    $('#hxClose').focus({ preventScroll: true });
  }
  function close() {
    cancelAnimationFrame(sweep);
    root.classList.remove('open');
    current = -1;
    opener?.focus({ preventScroll: true });
  }

  pins.forEach((el) => {
    const i = Number(el.dataset.room);
    el.addEventListener('click', () => open(i, el));
    // Pointing at a room in the list lights its pin on the home, and back.
    const twins = pins.filter((p) => p.dataset.room === el.dataset.room);
    const hot = (on) => twins.forEach((t) => t.classList.toggle('hot', on));
    el.addEventListener('pointerenter', () => hot(true));
    el.addEventListener('pointerleave', () => hot(false));
    el.addEventListener('focus', () => hot(true));
    el.addEventListener('blur', () => hot(false));
  });
  $('#hxPrev').addEventListener('click', () => show(current - 1));
  $('#hxNext').addEventListener('click', () => show(current + 1));
  $('#hxClose').addEventListener('click', close);
  root.addEventListener('keydown', (e) => {
    if (current < 0) return;
    if (e.key === 'Escape') close();
    else if (e.target !== range && e.key === 'ArrowRight') show(current + 1);
    else if (e.target !== range && e.key === 'ArrowLeft') show(current - 1);
  });
  // Clicking the blurred home around the card goes back to it.
  root.addEventListener('click', (e) => { if (current >= 0 && !card.contains(e.target) && !e.target.closest('[data-room]')) close(); });
})();
