export class AiApiError extends Error {
  constructor(message, status = 0, code = '') { super(message); this.status = status; this.code = code; }
}

export async function aiRequest(path, { method = 'GET', body, timeout = 30000, signal } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, timeout);
  try {
    const response = await fetch(`./api/ai/${path}`, { method, cache: 'no-store', signal: controller.signal,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    let result;
    try { result = await response.json(); }
    catch { throw new AiApiError('AI 接口未就绪，请用 npm start 启动最新版本地应用，然后刷新页面', response.status, 'invalid_response'); }
    if (!response.ok) throw new AiApiError(result.error || 'AI 请求失败，请重试', response.status, result.code);
    return result;
  } catch (error) {
    if (error instanceof AiApiError) throw error;
    throw new AiApiError(error.name === 'AbortError' ? '请求超时或已取消，任务和草稿可重新查询' : '无法连接本地应用，请确认启动窗口仍在运行后重试', 0, 'connection_failed');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}
