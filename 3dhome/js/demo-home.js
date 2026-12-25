/** 南风里 — an entirely fictional apartment. Coordinates are metres, north is −Z. */
import { demoDeviceOrganization } from './device-organization.js';
import { templateHeight } from './device-presentation.js';
import { assignDeviceArea } from './areas.js';

export const DEMO_NAME = '南风里';
const HEIGHT = 2.7;

// The recessed south facade opens onto a projecting, low-walled balcony.
// These rectangles tile the interior, including the hall (119.85 m²).
const rooms = [
  ['kitchen', '厨房', -6.6, -4.8, -3.4, -1.4],
  ['entry', '玄关', -3.4, -4.8, -1.55, -1.4],
  ['bath', '卫生间', -1.55, -4.8, .8, -1.4],
  ['study', '书房', .8, -4.8, 3.4, -1.4],
  ['guest', '次卧', 3.4, -4.8, 6.6, -1.4],
  ['dining', '餐厅', -6.6, -1.4, -2.6, 3.7],
  ['hall', '走廊', -2.6, -1.4, 6.6, -.2],
  ['living', '客厅', -2.6, -.2, 2.4, 3.7],
  ['master', '主卧', 2.4, -.2, 6.6, 3.7],
  ['terrace', '阳台', -2.6, 3.7, 2.4, 5.2],
];

function architecture(id) {
  const zones = rooms.map(([key, name, x1, z1, x2, z2]) => ({
    id: id('area-' + key), name, x: (x1+x2)/2, z: (z1+z2)/2, entityId: null,
    points: [{ x:x1, z:z1 }, { x:x2, z:z1 }, { x:x2, z:z2 }, { x:x1, z:z2 }],
  }));
  const walls = [], doors = [], windows = [];
  function wall(key, name, x1, z1, x2, z2, height = HEIGHT) {
    walls.push({ id: id('wall-' + key), name, x1, z1, x2, z2, height, thickness: .12 });
  }
  wall('north', '北外墙', -6.6, -4.8, 6.6, -4.8);
  wall('east', '东外墙', 6.6, -4.8, 6.6, 3.7);
  wall('master-s', '主卧南墙', 6.6, 3.7, 2.4, 3.7);
  wall('rail-e', '阳台东栏', 2.4, 3.7, 2.4, 5.2, 1.1);
  wall('rail-s', '阳台南栏', 2.4, 5.2, -2.6, 5.2, 1.1);
  wall('rail-w', '阳台西栏', -2.6, 5.2, -2.6, 3.7, 1.1);
  wall('dining-s', '餐厅南墙', -2.6, 3.7, -6.6, 3.7);
  wall('west', '西外墙', -6.6, 3.7, -6.6, -4.8);
  wall('kitchen-e', '厨房东墙', -3.4, -4.8, -3.4, -1.4);
  wall('kitchen-s', '厨房南墙', -6.6, -1.4, -3.4, -1.4);
  wall('bath-w', '玄关东墙', -1.55, -4.8, -1.55, -1.4);
  wall('study-w', '书房西墙', .8, -4.8, .8, -1.4);
  wall('study-e', '书房东墙', 3.4, -4.8, 3.4, -1.4);
  wall('hall', '走廊北墙', -1.55, -1.4, 6.6, -1.4);
  wall('master-n', '主卧北墙', 2.4, -.2, 6.6, -.2);
  wall('master-w', '电视背景墙', 2.4, -.2, 2.4, 3.7);
  wall('living-s', '客厅南墙', -2.6, 3.7, 2.4, 3.7);

  function opening(key, name, parent, along, width, height, sillHeight) {
    const wall = walls.find(w => w.id === id('wall-' + parent));
    const horizontal = wall.z1 === wall.z2;
    const item = { id: id('opening-' + key), name, wallId: wall.id, width, height,
      x: horizontal ? along : wall.x1, z: horizontal ? wall.z1 : along,
      rotY: -Math.atan2(wall.z2 - wall.z1, wall.x2 - wall.x1) };
    if (sillHeight == null) doors.push({ ...item, openAngle: 0 });
    else windows.push({ ...item, sillHeight });
  }
  opening('front', '入户门', 'north', -2.65, 1.04, 2.2);
  opening('kitchen', '厨房移门', 'kitchen-s', -4.74, 1.42, 2.25);
  opening('bath', '卫生间门', 'hall', -.82, .84, 2.12);
  opening('study', '书房门', 'hall', 1.52, .9, 2.12);
  opening('guest', '次卧门', 'hall', 4.16, .9, 2.12);
  opening('master', '主卧门', 'master-n', 3.18, .94, 2.18);
  opening('terrace', '阳台移门', 'living-s', -.1, 3.2, 2.36);
  opening('kitchen-n', '厨房窗', 'north', -5.26, 1.86, 1.27, 1.04);
  opening('bath-n', '卫生间高窗', 'north', -.45, 1.08, .75, 1.58);
  opening('study-n', '书房窗', 'north', 2.1, 1.74, 1.44, .92);
  opening('guest-n', '次卧窗', 'north', 4.92, 1.94, 1.6, .76);
  opening('hall-e', '走廊端窗', 'east', -.8, .8, 1.8, .54);
  opening('master-view', '主卧景观窗', 'master-s', 4.55, 2.65, 1.88, .5);
  opening('dining-view', '餐厅落地窗', 'dining-s', -4.55, 2.74, 2.16, .22);
  opening('dining-w', '餐厅侧窗', 'west', .46, 1.82, 1.4, .94);
  return { zones, walls, doors, windows };
}

function furnish(id) {
  const furniture = [];
  const east = Math.PI / 2, west = -east, north = Math.PI;
  function place(key, type, name, x, z, rotY = 0, size = [1, 1, 1], props = {}) {
    const [w, h, d] = size;
    furniture.push({ id: id('home-' + key), type: type + 'White', name, x, y: 0, z, rotY,
      scale: { x: w, y: h, z: d }, entityId: null, ...props });
  }
  // Keep the line from the front door past the kitchen to the dining room clear.
  place('shoe', 'sideboard', '玄关鞋柜', -1.82, -3.16);
  place('entry-seat', 'bench', '换鞋凳', -3.07, -2.39, east, [.86, 1, 1]);
  place('counter', 'counter', '水槽与灶台', -5.28, -4.36, 0, [1.41, 1, 1]);
  place('cold', 'fridge', '双门冰箱', -3.91, -2.17, west);
  place('shelf', 'rack', '厨房置物架', -6.22, -2.45);
  place('shade', 'rollerBlind', '厨房卷帘', -5.26, -4.64, east, [1, .84, 1.19], { y: .62, openness: .82 });
  place('dining', 'diningSet', '四人餐桌', -4.78, .57, 0, [1.15, 1, 1.05]);
  place('buffet', 'sideboard', '餐边柜', -6.32, .46, 0, [1.15, 1, 1.12]);
  place('reading', 'loungeChair', '窗边单椅', -5.68, 2.65, 2.33);
  place('tea', 'coffeeTable', '窗边小几', -4.67, 2.8, 0, [.63, 1, .72]);
  place('reading-rug', 'rug', '休闲区地毯', -5.22, 2.64, 0, [1.28, 1, 1.17]);
  place('drape', 'curtain', '餐厅纱帘', -4.55, 3.51, east, [1, 1.13, 1.56], { openness: .64 });

  // The sofa faces the media wall. Its back leaves a passage to the balcony.
  place('sofa', 'sofa', '客厅长沙发', -1.36, 1.62, east, [1.17, 1, 1.04]);
  place('coffee', 'coffeeTable', '组合茶几', -.13, 1.62, east);
  place('living-rug', 'rug', '客厅地毯', -.07, 1.62, east, [1.56, 1, 1.83]);
  place('tv', 'tv', '客厅电视', 2.05, 1.57, west, [1.1, 1, 1], { feedbackDeviceId: id('tv-plug') });
  place('fan', 'fan', '循环扇', 1.94, 3.04, -2.15, undefined, { running: false, fanSpeed: .55 });
  place('sheer', 'curtain', '客厅窗帘', -.1, 3.52, east, [1, 1.13, 1.9], { openness: .88 });
  place('terrace-seat', 'bench', '阳台长凳', -1.96, 4.45, east, [.88, 1, 1]);
  place('plants', 'rack', '阳台花架', 2, 4.45, north, [.9, .84, 1]);

  place('bed', 'bed', '主卧双人床', 5.35, 1.83, west);
  place('night-l', 'nightstand', '主卧左床头柜', 6.12, .56, west);
  place('night-r', 'nightstand', '主卧右床头柜', 6.12, 3.08, west);
  place('closet', 'wardrobe', '主卧衣柜', 4.83, .22, west, [1, 1.12, 1.25]);
  place('foot', 'bench', '床尾凳', 3.89, 1.83, west);
  place('master-rug', 'rug', '主卧地毯', 4.98, 1.83, 0, [1.63, 1, 1.83]);
  place('master-curtain', 'curtain', '主卧窗帘', 4.55, 3.51, east, [1, 1.13, 1.51], { openness: .38 });

  place('guest', 'bed', '次卧单人床', 5.43, -3.64, west, [.73, 1, .94]);
  place('guest-night', 'nightstand', '次卧床头柜', 6.17, -2.61, west);
  place('guest-closet', 'wardrobe', '次卧衣柜', 5.65, -1.83, east, [1, 1.1, .96]);
  place('guest-curtain', 'curtain', '次卧窗帘', 4.92, -4.62, east, [1, 1.12, 1.18], { openness: .73 });
  place('desk', 'desk', '书房工作台', 2.1, -4.15);
  place('chair', 'officeChair', '书房座椅', 2.12, -3.26, north);
  place('books', 'rack', '书架', 3.02, -2.35, north, [1, 1.25, 1.35]);
  place('study-shade', 'rollerBlind', '书房卷帘', 2.1, -4.64, east, [1, 1.12, 1.14], { openness: .66 });
  place('basin', 'sink', '洗漱台', .42, -2.22, west, [1.38, 1, 1]);
  place('toilet', 'toilet', '坐便器', .34, -3.47, west);
  place('linen', 'rack', '浴巾架', -1.21, -4.04, 0, [.8, 1, 1]);
  return furniture;
}

function equipment(id, zones) {
  const devices = [];
  const east = Math.PI / 2, west = -east, north = Math.PI;
  function add(key, type, name, x, z, model, properties) {
    const modelId = model ? model + '-white' : null;
    const item = { id: id(key), type, name, x, z, modelId, y: templateHeight({ modelId }, HEIGHT),
      entityId: null, on: false, brightness: 0, kelvin: 4000, ...properties };
    // Let editing a device position update its room, just like a newly placed device.
    assignDeviceArea(item, zones);
    devices.push(item);
  }
  function light(key, name, x, z, model, brightness, kelvin, rotY = 0, length = 1) {
    add(key, 'light', name, x, z, model, { demoLight: true, on: brightness > 0, brightness, kelvin, rotY,
      ...(length !== 1 && { scale: { x: length, y: 1, z: 1 } }) });
  }
  // An evening at home: warm pools of light instead of every fixture at 100%.
  light('lr-main', '客厅主灯', -.1, 1.63, 'ceiling-light', 0, 3800);
  light('lr-sofa', '沙发筒灯', -1.48, .68, 'downlight', 58, 3000);
  light('lr-tv', '影音灯带', 1.86, 1.6, 'light-strip', 42, 2900, east, 1.35);
  light('bed-main', '主卧主灯', 4.47, 1.85, 'ceiling-light', 0, 3500);
  light('bed-side', '左床头灯', 6.06, .59, 'downlight', 30, 2700);
  light('bed-window', '右床头灯', 6.06, 3.05, 'downlight', 30, 2700);
  light('lr-dining', '餐桌吊灯', -4.78, .57, 'pendant-light', 82, 3200);
  light('reading', '阅读角', -5.29, 2.74, 'downlight', 0, 3200);
  light('kitchen', '厨房主灯', -4.97, -2.88, 'ceiling-light', 66, 4100);
  light('prep', '台面灯带', -5.26, -4.18, 'light-strip', 0, 4000, 0, 1.2);
  light('office', '书房主灯', 2.07, -2.69, 'ceiling-light', 0, 4000);
  light('office-ct', '书桌灯带', 2.1, -4.07, 'light-strip', 68, 3900);
  light('guest-main', '次卧主灯', 4.82, -3.05, 'ceiling-light', 0, 3500);
  light('guest-bed', '床头夜灯', 6.15, -2.6, 'downlight', 0, 2700);
  light('bath', '镜前灯', .34, -2.25, 'light-strip', 0, 4000, east, .7);
  light('entry-light', '玄关筒灯', -2.51, -3.24, 'downlight', 44, 3100);
  light('hall-light', '走廊夜灯', 4.9, -.8, 'light-strip', 24, 2700, 0, 1.85);
  light('terrace-light', '阳台灯', -.11, 4.52, null, 0, 3000);

  add('tv-plug', 'switch', '电视电源', 2.29, 1.52, 'smart-plug', { on: true, rotY: west });
  add('desk-plug', 'switch', '书桌插座', .92, -4.04, 'smart-plug', { on: true, rotY: east });
  add('clean-air', 'fan', '净化器', 2, .19, 'air-purifier', { on: true, brightness: 35, rotY: west });
  add('bath-heat', 'switch', '浴霸', -.95, -3.01, 'bath-heater');
  add('bath-fan', 'fan', '排气扇', .21, -4.14, 'exhaust-fan');
  add('warm-floor', 'climate', '客厅地暖', 2.28, .35, null,
    { on: true, hvacMode: 'heat', temperature: 23, unit: '°C', y: 1.32 });
  add('guest-ac', 'climate', '次卧空调', 3.53, -3.81, null,
    { hvacMode: 'off', temperature: 25, unit: '°C', y: 2.15 });

  function reading(key, name, x, z, deviceClass, value, unit, rotY = 0) {
    add(key, 'sensor', name, x, z, 'temperature-sensor',
      { deviceClass, stateText: String(value), unit, on: true, rotY, demoReading: true });
  }
  reading('temp-lr', '客厅温度', 2.28, 2.55, 'temperature', 23.5, '℃', west);
  reading('hum-lr', '客厅湿度', 2.28, 2.78, 'humidity', 48, '%', west);
  reading('air-lr', 'PM2.5', 2.28, .7, 'pm25', 12, 'µg/m³', west);
  reading('temp-master', '主卧温度', 2.51, 1.04, 'temperature', 21.5, '℃', east);
  reading('hum-master', '主卧湿度', 2.51, 1.28, 'humidity', 53, '%', east);
  reading('temp-study', '书房温度', .91, -3.26, 'temperature', 24.5, '℃', east);
  reading('air-study', '二氧化碳', .91, -2.99, 'carbon_dioxide', 670, 'ppm', east);
  reading('hum-bath', '卫浴湿度', -1.44, -2.22, 'humidity', 69, '%', east);
  function security(key, name, x, z, model, deviceClass, on = false, rotY = 0) {
    add(key, 'binary_sensor', name, x, z, model,
      { deviceClass, on, stateText: on ? 'on' : 'off', rotY, demoReading: true });
  }
  security('door-front', '入户门磁', -2.2, -4.69, 'contact-sensor', 'door');
  security('win-bed', '主卧窗磁', 5.74, 3.59, 'contact-sensor', 'window', false, north);
  security('balcony-door', '阳台门磁', 1.37, 3.59, 'contact-sensor', 'door', false, north);
  security('motion-lr', '客厅人体', 2.27, .03, 'motion-sensor', 'motion', true, west);
  security('motion-hall', '走廊人体', 6.48, -.8, 'motion-sensor', 'motion', false, west);
  security('smoke-kit', '厨房烟感', -5.99, -3.52, 'smoke-sensor', 'smoke');
  return demoDeviceOrganization(devices);
}

/** Reuse the same editable v5 snapshot for first launch, reset and an added floor. */
export function createDemoHome(floorId, prefix = '') {
  const id = key => prefix + key;
  const plan = architecture(id);
  const sceneTags = [
    ['entertainment', '欢聚晚餐'], ['reading', '静心阅读'],
    ['sleep', '晚安夜灯'], ['away', '离家熄灯'],
  ].map(([demoScene, name]) => ({ id: id('scene-' + demoScene), name, entityId: null, demoScene }));
  return {
    id: floorId, name: prefix ? DEMO_NAME : '1F', floorHeight: HEIGHT,
    floorBounds: { minX: -7, maxX: 7, minZ: -5.2, maxZ: 5.6 },
    ...plan, furniture: furnish(id), ...equipment(id, plan.zones), sceneTags,
  };
}
