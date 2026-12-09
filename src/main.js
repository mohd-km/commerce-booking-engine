import './topbar.css';
import './styles.css';
import './typography.css';
import './trace.js';

const byId = id => document.getElementById(id);
function redirectTraceHash() {
  if (['#basket', '#mandate', '#booking'].includes(location.hash)) {
    history.replaceState(null, '', '#prototype');
    requestAnimationFrame(() => byId('prototype').scrollIntoView());
  }
}
redirectTraceHash();

const header = document.querySelector('.mkm-topbar');
const track = document.querySelector('.mkm-secnav-track');
const slider = track.querySelector('.mkm-secnav-slider');
const links = [...track.querySelectorAll('a')];
const sections = links.map(link => byId(link.hash.slice(1)));
if (location.hash === '#personal-stack') {
  history.replaceState(null, '', '#connected-tools');
  requestAnimationFrame(() => byId('connected-tools').scrollIntoView());
}
let active = -1;
let requested = links.findIndex(link => link.hash === location.hash);
let scheduled = false;
function syncNavigation() {
  scheduled = false;
  const headerBottom = header.getBoundingClientRect().bottom;
  const last = window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
  const current = Math.max(0, sections.findLastIndex(section =>
    section.getBoundingClientRect().top <= headerBottom + 32));
  const index = last ? (requested >= current ? requested : sections.length - 1) : current;
  if (index !== active) {
    active = index;
    links.forEach((link, i) => {
      link.classList.toggle('is-active', i === index);
      if (i === index) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  }
  const link = links[index];
  slider.style.width = `${link.offsetWidth}px`;
  slider.style.transform = `translateX(${link.offsetLeft - 4}px)`;
  slider.style.opacity = '1';
  track.classList.add('has-slider');
}

function scheduleNavigation() {
  if (!scheduled) {
    scheduled = true;
    requestAnimationFrame(syncNavigation);
  }
}

function inspectHash() {
  redirectTraceHash();
  requested = links.findIndex(link => link.hash === location.hash);
  scheduleNavigation();
}

function followReadingPosition() {
  if (requested === -1) return;
  requested = -1;
  scheduleNavigation();
}

window.addEventListener('hashchange', inspectHash);
window.addEventListener('scroll', scheduleNavigation, { passive: true });
window.addEventListener('wheel', followReadingPosition, { passive: true });
window.addEventListener('touchmove', followReadingPosition, { passive: true });
window.addEventListener('keydown', event => {
  if (event.target === document.body && ['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)) {
    followReadingPosition();
  }
});
const headerObserver = new ResizeObserver(() => {
  document.documentElement.style.setProperty('--header-jump', `${header.offsetHeight + 14}px`);
  scheduleNavigation();
});
headerObserver.observe(header);
document.fonts.ready.then(scheduleNavigation);
syncNavigation();
