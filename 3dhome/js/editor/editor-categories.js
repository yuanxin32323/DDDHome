import { furnitureBaseType } from '../domain/furniture/defaults.js';

export const APPLIANCE_TYPES = new Set([
  'fridge', 'tv', 'fan', 'wallAc', 'treadmill', 'steamOven', 'dishwasher', 'washer', 'dryer', 'washerDryer', 'computer',
]);
export const modelWorkspace = type => APPLIANCE_TYPES.has(furnitureBaseType(type)) ? 'appliances' : 'furnish';
