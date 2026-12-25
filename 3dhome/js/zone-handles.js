import { Vector3 } from 'three';
import { camera, canvas, wrap } from './scene.js';
import { projectPointToSegment } from './draw-geom.js';

// Keep input on the scene canvas: the native camera controls must still see
// the first touch if a second finger turns a boundary edit into a pinch.
const svg = name => document.createElementNS('http://www.w3.org/2000/svg', name);
const layer = svg('svg'), draft = svg('polygon');
layer.id = 'zone-handles';
layer.setAttribute('aria-hidden', 'true');
layer.append(draft);
wrap.append(layer);

function project(points) {
  const { width, height } = canvas.getBoundingClientRect();
  return points.map(p => {
    const v = new Vector3(p.x, .03, p.z).project(camera);
    if (!(v.z >= -1 && v.z <= 1)) return null;
    return { x: (1 + v.x) * width / 2, y: (1 - v.y) * height / 2 };
  });
}

export function pickZoneHandle(e, points) {
  const screen = project(points);
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left, y = e.clientY - rect.top;
  const touch = e.pointerType === 'touch';
  let vertex, edge, vertexDistance = touch ? 18 : 10, edgeDistance = touch ? 12 : 6;
  screen.forEach((a, index) => {
    if (!a) return;
    const d = Math.hypot(x - a.x, y - a.y);
    if (d <= vertexDistance) {
      vertexDistance = d;
      vertex = { kind: 'vertex', index };
    }
    const b = screen[(index + 1) % screen.length];
    if (!b) return;
    const { dist } = projectPointToSegment(x, y, a.x, a.y, b.x, b.y);
    if (dist <= edgeDistance) {
      edgeDistance = dist;
      edge = { kind: 'edge', index };
    }
  });
  return vertex || edge;
}

export function highlightZoneHandle(handle) {
  if (handle) canvas.dataset.zoneHandle = handle.kind;
  else delete canvas.dataset.zoneHandle;
  layer.querySelector('.active')?.classList.remove('active');
  if (handle) layer.querySelectorAll(handle.kind === 'vertex' ? 'circle' : 'rect')[handle.index]?.classList.add('active');
}

export function projectZoneHandles(zone, drag) {
  if (!zone) {
    if (layer.childElementCount > 1) {
      layer.replaceChildren(draft);
      draft.removeAttribute('points');
      highlightZoneHandle(null);
    }
    return;
  }
  const screen = project(drag?.points || zone.points);
  if (layer.childElementCount !== 1 + screen.length * 2) {
    layer.replaceChildren(draft, ...screen.map(() => svg('rect')), ...screen.map(() => svg('circle')));
  }
  layer.classList.toggle('invalid', drag?.valid === false);
  if (drag?.points && screen.every(Boolean)) {
    draft.setAttribute('points', screen.map(p => p.x + ',' + p.y).join(' '));
  } else draft.removeAttribute('points');
  const vertices = layer.querySelectorAll('circle'), edges = layer.querySelectorAll('rect');
  screen.forEach((a, i) => {
    const b = screen[(i + 1) % screen.length];
    const vertex = vertices[i], edge = edges[i];
    vertex.style.display = a ? '' : 'none';
    if (a) {
      vertex.setAttribute('cx', a.x);
      vertex.setAttribute('cy', a.y);
    }
    const show = a && b && Math.hypot(b.x - a.x, b.y - a.y) > 36;
    edge.style.display = show ? '' : 'none';
    if (show) {
      edge.setAttribute('x', (a.x + b.x) / 2 - 4.5);
      edge.setAttribute('y', (a.y + b.y) / 2 - 4.5);
    }
  });
}
