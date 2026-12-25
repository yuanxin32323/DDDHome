import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export async function furnitureGalleryCheck(browser, baseUrl) {
  const directory = new URL(process.env.FURNITURE_GALLERY_DIR || '../docs/verification/furniture-2026-09-05/', import.meta.url);
  await mkdir(directory, { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const metrics = await page.evaluate(async () => {
      const THREE = await import('three');
      const { buildFurnitureParts, setCurtainOpenness } = await import('/js/furniture.js');
      const { FURNITURE_CATALOG } = await import('/js/defaults.js');
      const gallery = document.createElement('main');
      gallery.id = 'model-gallery';
      gallery.style.cssText = 'position:absolute;inset:0;background:#292d31;z-index:99999;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;padding:8px;overflow:auto;align-content:start';
      document.body.append(gallery);
      const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      renderer.setSize(420, 320);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#34383d');
      scene.add(new THREE.HemisphereLight(0xffffff, 0x707784, 2));
      const key = new THREE.DirectionalLight(0xffffff, 3);
      key.position.set(-3, 5, 5); scene.add(key);
      const camera = new THREE.PerspectiveCamera(34, 420 / 320, 0.01, 100);
      const result = [];
      for (const entry of FURNITURE_CATALOG) {
        const model = buildFurnitureParts(entry.type);
        scene.add(model);
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        if (entry.type === 'sideboard' && Math.abs(size.x - 0.3) > 1e-6) throw new Error('Sideboard must be 30 cm deep');
        const center = box.getCenter(new THREE.Vector3());
        const radius = size.length() / 2;
        camera.position.copy(center).add(new THREE.Vector3(0.7, 0.55, 1).normalize().multiplyScalar(radius / Math.sin(34 * Math.PI / 360) * 1.12));
        camera.lookAt(center);
        renderer.render(scene, camera);
        const gl = renderer.getContext();
        const pixels = new Uint8Array(420 * 320 * 4);
        gl.readPixels(0, 0, 420, 320, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let modelPixels = 0, finite = true;
        for (let i = 0; i < pixels.length; i += 4) {
          if (Math.abs(pixels[i] - pixels[0]) + Math.abs(pixels[i + 1] - pixels[1]) + Math.abs(pixels[i + 2] - pixels[2]) > 15) modelPixels++;
        }
        model.traverse(part => {
          const positions = part.geometry?.attributes.position?.array;
          if (positions && !positions.every(Number.isFinite)) finite = false;
        });
        result.push({ ...entry, size: size.toArray(), minY: box.min.y, finite, modelPixels, triangles: renderer.info.render.triangles, calls: renderer.info.render.calls });
        const item = document.createElement('section');
        item.style.cssText = 'min-width:0;color:#eee;font:14px sans-serif;text-align:center';
        const img = document.createElement('img');
        img.src = renderer.domElement.toDataURL();
        img.style.cssText = 'display:block;width:100%;aspect-ratio:420/320';
        const title = document.createElement('div'); title.textContent = entry.name;
        title.style.cssText = 'height:28px;line-height:28px';
        item.append(img, title); gallery.append(item);
        scene.remove(model);
        if (entry.type === 'curtain') {
          for (const openness of [0, 0.37, 1]) {
            setCurtainOpenness(model, openness);
            model.updateMatrixWorld(true);
            const left = new THREE.Box3().setFromObject(model.getObjectByName('curtainLeft'));
            const right = new THREE.Box3().setFromObject(model.getObjectByName('curtainRight'));
            if (Math.abs(left.min.z + 0.9) > 1e-5 || Math.abs(right.max.z - 0.9) > 1e-5) throw new Error('Curtain outer edges drift');
            if (Math.abs(right.min.z - left.max.z - openness * 1.404) > 1e-5) throw new Error('Curtain opening gap mismatch');
          }
        }
      }
      renderer.dispose();
      return result;
    });
    for (const model of metrics) {
      assert.ok(model.finite && model.size.every(value => Number.isFinite(value) && value > 0), `finite geometry: ${model.type}`);
      assert.ok(model.modelPixels > 250, `nonblank model: ${model.type}`);
      assert.ok(model.minY >= -0.03, `model below floor: ${model.type}`);
    }
    await page.locator('#model-gallery').evaluate(async el => {
      for (const sibling of document.body.children) if (sibling !== el) sibling.style.display = 'none';
      document.documentElement.style.cssText = 'height:auto;overflow:auto';
      document.body.style.cssText = 'display:block;height:auto;min-height:0;overflow:visible;margin:0';
      el.style.position = 'relative'; el.style.inset = 'auto'; el.style.height = 'auto'; el.style.overflow = 'visible';
      await Promise.all([...el.querySelectorAll('img')].map(img => img.decode()));
    });
    await page.screenshot({ path: fileURLToPath(new URL('catalog-desktop.png', directory)), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#model-gallery').evaluate(el => { el.style.gridTemplateColumns = 'repeat(2,minmax(0,1fr))'; });
    await page.screenshot({ path: fileURLToPath(new URL('catalog-mobile.png', directory)), fullPage: true });
    await writeFile(new URL('metrics.json', directory), JSON.stringify(metrics, null, 2));
    console.log(`Furniture gallery: ${metrics.length} models finite, above floor and nonblank; ${fileURLToPath(directory)}`);
  } finally { await context.close(); }
}
