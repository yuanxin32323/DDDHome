import { $, showConfirm, toast } from './utils.js';
import { hasImportBackup, loadImportBackup } from './storage.js';
import { serializeLayout, replaceAndSaveLayout } from './floors.js';
import { cancelDeviceDrag } from './device-drag.js';
import { initVersions } from './version-history.js';
import { fitCameraToLayout } from './view.js';
import { validateLayout } from './layout-schema.js';

export function parseLayoutFile(text) {
  const data = JSON.parse(text);
  validateLayout(data);
  return data;
}

export function initLayoutTransfer() {
  const exportButton = $('btn-layout-export');
  const importButton = $('btn-layout-import');
  const restoreButton = $('btn-layout-restore');
  const input = $('layout-file');
  let busy = false, backupAvailable = false;
  const syncButtons = () => {
    exportButton.disabled = busy;
    importButton.disabled = busy;
    $('btn-versions').disabled = busy;
    restoreButton.disabled = busy || !backupAvailable;
  };
  const replace = async data => {
    cancelDeviceDrag();
    try {
      await replaceAndSaveLayout(data);
      backupAvailable = true;
      toast('布局已导入并保存到 SQLite', 'success');
    } finally {
      fitCameraToLayout();
    }
  };
  initVersions(async data => {
    if (busy) throw new Error('正在处理其他布局操作');
    busy = true; syncButtons();
    try { await replace(data); }
    finally { busy = false; syncButtons(); }
  });
  exportButton.addEventListener('click', () => {
    try {
      const blob = new Blob([JSON.stringify(serializeLayout(), null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `dddhome-layout-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { toast(`导出失败：${error.message}`, 'warn'); }
  });
  importButton.addEventListener('click', () => { input.value = ''; input.click(); });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file || busy) return;
    busy = true; syncButtons();
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('布局文件不能超过 5 MB');
      const data = parseLayoutFile(await file.text());
      const confirmed = await showConfirm('导入将替换全部楼层。当前布局会保留为导入前备份。', { title: '导入布局', confirmText: '导入', danger: true });
      if (confirmed) await replace(data);
    } catch (error) { toast(`导入失败：${error.message}`, 'warn'); }
    finally { busy = false; input.value = ''; syncButtons(); }
  });
  restoreButton.addEventListener('click', async () => {
    if (!backupAvailable || busy) return;
    busy = true; syncButtons();
    try {
      const saved = await loadImportBackup().catch(() => null);
      if (!saved) throw new Error('无法读取 SQLite 备份，请重试');
      const data = parseLayoutFile(JSON.stringify(saved));
      if (await showConfirm('恢复导入前的全部楼层？当前布局也会保留为备份。', { title: '恢复布局', confirmText: '恢复', danger: true })) await replace(data);
    } catch (error) { toast(`恢复失败：${error.message}`, 'warn'); }
    finally { busy = false; syncButtons(); }
  });
  syncButtons();
  void hasImportBackup().then(available => {
    backupAvailable ||= available;
    syncButtons();
  }).catch(() => {
    // Keep retry available if the initial status check failed.
    backupAvailable = true;
    syncButtons();
  });
}
