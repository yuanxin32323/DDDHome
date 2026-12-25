/**
 * Room templates: preset wall + furniture + device layouts for quick room creation.
 */

import { createPlan4F } from './plan-4f.js';
import { createDemoHome, DEMO_NAME } from './demo-home.js';

export const ROOM_TEMPLATES = [
  {
    id: "empty",
    name: "空白",
    desc: "仅外轮廓墙",
    walls: (w, d) => {
      const hw = w / 2, hd = d / 2;
      return [[-hw, -hd, hw, -hd], [hw, -hd, hw, hd], [hw, hd, -hw, hd], [-hw, hd, -hw, -hd]];
    },
    furniture: () => [],
    devices: () => [],
  },
  {
    id: "living",
    name: "客厅",
    desc: "沙发+茶几+电视柜",
    walls: (w, d) => {
      const hw = w / 2, hd = d / 2;
      return [[-hw, -hd, hw, -hd], [hw, -hd, hw, hd], [hw, hd, -hw, hd], [-hw, hd, -hw, -hd]];
    },
    furniture: () => [
      { type: "sofa", x: 0, z: 1.2, rotY: 0 },
      { type: "coffeeTable", x: 0, z: 0.4, rotY: 0 },
      { type: "tv", x: 0, z: -1.5, rotY: 0 },
      { type: "rug", x: 0, z: 0.6, rotY: 0 },
    ],
    devices: () => [
      { type: "light", name: "主灯", x: 0, z: 0, y: 1.2 },
    ],
  },
  {
    id: "bedroom",
    name: "卧室",
    desc: "床+床头柜+衣柜",
    walls: (w, d) => {
      const hw = w / 2, hd = d / 2;
      return [[-hw, -hd, hw, -hd], [hw, -hd, hw, hd], [hw, hd, -hw, hd], [-hw, hd, -hw, -hd]];
    },
    furniture: () => [
      { type: "bed", x: 0, z: -0.3, rotY: 0 },
      { type: "nightstand", x: -1.1, z: -0.8, rotY: 0 },
      { type: "nightstand", x: 1.1, z: -0.8, rotY: 0 },
      { type: "wardrobe", x: -1.8, z: 0.5, rotY: Math.PI / 2 },
    ],
    devices: () => [
      { type: "light", name: "卧室灯", x: 0, z: 0, y: 1.2 },
    ],
  },
  {
    id: "kitchen",
    name: "厨房",
    desc: "橱柜+冰箱",
    walls: (w, d) => {
      const hw = w / 2, hd = d / 2;
      return [[-hw, -hd, hw, -hd], [hw, -hd, hw, hd], [hw, hd, -hw, hd], [-hw, hd, -hw, -hd]];
    },
    furniture: () => [
      { type: "counter", x: 0, z: -1.0, rotY: 0 },
      { type: "fridge", x: 1.5, z: -0.8, rotY: 0 },
    ],
    devices: () => [
      { type: "light", name: "厨房灯", x: 0, z: 0, y: 1.2 },
    ],
  },
  {
    id: "bathroom",
    name: "卫生间",
    desc: "马桶+洗手台",
    walls: (w, d) => {
      const hw = w / 2, hd = d / 2;
      return [[-hw, -hd, hw, -hd], [hw, -hd, hw, hd], [hw, hd, -hw, hd], [-hw, hd, -hw, -hd]];
    },
    furniture: () => [
      { type: "toilet", x: -0.5, z: -0.5, rotY: 0 },
      { type: "sink", x: 0.5, z: -0.8, rotY: 0 },
    ],
    devices: () => [
      { type: "light", name: "卫生间灯", x: 0, z: 0, y: 1.2 },
    ],
  },
  {
    id: "office",
    name: "开放式办公",
    desc: "书桌+办公椅+置物架",
    walls: (w, d) => {
      const hw = w / 2, hd = d / 2;
      return [[-hw, -hd, hw, -hd], [hw, -hd, hw, hd], [hw, hd, -hw, hd], [-hw, hd, -hw, -hd]];
    },
    furniture: () => [
      { type: "desk", x: -0.8, z: -0.5, rotY: 0 },
      { type: "officeChair", x: -0.8, z: 0.1, rotY: Math.PI },
      { type: "desk", x: 0.8, z: -0.5, rotY: 0 },
      { type: "officeChair", x: 0.8, z: 0.1, rotY: Math.PI },
      { type: "rack", x: 2.0, z: -0.5, rotY: 0 },
    ],
    devices: () => [
      { type: "light", name: "办公灯", x: 0, z: 0, y: 1.2 },
    ],
  },
];

export function getTemplate(id) {
  if (id === 'demo-home') return { id, name: DEMO_NAME, floorData: nextId => {
    const key = nextId('demo');
    return createDemoHome(key, key + '-');
  } };
  if (id === 'plan-4f') return { id, name: '示例公寓（虚构）', floorData: nextId => createPlan4F(nextId('sample')) };
  return ROOM_TEMPLATES.find((t) => t.id === id) || ROOM_TEMPLATES[0];
}
