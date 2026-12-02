/* Livinai for Business: Catalogue Studio and "See it in your room".
   Shared by two pages:
   - /business/ (body data-studio="demo"): a visitor demo with the sample products only.
   - /business/studio/ (body data-studio="workspace"): the members' studio with uploads,
     scenes, publishing and room try-ons. That page calls LivinaiStudio.start() once signed in.
   Needs biz.js and sample-catalogue.js first. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const on = (sel, ev, fn) => $(sel)?.addEventListener(ev, fn);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const DEMO = document.body.dataset.studio !== 'workspace';
  const STUDIO_URL = '/business/studio/';
  const IMG = '/business/img/';

  /* toast */
  const toast = $('#toast'); let tt;
  const say = m => { toast.textContent = m; toast.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => toast.classList.remove('on'), 2800); };

  /* before / after slider */
  function initBA(el) {
    const input = $('input', el);
    const set = v => el.style.setProperty('--pos', v + '%');
    input.addEventListener('input', () => { set(input.value); el.classList.add('touched'); });
    return { set: v => { input.value = v; set(v); }, el };
  }
  const roomBA = $('#roomBa') && initBA($('#roomBa'));

  const SAMPLES = window.LivinaiSampleCatalogue.products;
  const STYLES = ['Japandi', 'Scandinavian', 'Modern', 'Minimalist', 'Mid-century modern', 'Contemporary', 'Mediterranean', 'Industrial', 'Bohemian', 'Coastal', 'Traditional', 'Rustic', 'Classic', 'Luxury'];
  const ROOMS = ['Living room', 'Bedroom', 'Dining room', 'Home office', 'Kitchen', 'Hallway', 'Terrace'];
  const S = { acct: null, products: [], scenes: [], cur: SAMPLES[0], step: 2, busy: false, sceneId: null, picked: new Set(), selectionReady: false, catalogues: null };
  const real = () => S.products;
  const isReal = p => p && !p.sample;

  /* account */
  const pill = $('#acctPill');
  // Only the studio page works with an account. The demo sends people there to sign in.
  const member = () => !DEMO && Boolean(S.acct?.user);
  const signIn = () => {
    if (DEMO) { location.href = STUDIO_URL; return Promise.resolve(false); }
    return openPaywall({ signinOnly: true });
  };
  function imageCost() {
    const a = S.acct;
    if (a?.team?.credits) return `Uses 1 shared Team credit. ${a.team.credits.remaining} left.`;
    if (!a?.user) return 'Sign in to continue.';
    if (a.user.subscribed) return 'Included with Livinai Pro.';
    if (a.user.freeLeft) return `Uses 1 free design. ${a.user.freeLeft} left.`;
    return `Uses ${a.user.coinCost} coin${a.user.coinCost === 1 ? '' : 's'}. ${a.user.coins} available.`;
  }
  function renderAcct() {
    const a = S.acct;
    if (pill) {
      pill.className = 'acct';
      if (DEMO) pill.textContent = Biz.store.get('lvb_user') ? 'Open studio' : 'Sign in';
      else if (a?.team?.credits) {
        pill.textContent = `${a.team.credits.remaining} Team credits`;
        pill.classList.add(a.team.credits.remaining ? 'pro' : 'out');
      } else if (a?.user) {
        pill.textContent = a.user.subscribed ? 'Livinai Pro' : a.user.freeLeft ? `${a.user.freeLeft} free left` : `${a.user.coins} coins`;
      } else pill.textContent = 'Sign in';
    }
    if ($('#roomNote')) $('#roomNote').textContent = imageCost();
    renderSceneNote();
  }
  if (!DEMO) on('#acctPill', 'click', () => { if (S.acct?.user) location.href = '/business/account/'; else signIn(); });

  function updateAccount(data) {
    if (!data || !('user' in data)) return;
    S.acct = data;
    renderAcct();
  }

  /** Load the account, products and scenes. Returns false when there is no signed-in account. */
  async function refresh() {
    if (DEMO || !Biz.store.get('lvb_user')) return false;
    try {
      updateAccount(await Biz.me());
      if (!S.acct?.user) { Biz.signOut(); return false; }
      const d = await Biz.call('/products');
      const selected = S.cur.id;
      S.products = d.products;
      S.scenes = d.scenes;
      if (!S.selectionReady) {
        S.products.slice(0, 300).forEach(p => S.picked.add(p.id));
        S.selectionReady = true;
      }
      const active = S.products.find(p => p.id === selected);
      if (active || !S.cur.sample) select(active || SAMPLES[0]);
      else { renderLib(); fillScenes(); }
      renderPick();
      loadCatalogues();
      if (S.step === 3) fillPublish();
      return true;
    } catch (e) {
      if (e.status === 401) { Biz.signOut(); return false; }
      say(e.message);
      return Boolean(S.acct?.user);
    }
  }

  /* modals (studio page only) */
  let activeModal, returnFocus, payResolve, payPromise;
  function openModal(id) {
    if (!activeModal) returnFocus = document.activeElement;
    if (activeModal) activeModal.hidden = true;
    activeModal = $('#' + id);
    activeModal.hidden = false;
    $('.modal-x', activeModal).focus();
  }
  function closeModal(id, accepted = false) {
    const modal = $('#' + id);
    modal.hidden = true;
    if (activeModal === modal) {
      activeModal = null;
      returnFocus?.focus();
    }
    payResolve?.(accepted); payResolve = payPromise = null;
  }
  $$('.modal').forEach(m => m.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeModal(m.id); }));
  addEventListener('keydown', event => {
    if (!activeModal) return;
    if (event.key === 'Escape') closeModal(activeModal.id);
    if (event.key !== 'Tab') return;
    const controls = $$('button:not(:disabled), input:not(:disabled), a[href], iframe', activeModal).filter(control => control.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
  const ensureSession = async () => member() ? true : signIn();

  function openPaywall(info = {}) {
    const signedIn = info.signedIn || Boolean(S.acct?.user);
    $('#payTitle').textContent = info.signinOnly ? 'Sign in to Livinai' : signedIn ? 'Get Livinai Pro to keep going' : 'Sign in to continue';
    $('#payText').textContent = info.signinOnly ? 'Use the same Livinai account as in the app. Your plan and coins work here too.'
      : signedIn ? 'Subscribe or buy coins in the Livinai app with this same account, then come back and continue here.'
      : 'Sign in to your Livinai account to continue with Pro, coins or a Team subscription.';
    $('#paySignin').hidden = signedIn; $('#payStore').hidden = !signedIn;
    openModal('payModal');
    if (!signedIn) {
      const box = $('#gBtn'); box.innerHTML = '';
      Biz.renderSignIn(box, async acct => {
        updateAccount(acct); await refresh();
        const u = S.acct?.user; const canPay = u && (u.subscribed || u.freeLeft || u.coins >= u.coinCost);
        if (u && (info.signinOnly || canPay)) { closeModal('payModal', true); say(`Signed in as ${u.email}.`); }
        else openPaywall({ signedIn: true });
      });
    }
    payPromise ||= new Promise(resolve => { payResolve = resolve; });
    return payPromise;
  }
  on('#payRecheck', 'click', async () => {
    await refresh(); const u = S.acct?.user;
    if (u && (u.subscribed || u.freeLeft || u.coins >= u.coinCost)) { closeModal('payModal', true); say('Your account is ready.'); }
    else say('No plan or coins found on this account yet.');
  });
  /** Run a paid action; on a paywall answer, ask and retry once. */
  async function paid(run) {
    try { return await run(); }
    catch (e) {
      updateAccount(e.data);
      if (e.status === 401 && ['need_email', 'need_signin'].includes(e.data?.code)) { if (await signIn()) return run(); return null; }
      if (e.status === 402 && e.data?.code === 'paywall') { if (await openPaywall(e.data)) return run(); return null; }
      throw e;
    }
  }

  /* library */
  const libList = $('#libList');
  function prodBtn(p) {
    const b = document.createElement('button');
    b.className = 'prod'; b.setAttribute('aria-pressed', p === S.cur); b.setAttribute('aria-label', p.name);
    b.innerHTML = `<span class="th"><img src="${esc(p.cutoutUrl)}" alt=""></span><span><b>${esc(p.name)}</b><small>${esc(p.sample ? 'Sample' : p.price || 'No price yet')}</small></span>`;
    b.addEventListener('click', () => { if (S.busy) return; select(p); if (S.step === 0) go(p.sample ? 2 : 1); });
    return b;
  }
  function renderLib() {
    libList.innerHTML = '';
    if (real().length) { libList.insertAdjacentHTML('beforeend', `<div class="grp">Your products <span>${real().length}</span></div>`); real().forEach(p => libList.appendChild(prodBtn(p))); }
    libList.insertAdjacentHTML('beforeend', '<div class="grp">Samples</div>');
    SAMPLES.forEach(p => libList.appendChild(prodBtn(p)));
  }
  function select(p) { S.cur = p; S.sceneId = null; renderLib(); fillDetail(); fillScenes(); }

  const sampleBtns = $('#sampleBtns');
  if (sampleBtns) SAMPLES.slice(0, 4).forEach(p => {
    const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-label', 'Explore sample: ' + p.name);
    b.innerHTML = `<img src="${p.cutoutUrl}" alt="">`; b.addEventListener('click', () => { select(p); go(2); }); sampleBtns.appendChild(b);
  });

  /* steps: each tab and view says its step number in data-step / data-view (the demo has no Upload step) */
  const tabs = () => $$('#stSteps button');
  function go(n) {
    if (!tabs().some(b => +b.dataset.step === n)) return;
    S.step = n;
    tabs().forEach(b => { const i = +b.dataset.step; b.setAttribute('aria-selected', i === n); b.tabIndex = i === n ? 0 : -1; b.classList.toggle('done', i < n); });
    $$('.view').forEach(v => v.classList.toggle('on', +v.dataset.view === n));
    if (n === 2) fillScenes();
    if (n === 3) fillPublish();
  }
  tabs().forEach(b => b.addEventListener('click', () => { if (!S.busy) go(+b.dataset.step); }));
  on('#stSteps', 'keydown', event => {
    if (S.busy) return;
    const steps = tabs().map(b => +b.dataset.step), at = steps.indexOf(S.step);
    const destinations = { ArrowLeft: steps[(at + steps.length - 1) % steps.length], ArrowRight: steps[(at + 1) % steps.length], Home: steps[0], End: steps.at(-1) };
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    go(destinations[event.key]);
    $('#stSteps [aria-selected="true"]').focus();
  });
  $$('[data-go]').forEach(b => b.addEventListener('click', () => { if (!S.busy) { go(+b.dataset.go); $('#stSteps [aria-selected="true"]').focus(); } }));
  $$('[data-act="upload"]').forEach(b => b.addEventListener('click', () => { if (S.busy) return; if (!member()) { signIn(); return; } go(0); fileIn.click(); }));

  /* details */
  const FIELDS = { fName: 'name', fSku: 'sku', fPrice: 'price', fDims: 'dims', fMat: 'material', fUrl: 'url' };
  function fillDetail() {
    const p = S.cur;
    $('#dImg').src = p.cutoutUrl; $('#dImg').alt = p.name;
    Object.entries(FIELDS).forEach(([id, k]) => { const el = $('#' + id); el.value = p[k] || ''; el.disabled = !!p.sample; });
    $('#dW').textContent = p.dims || ''; $('#dH').textContent = '';
    $('#fCols').innerHTML = (p.colors || []).map(c => `<i style="background:${esc(c)}" title="${esc(c)}"></i>`).join('') || '<small style="color:var(--faint)">None found</small>';
    $('#fStyles').innerHTML = (p.styles || []).map(s => `<span>${esc(s)}</span>`).join('') || '<small style="color:var(--faint)">None found</small>';
    $('#sampleBanner').hidden = !p.sample;
    if ($('#delBtn')) $('#delBtn').hidden = !isReal(p);
    if ($('#savedNote')) $('#savedNote').textContent = '';
    $('#dSub').textContent = p.sample ? 'Sample information for this product.' : 'Review the suggested details. Changes save automatically.';
  }
  const pendingEdits = new Map();
  function saveProduct(p, pending) {
    clearTimeout(pending.timer);
    if (!Object.keys(pending.fields).length) return pending.saving;
    const fields = pending.fields;
    pending.fields = {};
    const save = async () => {
      try {
        const { product } = await Biz.call('/products/' + p.id, { method: 'PATCH', body: fields });
        for (const key of Object.keys(fields)) {
          if (p[key] === fields[key]) p[key] = product[key];
        }
        if (S.cur.id === p.id && !Object.keys(pending.fields).length) $('#savedNote').textContent = 'Saved';
        renderLib();
      } catch (error) {
        if (S.cur.id === p.id) $('#savedNote').textContent = 'Could not save. Edit the field to retry.';
        say(error.message);
        throw error;
      }
    };
    pending.saving = (pending.saving || Promise.resolve()).catch(() => {}).then(save);
    return pending.saving;
  }
  Object.entries(FIELDS).forEach(([id, key]) => $('#' + id).addEventListener('input', event => {
    const p = S.cur;
    if (!isReal(p)) return;
    const pending = pendingEdits.get(p.id) || { fields: {} };
    pendingEdits.set(p.id, pending);
    p[key] = event.target.value;
    pending.fields[key] = p[key];
    $('#savedNote').textContent = 'Saving…';
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => saveProduct(p, pending)?.catch(() => {}), 500);
  }));
  on('#delBtn', 'click', async () => {
    const p = S.cur; if (!isReal(p) || !confirm(`Delete "${p.name}" and its scenes?`)) return;
    try { await Biz.call('/products/' + p.id, { method: 'DELETE' }); S.products = S.products.filter(x => x !== p); S.scenes = S.scenes.filter(s => s.product !== p.id); S.picked.delete(p.id); select(real()[0] || SAMPLES[0]); renderPick(); say('Product deleted.'); }
    catch (err) { say(err.message); }
  });

  /* upload (studio page only) */
  const drop = $('#drop'), fileIn = $('#fileIn');
  if (drop) {
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => addProducts(e.dataTransfer.files));
    drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } });
    fileIn.addEventListener('change', () => { const fs = [...fileIn.files]; fileIn.value = ''; addProducts(fs); });
  }
  on('#libAdd', 'click', () => { if (!S.busy) { go(0); drop.focus(); } });

  /** Add several photos one after another. Stops on a daily limit; skips a photo that is not a product. */
  const BULK_MAX = 20;
  async function addProducts(list) {
    const files = [...(list || [])].filter(Boolean);
    if (!files.length || S.busy) return;
    if (files.length > BULK_MAX) say(`Adding the first ${BULK_MAX} photos. Add the rest after.`);
    const batch = files.slice(0, BULK_MAX);
    S.busy = true;
    let added = 0, skipped = 0;
    try {
      if (!(await ensureSession())) return;
      for (let i = 0; i < batch.length; i += 1) {
        $('#procNote').textContent = batch.length === 1 ? 'Keep this page open while the photo is processed.' : `Photo ${i + 1} of ${batch.length}. Keep this page open.`;
        const result = await addProduct(batch[i]);
        if (result === 'ok') added += 1;
        else if (result === 'stop') { skipped += batch.length - i; break; }
        else skipped += 1;
      }
      if (added) { select(S.products[0]); go(1); }
      if (batch.length > 1) say(`${added} product${added === 1 ? '' : 's'} added${skipped ? `, ${skipped} skipped` : ''}.`);
      else if (added) say('Product added. Review its details before creating a scene.');
    } finally {
      S.busy = false;
    }
  }

  async function addProduct(file) {
    let image;
    try { image = await Biz.fileToDataUrl(file, { maxSide: 1600 }); } catch (e) { say(e.message); return 'skip'; }
    go(0);
    const proc = $('#proc'), lis = $$('#procList li'), bar = $('#procBar');
    $('#procImg').src = image; lis.forEach(l => l.className = ''); proc.classList.add('on');
    let i = 0; const adv = () => { if (i) lis[i - 1].className = 'ok'; if (i < lis.length) { lis[i].className = 'active'; bar.style.width = ((i + 1) / lis.length * 92) + '%'; } i++; };
    adv(); const t = setInterval(() => { if (i < lis.length) adv(); }, 4500);
    try {
      const d = await Biz.call('/products', { method: 'POST', body: { image } });
      clearInterval(t); while (i <= lis.length) adv(); bar.style.width = '100%';
      updateAccount(d);
      S.products.unshift(d.product);
      if (S.picked.size < 300) S.picked.add(d.product.id);
      await new Promise(r => setTimeout(r, 400));
      renderLib(); renderPick();
      return 'ok';
    } catch (e) { clearInterval(t); say(e.message); return e.status === 429 || e.status === 401 || e.status === 503 ? 'stop' : 'skip'; }
    finally { proc.classList.remove('on'); }
  }

  /* scenes */
  const styleSel = $('#styleSel'), strip = $('#sceneStrip'), roomSel = $('#roomSel'), genBtn = $('#genBtn');
  function options(select, values) {
    if (!select) return;
    const selected = select.value;
    select.replaceChildren(...values.map(value => new Option(value, value)));
    if (values.includes(selected)) select.value = selected;
  }
  options(styleSel, STYLES);
  options(roomSel, ROOMS);
  const curScenes = () => S.scenes.filter(s => s.product === S.cur.id);
  function renderSceneNote() {
    const sample = S.cur.sample;
    if (genBtn) genBtn.innerHTML = sample ? '<svg><use href="#i-upload"/></svg>Upload your product' : '<svg><use href="#i-spark"/></svg>Generate scene';
    $('#scNote').textContent = sample ? 'AI-generated example. Compare it with the original product image above.' : imageCost() + ' Review AI-generated details before sharing.';
  }
  function fillScenes() {
    const p = S.cur;
    const list = p.sample ? [] : curScenes();
    const scene = p.example || list.find(s => s.id === S.sceneId) || list[0];
    S.sceneId = p.sample ? null : scene?.id || null;
    renderSceneNote();
    if ($('#sceneFields')) $('#sceneFields').hidden = p.sample;
    $('#scSub').textContent = p.sample ? 'Pick a sample in the library to see its product photo and styled scene.' : 'Choose a room and style to create a new scene for this product.';
    const image = $('#sceneImg');
    image.hidden = !scene;
    $('#sceneEmpty').hidden = !!scene;
    if (scene) {
      if (image.getAttribute('src') !== scene.imageUrl) image.src = scene.imageUrl;
      image.alt = `${p.name} in a ${scene.style} ${scene.room.toLowerCase()}`;
      $('#sceneFull').href = scene.imageUrl;
    } else {
      image.removeAttribute('src');
      image.alt = '';
    }
    $('#sceneFull').hidden = !scene;
    $('#shopImg').src = p.photoUrl || p.cutoutUrl;
    $('#sceneSource').href = $('#shopImg').src;
    $('#shopImg').alt = `Original product image of ${p.name}`;
    $('#shopName').textContent = p.name;
    $('#shopPrice').textContent = scene ? `${scene.style} · ${scene.room}${p.sample ? ' · Sample' : ''}` : 'Original product photo';
    strip.replaceChildren(...list.map(s => {
      const item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('aria-pressed', s.id === S.sceneId);
      item.setAttribute('aria-label', `${s.style}, ${s.room}, ${new Date(s.createdAt).toLocaleDateString()}`);
      item.innerHTML = `<img src="${esc(s.imageUrl)}" alt="" loading="lazy">`;
      item.addEventListener('click', () => {
        S.sceneId = s.id;
        styleSel.value = s.style;
        roomSel.value = s.room;
        const index = list.indexOf(s);
        fillScenes();
        strip.children[index]?.focus();
      });
      return item;
    }));
  }
  on('#genBtn', 'click', async () => {
    if (S.busy) return;
    if (S.cur.sample) { if (!member()) { signIn(); return; } go(0); fileIn.click(); return; }
    const product = S.cur, style = styleSel.value, room = roomSel.value;
    S.busy = true;
    genBtn.disabled = styleSel.disabled = roomSel.disabled = true;
    $('#sceneLoad').hidden = false;
    $('#sceneBox').setAttribute('aria-busy', 'true');
    try {
      const pending = pendingEdits.get(product.id);
      if (pending) await saveProduct(product, pending);
      const d = await paid(() => Biz.call('/scenes', { method: 'POST', body: { productId: product.id, style, room } }));
      if (d) {
        S.scenes.unshift(d.scene);
        S.sceneId = d.scene.id;
        updateAccount(d);
        fillScenes();
        say('Your room scene is ready.');
      }
    } catch (e) { say(e.message); }
    finally {
      $('#sceneLoad').hidden = true;
      $('#sceneBox').removeAttribute('aria-busy');
      S.busy = false;
      genBtn.disabled = styleSel.disabled = roomSel.disabled = false;
    }
  });

  /* publish */
  function fillPublish() {
    const has = member() && real().length > 0;
    renderCatalogues();
    $('#pubEmpty').hidden = has;
    if (!$('#pubForm')) return;
    $('#pubForm').hidden = !has;
    if (!has) return;
    $('#pubBtn').disabled = S.busy || S.picked.size === 0;
    $('#catGrid').innerHTML = real().map(p => `<div class="ccard${S.picked.has(p.id) ? ' on' : ''}" data-id="${esc(p.id)}" role="checkbox" aria-checked="${S.picked.has(p.id)}" tabindex="0"><span class="chk"></span><div class="im"><img src="${esc(p.cutoutUrl)}" alt=""></div><div class="t"><b>${esc(p.name)}</b><small>${esc(p.price || '')} · ${S.scenes.filter(s => s.product === p.id).length} scenes</small></div></div>`).join('');
  }
  on('#catGrid', 'click', e => { const c = e.target.closest('.ccard'); if (!c) return; const id = c.dataset.id; if (S.picked.has(id)) S.picked.delete(id); else if (S.picked.size < 300) S.picked.add(id); else return say('Select up to 300 products.'); fillPublish(); [...$('#catGrid').children].find(item => item.dataset.id === id)?.focus(); });
  on('#catGrid', 'keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && e.target.closest('.ccard')) { e.preventDefault(); e.target.click(); } });
  on('#pubBtn', 'click', async () => {
    if (S.busy) return;
    const ids = real().filter(p => S.picked.has(p.id)).map(p => p.id);
    if (!ids.length) return say('Choose at least one product.');
    const btn = $('#pubBtn'); btn.disabled = true;
    S.busy = true;
    try {
      await Promise.all(real().filter(p => S.picked.has(p.id) && pendingEdits.has(p.id)).map(p => saveProduct(p, pendingEdits.get(p.id))));
      const d = await Biz.call('/catalogues', { method: 'POST', body: { title: $('#cTitle').value, brand: $('#cBrand').value, website: $('#cSite').value, productIds: ids } });
      const link = `${Biz.SITE}c/?id=${d.id}`;
      const color = S.acct?.team?.brandColor ? ` data-color="${S.acct.team.brandColor}"` : '';
      const code = `<script src="${Biz.SITE}embed.js" data-catalogue="${d.id}"${color} async><\/script>`;
      const pro = S.acct?.user?.subscribed;
      $('#shareBox').innerHTML = `
        <div class="card-s"><b>Share link</b><small>A web catalogue for customers and social media.</small>
          <div class="copyrow"><input readonly value="${esc(link)}" aria-label="Catalogue link"><button class="btn btn-secondary btn-sm" data-copy="${esc(link)}">Copy</button></div>
          <a class="link" href="${esc(link)}" target="_blank" rel="noopener"><span>Open catalogue</span><svg><use href="#i-arrow"/></svg></a></div>
        <div class="card-s"><b>PDF lookbook</b><small>Opens a print-ready version. Choose "Save as PDF".</small>
          <a class="btn btn-secondary btn-sm" href="${esc(link)}&print=1" target="_blank" rel="noopener"><svg><use href="#i-file"/></svg>Print or save PDF</a></div>
        <div class="card-s"><b>"See it in your room" button</b><small>Paste this into your website. ${pro ? 'Shopper try-ons are included in your plan.' : 'Shopper try-ons switch on with Livinai Pro or a Team plan.'}</small>
          <textarea readonly aria-label="Website code">${esc(code)}</textarea><button class="btn btn-secondary btn-sm" data-copy="${esc(code)}">Copy code</button></div>`;
      S.catalogues = [{ id: d.id, title: $('#cTitle').value || 'Our collection', products: ids.length, views: 0, createdAt: new Date().toISOString() }, ...(S.catalogues || [])];
      renderCatalogues();
      say('Your catalogue is live.');
    } catch (e) { say(e.message); }
    finally { S.busy = false; btn.disabled = S.picked.size === 0; }
  });
  on('#shareBox', 'click', async e => {
    const b = e.target.closest('[data-copy]'); if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); say('Copied.'); } catch { b.previousElementSibling?.select?.(); say('Press Ctrl+C to copy.'); }
  });

  /* your published catalogues (studio page only) */
  const catLink = id => `${Biz.SITE}c/?id=${encodeURIComponent(id)}`;
  async function loadCatalogues() {
    if (!$('#pastCats')) return;
    try { S.catalogues = (await Biz.call('/catalogues')).catalogues || []; }
    catch { S.catalogues = S.catalogues || []; }
    renderCatalogues();
  }
  function renderCatalogues() {
    const box = $('#pastCats');
    if (!box) return;
    const list = member() ? S.catalogues || [] : [];
    box.hidden = !list.length;
    if (!list.length) return;
    const date = v => { const d = new Date(v); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
    box.innerHTML = `<div class="past-head"><b>Your catalogues</b><span>${list.length}</span></div>
      <ul class="past-list">${list.map(c => `<li>
        <div class="past-t"><a href="${esc(catLink(c.id))}" target="_blank" rel="noopener">${esc(c.title || 'Untitled')}</a>
          <small>${c.products} product${c.products === 1 ? '' : 's'} · ${c.views || 0} view${c.views === 1 ? '' : 's'}${c.createdAt ? ' · ' + esc(date(c.createdAt)) : ''}</small></div>
        <div class="past-a">
          <button class="mini" type="button" data-copy="${esc(catLink(c.id))}">Copy link</button>
          <a class="mini" href="${esc(catLink(c.id))}&print=1" target="_blank" rel="noopener">PDF</a>
          <a class="mini" href="${esc(catLink(c.id))}" target="_blank" rel="noopener">Open</a>
        </div></li>`).join('')}</ul>`;
  }
  on('#pastCats', 'click', async e => {
    const b = e.target.closest('[data-copy]'); if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); say('Link copied.'); } catch { say(b.dataset.copy); }
  });

  /* see it in your room */
  const demoPiece = new URLSearchParams(location.search).get('piece');
  let roomPick = SAMPLES.find(product => product.id === demoPiece) || SAMPLES[0];
  function renderPick() {
    const box = $('#roomPick');
    if (!box) return;
    const list = [...real(), ...SAMPLES];
    if (!list.includes(roomPick)) roomPick = list[0];
    box.innerHTML = '';
    list.forEach(p => { const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-pressed', p === roomPick); b.title = p.name; b.innerHTML = `<img src="${esc(p.cutoutUrl)}" alt=""><small>${esc(p.name.split(' ')[0])}</small>`; b.addEventListener('click', () => {
      if (S.busy) return;
      roomPick = p;
      for (const item of box.children) item.setAttribute('aria-pressed', item === b);
      showSampleTry(p);
    }); box.appendChild(b); });
  }
  // Ready-made results of each sample piece in the sample room, so the demo needs no upload.
  const SAMPLE_TRY = { 's-armchair': 'sora', 's-alder': 'alder' };
  function showSampleTry(p) {
    const key = SAMPLE_TRY[p.id];
    if (!key || !roomBA) return;
    const ba = roomBA.el, before = $('.before', ba), after = $('.after', ba);
    before.srcset = `${IMG}tryon-sora-before-768.webp 768w, ${IMG}tryon-sora-before.webp 1536w`; before.src = `${IMG}tryon-sora-before.webp`; before.alt = 'The sample living room';
    after.srcset = `${IMG}tryon-${key}-after-768.webp 768w, ${IMG}tryon-${key}-after.webp 1536w`; after.src = `${IMG}tryon-${key}-after.webp`;
    after.alt = `The sample living room with the ${p.name}`;
    $('.lbl.l', ba).textContent = 'Sample room';
    $('.lbl.r', ba).textContent = 'With the ' + p.name.split(' ')[0];
    if ($('#roomDl')) $('#roomDl').hidden = true;
    if (roomStatus) roomStatus.textContent = '';
    roomBA.set(50);
  }
  const roomBtn = $('#roomBtn'), roomIn = $('#roomIn'), roomDemo = $('#roomDemo'), roomStatus = $('#roomStatus');
  on('#roomBtn', 'click', () => { if (!S.busy) roomIn.click(); });
  on('#roomIn', 'change', () => {
    const file = roomIn.files[0];
    roomIn.value = '';
    if (file) makeRoomPreview(() => Biz.fileToDataUrl(file, { maxSide: 1600 }));
  });
  on('#roomDemo', 'click', () => makeRoomPreview(() => Biz.urlToDataUrl(`${IMG}tryon-sora-before.webp`)));

  async function makeRoomPreview(getRoomImage) {
    if (S.busy) return;
    const p = roomPick;
    S.busy = true;
    roomBtn.setAttribute('aria-disabled', 'true');
    roomDemo.setAttribute('aria-disabled', 'true');
    roomStatus.textContent = '';
    const ba = roomBA.el;
    try {
      const roomImage = await getRoomImage();
      if (!(await ensureSession())) return;
      $('#roomLoad').hidden = false;
      roomStatus.textContent = 'Creating your preview…';
      const body = p.sample ? { productImage: await Biz.urlToDataUrl(p.cutoutUrl), productName: p.name, roomImage } : { productId: p.id, roomImage };
      const d = await paid(() => Biz.call('/tryon', { method: 'POST', body }));
      if (!d) { roomStatus.textContent = ''; return; }
      updateAccount(d);
      const before = $('.before', ba), after = $('.after', ba);
      before.srcset = after.srcset = '';
      before.src = d.scene.beforeUrl; before.alt = 'Original room photo';
      after.src = d.scene.imageUrl; after.alt = 'Room preview with ' + p.name;
      $('.lbl.l', ba).textContent = 'Original room'; $('.lbl.r', ba).textContent = 'With ' + p.name;
      roomBA.set(50);
      $('#roomDl').href = d.scene.imageUrl;
      $('#roomDl').hidden = false;
      roomStatus.textContent = 'Your preview is ready. Drag the image slider to compare.';
    } catch (e) {
      roomStatus.textContent = e.message;
    } finally {
      $('#roomLoad').hidden = true;
      roomBtn.removeAttribute('aria-disabled');
      roomDemo.removeAttribute('aria-disabled');
      S.busy = false;
    }
  }

  renderLib(); fillDetail(); renderPick(); go(DEMO ? 2 : 0); renderAcct();
  if (roomPick.id !== 's-armchair') showSampleTry(roomPick);

  /* studio page: styles and rooms from the server */
  if (!DEMO) Biz.call('/config', { auth: false }).then(config => {
    if (config.styles?.length) options(styleSel, config.styles);
    if (config.rooms?.length) options(roomSel, config.rooms);
  }).catch(() => {});

  window.LivinaiStudio = {
    /** Load the signed-in account and its products. Resolves to false when nobody is signed in. */
    start: refresh,
    account: () => S.acct,
    onAccount: updateAccount,
  };
})();
