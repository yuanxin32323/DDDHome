/** Shared geometry calculations for the editor and isolated AI preview. */
import * as THREE from 'three';
import { findOuterLoop, offsetPolygon, polygonArea, projectPointToSegment, wallSolidBoxes } from './draw-geom.js';
import { validAreaBoundary } from './areas.js';
import { normalizeWalls } from './wall-topology.js';
import { WALL_T } from './constants.js';

export function openingCutsForWall(wall, openings) {
  const cuts = [];
  for (const opening of openings) {
    if (opening.wallId && opening.wallId !== wall.id) continue;
    const hit = projectPointToSegment(opening.x, opening.z, wall.x1, wall.z1, wall.x2, wall.z2);
    if (hit.dist > Math.max(.22, (wall.thickness || WALL_T) * .9 + .06)) continue;
    const window = opening.kind === 'window';
    cuts.push({ kind: opening.kind, along: hit.t * hit.length, width: opening.width || (window ? 1.2 : .85),
      sill: window ? opening.sillHeight ?? .9 : 0, holeHeight: opening.height ?? (window ? 1 : 2.05) });
  }
  return cuts;
}

function floorSegments(segments) {
  if (segments.length > 900) return segments; // Bound pairwise intersection work on imports.
  // A wall can end halfway along another wall without splitting it in the
  // saved plan. Build a planar graph on copies only, keeping wall IDs intact.
  // Snapping uses the first nearby endpoint as its anchor. Give it a stable
  // order even if a tiny gap straddles two cells of the editor's snap grid.
  const ordered = segments.map(({ x1, z1, x2, z2 }) => x1 < x2 || (x1 === x2 && z1 <= z2)
    ? { x1, z1, x2, z2 } : { x1: x2, z1: z2, x2: x1, z2: z1 });
  ordered.sort((a, b) => a.x1 - b.x1 || a.z1 - b.z1 || a.x2 - b.x2 || a.z2 - b.z2);
  const split = normalizeWalls(ordered, .01, 1800);
  return split.length ? split : segments;
}

export function floorShapeGeometry(segments) {
  if (!segments?.length) return null;
  const outer = findOuterLoop(floorSegments(segments));
  if (!outer || !validAreaBoundary(outer.points)) return null;
  const inset = offsetPolygon(outer.points, WALL_T * .5);
  // A passage narrower than the wall thickness can fold the inset back
  // across itself. In that case extend to the wall centreline instead.
  const points = validAreaBoundary(inset) && polygonArea(inset) < 0 ? inset : outer.points;
  const geometry = new THREE.ShapeGeometry(new THREE.Shape(points.map(p => new THREE.Vector2(p.x, -p.z))));
  geometry.rotateX(-Math.PI / 2);
  return { geometry, points };
}

export function joinedWallBoxes(length, height, thickness, openings, padStart = 0, padEnd = 0) {
  // Below the drawing minimum there is no room for an opening. Use the
  // original span for the solid mesh as well as the stored endpoints.
  const boxes = length < .15 ? [] : wallSolidBoxes(length, height, thickness, openings);
  if (!boxes.length) return [{ x: (padEnd - padStart) / 2, y: height / 2, z: 0, w: length + padStart + padEnd, h: height, d: thickness }];
  return boxes.map(b => {
    const left = b.x - b.w / 2, right = b.x + b.w / 2;
    const x0 = left <= -length / 2 + 1e-4 ? left - padStart : left;
    const x1 = right >= length / 2 - 1e-4 ? right + padEnd : right;
    return { ...b, x: (x0 + x1) / 2, w: x1 - x0 };
  });
}

export function wallJoinPadding(wall, walls, end) {
  const x = wall[end === 'start' ? 'x1' : 'x2'], z = wall[end === 'start' ? 'z1' : 'z2'];
  for (const other of walls) {
    if (other === wall) continue;
    if (Math.min(Math.hypot(x - other.x1, z - other.z1), Math.hypot(x - other.x2, z - other.z2)) <= .12) {
      return Math.max(wall.thickness || WALL_T, other.thickness || WALL_T) / 2;
    }
  }
  return 0;
}
