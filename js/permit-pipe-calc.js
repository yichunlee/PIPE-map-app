// ============================================================
// permit-pipe-calc.js — 路權範圍內的管線長度＋預估可執行經費（2026-12-01）
//
// 點選挖掘許可的範圍（多邊形或圓點）時，在彈出視窗裡顯示：
//   ・目前施工計畫中，落在「這一塊」路權範圍內的管線長度（依工程、管徑/管材/工法分列）
//   ・其中已完成／未完成的長度
//   ・預估可執行經費 ＝ 未完成長度 × 該工程的工法單價（與 S 曲線同一份單價表）
//
// 計算方式：沿每條管線軸線每 0.5 m 取樣，取樣點落在路權範圍內、或距範圍邊界
// 3 m 以內（管線圖與申請範圍常差一兩公尺）就算「在範圍內」，
// 再把這些區間和每個小段的起訖里程取交集。里程與系統其他地方一樣用 calculateDistance 累計。
// 經費只顯示給已登入的使用者；訪客只看得到長度。
// ============================================================

const PPC_BUFFER_M = 3;     // 範圍外擴（公尺）
const PPC_STEP_M = 0.5;     // 取樣間距（公尺）
const _ppcPriceCache = {};  // pipelineId → Promise<prices[]>

function _ppcLoggedIn() {
    return typeof currentUser !== 'undefined' && !!currentUser;
}

function _ppcEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g,
        m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

// 以路權範圍中心為原點的平面座標（公尺），範圍只有數十～數百公尺，誤差可忽略
function _ppcMakeProjector(lat0, lng0) {
    const R = 6371000, k = Math.PI / 180, cosLat = Math.cos(lat0 * k);
    return (lat, lng) => [(lng - lng0) * k * R * cosLat, (lat - lat0) * k * R];
}

function _ppcPointInPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
}

function _ppcDistToSegSq(x, y, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const L2 = dx * dx + dy * dy;
    let t = L2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = ax + t * dx - x, py = ay + t * dy - y;
    return px * px + py * py;
}

function _ppcNear(x, y, poly, buf) {
    if (_ppcPointInPoly(x, y, poly)) return true;
    const b2 = buf * buf;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        if (_ppcDistToSegSq(x, y, poly[j][0], poly[j][1], poly[i][0], poly[i][1]) <= b2) return true;
    }
    return false;
}

// 找出一條軸線上「落在範圍內」的里程區間 [[from, to], ...]
function _ppcInsideIntervals(lineCoords, area) {
    const out = [];
    if (!lineCoords || lineCoords.length < 2) return out;
    const { proj, poly, minX, maxX, minY, maxY } = area;
    let acc = 0, curStart = null, lastIn = null;
    for (let i = 0; i < lineCoords.length - 1; i++) {
        const a = lineCoords[i], b = lineCoords[i + 1];
        const d = calculateDistance(a[0], a[1], b[0], b[1]);
        const pa = proj(a[0], a[1]), pb = proj(b[0], b[1]);
        // 這一小節完全離範圍很遠 → 不取樣，只累計里程
        const far = Math.max(pa[0], pb[0]) < minX || Math.min(pa[0], pb[0]) > maxX ||
                    Math.max(pa[1], pb[1]) < minY || Math.min(pa[1], pb[1]) > maxY;
        if (far || d <= 0) {
            if (curStart !== null) { out.push([curStart, lastIn]); curStart = null; }
            acc += d;
            continue;
        }
        const n = Math.max(1, Math.ceil(d / PPC_STEP_M));
        for (let s = 0; s < n; s++) {
            const t0 = s / n, t1 = (s + 1) / n, tm = (t0 + t1) / 2;
            const x = pa[0] + (pb[0] - pa[0]) * tm, y = pa[1] + (pb[1] - pa[1]) * tm;
            const from = acc + d * t0, to = acc + d * t1;
            if (_ppcNear(x, y, poly, PPC_BUFFER_M)) {
                if (curStart === null) curStart = from;
                lastIn = to;
            } else if (curStart !== null) {
                out.push([curStart, lastIn]); curStart = null;
            }
        }
        acc += d;
    }
    if (curStart !== null) out.push([curStart, lastIn]);
    return out;
}

function _ppcOverlap(s, e, intervals) {
    let sum = 0;
    for (const [a, b] of intervals) {
        const lo = Math.max(s, a), hi = Math.min(e, b);
        if (hi > lo) sum += hi - lo;
    }
    return sum;
}

// 計算範圍跟著畫面走：
//   ・個別工程畫面（currentPipeline 有值）→ 只算這個工程
//   ・計畫大地圖 → 計畫內所有工程
function _ppcPipelinesInScope() {
    const cur = (typeof currentPipeline !== 'undefined') ? currentPipeline : null;
    if (cur) return [cur];
    const all = (typeof allPipelines !== 'undefined' && allPipelines) ? allPipelines : [];
    const proj = (typeof currentProject !== 'undefined') ? currentProject : null;
    return proj ? all.filter(p => p.projectName === proj.name) : all;
}
function _ppcScopeKey() {
    const cur = (typeof currentPipeline !== 'undefined') ? currentPipeline : null;
    const proj = (typeof currentProject !== 'undefined') ? currentProject : null;
    return cur ? 'pl:' + cur.id : 'proj:' + (proj ? proj.name : '');
}

// 逐一走訪工程的小段（新架構 branches／舊架構 segments），cb(軸線座標, 小段)
function _ppcForEachBranch(pipeline, cb) {
    if (!pipeline.linestring) return;
    const isMULTI = pipeline.linestring.trim().toUpperCase().startsWith('MULTILINESTRING');
    const lines = isMULTI
        ? parseLineStringWithBranches(pipeline.linestring).branches.map(b => b.coords)
        : [parseLineString(pipeline.linestring)];

    if (pipeline.branches && Object.keys(pipeline.branches).length > 0) {
        Object.entries(pipeline.branches).forEach(([key, segs]) => {
            const m = key.match(/^B(\d+)$/);        // 與完成狀況檢視相同：子分支不重複計算
            if (!m) return;
            const coords = lines[parseInt(m[1], 10)];
            if (coords && coords.length >= 2) cb(coords, segs.map(s => ({
                start: +s.startDistance, end: +s.endDistance, status: s.status,
                diameter: s.diameter, pipeType: s.pipeType, method: s.method
            })));
        });
    } else if (pipeline.segments && pipeline.segments.length) {
        const coords = lines[0];
        if (!coords || coords.length < 2) return;
        const smalls = [];
        pipeline.segments.forEach(seg => {
            const st = String(seg.smallSegments || '').split(',').map(s => s.trim());
            const len = seg.endDistance - seg.startDistance;
            const n = Math.ceil(len / 10);
            for (let i = 0; i < n; i++) {
                const s = seg.startDistance + i * 10;
                smalls.push({ start: s, end: Math.min(s + 10, seg.endDistance), status: st[i],
                    diameter: seg.diameter, pipeType: seg.pipeType, method: seg.method });
            }
        });
        cb(coords, smalls);
    }
}

function _ppcGetPrices(pipelineId) {
    if (!_ppcPriceCache[pipelineId]) {
        _ppcPriceCache[pipelineId] = apiCall('getUnitPrices', { pipelineId }, { silent: true })
            .then(r => r.prices || [])
            .catch(() => { delete _ppcPriceCache[pipelineId]; return null; });
    }
    return _ppcPriceCache[pipelineId];
}

// 與 S 曲線相同的比對方式（標籤內含 methodKey），有多個符合時取最長、最具體的那個
function _ppcMatchPrice(label, prices) {
    let best = null;
    (prices || []).forEach(p => {
        if (!p.methodKey || label.indexOf(p.methodKey) < 0) return;
        if (!best || p.methodKey.length > best.methodKey.length) best = p;
    });
    return best;
}

async function _ppcCompute(areaCoords) {
    let sLat = 0, sLng = 0;
    areaCoords.forEach(c => { sLat += c[0]; sLng += c[1]; });
    const proj = _ppcMakeProjector(sLat / areaCoords.length, sLng / areaCoords.length);
    const poly = areaCoords.map(c => proj(c[0], c[1]));
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
    const pad = PPC_BUFFER_M + 1;
    const area = { proj, poly,
        minX: Math.min(...xs) - pad, maxX: Math.max(...xs) + pad,
        minY: Math.min(...ys) - pad, maxY: Math.max(...ys) + pad };

    const pipelines = _ppcPipelinesInScope();
    const notLoaded = pipelines.filter(p => !p._progressLoaded).length;
    const groups = {};   // key: pipelineId|label

    pipelines.forEach(pl => {
        _ppcForEachBranch(pl, (coords, smalls) => {
            const iv = _ppcInsideIntervals(coords, area);
            if (!iv.length) return;
            smalls.forEach(s => {
                const len = _ppcOverlap(s.start, s.end, iv);
                if (len <= 0) return;
                const label = [s.diameter, s.pipeType, s.method].filter(Boolean).join(' ');
                const key = pl.id + '|' + label;
                if (!groups[key]) groups[key] = { pipeline: pl, label, len: 0, done: 0 };
                groups[key].len += len;
                if (typeof isSegDone === 'function' ? isSegDone(s.status)
                    : (s.status && String(s.status) !== '0')) groups[key].done += len;
            });
        });
    });

    const rows = Object.values(groups).filter(g => g.len >= 0.5);
    if (_ppcLoggedIn()) {
        const ids = [...new Set(rows.map(r => r.pipeline.id))];
        const priceLists = await Promise.all(ids.map(_ppcGetPrices));
        const byId = {};
        ids.forEach((id, i) => { byId[id] = priceLists[i]; });
        rows.forEach(r => {
            const list = byId[r.pipeline.id];
            if (list === null) { r.priceError = true; return; }
            const p = _ppcMatchPrice(r.label, list);
            if (p && (!p.unit || p.unit === 'm') && +p.unitPrice > 0) r.unitPrice = +p.unitPrice;
        });
    }
    rows.sort((a, b) => (a.pipeline.name || '').localeCompare(b.pipeline.name || '') || b.len - a.len);
    const single = (typeof currentPipeline !== 'undefined') && !!currentPipeline;
    return { rows, notLoaded, single };
}

function _ppcRender(res) {
    const fmtM = v => (Math.round(v * 10) / 10).toLocaleString('zh-TW');
    const money = _ppcLoggedIn();
    let h = '<div style="margin-top:8px;padding-top:6px;border-top:1px solid #eee;">';
    h += '<div style="font-weight:bold;margin-bottom:4px;">📏 範圍內管線</div>';

    if (!res.rows.length) {
        h += '<div style="color:#999;">' + (res.notLoaded
            ? '工程進度載入中，請稍候再點一次'
            : (res.single ? '這個範圍內沒有這個工程的管線' : '這個範圍內沒有目前計畫的管線')) +
             '</div></div>';
        return h;
    }

    let tot = 0, totDone = 0, est = 0, missing = 0, lastPl = null;
    res.rows.forEach(r => {
        const todo = r.len - r.done;
        tot += r.len; totDone += r.done;
        if (r.pipeline !== lastPl) {          // 同一工程只顯示一次名稱
            h += '<div style="color:#333;margin-top:3px;">' + _ppcEsc(r.pipeline.name || r.pipeline.id) + '</div>';
            lastPl = r.pipeline;
        }
        h += '<div style="color:#666;padding-left:8px;margin:2px 0;line-height:1.4;">' +
             (_ppcEsc(r.label) || '（未設定工法）') +
             '　<b>' + fmtM(r.len) + ' m</b>' +
             '<span style="color:#999;">（已完成 ' + fmtM(r.done) + ' m）</span></div>';
        if (money && todo > 0.05) {
            if (r.unitPrice) est += todo * r.unitPrice; else missing++;
        }
    });
    h += '<div style="margin-top:4px;padding-top:4px;border-top:1px dashed #ddd;">' +
         '合計 <b>' + fmtM(tot) + ' m</b>，未完成 <b>' + fmtM(tot - totDone) + ' m</b></div>';

    if (money) {
        h += '<div style="font-weight:bold;margin-top:8px;">💰 預估可執行經費</div>';
        h += '<div style="font-size:14px;font-weight:bold;color:#1565C0;">約 NT$ ' +
             Math.round(est).toLocaleString('zh-TW') + '</div>';
        h += '<div style="color:#999;font-size:11px;">＝ 未完成長度 × 工法單價（僅含工法單價）</div>';
        if (missing) h += '<div style="color:#E65100;font-size:11px;">⚠ 有 ' + missing +
                          ' 項未設定單價，未計入</div>';
    }
    if (res.notLoaded) h += '<div style="color:#E65100;font-size:11px;">⚠ 尚有 ' + res.notLoaded +
                            ' 個工程進度載入中，數字可能偏低</div>';
    h += '<div style="color:#bbb;font-size:10px;margin-top:2px;">範圍外擴 ' + PPC_BUFFER_M + ' m 計算</div>';
    h += '</div>';
    return h;
}

// 算好的結果暫存 30 秒：Leaflet 的 popup.update() 會重新呼叫內容函式，
// 有暫存才能直接回傳結果，不會又產生一個「計算中」再算一次（無限循環）。
// 30 秒後再點會重新計算，反映最新的完工狀態。
const _ppcResultCache = new WeakMap();   // areaCoords → { scope, html, at }
const PPC_CACHE_MS = 30000;

// 產生彈出視窗裡的區塊：有暫存就直接顯示，沒有就先顯示「計算中」，算完再填入
function permitPipeCalcPlaceholder(areaCoords, layer) {
    const scope = _ppcScopeKey();
    const hit = _ppcResultCache.get(areaCoords);
    if (hit && hit.scope === scope && Date.now() - hit.at < PPC_CACHE_MS) return hit.html;

    const id = 'ppc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    setTimeout(async () => {
        let html;
        try {
            html = _ppcRender(await _ppcCompute(areaCoords));
        } catch (e) {
            console.warn('路權範圍管線計算失敗', e);
            html = '<div style="color:#999;margin-top:6px;">管線長度計算失敗</div>';
        }
        _ppcResultCache.set(areaCoords, { scope, html, at: Date.now() });
        const el = document.getElementById(id);
        if (!el) return;                       // 使用者已關掉視窗
        const pop = layer && layer.getPopup && layer.getPopup();
        if (pop && pop.isOpen && pop.isOpen()) pop.update();   // 重新排版（會讀到上面的暫存）
        else el.outerHTML = html;
    }, 0);
    return '<div id="' + id + '" style="margin-top:8px;padding-top:6px;border-top:1px solid #eee;color:#999;">' +
           '📏 計算範圍內管線中…</div>';
}
window.permitPipeCalcPlaceholder = permitPipeCalcPlaceholder;
