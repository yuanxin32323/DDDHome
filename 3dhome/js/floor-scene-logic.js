import { SCENE_DEFS } from './home-logic.js';
import { hasBoundary } from './areas.js';

// The floor group comes first. Other groups follow the first scene in each
// area, preserving the user's order within each group, even for duplicate names.
export function sceneAreaGroups(tags = [], zones = [], { includeEmpty = false } = {}) {
  const areas = new Map(zones.filter(hasBoundary).map(zone => [zone.id, zone.name]));
  const groups = new Map([['', { zoneId: '', name: '本层场景', sceneTags: [] }]]);
  for (const tag of tags) {
    const zoneId = areas.has(tag.zoneId) ? tag.zoneId : '';
    if (!groups.has(zoneId)) groups.set(zoneId, { zoneId, name: areas.get(zoneId), sceneTags: [] });
    groups.get(zoneId).sceneTags.push(tag);
  }
  if (includeEmpty) {
    for (const [zoneId, name] of areas) {
      if (!groups.has(zoneId)) groups.set(zoneId, { zoneId, name, sceneTags: [] });
    }
  }
  return [...groups.values()].filter(group => includeEmpty || group.sceneTags.length);
}

// Local examples have no HA entity and cannot dispatch a service.
export const isDemoScene = tag => !tag?.entityId && typeof tag?.demoScene === 'string' && Object.hasOwn(SCENE_DEFS, tag.demoScene);

export function hasCustomSceneName(tag) {
  return tag.nameCustomized ?? (!!tag.name?.trim() && !['新场景', '场景'].includes(tag.name.trim()));
}

export function sceneTagName(ha, tag) {
  if (hasCustomSceneName(tag)) return tag.name;
  return ha?.getState(tag.entityId)?.attributes?.friendly_name?.trim()
    || (tag.name && !['新场景', '场景'].includes(tag.name) ? tag.name : '')
    || tag.entityId || '新场景';
}

export function sceneTagUnavailable(ha, tag) {
  if (isDemoScene(tag)) return '';
  if (!/^(scene|script)\.[\w]+$/.test(tag?.entityId || '')) return '请选择 HA 场景或脚本';
  if (ha?.status !== 'connected' || !ha.ready) return 'HA 离线或正在同步';
  const entity = ha.getState(tag.entityId);
  if (!entity) return '绑定实体已不存在';
  // A scene that has never run legitimately reports unknown; scripts do not.
  if (entity.state === 'unavailable' || (entity.state === 'unknown' && tag.entityId.startsWith('script.'))) return '实体不可用';
  return '';
}

export function createSceneTagRunner(ha, notify = () => {}, runDemo = null) {
  const requests = new Map();
  return {
    requests,
    status(floorId, tag) {
      const request = requests.get(`${floorId}:${tag.id}`);
      return request?.entityId === tag.entityId && request?.demoScene === tag.demoScene ? request : undefined;
    },
    async run(floorId, tag) {
      const key = `${floorId}:${tag.id}`;
      const previous = requests.get(key);
      if (previous?.entityId === tag.entityId && previous.pending) return false;
      const reason = sceneTagUnavailable(ha, tag);
      if (reason) { requests.set(key, { entityId: tag.entityId, pending: false, error: true, text: reason }); notify(key); return false; }
      const request = { entityId: tag.entityId, demoScene: tag.demoScene, pending: true, text: '执行中…', started: Date.now() };
      requests.set(key, request);
      notify(key);
      try {
        if (isDemoScene(tag)) {
          const applied = runDemo?.(floorId, tag.demoScene) === true;
          Object.assign(request, { pending: false, error: !applied, text: applied ? '已模拟' : '请进入示例楼层' });
          return applied;
        }
        await ha.callService(tag.entityId.split('.')[0], 'turn_on', {}, { entity_id: tag.entityId });
        Object.assign(request, { pending: false, text: tag.entityId.startsWith('script.') ? '已启动脚本' : '已执行' });
        return true;
      } catch (error) {
        Object.assign(request, { pending: false, error: true, text: error?.message || '执行失败' });
        return false;
      } finally { notify(key); }
    },
  };
}

export function reorderSceneTags(tags, sourceId, targetId, after) {
  const copy = tags.map(tag => ({ ...tag }));
  const from = copy.findIndex(tag => tag.id === sourceId);
  const to = copy.findIndex(tag => tag.id === targetId);
  if (from < 0 || to < 0 || from === to) return copy;
  const [source] = copy.splice(from, 1);
  const destination = typeof after === 'boolean' ? copy.findIndex(tag => tag.id === targetId) + Number(after) : to;
  copy.splice(destination, 0, source);
  return copy;
}

// Replace only this group's slots: interleaved tags must not move other rooms.
export function reorderSceneGroup(tags, zones, sourceId, targetId, after) {
  const group = sceneAreaGroups(tags, zones).find(g => g.sceneTags.some(tag => tag.id === sourceId));
  if (!group?.sceneTags.some(tag => tag.id === targetId)) return tags;
  const sorted = reorderSceneTags(group.sceneTags, sourceId, targetId, after);
  const members = new Set(group.sceneTags);
  let index = 0;
  return tags.map(tag => members.has(tag) ? sorted[index++] : tag);
}
