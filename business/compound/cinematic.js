const film = document.querySelector('#cinematic');
const play = document.querySelector('#filmPlay');
const chapters = document.querySelector('#filmChapters');
const title = document.querySelector('#filmTitle');
const locationLabel = document.querySelector('#filmLocation');
const description = document.querySelector('#filmDescription');
const explore = document.querySelector('#filmExplore');
const mobile = matchMedia('(max-width: 760px)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const shots = [
  { key: 'aerial', title: 'Livinai', accent: 'Gardens', location: 'New Cairo, Egypt',
    description: 'Palm-lined streets, private villas and apartments around a landscaped green.',
    action: 'Explore the compound', url: '?view=3d', duration: 8500 },
  { key: 'street', title: 'Palm', accent: 'Street', location: 'The villa quarter',
    description: 'Follow the palms past shaded entrances, limestone façades and private gardens.',
    action: 'Walk Palm Street', url: '?view=3d&scene=street', duration: 8000 },
  { key: 'villa', title: 'The garden', accent: 'villa', location: 'Palm Street',
    description: 'A ground-floor living room opens onto a shaded terrace, a private pool and the garden.',
    action: 'See the villa in 3D', url: '?view=3d&scene=villa', duration: 8500 },
  { key: 'apartment', title: 'The corner', accent: 'apartment', location: 'The residences at dusk',
    description: 'Full-height windows look out across the gardens as the compound lights come on.',
    action: 'Walk inside an apartment', url: '?view=3d&scene=apartment', duration: 8500 },
].map((shot) => ({
  ...shot,
  frame: film.querySelector(`[data-frame="${shot.key}"]`),
  button: chapters.querySelector(`[data-chapter="${shot.key}"]`),
}));

const images = new Map();
let index = 0;
let elapsed = 0;
let playing = false;
let finished = false;
let lastTime = null;
let animation = 0;
let requestedShot = 0;

function prepare(shot) {
  const size = mobile.matches ? '-mobile' : '';
  const src = new URL(`./film/${shot.key}${size}.webp`, import.meta.url).href;
  if (!images.has(src)) {
    const image = new Image();
    image.src = src;
    images.set(src, image.decode().then(() => {
      shot.frame.classList.add('is-loaded');
      return true;
    }, () => {
      images.delete(src);
      return false;
    }));
  }
  return images.get(src);
}

function setProgress(value) {
  const { frame, button } = shots[index];
  if (!reducedMotion.matches) frame.style.setProperty('--shot-progress', value);
  button.style.setProperty('--shot-progress', value);
}

function setPlaying(value) {
  playing = value;
  lastTime = null;
  play.dataset.playing = String(playing);
  play.querySelector('span').textContent = playing ? 'Pause tour' : finished ? 'Replay tour' : 'Play tour';
  cancelAnimationFrame(animation);
  if (playing) animation = requestAnimationFrame(tick);
}

async function select(indexToShow) {
  const request = ++requestedShot;
  const shot = shots[indexToShow];
  if (indexToShow !== index) {
    const loaded = await prepare(shot);
    if (request !== requestedShot) return false;
    if (!loaded) {
      setPlaying(false);
      document.querySelector('#filmStatus').textContent = 'This view could not load. Select it again to retry.';
      return false;
    }
  }
  document.querySelector('#filmStatus').textContent = '';
  shots[index].frame.classList.remove('is-current');
  shots[index].button.removeAttribute('aria-current');
  index = indexToShow;
  elapsed = 0;
  lastTime = null;
  setProgress(0);
  shot.frame.classList.add('is-current');
  shot.button.setAttribute('aria-current', 'true');
  locationLabel.textContent = shot.location;
  const accent = document.createElement('em');
  accent.textContent = shot.accent;
  title.replaceChildren(`${shot.title} `, accent);
  description.textContent = shot.description;
  explore.firstChild.textContent = `${shot.action} `;
  explore.href = shot.url;
  if (shots[index + 1]) void prepare(shots[index + 1]);
  return true;
}

function tick(now) {
  if (lastTime !== null) elapsed += Math.min(now - lastTime, 100);
  lastTime = now;
  const progress = Math.min(elapsed / shots[index].duration, 1);
  setProgress(progress);
  if (progress < 1) {
    animation = requestAnimationFrame(tick);
  } else if (index === shots.length - 1) {
    finished = true;
    setPlaying(false);
  } else {
    select(index + 1).then((selected) => {
      if (selected && playing) animation = requestAnimationFrame(tick);
    });
  }
}

play.addEventListener('click', async () => {
  if (playing) {
    requestedShot++;
    setPlaying(false);
    return;
  }
  if (finished) {
    finished = false;
    if (!await select(0)) return;
  }
  setPlaying(true);
});

shots.forEach((shot, shotIndex) => {
  const preload = () => { void prepare(shot); };
  shot.button.addEventListener('pointerenter', preload, { once: true });
  shot.button.addEventListener('focus', preload, { once: true });
  shot.button.addEventListener('click', () => {
    finished = false;
    setPlaying(false);
    void select(shotIndex);
  });
});

document.addEventListener('visibilitychange', () => { lastTime = null; });
addEventListener('pagehide', () => { if (playing) setPlaying(false); });
play.hidden = chapters.hidden = false;
if (!navigator.connection?.saveData) {
  addEventListener('load', () => { void prepare(shots[1]); }, { once: true });
  if (document.readyState === 'complete') void prepare(shots[1]);
}
