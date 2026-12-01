const NIGHT_ART_ASPECT = 941 / 1672;

function fitNightWindow(field, light) {
  const host = field.closest('main');
  if (!host || !light) return;
  host.prepend(light);
  const place = () => {
    const ratio = NIGHT_ART_ASPECT;
    const width = Math.max(host.clientWidth, host.clientHeight * ratio);
    const height = width / ratio;
    const left = (host.clientWidth - width) / 2;
    const top = (host.clientHeight - height) / 2;
    Object.assign(light.style, {
      left: left + width * .356 + 'px',
      top: top + height * .483 + 'px',
      width: width * .144 + 'px',
      height: height * .073 + 'px'
    });
  };
  place();
  const observer = new ResizeObserver(place);
  observer.observe(host);
  field.cleanupLanding = () => {
    observer.disconnect();
    light.remove();
  };
}

(() => {
  const page = document.documentElement;
  const home = document.querySelector('main');
  const panel = document.getElementById('panel');
  const authScreen = document.getElementById('authScreen');
  const controlPanel = 'header, .auth-screen-top, .scene-picker, .storybook-sign, .storybook-group-action';
  const homeDecor = '.header-lead, .auth-brand, .scene-picker, .stats, .storybook-sign';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const timeouts = new WeakMap();
  const animatedScenes = new Set(['morning', 'night']);
  const hasAnimatedPanels = () => animatedScenes.has(page.dataset.scene) && home.hasAttribute('data-tab');

  function refreshFaces() {
    if (!hasAnimatedPanels()) return;
    const subpageDecor = '.header-lead, #panel > .panel-head > h1';
    const decor = [
      homeDecor, subpageDecor, subpageDecor + ', .storybook-group-action, .storybook-guide-face',
      subpageDecor + ', .scene-picker:not(.weather-picker)'
    ][home.dataset.tab];
    if (!decor) return;
    for (const board of home.querySelectorAll(decor)) {
      if (board.querySelector(':scope > .panel-face')) continue;
      board.insertAdjacentHTML('afterbegin',
        '<span class="panel-face" aria-hidden="true"><span class="panel-face__eyes"></span><span class="panel-face__mouth"></span></span>');
    }
  }

  function react(event) {
    if (!hasAnimatedPanels() || reduced.matches) return;
    const board = event.target.closest(controlPanel);
    const face = board?.querySelector('.panel-face');
    if (!face) return;
    clearTimeout(timeouts.get(face));
    face.dataset.reacting = '';
    timeouts.set(face, setTimeout(() => { delete face.dataset.reacting; }, 480));
  }

  home.addEventListener('pointerdown', react);
  home.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ' || event.key.startsWith('Arrow')) react(event);
  });
  new MutationObserver(refreshFaces).observe(panel, {childList: true});
  if (authScreen) new MutationObserver(refreshFaces).observe(authScreen, {childList: true});
  new MutationObserver(refreshFaces).observe(page, {attributes: true, attributeFilter: ['data-scene']});
  refreshFaces();
})();
