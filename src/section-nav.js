(() => {
  const track = document.querySelector('.mkm-secnav-track');
  const header = track?.closest('.mkm-topbar');
  const slider = track?.querySelector('.mkm-secnav-slider');
  if (!header || !slider) return;

  const links = [...track.querySelectorAll('.mkm-secnav-link')].filter(link => sectionFor(link));
  if (!links.length) return;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let active;
  let destination = links.find(link => link.hash === location.hash);
  let frame;
  let drag;
  let suppressClick = false;

  function sectionFor(link) {
    return document.getElementById(link.hash.slice(1));
  }

  function place(link) {
    const pill = link.getBoundingClientRect();
    const bounds = track.getBoundingClientRect();
    slider.style.setProperty('--slider-x', `${pill.left - bounds.left - track.clientLeft}px`);
    slider.style.setProperty('--slider-y', `${pill.top - bounds.top - track.clientTop}px`);
    slider.style.width = `${pill.width}px`;
    slider.style.height = `${pill.height}px`;
    track.classList.add('has-slider');
  }

  function highlight(link) {
    if (active !== link) {
      for (const pill of links) {
        pill.classList.toggle('is-active', pill === link);
        if (pill === link) pill.setAttribute('aria-current', 'location');
        else pill.removeAttribute('aria-current');
      }
      active = link;
    }
    place(link);
  }

  function sync() {
    frame = undefined;
    const height = Math.ceil(header.getBoundingClientRect().height);
    document.documentElement.style.setProperty('--mkm-topbar-h', `${height}px`);
    if (drag?.moving) {
      place(drag.link);
      return;
    }
    const page = document.scrollingElement;
    const atEnd = page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
    const edge = header.getBoundingClientRect().bottom + 16;
    const current = atEnd ? links.at(-1) : links.findLast(link =>
      sectionFor(link).getBoundingClientRect().top <= edge
    );
    highlight(destination || current || links[0]);
  }

  function schedule() {
    frame ??= requestAnimationFrame(sync);
  }

  function navigate(link) {
    const section = sectionFor(link);
    if (!section) return;
    destination = links.find(pill => pill.hash === link.hash);
    if (destination) highlight(destination);
    if (location.hash) history.replaceState(history.state, '', location.pathname + location.search);
    const top = window.scrollY + section.getBoundingClientRect().top - header.offsetHeight - 12;
    window.scrollTo({ top, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
  }

  document.addEventListener('click', event => {
    if (suppressClick && track.contains(event.target) && event.detail) {
      event.preventDefault();
      return;
    }
    const link = event.target.closest('.mkm-secnav a[href^="#"], .hero a[href^="#"], .showcase-hero a[href^="#"], a[href="#prototype"]');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || !sectionFor(link)) return;
    event.preventDefault();
    navigate(link);
  });

  track.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    suppressClick = false;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, link: active, moving: false };
  });

  track.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    if (!drag.moving) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
      drag.moving = true;
      track.setPointerCapture(event.pointerId);
      track.classList.add('is-dragging');
    }

    let bestDistance = Infinity;
    for (const link of links) {
      const rect = link.getBoundingClientRect();
      const dx = Math.max(rect.left - event.clientX, 0, event.clientX - rect.right);
      const dy = Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom);
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) {
        bestDistance = distance;
        drag.link = link;
      }
    }
    place(drag.link);
  });

  function endDrag(event) {
    if (drag?.id !== event.pointerId) return;
    const { link, moving } = drag;
    drag = undefined;
    track.classList.remove('is-dragging');
    if (moving && event.type === 'pointerup') {
      suppressClick = true;
      navigate(link);
    } else {
      schedule();
    }
  }

  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  track.addEventListener('lostpointercapture', event => {
    if (event.target === track) endDrag(event);
  });
  track.addEventListener('dragstart', event => event.preventDefault());

  function resumeScrollTracking() {
    destination = undefined;
    schedule();
  }

  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('scrollend', () => {
    // At the bottom a short section may be unable to reach the reading line.
    const page = document.scrollingElement;
    if (page.scrollTop + page.clientHeight < page.scrollHeight - 2) resumeScrollTracking();
  });
  window.addEventListener('wheel', resumeScrollTracking, { passive: true });
  window.addEventListener('touchmove', event => {
    if (!track.contains(event.target)) resumeScrollTracking();
  }, { passive: true });
  window.addEventListener('keydown', event => {
    if (event.target === document.body && ['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)) {
      resumeScrollTracking();
    }
  });
  window.addEventListener('resize', schedule);
  window.addEventListener('pageshow', schedule);
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(schedule);
    [header, track, ...links].forEach(element => observer.observe(element));
  }
  document.fonts?.ready.then(schedule);
  sync();
})();
