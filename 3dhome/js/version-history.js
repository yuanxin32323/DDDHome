import { $, showConfirm, toast } from './utils.js';
import { listVersions, fetchVersion, resolveSavedLayout } from './storage.js';
import { state } from './state.js';
import { serializeLayout, isFloorSceneReady } from './floors.js';

function preview(floor) {
  const canvas = document.createElement('canvas');
  canvas.width=220; canvas.height=142;
  canvas.style.cssText='width:110px;height:71px;background:#121922;border-radius:6px';
  const pen=canvas.getContext('2d');
  const points=floor.walls.flatMap(w=>[[w.x1,w.z1],[w.x2,w.z2]]);
  if (!points.length) return canvas;
  const xs=points.map(p=>p[0]), zs=points.map(p=>p[1]);
  const left=Math.min(...xs), top=Math.min(...zs);
  const scale=Math.min(196/(Math.max(...xs)-left||1),118/(Math.max(...zs)-top||1));
  const xy=(x,z)=>[12+(x-left)*scale,12+(z-top)*scale];
  pen.lineWidth=3; pen.strokeStyle='#c5d7e1'; pen.fillStyle='#7ce5c6';
  for (const w of floor.walls) {
    pen.beginPath(); pen.moveTo(...xy(w.x1,w.z1)); pen.lineTo(...xy(w.x2,w.z2)); pen.stroke();
  }
  for (const d of floor.devices) { pen.beginPath();pen.arc(...xy(d.x,d.z),3,0,7);pen.fill(); }
  return canvas;
}

export function initVersions(restore) {
  const box = document.createElement('dialog');
  box.className='home-dialog';
  box.id='layout-versions';
  box.setAttribute('aria-label','版本历史');
  box.innerHTML='<header><h2>版本历史</h2><button aria-label="关闭">×</button></header><select aria-label="选择版本"></select><p role="status"></p><div class="home-scroll"></div><footer><button>恢复全部楼层</button></footer>';
  document.body.append(box);
  const select=box.querySelector('select'), note=box.querySelector('p'), body=box.querySelector('.home-scroll');
  const all=box.querySelector('footer button');
  let snapshot, serial=0;
  box.addEventListener('close', () => { if (!box.open) { serial++; snapshot = null; } });
  box.querySelector('header button').onclick=()=>box.close();
  async function apply(floor) {
    if (!snapshot || !isFloorSceneReady() || !state.editMode) return;
    const name=floor ? '楼层「'+floor.name+'」' : '全部楼层';
    const layout=floor ? serializeLayout() : snapshot;
    if (floor) {
      const index=layout.floors.findIndex(f=>f.id===floor.id);
      if (index<0) layout.floors.push(floor);
      else layout.floors[index]={...floor,displayOrder:layout.floors[index].displayOrder};
      layout.activeFloorId=floor.id;
      layout.idSeq=Math.max(layout.idSeq,snapshot.idSeq || 0);
    }
    box.close();
    const ok=await showConfirm('将恢复'+name+'，当前布局会先备份。恢复后可从“恢复导入前备份”回退。',{title:'恢复版本',confirmText:'恢复',danger:true});
    if (!ok) return;
    try { await restore(layout); } catch (e) { toast('恢复失败：'+e.message,'warn'); }
  }
  all.onclick=()=>apply();
  async function load() {
    const id=++serial;
    body.replaceChildren(); snapshot=null; all.disabled=true;
    note.textContent='正在读取版本…';
    try {
      const data=await fetchVersion(select.value);
      if (id!==serial || !box.open) return;
      const resolved=resolveSavedLayout(data);
      if (!resolved) throw new Error();
      snapshot=data;
      const current=serializeLayout();
      const summary=f=>f ? f.walls.length+' 墙 · '+f.furniture.length+' 家具 · '+f.devices.length+' 设备' : '当前不存在';
      note.textContent='保留最近 20 个版本 · 以下为历史内容与当前对比';
      for (const f of resolved.floors || []) {
        const row=document.createElement('div');
        row.className='hub-row';
        const detail=document.createElement('p'), label=document.createElement('strong'), sub=document.createElement('small');
        label.textContent=f.name;
        sub.textContent='当前：'+summary(current.floors.find(other=>other.id===f.id));
        detail.append(label,document.createElement('br'),summary(f),sub);
        const btn=document.createElement('button');
        btn.textContent='恢复此层';btn.onclick=()=>apply(f);
        row.append(preview(f),detail,btn);body.append(row);
      }
      if (!resolved.floors) note.textContent='旧格式布局，仅支持整体恢复';
      all.disabled=false;
    } catch { if(id===serial) note.textContent='读取失败，版本可能已过期，请重新打开。'; }
  }
  select.onchange=load;
  $('btn-versions').onclick=async()=>{
    const id=++serial;
    select.replaceChildren(); body.replaceChildren(); all.disabled=true; snapshot=null;
    note.textContent='正在载入…'; box.showModal();
    try {
      const list=await listVersions();
      if (id!==serial || !box.open) return;
      for (const v of list) select.add(new Option('版本 '+v.revision+' · '+new Date(v.savedAt).toLocaleString(),v.revision));
      if (list.length) await load();
      else note.textContent='还没有历史版本。下一次保存后，原布局将出现在这里。';
    } catch { note.textContent='无法读取版本列表，请确认已启动新版服务。'; }
  };
}
