/** Static AI studio shell. User and model data are always inserted via textContent. */
const icons = {
  upload: 'M12 16V3m-6 6 6-6 6 6M4 14v6h16v-6',
  cube: 'M12 2 2.8 7v10L12 22l9.2-5V7L12 2Zm0 20V12L2.8 7M12 12l9.2-5',
  plan: 'M3 3h18v18H3zM3 12h7v9M14 3v8h7M10 12h2',
  config: 'M4 7h4m4 0h8M4 17h8m4 0h4M8 4v6m8 4v6',
  compare: 'M2 4h20v16H2zM12 4v16',
  close: 'M5 5l14 14M5 19 19 5'
};
const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[key]}"/></svg>`;

export const studioMarkup = `
  <header class="ai-header">
    <h2 id="ai-title">AI 户型建模</h2>
    <nav class="ai-steps" aria-label="建模步骤">
      <button data-ai-step="2">${icon('upload')}<span id="ai-upload-label">上传图纸</span></button>
      <button data-ai-step="3">${icon('cube')}预览与生成</button>
    </nav>
    <button data-ai-step="1" title="AI 连接设置">${icon('config')}设置</button>
    <button id="ai-close" aria-label="关闭 AI 建模">${icon('close')}</button>
  </header>
  <div class="ai-body">
      <section id="ai-settings" class="ai-settings"><h3>连接你的 AI 服务</h3>
        <label class="ai-field">API 根地址<input id="ai-base-url" type="url" autocomplete="off" spellcheck="false" placeholder="https://服务地址/v1"></label>
        <label class="ai-field">API Key<input id="ai-api-key" type="password" autocomplete="new-password" spellcheck="false"></label>
        <label class="ai-check"><input id="ai-no-key" type="checkbox">使用无密钥连接（清除已保存的密钥）</label>
        <div class="ai-field">
          <label for="ai-model">模型 ID</label>
          <input id="ai-model" list="ai-models" aria-describedby="ai-model-recommendation" autocomplete="off" spellcheck="false" placeholder="选择或输入支持图片的模型">
          <datalist id="ai-models"></datalist>
          <span id="ai-model-recommendation">推荐模型：GPT-6.3 &gt; Kimi 3.2 &gt; DeepSeek</span>
        </div>
        <div class="ai-actions"><button type="button" id="ai-save-settings">保存设置</button><button type="button" id="ai-fetch-models">获取模型</button><button type="button" id="ai-test">测试图片识别</button><button id="ai-reload-settings">重新载入</button></div>
        <p class="ai-hint">设置、识别草稿和楼层保存在本地项目中。识别时只有处理后的图纸会发送给你配置的 AI 服务。</p><p class="ai-hint">测试会发送一张小型测试图片，按所选服务规则计费。模型列表不可用时可手动填写 ID。</p><p id="ai-settings-state" role="status"></p>
      </section>
    <aside id="ai-upload" class="ai-controls" hidden>
      <h3>识别内容</h3>
      <div class="ai-targets">
        <label><input type="radio" name="ai-target" value="layered" checked>
          <span><strong>户型和家具</strong><small>先建结构，再匹配家具 · 两轮识别</small></span></label>
        <label><input type="radio" name="ai-target" value="structure">
          <span><strong>仅户型结构</strong><small>墙体、门窗、区域 · 一轮识别</small></span></label>
      </div>
      <p class="ai-hint">仅处理后的图片会发送到所选 AI 服务。每轮可能单独计费。</p>
      <p id="ai-connection-hint" class="ai-error" hidden></p>
      <input id="ai-file" type="file" accept="image/png,image/jpeg,image/webp,application/pdf" hidden>
      <section id="ai-file-details" hidden>
        <div class="ai-between"><h3>图纸范围</h3><button id="ai-replace">换一张</button></div>
        <p id="ai-file-name"></p>
        <label id="ai-pdf-row" class="ai-field" hidden>PDF 页面<select id="ai-pdf-page"></select></label>
        <p id="ai-image-info" class="ai-hint"></p>
        <div class="ai-actions">
          <button id="ai-crop-reset" hidden>还原整页</button>
          <button id="ai-rotate">旋转 90°</button>
          <button id="ai-crop-select">手动裁切</button>
        </div>
        <div id="ai-crop-box" hidden>
        <details><summary>精确裁切（占图片百分比）</summary><div class="ai-pairs"><label class="ai-field">左<input id="ai-crop-left" type="number" min="0" max="100" value="0"></label><label class="ai-field">上<input id="ai-crop-top" type="number" min="0" max="100" value="0"></label><label class="ai-field">右<input id="ai-crop-right" type="number" min="0" max="100" value="100"></label><label class="ai-field">下<input id="ai-crop-bottom" type="number" min="0" max="100" value="100"></label></div></details>
          <div class="ai-actions"><button id="ai-crop-apply">应用裁切</button><button id="ai-crop-cancel">取消</button></div>
        </div>
        <p class="ai-hint">检查外墙和尺寸线是否完整。也可拖入新图纸。</p>
      </section>
      <button id="ai-retry" hidden>重新识别</button>
    </aside>
    <aside id="ai-review" class="ai-controls" hidden>
      <section id="ai-calibration" class="ai-calibration">
        <div class="ai-between"><h3>实际尺寸</h3><button id="ai-recalibrate" hidden>重新标定</button></div>
        <p id="ai-scale-state" role="status"></p>
        <div id="ai-scale-fields">
          <div id="ai-dimension-row" hidden>
            <label class="ai-field">图中标注<select id="ai-dimension"></select></label>
            <button class="ai-primary" id="ai-use-dimension">使用这段尺寸</button>
          </div>
          <button id="ai-pick-calibration">在图上选两点</button>
          <label class="ai-check"><input id="ai-cal-snap" type="checkbox" checked>吸附端点、交点和墙线</label>
          <label class="ai-field">两点实际距离（米）<input id="ai-cal-length" type="number" min=".05" max="500" step="any" placeholder="例如 4.5"></label>
          <button id="ai-confirm-calibration" class="ai-primary">确认尺寸，查看模型</button>
          <details id="ai-calibration-coordinates"><summary>通过键盘指定两点（百分比）</summary><div class="ai-pairs"><label class="ai-field">起点横向<input id="ai-cal-ax" type="number" min="0" max="100" step=".1" value="10"></label><label class="ai-field">起点纵向<input id="ai-cal-ay" type="number" min="0" max="100" step=".1" value="10"></label><label class="ai-field">终点横向<input id="ai-cal-bx" type="number" min="0" max="100" step=".1" value="90"></label><label class="ai-field">终点纵向<input id="ai-cal-by" type="number" min="0" max="100" step=".1" value="10"></label></div></details>
        </div>
      </section>
      <section id="ai-results" hidden>
        <h3>本次生成</h3>
        <div id="ai-counts"></div>
        <div class="ai-pairs ai-floor-fields">
          <label class="ai-field">新楼层名称<input id="ai-floor-name" value="AI 户型" maxlength="120"></label>
          <label class="ai-field">层高（米）<input id="ai-floor-height" type="number" min="1" max="10" step="0.1" value="2.4"></label>
        </div>
        <label id="ai-furniture-row" class="ai-check"><input id="ai-include-furniture" type="checkbox" checked>带入已匹配的家具</label>
        <label id="ai-orient-row" class="ai-check"><input id="ai-auto-orient" type="checkbox" checked>自动调整家具朝向</label>
        <label class="ai-check"><input id="ai-auto-repair" type="checkbox" checked>自动修复墙线与标注</label>
        <p class="ai-hint">墙厚固定为 120 mm。</p>
        <ul id="ai-blockers" class="ai-issues"></ul>
        <details id="ai-facing-notes"><summary></summary><ul class="ai-issues"></ul></details>
        <details id="ai-fixes"><summary></summary><ul class="ai-issues"></ul></details>
        <details id="ai-unmatched"><summary></summary><div id="ai-matches"></div></details>
        <details id="ai-notes"><summary></summary><ul id="ai-issues" class="ai-issues"></ul></details>
      </section>
      <section id="ai-selection" hidden>
        <button id="ai-unselect">返回概览</button><p id="ai-selection-warning" class="ai-hint" role="status" hidden></p><div id="ai-inspector"></div>
      </section>
      <details id="ai-advanced"><summary>手动补画与校正</summary>
        <div id="ai-add-tools" class="ai-actions" aria-label="补充识别对象"><button type="button" data-ai-add="walls">加墙</button><button type="button" data-ai-add="door">加门</button><button type="button" data-ai-add="window">加窗</button><button type="button" data-ai-add="rooms">加区域名称</button><button type="button" data-ai-add="furniture">加家具</button></div>
      </details>
      <div class="ai-actions" id="ai-history"><button id="ai-draft-undo">撤销</button><button id="ai-draft-redo">重做</button></div>
        <p id="ai-draft-save" class="ai-hint" role="status"></p><button type="button" id="ai-draft-retry" hidden>重试保存草稿</button>
        <div id="ai-draft-conflict" hidden><p>发现不同版本的草稿。修改仅保留在当前页面，请选择要继续使用的版本。</p><button type="button" id="ai-keep-local">继续使用当前草稿</button><button type="button" id="ai-use-server">载入项目中的草稿</button></div>
      </aside>
    <section id="ai-visuals" class="ai-visuals" hidden>
      <div id="ai-empty">
        <div class="ai-drop">
          ${icon('plan')}
          <h3>拖入户型图</h3>
          <p>PNG、JPG、WebP 或 PDF，最大 20 MB</p>
          <button class="ai-primary" id="ai-browse">${icon('upload')}选择图纸</button>
          <p>自动去除多余留白，可手动调整</p>
        </div>
      </div>
      <div id="ai-view-tabs" role="group" aria-label="核对模型" hidden>
        <button data-view="model">${icon('cube')}3D 模型</button>
        <button data-view="plan">${icon('plan')}平面校正</button>
        <button data-view="compare">${icon('compare')}对照</button>
        <button id="ai-original" aria-pressed="false">只看原图</button>
      </div>
      <div id="ai-stage">
        <figure id="ai-plan-panel" class="ai-plan-panel"><figcaption><span id="ai-plan-caption">户型图</span><div class="ai-plan-tools" role="group" aria-label="图纸视图"><button type="button" id="ai-plan-zoom-out" aria-label="缩小图纸" title="缩小图纸">−</button><output id="ai-plan-zoom" aria-label="图纸缩放比例">100%</output><button type="button" id="ai-plan-zoom-in" aria-label="放大图纸" title="放大图纸">+</button><button type="button" id="ai-plan-fit" title="显示整张图纸">适应</button><button type="button" id="ai-plan-pan" aria-pressed="false" title="拖动平移图纸">平移</button></div></figcaption><div class="ai-plan-viewport"><svg id="ai-plan-svg" xmlns="http://www.w3.org/2000/svg" tabindex="0" aria-label="户型原图和可选择的识别对象" aria-describedby="ai-plan-hint"></svg></div><p id="ai-plan-hint" class="ai-plan-hint">滚轮缩放 · 平移模式拖动 · 双指缩放与平移</p></figure>
                <figure id="ai-preview-panel" hidden><figcaption><span>3D 模型</span><span class="ai-key"><span>门</span><span>窗</span></span><div class="ai-actions"><button id="ai-top-view">俯视</button><button id="ai-reset-preview">重置视角</button></div></figcaption><div class="ai-preview-viewport"><canvas id="ai-preview-canvas" aria-label="3D 户型预览，拖动旋转，滚轮缩放"></canvas><p id="ai-preview-failure" hidden>3D 预览暂不可用，请检查浏览器图形支持</p></div></figure>
      </div>
      <div id="ai-progress" hidden><span></span><strong id="ai-phase"></strong><p>可关闭窗口，稍后回来查看。</p></div>
    </section>
  </div>
<details id="ai-log-panel" class="ai-log-panel" hidden><summary><span>识别日志</span><span id="ai-log-count">等待开始</span></summary><div id="ai-log-output" tabindex="0" role="log" aria-label="识别任务日志" aria-live="polite" aria-relevant="additions text"><p id="ai-log-empty">开始识别后，这里会显示请求进度和处理结果。</p><ol id="ai-log-lines"></ol></div></details>
  <footer class="ai-footer">
    <div><p id="ai-status" role="status">配置支持图片的 AI 模型后开始</p></div>
    <div class="ai-actions">
      <button id="ai-query" hidden>查询任务</button>
      <button id="ai-cancel-job" hidden>取消识别</button>
      <button id="ai-skip" class="ai-primary" hidden>跳过家具，先建户型</button>
      <button id="ai-next" class="ai-primary">保存并继续</button>
      <button id="ai-generate" class="ai-primary" hidden>开始识别</button>
      <button id="ai-apply" class="ai-primary" hidden>生成新楼层</button>
    </div>
  </footer>`;
