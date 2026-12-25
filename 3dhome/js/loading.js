/* A classic script: progress/error feedback works even when modules fail to load. */
(() => {
  const loader = document.getElementById('boot-loader');
  let progress = 0, finished = false, failed = false;
  let ready = false, completionStart = 0, completionElapsed = 0, resolveCompletion;
  let lastFrame, frame;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const paint = value => {
    if (finished || failed) return;
    progress = Math.max(progress, Math.min(100, value));
    const percent = progress === 100 ? 100 : Math.floor(progress);
    loader.setAttribute('aria-valuenow', String(percent));
    document.getElementById('boot-progress-value').textContent = `${percent}%`;
    document.getElementById('boot-progress-fill').style.transform = `scaleX(${progress / 100})`;
  };
  const tick = now => {
    if (finished || failed) return;
    // Cap elapsed time after main-thread work so a delayed frame cannot jump
    // straight to 65%. These are presentation percentages, not byte counts.
    const dt = lastFrame === undefined ? 0 : Math.min(40, now - lastFrame);
    lastFrame = now;
    if (ready) {
      completionElapsed += dt;
      const t = Math.min(1, completionElapsed / 650);
      paint(reduced.matches ? 100 : completionStart + (100 - completionStart) * t * t);
      if (progress === 100) { resolveCompletion?.(); return; }
    } else if (!reduced.matches) {
      paint(Math.min(65, progress + dt * 65 / 4500));
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  window.appLoading = {
    async complete() {
      if (failed || finished || ready) return;
      completionStart = progress;
      await new Promise(resolve => { resolveCompletion = resolve; ready = true; });
      if (failed) return;
      document.getElementById('boot-progress-message').textContent = '加载完成';
      // Paint the completed band before revealing the prepared canvas.
      await new Promise(resolve => setTimeout(resolve, reduced.matches ? 0 : 120));
      if (failed) return;
      finished = true;
      loader.hidden = true;
      document.body.classList.remove('app-loading');
    },
    fail(message = '加载失败，请重新加载') {
      if (finished) return;
      failed = true;
      cancelAnimationFrame(frame);
      resolveCompletion?.();
      document.getElementById('boot-progress-message').textContent = message;
      document.getElementById('boot-retry').hidden = false;
    },
  };
  document.getElementById('boot-retry').addEventListener('click', () => location.reload());
  window.addEventListener('error', event => {
    if (event instanceof ErrorEvent || event.target?.tagName === 'SCRIPT') window.appLoading.fail();
  }, true);
  window.addEventListener('unhandledrejection', () => window.appLoading.fail());
})();
