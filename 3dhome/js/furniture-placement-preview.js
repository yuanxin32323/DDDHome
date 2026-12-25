/** A runtime-only model: never enters the entity registry, history, or floor data. */
export function createFurniturePlacementPreview({ buildParts, parent, requestRender }) {
  let model = null;
  let currentType = null;
  const materials = new Map();

  function clear() {
    if (!model) return;
    model.removeFromParent();
    // Geometry and source materials belong to the furniture library's shared cache.
    for (const material of materials.values()) material.dispose();
    materials.clear();
    model = null;
    currentType = null;
    requestRender();
  }

  function hide() {
    if (!model?.visible) return;
    model.visible = false;
    requestRender();
  }

  function show(type, point, rotation = 0) {
    if (!type || !point) { hide(); return; }
    if (type !== currentType) {
      clear();
      model = buildParts(type);
      model.visible = false;
      currentType = type;
      model.name = 'furniture-placement-preview';
      model.userData.placementPreview = true;
      model.traverse(part => {
        part.raycast = () => {};
        part.castShadow = false;
        part.receiveShadow = false;
        if (!part.material) return;
        const clone = source => {
          if (!materials.has(source)) {
            const material = source.clone();
            material.transparent = true;
            material.opacity = Math.min(source.opacity ?? 1, 0.48);
            material.depthWrite = false;
            materials.set(source, material);
          }
          return materials.get(source);
        };
        part.material = Array.isArray(part.material) ? part.material.map(clone) : clone(part.material);
      });
      parent.add(model);
    }
    const changed = !model.visible || model.position.x !== point.x || model.position.z !== point.z || model.rotation.y !== rotation;
    model.position.set(point.x, 0, point.z);
    model.rotation.y = rotation;
    model.visible = true;
    if (changed) requestRender();
  }

  return { show, hide, clear };
}
