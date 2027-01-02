/** Furniture catalog and smart appliance capabilities. */

export const FURNITURE_CATALOG = [
  { type: "sofa", name: "沙发" },
  { type: "coffeeTable", name: "茶几" },
  { type: "loungeChair", name: "躺椅" },
  { type: "tv", name: "电视与电视柜" },
  { type: "diningSet", name: "餐桌椅" },
  { type: "bed", name: "床" },
  { type: "nightstand", name: "床头柜" },
  { type: "wardrobe", name: "衣柜" },
  { type: "sideboard", name: "餐边柜" },
  { type: "toilet", name: "马桶" },
  { type: "sink", name: "洗手台" },
  { type: "desk", name: "书桌" },
  { type: "officeChair", name: "办公椅" },
  { type: "computer", name: "电脑" },
  { type: "fridge", name: "冰箱" },
  { type: "counter", name: "橱柜" },
  { type: "bench", name: "长凳" },
  { type: "rack", name: "置物架" },
  { type: "fan", name: "风扇" },
  { type: "wallAc", name: "壁挂空调" },
  { type: "treadmill", name: "跑步机" },
  { type: "curtain", name: "窗帘" },
  { type: "rollerBlind", name: "卷帘" },
  { type: "rug", name: "地毯" },
  { type: "box", name: "方块" },
];

// The AI vocabulary above is independent of the editor shelves. A style has
// its own geometry key, but can share facing/controls with an existing type.
const names = new Map(FURNITURE_CATALOG.map(item => [item.type, item.name]));
function collection(id, name = names.get(id), styles = [[id, name]]) {
  const models = styles.map(([key, label = names.get(key), group = key]) => ({
    key, group, type: key + 'White', name: '基础白模' + label,
  }));
  return { id, name, models };
}

export const FURNITURE_GROUPS = [
  collection('sofa', '沙发', [
    ['sofa'], ['singleSofa', '单人沙发', 'sofa'], ['doubleSofa', '双人沙发', 'sofa'],
    ['cornerSofa', '转角沙发', 'sofa'], ['beanBag', '懒人沙发', 'sofa'],
  ]),
  collection('coffeeTable'),
  collection('loungeChair', '躺椅', [
    ['loungeChair'], ['campChair', '露营椅', 'loungeChair'], ['massageChair', '按摩沙椅', 'loungeChair'],
  ]),
  collection('tv'),
  collection('diningSet', '餐桌椅', [
    ['diningSet'], ['roundTable', '单圆桌', 'diningSet'], ['roundDiningSet', '圆桌椅', 'diningSet'],
    ['squareTable', '单方桌', 'diningSet'], ['squareDiningSet', '方桌椅', 'diningSet'],
    ['teaTable', '单茶桌', 'diningSet'], ['teaSet', '茶桌椅', 'diningSet'],
  ]),
  collection('bed', '床', [
    ['singleBed', '单人床', 'bed'], ['bed', '双人床'], ['bunkBed', '上下床', 'bed'], ['roundBed', '圆床', 'bed'],
  ]),
  collection('nightstand'),
  collection('cabinet', '柜类', [['wardrobe'], ['sideboard'], ['rack'], ['wallCabinet', '吊柜', 'counter']]),
  collection('bathroom', '卫浴', [
    ['toilet'], ['sink'], ['shower', '淋浴花洒'], ['showerScreen', '一字淋浴房'],
    ['octagonalShower', '八角淋浴房'], ['aquarium', '鱼缸'],
  ]),
  collection('desk'),
  collection('computer', '电脑', [
    ['computer', '台式电脑'], ['laptop', '笔记本电脑', 'computer'],
  ]),
  collection('chair', '椅子', [
    ['bench'], ['officeChair'], ['barStool', '高脚凳'], ['gamingChair', '电竞椅', 'officeChair'],
    ['ergonomicChair', '人体工学椅', 'officeChair'],
  ]),
  collection('fridge'),
  collection('steamOven', '蒸烤箱'),
  collection('dishwasher', '洗碗机'),
  collection('washer', '洗衣机'),
  collection('dryer', '烘干机'),
  collection('washerDryer', '洗烘分体机（叠放）'),
  collection('counter', '厨房家具', [
    ['counter'], ['baseCabinet', '地柜', 'counter'], ['integratedStove', '集成灶', 'counter'],
    ['sinkCabinet', '水槽柜', 'counter'], ['fridgeCabinet', '冰箱柜', 'counter'],
  ]),
  collection('island', '岛台', [['island', '中岛'], ['barCounter', '吧台']]),
  collection('fan'),
  collection('wallAc'),
  collection('treadmill'),
  collection('curtain', '窗帘', [['curtain'], ['rollerBlind']]),
  collection('rug'),
  collection('box'),
];
export const WHITE_FURNITURE = FURNITURE_GROUPS.flatMap(entry => entry.models);

// Resolve old layouts without rewriting their type, transform or HA binding.
const aliases = new Map([
  ['sofaThree', 'sofa'], ['sofaChaise', 'sofa'], ['sofaOak', 'sofa'],
  ['loungeChairHigh', 'loungeChair'], ['loungeChairOak', 'loungeChair'],
  ['coffeeTableRound', 'coffeeTable'], ['coffeeTableOak', 'coffeeTable'],
  ['tvOak', 'tv'], ['wallAcOak', 'wallAc'],
]);
const models = new Map(WHITE_FURNITURE.flatMap(item => [[item.key, item], [item.type, item]]));
export const furnitureModel = type => models.get(aliases.get(type) ?? type);
export const furnitureBaseType = type => furnitureModel(type)?.group ?? type;
export const furnitureName = type => names.get(type) ?? furnitureModel(type)?.name;

// Read-only power indicators do not create HA bindings or controls.
const powerIndicators = new Set(['tv', 'fridge', 'treadmill', 'steamOven', 'dishwasher']);
export const supportsPowerFeedback = type => powerIndicators.has(furnitureBaseType(type));
export function validPowerFeedback({ type, feedbackDeviceId }) {
  // A removed switch can be restored by undo, so an unresolved ID is allowed.
  return feedbackDeviceId == null || (supportsPowerFeedback(type) &&
    typeof feedbackDeviceId === 'string' && feedbackDeviceId.trim().length > 0);
}

export const FURNITURE_DEVICE_DOMAINS = {
  steamOven: ['sensor', 'binary_sensor'],
  dishwasher: ['switch', 'sensor', 'binary_sensor'],
  computer: ['switch'],
  curtain: ['cover'],
  rollerBlind: ['cover'],
  fan: ['fan'],
  wallAc: ['climate'],
};
for (const type of [...models.keys(), ...aliases.keys()]) {
  const group = furnitureBaseType(type);
  if (FURNITURE_DEVICE_DOMAINS[group]) FURNITURE_DEVICE_DOMAINS[type] = FURNITURE_DEVICE_DOMAINS[group];
}

// A multi-entity appliance is an appliance, not a standalone sensor or
// switch. Use its presentation type for the editor filter and preview tab.
export function furnitureDeviceType(type) {
  const group = furnitureBaseType(type);
  return group === 'steamOven' || group === 'dishwasher' ? group : FURNITURE_DEVICE_DOMAINS[type]?.[0];
}
