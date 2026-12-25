// Follow the visible workspace / disclosure controls before interacting with an
// editor field. Tests still exercise the same user path as a touch user.
export async function editorLocator(page, selector) {
  const edit = await page.locator('body').evaluate(body => body.classList.contains('edit-mode'));
  const mode = selector.match(/\[data-mode=["']?([a-z]+)["']?\]/)?.[1];
  if (edit && mode) {
    const workspace = mode === 'layout' ? 'layout' : 'devices';
    await page.locator(`[data-workspace="${workspace}"]`).click();
    if (mode === 'layout') return page.locator('[data-workspace="layout"]');
    selector = `[data-editor-layer="${mode}"]`;
  }
  let target = page.locator(selector).first();
  if (edit && await target.count()) {
    const workspace = await target.evaluate(el => el.closest('[data-workspace-panel]')?.dataset.workspacePanel);
    if (workspace && !await target.isVisible()) await page.locator(`[data-workspace="${workspace}"]`).click();
    const disclosures = await target.evaluate(el => {
      const ids = [];
      for (let parent = el.parentElement; parent; parent = parent.parentElement) {
        if (parent.tagName === 'DETAILS' && !parent.open && !parent.querySelector(':scope > summary')?.contains(el)) {
          if (parent.id) ids.unshift(`#${parent.id} > summary`);
          else if (parent.classList.contains('property-advanced')) ids.unshift(`#${parent.closest('.panel').id} .property-advanced > summary`);
        }
      }
      return ids;
    });
    for (const disclosure of disclosures) await page.locator(disclosure).click();
  }
  return target;
}
export async function clickEditor(page, selector, options) { await (await editorLocator(page, selector)).click(options); }
export async function tapEditor(page, selector) { await (await editorLocator(page, selector)).tap(); }
export async function fillEditor(page, selector, value) { await (await editorLocator(page, selector)).fill(value); }
export async function selectEditor(page, selector, value) { await (await editorLocator(page, selector)).selectOption(value); }
