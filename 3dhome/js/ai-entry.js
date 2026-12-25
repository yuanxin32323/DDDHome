import { toast } from './utils.js';

export function initAiModeling() {
  const nav = document.getElementById('editor-workspaces');
  if (!nav || document.getElementById('btn-ai-modeling')) return;
  const button = document.createElement('button');
  button.type = 'button'; button.id = 'btn-ai-modeling'; button.setAttribute('aria-haspopup', 'dialog');
  button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M10 5c1 5.4 2.6 7 8 8-5.4 1-7 2.6-8 8-1-5.4-2.6-7-8-8 5.4-1 7-2.6 8-8ZM18.5 2v6m-3-3h6M20 17.5v4m-2-2h4"/></svg><span>AI 建模</span>';
  nav.firstElementChild?.after(button);
  let loading = false;
  button.addEventListener('click', async () => {
    if (loading) return;
    loading = true;
    try { const { openAiWizard } = await import('./ai-wizard.js'); await openAiWizard(); }
    catch { toast('AI 建模暂时无法打开，请刷新后重试', 'warn'); }
    finally { loading = false; }
  });
}
