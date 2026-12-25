import { furnitureBaseType } from './defaults.js';

export const APPLIANCE_TYPES = new Set(['fridge', 'tv', 'fan', 'wallAc', 'treadmill', 'washer', 'dryer', 'washerDryer']);
export const modelWorkspace = type => APPLIANCE_TYPES.has(furnitureBaseType(type)) ? 'appliances' : 'furnish';
