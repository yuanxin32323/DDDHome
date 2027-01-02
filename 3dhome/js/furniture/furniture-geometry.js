import { cachedModel } from '../renderer/geometry/model-parts.js';
import { furnitureModel } from '../domain/furniture/defaults.js';
import { whiteLiving } from './models/white-living.js';
import { whiteSeating } from './models/white-seating.js';
import { whiteTables } from './models/white-tables.js';
import { whiteKitchen } from './models/white-kitchen.js';
import { whiteCooking } from './models/white-cooking.js';
import { whiteBathroom } from './models/white-bathroom.js';
import { whiteLaundry } from './models/white-laundry.js';
import { whiteUtility } from './models/white-utility.js';
import { buildWhiteAc, buildWhiteCurtain, buildWhiteFan, buildWhiteRollerBlind, setRollerDrop, whiteComputer } from './models/white-appliances.js';

const staticParts = {
  ...whiteLiving, ...whiteSeating, ...whiteTables, ...whiteKitchen, ...whiteBathroom,
  ...whiteCooking, ...whiteLaundry, ...whiteUtility, ...whiteComputer, wallAc: buildWhiteAc,
};

export function buildFurnitureParts(type) {
  const group = furnitureModel(type)?.key ?? 'box';
  // Moving panels and blades need their own pivots, not a static batch.
  if (group === 'curtain') return buildWhiteCurtain();
  if (group === 'rollerBlind') return buildWhiteRollerBlind();
  if (group === 'fan') return buildWhiteFan();
  return cachedModel(staticParts[group]);
}

/** Pure curtain pose, reusable by the static model builder and live animation. */
export function setCurtainGeometry(root, value) {
  if (!root) return;
  const open = Math.max(0, Math.min(1, Number(value) || 0));
  const fabric = root.getObjectByName('rollerFabric');
  if (fabric) {
    setRollerDrop(fabric, root.getObjectByName('rollerHem'), open);
    root.userData.openness = open;
    return;
  }
  const left = root.getObjectByName('curtainLeft'), right = root.getObjectByName('curtainRight');
  if (!left || !right) return;
  left.position.z = -open * .702; right.position.z = open * .702;
  const bunch = 1 - open * .78;
  left.scale.set(1, 1, bunch); right.scale.set(1, 1, bunch);
  root.userData.openness = open;
}
