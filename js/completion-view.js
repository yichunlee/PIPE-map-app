// ========== 完成狀況檢視（計畫總覽）==========
// 把計畫總覽地圖上「每個工程不同顏色」的管線，切換成
// 「已完成＝綠、未完成＝紅」的逐段著色，一眼看出整個計畫的施工進度。
//
// 資料來源：pipeline.branches（新架構小段）或 pipeline.segments（舊架構），
// 由 plan-overview.js 的 _loadProjectProgressBackground() 背景載入。
// 完成判定與統計欄一致：status 不是 '0' 且非空白即視為已完成。

let completionViewOn = false;
let completionPolylines = [];

const COMPLETION_COLOR_DONE = '#2E7D32';   // 已完成＝綠
const COMPLETION_COLOR_TODO = '#D32F2F';   // 未完成＝紅

function isSegDone(status) {
    return !!(status && String(status) !== '0' && String(status).trim() !== '');
}

// 切換完成狀況檢視
function toggleCompletionView() {
    completionViewOn = !completionViewOn;

    const btn = document.getElementById('permitZoneButton');
    if (btn) btn.classList.toggle('active', completionViewOn);

    if (completionViewOn) {
        renderCompletionView();
    } else {
        clearCompletionLayers();
        // 恢復原本的彩色管線
        allPolylines.forEach(p => { if (p.setStyle) p.setStyle({ opacity: 0.8 }); });
    }
}

// 只清除圖層（重畫時內部使用，不動開關狀態）
function clearCompletionLayers() {
    completionPolylines.forEach(p => { try { map.removeLayer(p); } catch (e) {} });
    completionPolylines = [];
    const legend = document.getElementById('completionLegend');
    if (legend) legend.remove();
}

// 完整關閉（離開總覽、切換工程時使用，會一併重置狀態與按鈕外觀）
function clearCompletionView() {
    clearCompletionLayers();
    completionViewOn = false;
    const b = document.getElementById('permitZoneButton');
    if (b) b.classList.remove('active');
}

// 取得目前計畫的工程清單（總覽頁面）
// 注意：allPipelines / currentProject 在 config.js 是用 let 宣告，
// 這種變數不會成為 window 的屬性，所以要直接用裸變數存取，
// 寫成 window.allPipelines 會永遠拿到 undefined。
function getCompletionPipelines() {
    const all = (typeof allPipelines !== 'undefined' && allPipelines) ? allPipelines : [];
    const proj = (typeof currentProject !== 'undefined') ? currentProject : null;
    return all.filter(p => proj && p.projectName === proj.name);
}

function renderCompletionView() {
    clearCompletionLayers();
    if (!map) return;

    const pipelines = getCompletionPipelines();

    if (pipelines.length === 0) {
        showToast('沒有可顯示的工程', 'info');
        completionViewOn = false;
        return;
    }

    // 進度還在背景載入時先提示，載完會自動重畫
    const notLoaded = pipelines.filter(p => !p._progressLoaded);
    if (notLoaded.length > 0) {
        showToast('進度載入中（' + notLoaded.length + ' 個工程），完成後會自動更新', 'info');
    }

    let doneLen = 0, totalLen = 0;

    pipelines.forEach(pipeline => {
        collectCompletionSegs(pipeline).forEach(s => {
            totalLen += s.end - s.start;
            if (s.done) doneLen += s.end - s.start;
            drawCompletionSeg(s.coords, s.done, pipeline, { startDistance: s.start, endDistance: s.end });
        });
    });

    // 原本的彩色管線淡化，讓完成狀況成為主角（不移除，關閉時可直接恢復）
    allPolylines.forEach(p => { if (p.setStyle) p.setStyle({ opacity: 0.12 }); });

    renderCompletionLegend(doneLen, totalLen, pipelines.length);
}

// 取出一個工程的所有小段：[{ branch, start, end, done, status, nodeName, coords }]
// 畫面和 KML 匯出共用同一份，兩邊的長度才會一致。
function collectCompletionSegs(pipeline) {
    const out = [];
    if (!pipeline.linestring) return out;
    const isMULTI = pipeline.linestring.trim().toUpperCase().startsWith('MULTILINESTRING');

    // 取得每個分支的座標
    const branchCoordsList = isMULTI
        ? parseLineStringWithBranches(pipeline.linestring).branches.map(b => b.coords)
        : [parseLineString(pipeline.linestring)];

    const push = (branch, coords, start, end, status, nodeName) => {
        const segCoords = getSegmentCoords(coords, start, end);
        if (!segCoords || segCoords.length < 2) return;
        out.push({ branch, start, end, status, nodeName: nodeName || '', done: isSegDone(status), coords: segCoords });
    };

    // 新架構：branches 物件；舊架構：segments 陣列
    if (pipeline.branches && Object.keys(pipeline.branches).length > 0) {
        Object.entries(pipeline.branches).forEach(([key, segs]) => {
            // B0 → 第0個分支；子分支（B0-1）目前總覽不畫，避免重複
            const m = key.match(/^B(\d+)$/);
            if (!m) return;
            const branch = parseInt(m[1], 10);
            const coords = branchCoordsList[branch];
            if (!coords || coords.length < 2) return;
            segs.forEach(seg => push(branch, coords, seg.startDistance, seg.endDistance, seg.status, seg.nodeName));
        });
    } else if (pipeline.segments && pipeline.segments.length) {
        // 舊架構：smallSegments 是逗號分隔的狀態字串，每 10m 一段
        const coords = branchCoordsList[0];
        if (!coords || coords.length < 2) return out;
        pipeline.segments.forEach(segment => {
            const statusArr = String(segment.smallSegments || '').split(',').map(s => s.trim());
            const n = Math.ceil((segment.endDistance - segment.startDistance) / 10);
            for (let i = 0; i < n; i++) {
                const s = segment.startDistance + i * 10;
                push(0, coords, s, Math.min(s + 10, segment.endDistance), statusArr[i]);
            }
        });
    }
    return out;
}

function drawCompletionSeg(coords, done, pipeline, seg) {
    const pl = L.polyline(coords, {
        color: done ? COMPLETION_COLOR_DONE : COMPLETION_COLOR_TODO,
        weight: 6,
        opacity: 0.9,
    }).addTo(map);
    pl.bindTooltip(
        '<b>' + escapeHtml(pipeline.name) + '</b><br>' +
        (done ? '✅ 已完成' : '⬜ 未完成') +
        '<br>' + Math.round(seg.startDistance) + 'm ~ ' + Math.round(seg.endDistance) + 'm',
        { sticky: true }
    );
    pl.on('click', () => { if (typeof showPipelineDetail === 'function') showPipelineDetail(pipeline.id); });
    completionPolylines.push(pl);
}

function renderCompletionLegend(doneLen, totalLen, pipelineCount) {
    const pct = totalLen > 0 ? Math.round((doneLen / totalLen) * 100) : 0;
    const el = document.createElement('div');
    el.id = 'completionLegend';
    el.style.cssText = 'position:absolute;bottom:30px;left:10px;z-index:1000;background:white;' +
        'padding:10px 14px;border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,0.2);font-size:12px;line-height:1.8;';
    el.innerHTML =
        '<div style="font-weight:bold;margin-bottom:4px;">📊 完成狀況（' + pipelineCount + ' 個工程）</div>' +
        '<div><span style="display:inline-block;width:14px;height:4px;background:' + COMPLETION_COLOR_DONE + ';vertical-align:middle;"></span> 已完成　' +
        Math.round(doneLen) + ' m</div>' +
        '<div><span style="display:inline-block;width:14px;height:4px;background:' + COMPLETION_COLOR_TODO + ';vertical-align:middle;"></span> 未完成　' +
        Math.round(totalLen - doneLen) + ' m</div>' +
        '<div style="margin-top:4px;font-weight:bold;color:' + COMPLETION_COLOR_DONE + ';">總進度 ' + pct + '%</div>' +
        '<button onclick="exportCompletionKml()" title="匯出後可匯入 Google 我的地圖或 Google 地球" ' +
        'style="margin-top:6px;width:100%;padding:5px 8px;background:#00695C;color:white;border:none;border-radius:5px;font-size:12px;cursor:pointer;">⬇ 匯出 KML</button>';
    document.body.appendChild(el);
}

// ── 匯出完成狀況 KML（可匯入 Google 我的地圖）──
// Google 我的地圖一次最多匯入 2,000 筆，所以把相連且狀態相同的小段合併成一條線。
function exportCompletionKml() {
    const pipelines = getCompletionPipelines();
    if (!pipelines.length) { showToast('沒有可匯出的工程', 'info'); return; }

    // 進度沒載齊就不匯出，避免產生少了工程的檔案
    const missing = pipelines.filter(p => !p._progressLoaded);
    if (missing.length) {
        showToast('還有 ' + missing.length + ' 個工程的進度在載入，請稍候再匯出（久未完成請重新整理頁面）：' + missing.map(p => p.name).join('、'), 'warning', 6000);
        return;
    }

    const fmt = n => Math.round(n).toLocaleString('en-US');
    const folders = [], empty = [];
    let doneAll = 0, totalAll = 0, count = 0;

    pipelines.forEach(pipeline => {
        const segs = collectCompletionSegs(pipeline);
        if (!segs.length) { empty.push(pipeline.name); return; }

        // 合併相連、狀態相同的小段
        const runs = [];
        segs.slice().sort((a, b) => a.branch - b.branch || a.start - b.start).forEach(s => {
            const pts = s.coords.filter(c => isFinite(c[0]) && isFinite(c[1]));
            const last = runs[runs.length - 1];
            if (last && last.branch === s.branch && last.done === s.done && Math.abs(last.end - s.start) < 0.01) {
                last.end = s.end;
                last.coords.push(...pts);
                last.segs.push(s);
            } else {
                runs.push({ branch: s.branch, done: s.done, start: s.start, end: s.end, coords: pts, segs: [s] });
            }
        });

        let done = 0, total = 0;
        const marks = runs.map(run => {
            const len = run.end - run.start;
            total += len;
            if (run.done) done += len;

            const pts = [];
            run.coords.forEach(c => {
                const p = c[1].toFixed(7) + ',' + c[0].toFixed(7) + ',0';
                if (p !== pts[pts.length - 1]) pts.push(p);
            });
            if (pts.length < 2) return '';
            count++;

            const state = run.done ? '已完成' : '未完成';
            const nodes = run.segs.map(s => s.nodeName).filter(Boolean);
            const dates = run.done ? run.segs.map(s => String(s.status)).filter(d => /^\d{4}-\d{2}/.test(d)).sort() : [];
            const info = [
                '工程：' + pipeline.name + (run.branch ? '（支線' + run.branch + '）' : ''),
                '狀態：' + state,
                '長度：' + fmt(len) + ' m',
                '里程：' + fmt(run.start) + ' m ～ ' + fmt(run.end) + ' m',
            ];
            if (nodes.length) info.push('節點：' + nodes.join('、'));
            if (dates.length) info.push('完成日期：' + (dates[0] === dates[dates.length - 1] ? dates[0] : dates[0] + ' ～ ' + dates[dates.length - 1]));

            return '<Placemark><name>' + escapeHtml(pipeline.name + '｜' + state + ' ' + fmt(len) + 'm') + '</name>' +
                '<description>' + escapeHtml(info.map(escapeHtml).join('<br>')) + '</description>' +
                '<styleUrl>#' + (run.done ? 'done' : 'todo') + '</styleUrl>' +
                '<LineString><tessellate>1</tessellate><coordinates>' + pts.join(' ') + '</coordinates></LineString></Placemark>';
        }).filter(Boolean);

        doneAll += done;
        totalAll += total;
        folders.push('<Folder><name>' + escapeHtml(pipeline.name + '（' + (total ? Math.round(done / total * 100) : 0) + '%）') + '</name>\n' +
            marks.join('\n') + '\n</Folder>');
    });

    if (!folders.length) { showToast('這個計畫還沒有小段進度資料，無法匯出', 'warning'); return; }

    // KML 顏色是「透明度＋藍綠紅」，順序和網頁的 #RRGGBB 相反
    const kmlColor = hex => 'ff' + hex.slice(5, 7) + hex.slice(3, 5) + hex.slice(1, 3);
    const style = (id, hex) => '<Style id="' + id + '"><LineStyle><color>' + kmlColor(hex).toLowerCase() + '</color><width>6</width></LineStyle></Style>';
    const now = new Date();
    const ymd = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')];
    const pct = totalAll ? Math.round(doneAll / totalAll * 100) : 0;
    // 匯入 Google 我的地圖後，文件名稱會變成圖層名稱，所以把總進度寫在這裡
    const title = currentProject.name + ' 完成狀況 ' + pct + '%（已完成 ' + fmt(doneAll) + 'm／未完成 ' + fmt(totalAll - doneAll) + 'm）' + ymd.join('/');
    const kml = '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>\n' +
        '<name>' + escapeHtml(title) + '</name>\n' +
        style('done', COMPLETION_COLOR_DONE) + '\n' + style('todo', COMPLETION_COLOR_TODO) + '\n' +
        folders.join('\n') + '\n</Document></kml>\n';

    const url = URL.createObjectURL(new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = currentProject.name.replace(/[\/\\?%*:|"<>]/g, '_') + '_完成狀況_' + ymd.join('') + '.kml';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast('已匯出 ' + folders.length + ' 個工程、' + count + ' 條線段' +
        (empty.length ? '。沒有進度資料而未匯出：' + empty.join('、') : ''),
        empty.length || count > 2000 ? 'warning' : 'success', 6000);
    if (count > 2000) showToast('超過 2,000 條線段，Google 我的地圖可能無法一次匯入', 'warning', 8000);
}

// 背景進度載入完成後，如果正在檢視完成狀況就自動重畫
function refreshCompletionViewIfOn() {
    if (completionViewOn) renderCompletionView();
}

window.toggleCompletionView = toggleCompletionView;
window.exportCompletionKml = exportCompletionKml;
window.refreshCompletionViewIfOn = refreshCompletionViewIfOn;
window.clearCompletionView = clearCompletionView;
window.clearCompletionLayers = clearCompletionLayers;
// ========== 完成狀況檢視結束 ==========
