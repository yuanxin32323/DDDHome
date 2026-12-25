import * as THREE from 'three';

const door = new THREE.Color(0xdecdb8);
const windowFrame = new THREE.Color(0xa9cddd);
const unit = new THREE.BoxGeometry();

// Batch all the strips on a wall into a single draw per view. The geometry
// belongs to the wall, so a resize or removal rebuilds it with the cutouts.
function strips() {
  const positions = [], colors = [], indices = [];
  function add(color, x, y, z, width, height, depth) {
    const offset = positions.length / 3;
    const p = unit.attributes.position;
    for (let i = 0; i < p.count; i++) {
      positions.push(x + width * p.getX(i), y + height * p.getY(i), z + depth * p.getZ(i));
      colors.push(color.r, color.g, color.b);
    }
    for (const index of unit.index.array) indices.push(offset + index);
  }
  function geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }
  return { add, geometry };
}

export function openingTrim(length, height, thickness, cuts) {
  const frame = strips(), plan = strips(), gaps = [];
  const half = length / 2;
  for (const cut of cuts) {
    const left = Math.max(-half, cut.along - half - cut.width / 2);
    const right = Math.min(half, cut.along - half + cut.width / 2);
    const bottom = Math.max(0, cut.sill);
    const top = Math.min(height, bottom + cut.holeHeight);
    const span = right - left, rise = top - bottom;
    if (!(span > .06 && rise > .06)) continue;
    gaps.push({ left, right });
    const center = (left + right) / 2;
    const isWindow = cut.kind === 'window';
    const color = isWindow ? windowFrame : door;
    // Set the lining just inside the reveal. Leave a door's floor clear.
    const trim = .026, depth = Math.min(.035, thickness);
    for (const x of [left + trim / 2, right - trim / 2]) {
      frame.add(color, x, (bottom + top) / 2, 0, trim, rise, depth);
    }
    frame.add(color, center, top - trim / 2, 0, span - 2 * trim, trim, depth);
    if (isWindow) frame.add(color, center, bottom + trim / 2, 0, span - 2 * trim, trim, depth * 1.5);

    // Plan convention: two short jamb returns, plus parallel glazing lines
    // for windows. Keep even a thin partition legible from above.
    const breadth = Math.max(.13, thickness * .8);
    for (const x of [left, right]) plan.add(color, x, height + .012, 0, .034, .008, breadth);
    if (isWindow) {
      for (const z of [-breadth * .26, breadth * .26]) {
        plan.add(color, center, height + .012, z, span - .034, .008, .021);
      }
    }
  }
  if (!gaps.length) return null;
  return { frame: frame.geometry(), plan: plan.geometry(), gaps: gaps.sort((a, b) => a.left - b.left) };
}
