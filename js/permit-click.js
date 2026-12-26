// ========== 路權範圍與管線重疊時的點擊處理 ==========
// 問題：路權範圍（台中市挖掘許可、公路局申挖、自行繪製的許可範圍）載入較慢，
// 縮放時又會重新加到地圖上，因此會疊在管線上面，點管線要標記完工卻點到路權。
// 作法（只在個別工程頁生效，計畫總覽維持原樣）：
//   1. 路權一律排到管線下面
//   2. 點在路權裡、但離管線很近時，視為點管線（管線只有 5px 寬，不容易點準）
//   3. 小段視窗多一顆「看這裡的路權」按鈕，路權資訊仍然查得到

const PERMIT_NEAR_PIPE_PX = 8;         // 滑鼠：離管線幾 px 內算點到管線
const PERMIT_NEAR_PIPE_PX_TOUCH = 14;  // 手指觸控

function _permitInPipelineView() {
    return typeof currentPipeline !== 'undefined' && !!currentPipeline;
}

// 把所有路權圖形排到最底層。最後排的在最下面，所以自行繪製的許可範圍會在最上層。
function permitSendToBack() {
    if (!map || !_permitInPipelineView()) return;
    const groups = [
        permitZones,
        dgsPolyLayer && dgsPolyLayer.getLayers(), dgsPointLayer && dgsPointLayer.getLayers(),
        roadworkPolyLayer && roadworkPolyLayer.getLayers(), roadworkPointLayer && roadworkPointLayer.getLayers(),
    ];
    groups.forEach(list => {
        // 由上往下排，才能維持同一組圖形原本的上下順序
        for (let i = (list || []).length - 1; i >= 0; i--) {
            if (map.hasLayer(list[i])) list[i].bringToBack();
        }
    });
}

// 找出離點擊位置最近、而且夠近的管線小段
function _permitNearestPipe(layerPoint) {
    const limit = window.matchMedia && window.matchMedia('(pointer: coarse)').matches
        ? PERMIT_NEAR_PIPE_PX_TOUCH : PERMIT_NEAR_PIPE_PX;
    let best = null, bestDist = limit;
    allPolylines.forEach(p => {
        if (!(p instanceof L.Polyline) || !map.hasLayer(p) || !p.listens('click')) return;
        const c = p.closestLayerPoint(layerPoint);
        if (c && c.distance <= bestDist) { best = p; bestDist = c.distance; }
    });
    return best;
}

// 取代 polygon.bindPopup()：點擊位置靠近管線時改為觸發管線的點擊，否則照常開路權視窗
function permitBindPopup(polygon, popup) {
    polygon.bindPopup(popup);
    polygon.off('click');   // 拿掉 bindPopup 內建的「點了就開」，改由下面決定
    polygon.on('click', e => {
        const pipe = _permitInPipelineView() ? _permitNearestPipe(e.layerPoint) : null;
        if (pipe) {
            pipe.fire('click', {
                latlng: e.latlng, layerPoint: e.layerPoint,
                containerPoint: e.containerPoint, originalEvent: e.originalEvent,
            });
            return;
        }
        L.DomEvent.stop(e);
        polygon.openPopup(e.latlng);
    });
}

// 找出某個位置最上層的路權圖形。縮小時地圖上顯示的是圓點，就改用對應的圓點開視窗
function _permitLayerAt(latlng) {
    const inside = poly => {
        if (!poly.getBounds().contains(latlng)) return false;
        const ring = poly.getLatLngs()[0];
        let hit = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const a = ring[i], b = ring[j];
            if ((a.lat > latlng.lat) !== (b.lat > latlng.lat) &&
                latlng.lng < (b.lng - a.lng) * (latlng.lat - a.lat) / (b.lat - a.lat) + a.lng) hit = !hit;
        }
        return hit;
    };
    const lists = [permitZones, dgsPolyLayer && dgsPolyLayer.getLayers(), roadworkPolyLayer && roadworkPolyLayer.getLayers()];
    for (const list of lists) {
        for (let i = (list || []).length - 1; i >= 0; i--) {
            const poly = list[i];
            const target = map.hasLayer(poly) ? poly : poly._permitDot;
            if (target && map.hasLayer(target) && inside(poly)) return target;
        }
    }
    return null;
}

// 小段視窗裡的按鈕；該位置沒有路權就不顯示
function permitButtonHtml(latlng) {
    if (!_permitLayerAt(latlng)) return '';
    return '<button class="popup-button" style="background:#546e7a;margin-top:4px;" onclick="showPermitAt(' +
        latlng.lat + ',' + latlng.lng + ')">🚧 看這裡的路權</button>';
}

function showPermitAt(lat, lng) {
    const latlng = L.latLng(lat, lng);
    const layer = _permitLayerAt(latlng);
    if (layer) layer.openPopup(latlng);
}
window.showPermitAt = showPermitAt;
// ========== 路權點擊處理結束 ==========
