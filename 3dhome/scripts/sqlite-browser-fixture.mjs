/** Each context gets an actual API backed by its own disposable SQLite database. */
import { createHomeServer } from '../server.mjs';

const stores = new WeakMap();

export async function newSQLiteContext(browser, { guided = true, ...options } = {}) {
  const app = createHomeServer({ dbPath: ':memory:' });
  try {
    if (guided) app.store.savePreferences({ guided: true });
    await new Promise((resolve, reject) => {
      app.server.once('error', reject);
      app.server.listen(0, '127.0.0.1', resolve);
    });
    const baseURL = `http://127.0.0.1:${app.server.address().port}`;
    const context = await browser.newContext({ ...options, baseURL });
    stores.set(context, app.store);
    context.once('close', () => app.close());
    await context.routeWebSocket(/.*/, socket => socket.close());
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === baseURL && !url.pathname.startsWith('/api/ai/') ? route.continue() : route.abort();
    });
    return context;
  } catch (error) {
    await app.close();
    throw error;
  }
}

export function seedSQLite(context, layout) {
  const store = stores.get(context);
  if (!store) throw new Error('Only isolated SQLite browser fixtures can be seeded');
  store.saveLayout(layout);
}
