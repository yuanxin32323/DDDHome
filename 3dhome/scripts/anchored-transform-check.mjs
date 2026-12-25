import assert from 'node:assert/strict';

export async function anchoredTransformFlow(browser, baseUrl) {
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  try {
    await page.goto(baseUrl,{waitUntil:'networkidle'});
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.evaluate(async()=>{
      const floors=await import('/js/floors.js');const editor=await import('/js/editor.js');const scene=await import('/js/scene.js');const {state}=await import('/js/state.js');
      floors.applyLayout({version:5,activeFloorId:'axis',floors:[{id:'axis',name:'Axis',furniture:[{id:'axis-box',type:'box',x:0,y:0.5,z:0,rotY:0.6}],floorBounds:{minX:-3,maxX:3,minZ:-3,maxZ:3}}]});
      editor.setEditMode(true);editor.setEditorLayer('layout');editor.setTool('select');state.snapEnabled=false;state.wallOrtho=false;
      editor.selectEntity(scene.entities.get('axis-box'));editor.setGizmoMode('scale',{toggle:false});
      (await import('/js/utils.js')).hidePanel('edit-panel');
      scene.perspCamera.position.set(4,4,6);scene.orbit.target.set(0,0.5,0);scene.orbit.update();scene.requestRender();
    });
    await page.waitForTimeout(100);
    const snapshot=()=>page.evaluate(async()=>{
      const {entities}=await import('/js/scene.js');const {localModelBounds}=await import('/js/anchored-transform.js');const THREE=await import('three');const o=entities.get('axis-box');const b=localModelBounds(o);
      return {position:o.position.toArray(),scale:o.scale.toArray(),fixed:o.localToWorld(new THREE.Vector3(b.min.x,0,0)).toArray(),history:(await import('/js/undo.js')).historyState().undo};
    });
    const locate=(axis,id='axis-box')=>page.evaluate(async ({axis,id})=>{
      const THREE=await import('three');const {camera,canvas,transform,entities}=await import('/js/scene.js');
      const object=entities.get(id);
      transform.getHelper().updateMatrixWorld(true);const r=canvas.getBoundingClientRect();const center=object.position.clone().project(camera);
      const cx=r.x+(center.x+1)*r.width/2,cy=r.y+(1-center.y)*r.height/2;const ray=new THREE.Raycaster();
      for(let y=cy-120;y<cy+120;y+=3)for(let x=cx-120;x<cx+120;x+=3){
        if(document.elementFromPoint(x,y)!==canvas)continue;
        ray.setFromCamera(new THREE.Vector2((x-r.x)/r.width*2-1,1-(y-r.y)/r.height*2),camera);
        const hit=ray.intersectObject(transform._gizmo.picker.scale,true).find(h=>h.object.visible);
        if(hit?.object.name===axis){
          if(axis!=='XYZ' && hit.point.clone().sub(object.position).applyQuaternion(object.quaternion.clone().invert())[axis.toLowerCase()]<0)continue;
          const direction=axis==='Y'?new THREE.Vector3(0,1,0):new THREE.Vector3(1,0,0);
          const step=direction.applyQuaternion(object.quaternion).add(hit.point).project(camera);
          return {x,y,dx:r.x+(step.x+1)*r.width/2-x,dy:r.y+(1-step.y)*r.height/2-y};
        }
      }throw new Error('No reachable '+axis+' handle');
    },{axis,id});
    const before=await snapshot();const x=await locate('X');
    await page.mouse.move(x.x,x.y);await page.mouse.down();await page.mouse.move(x.x+x.dx*0.6,x.y+x.dy*0.6,{steps:10});await page.mouse.up();
    const scaled=await snapshot();assert.ok(scaled.scale[0]>before.scale[0]);assert.ok(scaled.fixed.every((v,i)=>Math.abs(v-before.fixed[i])<1e-5));assert.equal(scaled.history,before.history+1);
    await page.evaluate(async()=>(await import('/js/utils.js')).hidePanel('edit-panel'));
    const center=await locate('XYZ');await page.mouse.move(center.x,center.y);await page.mouse.down();await page.mouse.move(center.x+60,center.y+30,{steps:10});await page.mouse.up();
    const moved=await snapshot();assert.deepEqual(moved.scale,scaled.scale);assert.equal(moved.position[1],scaled.position[1]);assert.ok(moved.position.some((v,i)=>Math.abs(v-scaled.position[i])>0.1));assert.equal(moved.history,scaled.history+1);
    await page.evaluate(async()=>(await import('/js/undo.js')).performUndo());assert.deepEqual((await snapshot()).position,scaled.position);
    await page.evaluate(async()=>(await import('/js/undo.js')).performRedo());assert.deepEqual((await snapshot()).position,moved.position);
    await page.locator('#btn-save').click();await page.reload({waitUntil:'networkidle'});
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    assert.deepEqual((await snapshot()).position,moved.position);assert.deepEqual((await snapshot()).scale,moved.scale);
    await page.evaluate(async()=>{
      const floors=await import('/js/floors.js');const editor=await import('/js/editor.js');const scene=await import('/js/scene.js');const {state}=await import('/js/state.js');
      floors.applyLayout({version:5,activeFloorId:'ac-floor',floors:[{id:'ac-floor',name:'Wall AC',furniture:[{id:'wall-ac',type:'wallAc',x:0,y:0,z:0,rotY:0.6}],floorBounds:{minX:-3,maxX:3,minZ:-3,maxZ:3}}]});
      editor.setEditMode(true);editor.setEditorLayer('layout');editor.setTool('select');state.snapEnabled=false;state.wallOrtho=false;
      editor.selectEntity(scene.entities.get('wall-ac'));editor.setGizmoMode('scale',{toggle:false});
      (await import('/js/utils.js')).hidePanel('edit-panel');
      scene.perspCamera.position.set(4,4,6);scene.orbit.target.set(0,0.5,0);scene.orbit.update();scene.requestRender();
    });
    await page.waitForTimeout(100);
    const acSnapshot=()=>page.evaluate(async()=>{
      const THREE=await import('three');const {entities}=await import('/js/scene.js');const object=entities.get('wall-ac');
      return {y:object.position.y,scale:object.scale.toArray(),bottom:new THREE.Box3().setFromObject(object).min.y,
        history:(await import('/js/undo.js')).historyState().undo};
    });
    const acBefore=await acSnapshot();const y=await locate('Y','wall-ac');
    await page.mouse.move(y.x,y.y);await page.mouse.down();await page.mouse.move(y.x+y.dx*0.3,y.y+y.dy*0.3,{steps:10});await page.mouse.up();
    const acScaled=await acSnapshot();
    assert.ok(acScaled.scale[1]>acBefore.scale[1],'wall AC upper Y handle grows its height');
    assert.ok(acScaled.y<0,'offset geometry requires a negative root when its bottom is anchored');
    assert.ok(Math.abs(acScaled.bottom-acBefore.bottom)<1e-5,'wall AC bottom stays fixed');
    assert.equal(acScaled.history,acBefore.history+1);
    await page.evaluate(async()=> (await import('/js/floors.js')).saveLayout());
    await page.reload({waitUntil:'networkidle'});
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const acRestored=await acSnapshot();
    assert.equal(acRestored.y,acScaled.y);assert.deepEqual(acRestored.scale,acScaled.scale);
    assert.ok(Math.abs(acRestored.bottom-acBefore.bottom)<1e-5,'signed root survives reload without raising the AC');
    assert.deepEqual(errors,[]);console.log('Actual scale-axis and center-cube dragging: fixed opposite side, XZ movement, history and elevated save/reload passed');
  }finally{await context.close();}
}
