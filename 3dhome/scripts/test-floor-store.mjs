/**
 * Multi-floor store: committing one floor must not wipe another.
 * Run: node scripts/test-floor-store.mjs
 */
import { cloneFloorSnapshot, commitFloorIntoStore, shouldCommitSnapshot, snapshotHasContent } from "../js/floor-data.js";

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log(`  PASS ${msg}`);
  } else {
    failed++;
    console.log(`  FAIL ${msg}`);
  }
}

const floor1 = {
  id: "a",
  name: "1F",
  walls: [{ id: "w1", x1: -4, z1: 0, x2: 4, z2: 0 }],
  furniture: [{ id: "f1", type: "sofa", x: 0, z: 0, scale: { x: 1, y: 1, z: 1 } }],
  doors: [{ id: "d1", x: 1, z: 0 }],
  windows: [],
  devices: [{ id: "dev1", name: "灯" }],
  deviceCollections: [{ id: "c1", layerId: "lighting", name: "Group", x: 1, y: 2, z: 3 }],
  zones: [{ id: "z1", name: "客厅", points: [{ x: 0, z: 0 }, { x: 1, z: 0 }],
    entityId: 'binary_sensor.living', environment: { temperature: 'sensor.room', floorHeating: 'climate.floor' } },
    { id: 'r1', name: '客厅', x: 0, z: 1, points: [] }],
  floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
};

{
  console.log("clone is deep");
  const c = cloneFloorSnapshot(floor1);
  c.walls[0].id = "mutated";
  c.furniture[0].scale.x = 9;
  assert(floor1.walls[0].id === "w1", "clone does not alias walls");
  assert(floor1.furniture[0].scale.x === 1, "clone does not alias furniture scale");
  c.zones[0].points[0].x = 99;
  assert(floor1.zones[0].points[0].x === 0, "clone does not alias zone points");
  delete c.zones[0].environment.temperature;
  assert(floor1.zones[0].environment.temperature === 'sensor.room', "clone does not alias zone bindings");
  assert(c.zones[0].environment.floorHeating === 'climate.floor', "clearing one metric keeps the heating binding");
  delete c.zones[0].environment.floorHeating;
  const cleared = cloneFloorSnapshot(c).zones[0];
  assert(!('environment' in cleared) && cleared.entityId === 'binary_sensor.living', "last unbind omits the field and keeps security");
  const legacy = cloneFloorSnapshot({ zones: [{ id: 'legacy', entityId: 'switch.motion' }] });
  assert(!('environment' in legacy.zones[0]), "old zones keep their implicit automatic mode");
  c.deviceCollections[0].x = 99;
  assert(floor1.deviceCollections[0].x === 1, "clone does not alias collection anchors");
}

{
  console.log("commit one floor leaves others intact");
  const store = [
    cloneFloorSnapshot(floor1),
    cloneFloorSnapshot({ id: "b", name: "2F", walls: [], furniture: [], zones: [] }),
  ];
  const after = commitFloorIntoStore(store, "b", {
    walls: [{ id: "w2", x1: 0, z1: 0, x2: 2, z2: 0 }],
    furniture: [{ id: "sofa2", type: "bed", x: 1, z: 1 }],
    zones: [],
  });
  assert(after[0].walls.length === 1 && after[0].walls[0].id === "w1", "1F walls kept");
  assert(after[0].furniture[0].type === "sofa", "1F furniture kept");
  assert(!('rooms' in after[0]) && after[0].zones.some(zone => zone.id === 'r1' && !zone.points.length &&
    zone.name === '客厅'), "1F pending area preserved");
  assert(after[0].deviceCollections[0].id === "c1", "1F device collections kept");
  assert(after[1].walls.length === 1 && after[1].walls[0].id === "w2", "2F received new walls");
  assert(store[0].walls[0].id === "w1", "original store not mutated in place");
}

{
  console.log("empty snapshot must not be applied to the wrong floor");
  const store = [cloneFloorSnapshot(floor1), { id: "b", name: "2F", walls: [], furniture: [] }];
  const wipedIfWrongOrder = commitFloorIntoStore(store, "a", { walls: [], furniture: [], zones: [] });
  assert(wipedIfWrongOrder[0].walls.length === 0, "committing empty onto 1F does empty 1F (the old bug path)");
  const correct = commitFloorIntoStore(store, "b", { walls: [], furniture: [], zones: [] });
  assert(correct[0].walls.length === 1, "committing empty onto 2F leaves 1F walls");
}

{
  console.log("refuse empty overwrite unless editing");
  assert(snapshotHasContent(floor1), "sample floor has content");
  assert(!shouldCommitSnapshot({ devices: [{ id: "only-device" }] }, { devices: [] }, { editMode: false }), "preview cannot wipe device-only floor");
  assert(
    !shouldCommitSnapshot(floor1, { walls: [] }, { authoritative: false }),
    "non-authoritative live scene must not commit"
  );
  assert(
    !shouldCommitSnapshot(floor1, { walls: [] }, { showAll: true, authoritative: true }),
    "all-floors view must not commit"
  );
  assert(
    !shouldCommitSnapshot(floor1, { walls: [] }, { authoritative: true, editMode: false }),
    "preview must not wipe a floor with empty live data"
  );
  assert(
    shouldCommitSnapshot(floor1, { walls: [] }, { authoritative: true, editMode: true }),
    "edit mode may save an intentionally cleared floor"
  );
}

console.log(`\nFloor store: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
