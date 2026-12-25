/** Synthetic demonstration apartment. No measurements or bindings from a real home.
 * The export name remains compatible with existing template callers.
 */
export function createPlan4F(prefix = 'sample') {
  const id = key => `${prefix}-${key}`;
  const walls = [
    ['north', -5, -4, 5, -4], ['east', 5, -4, 5, 4],
    ['south', 5, 4, -5, 4], ['west', -5, 4, -5, -4],
    ['divider', 0, -4, 0, 4], ['right-divider', 0, 0, 5, 0],
  ].map(([key, x1, z1, x2, z2]) => ({
    id: id(key), name: '示例墙体', x1, z1, x2, z2, height: 2.7, thickness: 0.12,
  }));
  const opening = (key, wallKey, x, z, width, height, sillHeight) => {
    const wall = walls.find(w => w.id === id(wallKey));
    return { id: id(key), name: '示例开口', wallId: wall.id, x, z,
      rotY: -Math.atan2(wall.z2 - wall.z1, wall.x2 - wall.x1), width, height,
      ...(sillHeight === undefined ? { openAngle: 0 } : { sillHeight }) };
  };
  return {
    id: id('floor'), name: '示例户型', walls,
    doors: [opening('entry', 'west', -5, 2, 1, 2.1),
      opening('room-door', 'divider', 0, -2, 0.9, 2.1),
      opening('kitchen-door', 'divider', 0, 2, 0.9, 2.1)],
    windows: [opening('window-left', 'north', -2.5, -4, 1.6, 1.2, 1),
      opening('window-right', 'north', 2.5, -4, 1.6, 1.2, 1),
      opening('window-kitchen', 'east', 5, 2, 1.2, 1.2, 1)],
    furniture: [['sofa', -2.5, 0], ['coffeeTable', -2.5, -1], ['bed', 2.5, -2],
      ['counter', 3, 3], ['fridge', 4, 1]].map(([type, x, z], i) => ({
        id: id(`furniture-${i}`), name: '示例家具', type, x, y: 0, z, rotY: 0,
        scale: { x: 1, y: 1, z: 1 }, entityId: null,
      })),
    zones: [['客厅', -5, -4, 0, 4], ['卧室', 0, -4, 5, 0], ['厨房', 0, 0, 5, 4]]
      .map(([name, x1, z1, x2, z2], i) => ({
        id: id(`zone-${i}`), name, x: (x1 + x2) / 2, z: (z1 + z2) / 2, entityId: null,
        points: [{x:x1,z:z1}, {x:x2,z:z1}, {x:x2,z:z2}, {x:x1,z:z2}],
      })),
    devices: [], deviceCollections: [],
    floorBounds: { minX: -5.1, maxX: 5.1, minZ: -4.1, maxZ: 4.1 },
  };
}
