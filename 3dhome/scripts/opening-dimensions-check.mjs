import assert from 'node:assert/strict';

export async function openingDimensionsFlow(browser, baseUrl) {
  for (const viewport of [{width:1280,height:720},{width:768,height:1024},{width:1024,height:768}]) {
    const context = await browser.newContext({viewport});
    const page = await context.newPage(); const errors=[];
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.goto(baseUrl,{waitUntil:'networkidle'});
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async()=>{
        (await import('/js/floors.js')).applyLayout({version:5,activeFloorId:'openings',floors:[{id:'openings',name:'门窗测试',
          walls:[{id:'dw',x1:-3,z1:-2,x2:3,z2:-2,height:3.2},{id:'ww',x1:-3,z1:2,x2:3,z2:2,height:3.2}],
          doors:[{id:'door',x:0,z:-2,width:.85,height:2.4,wallId:'dw'}],
          windows:[{id:'window',x:0,z:2,width:1.2,height:1,sillHeight:.9,wallId:'ww'}]}]});
        (await import('/js/editor.js')).setEditMode(true);
      });
      await page.locator('[data-workspace="layout"]').click();
      await page.locator('#editor-layout-tools [data-tool="wall"]').waitFor({ state: 'visible' });
      const alignment=await page.evaluate(()=>['[data-tool="wall"]','[data-tool="door"]','[data-tool="window"]'].map(s=>{
        const el=document.querySelector(s),icon=el.querySelector('svg').getBoundingClientRect(),label=el.querySelector('span').getBoundingClientRect();
        // Alignment is local to each button in the two-column tool grid.
        const left=el.getBoundingClientRect().left;
        return {iconX:icon.x-left,iconW:icon.width,labelX:label.x-left,center:label.x-left+label.width/2,row:getComputedStyle(el).flexDirection==='row'};
      }));
      assert.ok(alignment.every(a=>a.iconW>=18 && Math.abs(a.iconW-alignment[0].iconW)<1 && Math.abs(a.iconX-alignment[0].iconX)<1), 'visible drawing controls align their icons');
      assert.ok(alignment.every(a=>Math.abs((a.row?a.labelX:a.center)-(a.row?alignment[0].labelX:alignment[0].center))<1));
      await page.locator('[data-workspace="layout"]').click();
      await page.locator('#editor-library').waitFor({ state: 'hidden' });
      const select=id=>page.evaluate(async id=>{
        const {entities}=await import('/js/scene.js'); const editor=await import('/js/editor.js');
        editor.setEditorLayer('layout'); editor.selectEntity(entities.get(id));
        // Let the workbench replace the previous inspector before filling an input.
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      },id);
      const input=async(id,value)=>{await page.locator('#'+id).fill(String(value));await page.locator('#'+id).press('Tab');};
      const read=id=>page.evaluate(async id=>{
        const { entities, matOpeningFrame } = await import('/js/scene.js');
        const root = entities.get(id);
        // Each test wall hosts one opening. Check the actual 3D lining, not
        // only the editor's pick box, after resizing and rebuilding the wall.
        const wall = entities.get(root.userData.wallId);
        const frame = wall.children.find(m => m.material === matOpeningFrame);
        frame.geometry.computeBoundingBox();
        const { min, max } = frame.geometry.boundingBox;
        const sill = root.userData.sillHeight ?? 0;
        if (Math.abs(max.x - min.x - root.userData.width) > .0001 ||
            Math.abs(min.y - sill) > .0001 || Math.abs(max.y - sill - root.userData.height) > .0001)
          throw new Error('Opening frame out of sync: ' + id);
        return {width:root.userData.width,height:root.userData.height,sill:root.userData.sillHeight,
          meshWidth:root.children[0].geometry.parameters.width,meshHeight:root.children[0].geometry.parameters.height};
      },id);
      for(const [id,prefix,w,h] of [['door','ep-door',1.8,2.6],['window','ep-win',2.4,1.6]]) {
        await select(id); await input(prefix+'-w',w); await input(prefix+'-h',h);
        assert.equal(await page.locator('#edit-panel :is(#ep-x, #ep-z, .property-advanced)').count(),0,'opening properties omit precise coordinates');
        const changed=await read(id);assert.equal(changed.width,w);assert.equal(changed.height,h);
        assert.equal(changed.meshWidth,w);assert.equal(changed.meshHeight,h);
        await page.evaluate(async()=> (await import('/js/undo.js')).performUndo());
        assert.notEqual((await read(id)).height,h);
        await page.evaluate(async()=> (await import('/js/undo.js')).performRedo());
        assert.deepEqual(await read(id),changed);
        await select(id);await input(prefix+'-h',4);
        assert.equal(await page.locator('#'+prefix+'-h').getAttribute('aria-invalid'),'true');
        assert.deepEqual(await read(id),changed,'oversized height does not change geometry');
        await input(prefix+'-h',h);await input(prefix+'-w',7);
        assert.equal(await page.locator('#'+prefix+'-w').getAttribute('aria-invalid'),'true');
        assert.deepEqual(await read(id),changed,'oversized width stays on original wall');
        await input(prefix+'-w',w);
      }
      await input('ep-win-sill',0);assert.equal((await read('window')).sill,0);
      const wallState=()=>page.evaluate(async()=>{
        const wall=(await import('/js/scene.js')).entities.get('dw');
        const THREE=await import('three');
        return {height:wall.userData.height,top:new THREE.Box3().setFromObject(wall).max.y,
          history:(await import('/js/undo.js')).historyState().undo};
      });
      await select('dw');const wallBefore=await wallState();
      await input('ep-height',1);
      assert.equal(await page.locator('#ep-height').getAttribute('aria-invalid'),'true');
      assert.deepEqual(await wallState(),wallBefore,'height below its door is rejected without geometry or history changes');
      await input('ep-height',2.7);const wallChanged=await wallState();
      assert.equal(wallChanged.height,2.7);assert.equal(wallChanged.history,wallBefore.history+1);
      assert.equal(await page.locator('#ep-height').getAttribute('aria-invalid'),'false');
      await page.evaluate(async()=> (await import('/js/undo.js')).performUndo());
      assert.deepEqual(await wallState(),wallBefore,'valid wall height undo restores geometry');
      await page.evaluate(async()=> (await import('/js/undo.js')).performRedo());
      assert.deepEqual(await wallState(),wallChanged,'valid wall height redo restores geometry');
      await page.evaluate(async()=> (await import('/js/floors.js')).saveLayout());
      await page.reload({waitUntil:'networkidle'});
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      assert.equal((await read('door')).height,2.6);assert.equal((await read('window')).height,1.6);
      assert.equal((await read('window')).sill,0);assert.deepEqual(errors,[]);
      assert.equal((await wallState()).height,2.7);
      const split=await page.evaluate(async()=>{
        const model=await import('/js/entities.js'), {entities}=await import('/js/scene.js');
        const original=entities.get('dw');
        const refused=model.splitWallAtPoint(original,0,-2);
        const halves=model.splitWallAtPoint(original,2,-2);
        return {refused:refused===null,linked:entities.get('door').userData.wallId===halves[0].userData.id,
          kept:entities.has('door'),oldWall:entities.has('dw')};
      });
      assert.deepEqual(split,{refused:true,linked:true,kept:true,oldWall:false},'wall splitting retains opening ownership and rejects a junction through the opening');
      assert.equal((await read('door')).height, 2.6);
      console.log(`Opening dimensions and menu alignment ${viewport.width}x${viewport.height}: geometry, limits, undo/redo and save/reload passed`);
    } finally {await context.close();}
  }
}
