import * as THREE from 'three';
import { buildFurnitureParts } from './furniture.js';
import { FURNITURE_GROUPS, furnitureModel } from './defaults.js';
import { modelWorkspace } from './editor-categories.js';
import { createDeviceCatalogItem, deviceCatalogGroups, deviceThumbnail } from './device-catalog.js';
import { createGroupedCatalog } from './catalog-groups.js';
import { syncFurnitureButton } from './freeze-layers.js';

const controls = { curtain: 'cover', fan: 'fan', wallAc: 'climate' };
const groups = FURNITURE_GROUPS.map(({ id: type, name, models: styles }) => {
  const models = [...styles];
  if (type === 'wallAc') {
    models.push({ modelId: null, type: controls[type], name: '恒温器 · 无模型', detail: '空调 / 地暖' });
  } else if (controls[type]) models.push({ modelId: null, type: controls[type], name: name + ' · 无模型' });
  return { id: type, name: type === 'wallAc' ? '空调 / 地暖' : name, models };
});

const applianceGroups = [...groups.filter(group => modelWorkspace(group.id) === 'appliances'), ...deviceCatalogGroups('appliances')];
const furnishingGroups = groups.filter(group => modelWorkspace(group.id) === 'furnish');

export function furnitureGroupName(type) {
  const model = furnitureModel(type);
  return FURNITURE_GROUPS.find(group => group.models.includes(model))?.name || '家具';
}

let catalog;
export function setFurnitureCatalogWorkspace(next) {
  if (!['furnish', 'appliances'].includes(next)) return;
  const appliance = next === 'appliances';
  catalog.show({
    id: next, title: appliance ? '电器' : '家具',
    groups: appliance ? applianceGroups : furnishingGroups,
    extra: appliance ? { type: 'switch', name: '开关 · 无模型', modelId: null } : null,
  });
}

// Generate only the previews currently requested by the library, one per frame.
const sizes = new Map();
function sizeLabel(item, model) {
  if (!sizes.has(item)) {
    const { x, z, y } = new THREE.Box3().setFromObject(model || buildFurnitureParts(item.type)).getSize(new THREE.Vector3());
    sizes.set(item, [x, z, y].map(value => Math.round(value * 100)).join(' × ') + ' cm');
  }
  return sizes.get(item);
}

// Cached images survive search, category changes and reopening the same group.
function createThumbnails(panel) {
  const cache = new Map();
  const items = new WeakMap();
  let running = false;
  async function generate() {
    if (running || panel.classList.contains('hidden') || panel.classList.contains('catalog-without-thumbnails')) return;
    running = true;
    let renderer;
    try {
      const scene = new THREE.Scene();
      // Raking light keeps white cushions and door seams below clipping.
      const sky = new THREE.HemisphereLight(0xffffff, 0x555566, 1.65);
      const light = new THREE.DirectionalLight(0xffffff, 1.65);
      light.position.set(-3, 5, 2.5);
      scene.add(sky, light);
      const camera = new THREE.PerspectiveCamera(35, 1.6, .01, 100);
      const direction = new THREE.Vector3(.85, .8, 1.45).normalize();
      camera.position.copy(direction);
      camera.lookAt(0, 0, 0);
      const toView = camera.quaternion.clone().invert();
      const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * .9;
      const point = new THREE.Vector3();
      while (!panel.classList.contains('hidden')) {
        // Recheck visibility between frames so a scroll never queues behind offscreen models.
        const list = panel.querySelector('#catalog-grid');
        const bounds = list.getBoundingClientRect();
        const image = panel.querySelector('.catalog-models img:not([src])') ||
          Array.from(list.querySelectorAll('img:not([src])')).find(node => {
            const box = node.getBoundingClientRect();
            return box.height && box.bottom > bounds.top - 100 && box.top < bounds.bottom + 100;
          });
        if (!image) break;
        const item = items.get(image);
        if (!cache.has(item)) {
          if (!renderer) {
            renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
            renderer.setSize(256, 160);
          }
          const model = buildFurnitureParts(item.type);
          sizeLabel(item, model);
          if (['wardrobe', 'sideboard', 'curtain', 'rollerBlind', 'rack'].includes(item.group)) {
            model.rotation.y = -Math.PI / 2;
          }
          if (item.group === 'treadmill') model.rotation.y = Math.PI;
          scene.add(model);
          const bounds = new THREE.Box3().setFromObject(model);
          const center = bounds.getCenter(new THREE.Vector3());
          // Fit near corners too: tall stacks and bunk beds used to clip
          // at the bottom when the distance depended only on the diagonal.
          let distance = 0;
          for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) {
            for (const z of [bounds.min.z, bounds.max.z]) {
              point.set(x, y, z).sub(center).applyQuaternion(toView);
              const extent = Math.max(Math.abs(point.x) / camera.aspect, Math.abs(point.y));
              distance = Math.max(distance, point.z + extent / halfHeight);
            }
          }
          camera.position.copy(center).addScaledVector(direction, distance);
          renderer.render(scene, camera);
          cache.set(item, renderer.domElement.toDataURL('image/png'));
          scene.remove(model);
        }
        image.src = cache.get(item);
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    } catch { panel.classList.add('catalog-without-thumbnails'); }
    finally {
      running = false;
      renderer?.dispose();
      renderer?.forceContextLoss();
    }
  }
  const list = panel.querySelector('#catalog-grid');
  list.addEventListener('scroll', generate, { passive: true });
  new ResizeObserver(generate).observe(list);
  document.addEventListener('panel-shown', event => { if (event.detail.id === panel.id) requestAnimationFrame(generate); });
  return item => {
    if (item.modelId) return deviceThumbnail(item);
    const image = document.createElement('img');
    image.alt = '';
    image.draggable = false;
    items.set(image, item);
    if (cache.has(item)) image.src = cache.get(item);
    else queueMicrotask(generate);
    return image;
  };
}

export function initFurnitureCatalog({ onAdd, onDrop }) {
  const panel = document.getElementById('catalog-panel');
  const preview = createThumbnails(panel);
  function createItem(item) {
    if ('modelId' in item) return createDeviceCatalogItem(item);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'catalog-item';
    button.dataset.furnitureType = item.type;
    syncFurnitureButton(button);
    const copy = document.createElement('span');
    const detail = document.createElement('small');
    const describe = () => {
      detail.textContent = sizeLabel(item);
      button.dataset.description = item.name + ' · ' + detail.textContent;
      button.setAttribute('aria-label', button.dataset.description);
    };
    button.setAttribute('aria-label', item.name);
    button.addEventListener('pointerover', describe);
    button.addEventListener('focus', describe);
    if (innerWidth < 768) describe();
    copy.append(item.name.replace(/^基础白模/, ''), detail);
    button.append(preview(item), copy);

    let press, dragged;
    button.addEventListener('pointerdown', event => {
      dragged = false;
      if (button.disabled || event.pointerType !== 'mouse' || event.button !== 0) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY };
      button.setPointerCapture(event.pointerId);
    });
    button.addEventListener('pointermove', event => {
      if (press?.id !== event.pointerId || dragged) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6) {
        dragged = true;
        button.classList.add('dragging-model');
      }
    });
    function release() {
      press = null;
      button.classList.remove('dragging-model');
    }
    button.addEventListener('pointerup', event => {
      if (press?.id !== event.pointerId) return;
      if (dragged && !button.disabled) onDrop(item, event.clientX, event.clientY);
      release();
    });
    button.addEventListener('lostpointercapture', release);
    button.addEventListener('click', event => {
      if (!dragged || !event.detail) onAdd(item);
    });
    return button;
  }
  catalog = createGroupedCatalog({
    panel, list: document.getElementById('catalog-grid'), search: document.getElementById('furniture-search'),
    preview, createItem,
  });
  setFurnitureCatalogWorkspace('furnish');
}
