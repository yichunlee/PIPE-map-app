// ========== 計畫總覽路權範圍功能 ==========
let projectPermitVisible = false;
let projectPermitZones = [];
let projectPermitLabels = [];

async function toggleProjectNotes(pipelines) {
    // 註：這是舊的「工程路權申請狀況」功能，原本掛在 permitZoneButton (👁️) 上。
    // 該按鈕已改為「完成狀況檢視」(🚦)，所以這裡不再操作那顆按鈕，
    // 以免把圖示與 onclick 蓋回舊的。函式保留，待日後接到別的入口。
    projectPermitVisible = !projectPermitVisible;

    if (projectPermitVisible) {
        // 顯示所有工程的路權範圍
        
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        // 同時載入所有工程的路權範圍
        await Promise.all(pipelines.map(async pipeline => {
            try {
                const result = await apiCall('getPermitZones', { pipelineId: pipeline.id });
                const zones = result.zones || [];
                
                zones.forEach(zone => {
                    const points = zone.points.split(';').map(p => {
                        const parts = p.split(',');
                        return [parseFloat(parts[0]), parseFloat(parts[1])];
                    }).filter(p => !isNaN(p[0]) && !isNaN(p[1]));
                    
                    if (points.length < 3) return;
                    
                    const isApproved = zone.status === 'approved';
                    let color = isApproved ? '#27ae60' : '#e74c3c';
                    let statusLabel = isApproved ? '🟢 路權已取得' : '🔴 路權申請中';
                    
                    // 檢查是否即將過期
                    if (isApproved && zone.permitDateEnd) {
                        const endDate = new Date(zone.permitDateEnd);
                        endDate.setHours(0, 0, 0, 0);
                        const daysRemaining = Math.ceil((endDate - today) / (1000 * 60 * 60 * 24));
                        
                        if (daysRemaining <= 14 && daysRemaining >= 0) {
                            color = '#FFA500';
                            statusLabel = '🟡 路權即將過期';
                        } else if (daysRemaining < 0) {
                            color = '#808080';
                            statusLabel = '⚫ 路權已過期';
                        }
                    }
                    
                    const polygon = L.polygon(points, {
                        color: color,
                        weight: 2,
                        fillColor: color,
                        fillOpacity: 0.25,
                        interactive: true
                    }).addTo(map);
                    
                    // Popup 內容
                    const popupContent = `
                        <div style="min-width:220px;font-size:13px;">
                            <div style="font-weight:bold;color:${color};margin-bottom:8px;font-size:14px;">${statusLabel}</div>
                            <div style="margin:3px 0;color:#666;"><b>工程：</b>${pipeline.name}</div>
                            ${zone.permitNo ? '<div style="margin:3px 0"><b>許可證號：</b>' + zone.permitNo + '</div>' : ''}
                            ${zone.applyDate ? '<div style="margin:3px 0"><b>申請時間：</b>' + String(zone.applyDate).substring(0,10) + '</div>' : ''}
                            ${(zone.permitDateStart || zone.permitDateEnd) ? '<div style="margin:3px 0"><b>許可期間：</b>' + (zone.permitDateStart ? String(zone.permitDateStart).substring(0,10) : '') + ' ～ ' + (zone.permitDateEnd ? String(zone.permitDateEnd).substring(0,10) : '') + '</div>' : ''}
                            ${zone.notes ? '<div style="margin:3px 0;color:#666;"><b>備註：</b>' + zone.notes + '</div>' : ''}
                        </div>
                    `;
                    polygon.bindPopup(popupContent);
                    
                    // 中心標籤
                    const centerLat = points.reduce((s, p) => s + p[0], 0) / points.length;
                    const centerLng = points.reduce((s, p) => s + p[1], 0) / points.length;
                    const lines = [statusLabel];
                    if (zone.applyDate) lines.push('申請：' + zone.applyDate);
                    if (zone.permitDateStart || zone.permitDateEnd) lines.push('許可：' + (zone.permitDateStart || '') + '～' + (zone.permitDateEnd || ''));
                    
                    const labelHtml = '<div style="color:' + color + ';opacity:0.75;font-size:11px;font-weight:bold;text-align:center;white-space:nowrap;line-height:1.6;text-shadow:0 0 3px white,0 0 3px white,0 0 3px white;">' + lines.join('<br>') + '</div>';
                    const labelIcon = L.divIcon({ className: '', html: labelHtml, iconAnchor: [0, 0] });
                    const labelMarker = L.marker([centerLat, centerLng], { icon: labelIcon, interactive: false, zIndexOffset: -100 }).addTo(map);
                    
                    projectPermitZones.push(polygon);
                    projectPermitLabels.push(labelMarker);
                });
            } catch (error) {
                reportLoadFail('zone:' + pipeline.id, error, pipeline.name + ' 的路權範圍', { batch: true });
            }
        }));
    } else {
        // 隱藏所有路權範圍
        projectPermitZones.forEach(z => map.removeLayer(z));
        projectPermitZones = [];
        projectPermitLabels.forEach(l => map.removeLayer(l));
        projectPermitLabels = [];
    }
}

// 背景靜默載入整個計畫所有工程的進度，完成後更新統計欄
async function _loadProjectProgressBackground(pipelines) {
    const needLoad = pipelines.filter(p => !p._progressLoaded);
    if (needLoad.length === 0) {
        // 只在計畫大地圖時才更新統計欄（避免覆蓋工程子視圖）
        if (!currentPipeline) showProjectStatsPanel(pipelines);
        return;
    }
    
    console.log(`🔄 背景載入 ${needLoad.length} 個工程進度...`);

    // 🚀 效能（2026-11-08）：原本用 for...await 一個工程接一個工程「排隊」抓，
    // 20 個工程就是 20 輪來回，全部載完要好幾秒。改成同時最多 6 個並行
    // （瀏覽器對同一網域的連線上限約 6），總時間約縮短為原本的 1/6。
    // 統計欄也改成「同一畫格只重畫一次」，避免並行完成時連續重建 DOM。
    let statsQueued = false;
    const refreshStats = () => {
        if (statsQueued) return;
        statsQueued = true;
        requestAnimationFrame(() => {
            statsQueued = false;
            if (!currentPipeline) showProjectStatsPanel(pipelines);
        });
    };
    const queue = needLoad.slice();
    const CONCURRENCY = 6;
    const worker = async () => {
        while (queue.length) {
            await _loadOnePipelineProgress(queue.shift());
            refreshStats();
        }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    if (!currentPipeline) showProjectStatsPanel(pipelines);

    console.log('✅ 所有工程進度載入完成');
    // 若使用者正在檢視「完成狀況」，資料到齊後重畫一次
    if (typeof refreshCompletionViewIfOn === 'function') refreshCompletionViewIfOn();
}

// 載入單一工程的進度（舊架構 segments + 新架構 branches），供上面的並行佇列使用
async function _loadOnePipelineProgress(pipeline) {
        try {
            // 同時抓舊架構 segments 和新架構 branches
            const [progressData, smallData] = await Promise.all([
                apiCall('getProgress', { pipelineId: pipeline.id }),
                apiCall('getAllSmallSegments', { pipelineId: pipeline.id })
            ]);
            pipeline.segments = parseBranchIndexFromSegments(progressData.segments || []);
            // 新架構：有 branches 就用 branches，並清空 segments 避免重複計算
            if (smallData.branches && Object.keys(smallData.branches).length > 0) {
                pipeline.branches = smallData.branches;
                pipeline.segments = []; // 清空避免新舊架構重複計算
            } else {
                pipeline.branches = undefined;
            }
            pipeline._progressLoaded = true;

            const idx = allPipelines.findIndex(p => p.id === pipeline.id);
            if (idx !== -1) {
                allPipelines[idx].segments = pipeline.segments;
                allPipelines[idx].branches = pipeline.branches;
            }

            // 🆕 仍停留在同一個計畫的大地圖時，把這個工程的制水閥畫上去
            // （使用者若已切到別的工程/計畫，不畫，避免畫錯地方）
            if (!currentPipeline && currentProject && currentProject.name === pipeline.projectName) {
                drawProjectValveMarkers(pipeline);
            }
        } catch (e) {
            reportLoadFail('progress:' + pipeline.id, e, pipeline.name + ' 的進度', { batch: true });
        }
}

// 🆕 在計畫總覽（大地圖）上畫出單一工程的制水閥標記
// 制水閥的座標是從該工程自己的 linestring + 小段的 startDistance/endDistance
// 內插算出來的（跟個別工程地圖用的是同一套算法），不需要額外的後端資料。
function drawProjectValveMarkers(pipeline) {
    if (!pipeline.branches) return;

    const isMULTI = pipeline.linestring.trim().toUpperCase().startsWith('MULTILINESTRING');
    const branchData = isMULTI ? parseLineStringWithBranches(pipeline.linestring) : null;
    const mainCoords = isMULTI ? null : parseLineString(pipeline.linestring);

    Object.keys(pipeline.branches).forEach(branchKey => {
        const segs = pipeline.branches[branchKey] || [];
        if (segs.length === 0) return;

        // 取得這個分支對應的軸線座標
        let branchCoords = mainCoords;
        if (isMULTI && branchData) {
            const branchIndex = parseInt(branchKey.slice(1), 10); // 'B0' -> 0
            const branch = branchData.branches[branchIndex];
            branchCoords = branch ? branch.coords : null;
        }
        if (!branchCoords || branchCoords.length < 2) return;

        segs.forEach(seg => {
            const isValve = seg.isValve === 1 || seg.isValve === true || seg.isValve === '1';
            if (!isValve) return;

            const smallCoords = isMULTI
                ? getSegmentCoordsFromBranch(branchCoords, seg.startDistance, seg.endDistance)
                : getSegmentCoords(branchCoords, seg.startDistance, seg.endDistance);
            if (!smallCoords || smallCoords.length === 0) return;

            const mid = smallCoords[Math.floor(smallCoords.length / 2)];

            // 跟個別工程地圖一樣：畫一條「垂直穿過管線」的紅色線段（不是點）。
            // 個別工程地圖的十字線是用經緯度差（公尺）換算長度，在橫跨數公里的
            // 大地圖上會小到看不見；這裡改用「固定像素長度」的 divIcon 來畫，
            // 不管地圖縮放到多遠，線段在畫面上永遠一樣長、清楚可見。
            //
            // 角度計算：用 Web Mercator 投影後的座標算夾角（而不是直接拿經緯度
            // 差去算），這樣算出來的角度才會跟 Leaflet 實際畫管線的方向完全一致
            // （緯度越高，經度的實際距離跟畫面比例差異越大，直接用經緯度算角度
            // 在高緯度會偏斜）。投影後的角度不受縮放等級影響，只需算一次。
            const p0 = smallCoords[0];
            const p1 = smallCoords[smallCoords.length - 1];
            // 🐛 修正（2026-10-17）：原本用 L.CRS.EPSG3857.project()，那是「往北為正」
            // 的投影公尺座標（角度逆時針為正），但 CSS rotate() 是「順時針為正」
            // （螢幕 y 軸往下），正負號相反 → 斜向管線上的制水閥被鏡像、沒有垂直。
            // 改用 latLngToPoint 取「螢幕像素座標」（y 往下，與 CSS 同一套方向），
            // 角度與縮放等級無關，取 zoom 0 算一次即可。
            const crs = map.options.crs || L.CRS.EPSG3857;
            const px0 = crs.latLngToPoint(L.latLng(p0[0], p0[1]), 0);
            const px1 = crs.latLngToPoint(L.latLng(p1[0], p1[1]), 0);
            const pipeAngleDeg = Math.atan2(px1.y - px0.y, px1.x - px0.x) * 180 / Math.PI;
            // 下面畫的紅色線段預設是「直的」（螢幕垂直方向）。管線在螢幕上順時針轉了
            // pipeAngleDeg 度，線段也跟著順時針轉同樣角度，就會一直保持垂直於管線
            // （管線水平＝0 度 → 線段維持直立，剛好穿過水平管線）。
            const crossAngleDeg = pipeAngleDeg;

            const iconHtml = `
                <div style="position:relative;width:22px;height:22px;">
                    <div style="position:absolute;top:50%;left:50%;width:3px;height:20px;background:#e53935;
                        transform:translate(-50%,-50%) rotate(${crossAngleDeg}deg);
                        box-shadow:0 0 2px rgba(0,0,0,0.5);border-radius:1px;"></div>
                    <div style="position:absolute;top:50%;left:50%;width:8px;height:8px;background:#e53935;
                        border:1.5px solid white;border-radius:50%;transform:translate(-50%,-50%);
                        box-shadow:0 1px 3px rgba(0,0,0,0.5);"></div>
                </div>
            `;
            const marker = L.marker(mid, {
                icon: L.divIcon({ className: '', html: iconHtml, iconSize: [22, 22], iconAnchor: [11, 11] }),
                zIndexOffset: 500, // 蓋在管線色帶之上，不會被蓋住
            }).addTo(map);

            marker.bindTooltip('🔧 制水閥', { direction: 'top', offset: [0, -10] });
            marker.bindPopup(`
                <div style="min-width:160px;font-size:13px;">
                    <div style="font-weight:bold;color:#e53935;margin-bottom:4px;">🔧 制水閥</div>
                    <div style="color:#666;"><b>工程：</b>${escapeHtml(pipeline.name)}</div>
                </div>
            `);

            projectValveMarkers.push(marker);
        });
    });
}

// 顯示計畫統計面板（整個計畫的多個工程）
function showProjectStatsPanel(pipelines) {
    if (!currentProject) return;
    const existingPanel = document.querySelector('.stats-panel');
    if (existingPanel) existingPanel.remove();
    
    // 計算所有工程的總進度
    let totalLength = 0;
    let completedLength = 0;
    const methodStats = {}; // {工法: {total: 長度, completed: 完工長度}}
    
pipelines.forEach(pipeline => {
    const hasBranches = pipeline.branches && Object.keys(pipeline.branches).length > 0;

    if (hasBranches) {
        // ── 新架構：從 branches 計算 ──
        // 只取主分支（B0, B1, B2...），忽略子分支（B0-1, B0-2...）避免重複計算
        const mainBranchEntries = Object.entries(pipeline.branches)
            .filter(([key]) => /^B\d+$/.test(key));
        // 如果沒有純主分支，就取所有（相容舊資料）
        const branchEntries = mainBranchEntries.length > 0 
            ? mainBranchEntries 
            : Object.entries(pipeline.branches);
        branchEntries.forEach(([, segs]) => {
            segs.forEach(seg => {
                const smallLength = seg.endDistance - seg.startDistance;
                totalLength += smallLength;

                const isCompleted = seg.status && seg.status !== '0' && seg.status.trim() !== '';
                if (isCompleted) completedLength += smallLength;

                const diameter = seg.diameter || '';
                const pipeType = seg.pipeType || '';
                const method = seg.method || '未設定';
                const methodKey = [diameter, pipeType, method].filter(Boolean).join('-');
                const methodLabel = [diameter, pipeType, method].filter(Boolean).join(' ');

                if (!methodStats[methodKey]) {
                    methodStats[methodKey] = { total: 0, completed: 0, label: methodLabel };
                }
                methodStats[methodKey].total += smallLength;
                if (isCompleted) methodStats[methodKey].completed += smallLength;
            });
        });
    } else {
        // ── 舊架構：從 segments 計算 ──
        (pipeline.segments || []).forEach(segment => {
            const segLength = segment.endDistance - segment.startDistance;
            const smallSegmentsStatus = segment.smallSegments || '';
            const statusArray = smallSegmentsStatus.split(',').map(s => s.trim());
            const numSmallSegments = Math.ceil(segLength / 10);

            for (let i = 0; i < numSmallSegments; i++) {
                const smallLength = Math.min(10, segLength - (i * 10));
                totalLength += smallLength;

                const statusValue = statusArray[i] || '0';
                const isCompleted = statusValue !== '0' && statusValue.trim() !== '';
                if (isCompleted) completedLength += smallLength;

                let diameter = segment.diameter || '';
                let pipeType = segment.pipeType || '';
                let method = segment.method || '未設定';

                if (segment.smallSegmentDetails && segment.smallSegmentDetails[i]) {
                    const d = segment.smallSegmentDetails[i];
                    diameter = d.diameter || diameter;
                    pipeType = d.pipe_type || pipeType;
                    method = d.method || method;
                }

                const methodKey = [diameter, pipeType, method].filter(Boolean).join('-');
                const methodLabel = [diameter, pipeType, method].filter(Boolean).join(' ');

                if (!methodStats[methodKey]) {
                    methodStats[methodKey] = { total: 0, completed: 0, label: methodLabel };
                }
                methodStats[methodKey].total += smallLength;
                if (isCompleted) methodStats[methodKey].completed += smallLength;
            }
        });
    }
});
    
    const overallPercent = totalLength > 0 ? Math.round((completedLength / totalLength) * 100) : 0;
    
    let statsHTML = `
        <div class="stats-panel-header" onclick="toggleStatsPanel(event)">
            <h3>📊 ${currentProject.name}</h3>
            <span class="stats-toggle-btn">▼</span>
        </div>
        <div class="stats-content" style="margin-top: 10px;">
            <div class="stats-info" style="font-size: 13px; font-weight: bold; color: #2c3e50; margin-bottom: 10px;">
                總進度：${overallPercent}% (${Math.round(completedLength)}m/${Math.round(totalLength)}m)
            </div>
    `;
    
    // 顯示各工法統計
    Object.keys(methodStats).forEach(methodKey => {
        const stats = methodStats[methodKey];
        const percent = stats.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 0;
        
        // 使用自動生成的易區分顏色
        const color = getColorForMethodKey(methodKey);
        
        statsHTML += `
            <div class="stats-info" style="font-size: 11px; margin: 5px 0; padding-left: 10px; border-left: 3px solid ${color};">
                ${stats.label}：${percent}% (${Math.round(stats.completed)}m/${Math.round(stats.total)}m)
            </div>
        `;
    });
    
    statsHTML += `</div>`; // 關閉 stats-content
    
    const panel = document.createElement('div');
    panel.className = 'stats-panel collapsed'; // 預設收起
    panel.innerHTML = statsHTML;
    document.body.appendChild(panel);
}

// 清空工程所有段落
window.clearAllSegments = async function() {
    if (!await showConfirm({ title: '清空所有段落', message: '確定要刪除這個工程的所有段落嗎？\n此操作無法復原！', okText: '確認清空', danger: true })) {
        return;
    }
    
    console.log('清空工程所有段落:', currentPipeline.id);
    
    try {
        const result = await apiCall('clearAllSegments', { pipelineId: currentPipeline.id });
        
        if (result.success) {
            showToast('已清空所有段落', 'success');
            
            // 重新載入工程
            const progressData = await apiCall('getProgress', { pipelineId: currentPipeline.id });
            currentPipeline.segments = parseBranchIndexFromSegments(progressData.segments || []);
            
            showPipelineDetail(currentPipeline.id);
        } else {
            showToast('清空失敗：' + (result.error || '未知錯誤'), 'error');
        }
    } catch (error) {
        showToast('清空失敗：' + error.message, 'error');
        console.error('清空錯誤:', error);
    }
};

function showBackButton() {
    const existingBtn = document.querySelector('.back-button');
    if (existingBtn) existingBtn.remove();
    
    const btn = document.createElement('div');
    btn.className = 'back-button';
    btn.innerHTML = '← 返回';
    btn.onclick = () => {
        const existingPanel = document.querySelector('.stats-panel');
        if (existingPanel) existingPanel.remove();
        
        const existingList = document.querySelector('.pipeline-list');
        if (existingList) existingList.remove();
        
        btn.remove();
        
        // 隱藏工具相關按鈕
        document.getElementById('editPathBtn').style.display = 'none';
        document.getElementById('toolsDrawerToggle').style.display = 'none';
        document.getElementById('toolsDrawer').classList.remove('active');
        
        // 重置密碼驗證狀態
        isAuthenticated = false;
        
        // 如果正在編輯，先取消（靜默模式，不顯示確認對話框）
        if (isEditingPath) {
            cancelEditMode(true);
        }
        
        if (currentPipeline) {
            // 返回工程列表
            currentPipeline = null;
            showProjectPipelines(currentProject.name);
        } else {
            // 返回計畫選擇
            currentProject = null;
            showProjectSelector();
        }
    };
    document.body.appendChild(btn);
}

function initMap() {
    if (map) return;
    map = L.map('map', {
        maxZoom: 19,
        zoomControl: false,  // 完全不顯示縮放控制（所有裝置）
        preferCanvas: true   // 🚀 效能優化：使用 Canvas 渲染,大幅提升數百個小段的繪製效能
    }).setView([24.15, 120.65], 11);

    // 節點名稱框、管線段落標籤（工法/進度/節點區間文字）：
    // 只在「倒數第二層」以後（含）才顯示，避免縮小看整條管線時大量文字彼此重疊、畫面雜亂。
    // 用 map.getMaxZoom() 而不是寫死的數字，是因為切換底圖（街道圖/衛星圖/地形圖）
    // 彼此的最大縮放層級不同（19 / 19 / 17），"倒數第二層"要跟著目前使用的底圖走。
    //
    // 🐛 修正：這個函式之前是查詢 `.node-label` 這個 class，但實際畫節點/段落標籤的
    // 程式碼（js/map.js）從來沒有任何標記使用過這個 class，等於這個顯示/隱藏機制
    // 從一開始就沒有真正生效過——不管縮多小，所有標籤永遠都是顯示的。
    // 現在改成查詢真正有掛在標記上的 `.zoom-detail-label` class。
    function updateNodeLabelVisibility() {
        var z = map.getZoom(), mz = map.getMaxZoom();
        // 段落進度文字：倒數第二層（maxZoom-1）以後顯示
        var showDetail = z >= mz - 1;
        document.querySelectorAll('.zoom-detail-label').forEach(function(el) {
            el.style.display = showDetail ? 'block' : 'none';
        });
        // 節點名稱框：倒數第三層（maxZoom-2）以後顯示（比進度文字早一層出現，
        // 但縮小看全線時整批隱藏，不會擠成一長條遮住地圖）
        var showNode = z >= mz - 2;
        document.querySelectorAll('.zoom-node-label').forEach(function(el) {
            el.style.display = showNode ? 'block' : 'none';
        });
        // 供水轄區站名：分兩種門檻，避免全國近500個站名同時湧現蓋住重點。
        //   淨水場/淡化廠：倒數第八層（maxZoom-7）——數量少、是主要設施，較早顯示
        //   其他（多為 XX井）：倒數第六層（maxZoom-5）——數量多，放大到夠近才顯示
        var showPlant = z >= mz - 7;
        document.querySelectorAll('.zoom-supplyplant-label').forEach(function(el) {
            el.style.display = showPlant ? 'block' : 'none';
        });
        var showSupplyZone = z >= mz - 5;
        document.querySelectorAll('.zoom-supplyzone-label').forEach(function(el) {
            el.style.display = showSupplyZone ? 'block' : 'none';
        });
        // 縮放後標籤間距改變（或段落標籤剛顯示出來），重跑一次防碰撞排列
        if (typeof scheduleLabelCollisions === 'function') scheduleLabelCollisions();
    }
    map.on('zoomend', updateNodeLabelVisibility);
    // 標記是在畫工程（showPipelineDetail）時才陸續建立的，不是只靠 zoomend 觸發，
    // 所以曝露成全域函式，讓 map.js 畫完節點/段落標籤後可以主動呼叫一次，
    // 新建立的標記才會立刻套用目前縮放層級該有的顯示狀態。
    window.updateNodeLabelVisibility = updateNodeLabelVisibility;
    updateNodeLabelVisibility();

    
    // 定義多種底圖圖層
    const baseMaps = {
        "街道圖": L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '© OpenStreetMap contributors',
            maxZoom: 19,
            maxNativeZoom: 19
        }),
        "衛星圖": L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
            attribution: 'Tiles © Esri',
            maxZoom: 19,
            maxNativeZoom: 18
        }),
        "地形圖": L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
            attribution: '© OpenTopoMap contributors',
            maxZoom: 17,
            maxNativeZoom: 17
        })
    };
    
    // 預設使用街道圖
    baseMaps["街道圖"].addTo(map);
    
    // 將底圖圖層存儲到全域變數供切換使用
    window.currentBaseMaps = baseMaps;
    window.currentBaseLayer = baseMaps["街道圖"];
    
    // 設定測量按鈕
    document.getElementById('measureButton').onclick = toggleMeasureMode;
    
    // 地圖點擊事件（用於測量）
    map.on('click', function(e) {
        if (measureMode) {
            addMeasurePoint(e.latlng);
        }
    });
    
    // 右鍵選單(只在詳細檢視模式)
    map.on('contextmenu', function(e) {
        // 如果在分支編輯模式,處理支線完成
        if (isBranchEditMode && branchEditCurrentDrawing) {
            L.DomEvent.stopPropagation(e);
            L.DomEvent.preventDefault(e);
            finishCurrentBranch();
            return;
        }
        
        // 一般模式的右鍵選單（未登入不顯示）
        e.originalEvent.preventDefault();
        if (!currentUser) return;
        showRightClickMenu(e.latlng, e.originalEvent.clientX, e.originalEvent.clientY);
    });

    // 手機長按觸發右鍵選單（500ms）
    let _touchTimer = null;
    let _touchMoved = false;
    map.getContainer().addEventListener('touchstart', function(e) {
        if (e.touches.length !== 1) return;
        _touchMoved = false;
        const touch = e.touches[0];
        _touchTimer = setTimeout(function() {
            if (_touchMoved) return;
            if (!currentUser) return;
            // 將 touch 座標轉成 Leaflet latlng
            const rect = map.getContainer().getBoundingClientRect();
            const point = L.point(touch.clientX - rect.left, touch.clientY - rect.top);
            const latlng = map.containerPointToLatLng(point);
            showRightClickMenu(latlng, touch.clientX, touch.clientY);
        }, 500);
    }, { passive: true });
    map.getContainer().addEventListener('touchmove', function() {
        _touchMoved = true;
        if (_touchTimer) { clearTimeout(_touchTimer); _touchTimer = null; }
    }, { passive: true });
    map.getContainer().addEventListener('touchend', function() {
        if (_touchTimer) { clearTimeout(_touchTimer); _touchTimer = null; }
    }, { passive: true });
    
    // 雙擊完成支線(分支編輯模式)
    map.on('dblclick', function(e) {
        if (isBranchEditMode && branchEditCurrentDrawing) {
            L.DomEvent.stopPropagation(e);
            finishCurrentBranch();
        }
    });
    
    // 載入並顯示地圖備註
    loadMapNotes();
}

// 切換圖層面板（整合底圖 + WGIS）
function toggleLayerPanel(event) {
    if (event) event.stopPropagation();
    const panel = document.getElementById('layerPanel');
    const btn   = document.getElementById('layerMenuButton');
    const isOpen = panel.classList.toggle('show');
    if (btn) btn.classList.toggle('active', isOpen);
    if (isOpen) {
        // 每次打開時更新 WGIS 雲端清單 & 上傳按鈕顯示
        refreshWgisFileList();
        const isSup = currentUser && (currentUser.role === 'supervisor' || currentUser.role === 'admin');
        const uploadBtn = document.getElementById('wgisUploadBtn');
        if (uploadBtn) uploadBtn.style.display = isSup ? 'block' : 'none';
        // 供水轄區：載入狀態並依權限顯示上傳/刪除鈕
        if (typeof loadSupplyZones === 'function') loadSupplyZones();
    }
}

// 關閉圖層設定面板（面板標題列的 ✕ 用）
function closeLayerPanel() {
    const panel = document.getElementById('layerPanel');
    if (panel) panel.classList.remove('show');
    const btn = document.getElementById('layerMenuButton');
    if (btn) btn.classList.remove('active');
}
window.closeLayerPanel = closeLayerPanel;

// 切換底圖
function switchBaseLayer(layerType) {
    if (!window.currentBaseMaps || !map) return;
    
    // 移除當前底圖
    if (window.currentBaseLayer) {
        map.removeLayer(window.currentBaseLayer);
    }
    
    // 加入新底圖
    let newLayer;
    if (layerType === 'street') {
        newLayer = window.currentBaseMaps["街道圖"];
    } else if (layerType === 'satellite') {
        newLayer = window.currentBaseMaps["衛星圖"];
    } else if (layerType === 'topo') {
        newLayer = window.currentBaseMaps["地形圖"];
    }
    
    if (newLayer) {
        newLayer.addTo(map);
        window.currentBaseLayer = newLayer;
    }

    // 新底圖會蓋在疊加層之上，把公有土地地籍圖重新拉回上層
    if (typeof refreshPublicLandOrder === 'function') refreshPublicLandOrder();
    
    // 切換底圖後把 WGIS 管線重新加回（底圖切換不應清除 WGIS）
    if (window.wgisDatasets) {
        window.wgisDatasets.forEach(ds => {
            if (ds.visible && ds.polylines) {
                ds.polylines.forEach(pl => { try { pl.addTo(map); } catch(e){} });
            }
        });
    }
    
    // 更新選項樣式
    document.querySelectorAll('.layer-option').forEach(opt => {
        opt.classList.remove('active');
        const radio = opt.querySelector('.layer-radio');
        if (radio) radio.textContent = '○';
    });
    
    const activeOption = document.getElementById('layer-' + layerType);
    if (activeOption) {
        activeOption.classList.add('active');
        const radio = activeOption.querySelector('.layer-radio');
        if (radio) radio.textContent = '●';
    }
    
    // 關閉面板
    document.getElementById('layerPanel').classList.remove('show');
    var _lmb = document.getElementById('layerMenuButton');
    if (_lmb) _lmb.classList.remove('active');
}

function toggleMeasureMode() {
    measureMode = !measureMode;
    const btn = document.getElementById('measureButton');
    
    if (measureMode) {
        btn.classList.add('active');
        btn.title = '點擊地圖測量距離，右鍵結束';
        map.getContainer().style.cursor = 'crosshair';
    } else {
        btn.classList.remove('active');
        btn.title = '測量距離';
        map.getContainer().style.cursor = '';
        clearMeasure();
    }
}

function addMeasurePoint(latlng) {
    measurePoints.push(latlng);
    
    // 加入標記
    const marker = L.circleMarker(latlng, {
        radius: 5,
        color: '#FF5722',
        fillColor: '#FF5722',
        fillOpacity: 1
    }).addTo(map);
    measureMarkers.push(marker);
    
    // 如果有兩個以上的點，畫線
    if (measurePoints.length > 1) {
        if (measureLine) {
            map.removeLayer(measureLine);
        }
        
        measureLine = L.polyline(measurePoints, {
            color: '#FF5722',
            weight: 3,
            opacity: 0.8,
            dashArray: '5, 10'
        }).addTo(map);
        
        // 計算總距離
        let totalDistance = 0;
        for (let i = 0; i < measurePoints.length - 1; i++) {
            totalDistance += map.distance(measurePoints[i], measurePoints[i + 1]);
        }
        
        // 顯示距離標籤
        if (measureLabel) {
            map.removeLayer(measureLabel);
        }
        
        const lastPoint = measurePoints[measurePoints.length - 1];
        const distanceText = totalDistance >= 1000 
            ? (totalDistance / 1000).toFixed(2) + ' km'
            : totalDistance.toFixed(1) + ' m';
        
        measureLabel = L.popup({
            closeButton: false,
            autoClose: false,
            closeOnClick: false
        })
        .setLatLng(lastPoint)
        .setContent('<div style="font-weight: bold; color: #FF5722;">📏 ' + distanceText + '</div>')
        .openOn(map);
    }
    
    // 右鍵結束測量
    map.once('contextmenu', function() {
        if (measureMode) {
            toggleMeasureMode();
        }
    });
}

function clearMeasure() {
    measurePoints = [];
    
    if (measureLine) {
        map.removeLayer(measureLine);
        measureLine = null;
    }
    
    measureMarkers.forEach(m => map.removeLayer(m));
    measureMarkers = [];
    
    if (measureLabel) {
        map.removeLayer(measureLabel);
        measureLabel = null;
    }
}

function clearMap(resetMarkerVisibility = false) {
    allPolylines.forEach(p => map.removeLayer(p));
    allPolylines = [];

    // 清除完成狀況檢視的圖層（切換到子工程或別的計畫時不該殘留）
    if (typeof clearCompletionView === 'function') clearCompletionView();
    
    // 🚀 效能優化：清除小段追蹤系統
    smallSegmentPolylines = {};
    
    // 清除段落標籤
    segmentLabels.forEach(label => map.removeLayer(label.marker || label));
    segmentLabels = [];
    // 清除備註標記（只在個別工程地圖顯示）
    noteMarkers.forEach(marker => map.removeLayer(marker));
    noteMarkers = [];
    // 清除配電盤標記
    panelMarkers.forEach(marker => map.removeLayer(marker));
    panelMarkers = [];
    panelData = [];
    // 清除挖掘許可範圍（個別工程）
    permitZones.forEach(z => map.removeLayer(z));
    permitZones = [];
    permitLabels.forEach(l => map.removeLayer(l));
    permitLabels = [];
    permitZoneData = [];
    // 清除大地圖的路權標記（計畫總覽）
    projectPermitZones.forEach(z => map.removeLayer(z));
    projectPermitZones = [];
    projectPermitLabels.forEach(l => map.removeLayer(l));
    projectPermitLabels = [];
    // 🆕 清除大地圖的制水閥標記（計畫總覽）
    projectValveMarkers.forEach(m => map.removeLayer(m));
    projectValveMarkers = [];
    // 清除工程列表
    const existingList = document.querySelector('.pipeline-list');
    if (existingList) existingList.remove();
    // 只有真正返回大地圖時才重置隱藏狀態
    if (resetMarkerVisibility) {
        allMarkersVisible = true;
        document.getElementById('permitZoneButton').classList.remove('hidden-markers');
        document.getElementById('ganttBtn').style.display = 'none';
        document.getElementById('ganttPanel').style.display = 'none';
        ganttPanelOpen = false;
        ganttData = [];
        // 隱藏工程列表切換按鈕
        const _plt2 = document.getElementById('pipelineListToggle');
        if (_plt2) _plt2.style.display = 'none';
        // 清除日期標籤（按鈕顯示由 setMapContext 管理）
        document.getElementById('dateLabelButton').classList.remove('active');
        clearDateLabels();
        dateLabelsVisible = false;
        ganttItemsCache = [];
    }
}

function parseLineString(lineString) {
    // 支援三種格式：
    // 1. LINESTRING(...) - 單段
    // 2. LINESTRING(...)LINESTRING(...) - 多段線性
    // 3. MULTILINESTRING((...), (...)) - 分支管線
    
    const allCoords = [];
    
    // 檢查是否為 MULTILINESTRING
    if (lineString.trim().toUpperCase().startsWith('MULTILINESTRING')) {
        const content = lineString.match(/MULTILINESTRING\s*\((.*)\)\s*$/is);
        if (content) {
            // 找出所有括號對
            let depth = 0;
            let segStart = -1;
            const segments = [];
            
            for (let i = 0; i < content[1].length; i++) {
                if (content[1][i] === '(') {
                    if (depth === 0) segStart = i + 1;
                    depth++;
                } else if (content[1][i] === ')') {
                    depth--;
                    if (depth === 0 && segStart !== -1) {
                        segments.push(content[1].substring(segStart, i));
                        segStart = -1;
                    }
                }
            }
            
            // 解析每個線段
            segments.forEach(seg => {
                const coords = seg.trim();
                const segmentCoords = coords.split(',').map(pair => {
                    const [lng, lat] = pair.trim().split(/\s+/).map(Number);
                    return [lat, lng];
                });
                allCoords.push(...segmentCoords);
            });
        }
    } else {
        // LINESTRING 格式
        const matches = lineString.matchAll(/LINESTRING\s*\(([^)]+)\)/gi);
        for (const match of matches) {
            const coords = match[1];
            const segmentCoords = coords.split(',').map(pair => {
                const [lng, lat] = pair.trim().split(/\s+/).map(Number);
                return [lat, lng];
            });
            allCoords.push(...segmentCoords);
        }
    }
    
    return allCoords;
}

// 解析並返回分支結構
function parseLineStringWithBranches(lineString) {
    const branches = [];
    let junctionPoints = new Map(); // 交叉點座標 -> 相關分支
    
    // 檢查是否為 MULTILINESTRING
    if (lineString.trim().toUpperCase().startsWith('MULTILINESTRING')) {
        const content = lineString.match(/MULTILINESTRING\s*\((.*)\)\s*$/is);
        if (content) {
            // 找出所有括號對
            let depth = 0;
            let segStart = -1;
            const segments = [];
            
            for (let i = 0; i < content[1].length; i++) {
                if (content[1][i] === '(') {
                    if (depth === 0) segStart = i + 1;
                    depth++;
                } else if (content[1][i] === ')') {
                    depth--;
                    if (depth === 0 && segStart !== -1) {
                        segments.push(content[1].substring(segStart, i));
                        segStart = -1;
                    }
                }
            }
            
            // 解析每個線段
            segments.forEach((seg, index) => {
                const coords = seg.trim();
                const segmentCoords = coords.split(',').map(pair => {
                    const [lng, lat] = pair.trim().split(/\s+/).map(Number);
                    return [lat, lng];
                });
                
                branches.push({
                    index: index,
                    coords: segmentCoords,
                    isBranch: index > 0
                });
                
                // 記錄端點以找出交叉點
                [segmentCoords[0], segmentCoords[segmentCoords.length - 1]].forEach(point => {
                    const key = `${point[0].toFixed(6)},${point[1].toFixed(6)}`;
                    if (!junctionPoints.has(key)) {
                        junctionPoints.set(key, []);
                    }
                    junctionPoints.get(key).push(index);
                });
            });
        }
    } else {
        // 普通 LINESTRING 或多段 LINESTRING
        const result = parseLineStringWithBreaks(lineString);
        branches.push({
            index: 0,
            coords: result.coords,
            isBranch: false,
            breakPoints: result.breakPoints || []
        });
    }
    
    // 找出真正的交叉點（連接多條分支的點）
    const realJunctions = [];
    junctionPoints.forEach((branchIndices, key) => {
        if (branchIndices.length > 1) {
            const [lat, lng] = key.split(',').map(Number);
            realJunctions.push({
                coord: [lat, lng],
                branches: branchIndices
            });
        }
    });
    
    return { 
        branches, 
        junctionPoints: realJunctions,
        isMULTI: lineString.trim().toUpperCase().startsWith('MULTILINESTRING')
    };
}

// 新函數：解析 LINESTRING 並返回分段資訊
function parseLineStringWithBreaks(lineString) {
    const matches = lineString.matchAll(/LINESTRING\s*\(([^)]+)\)/gi);
    const allCoords = [];
    const breakPoints = [];
    
    let currentIndex = 0;
    let segmentIndex = 0;
    
    for (const match of matches) {
        const coords = match[1];
        const segmentCoords = coords.split(',').map(pair => {
            const [lng, lat] = pair.trim().split(/\s+/).map(Number);
            return [lat, lng];
        });
        
        allCoords.push(...segmentCoords);
        currentIndex += segmentCoords.length;
        segmentIndex++;
        
        // 記錄每段的結束位置（最後一段除外）
        const matchesArray = Array.from(lineString.matchAll(/LINESTRING\s*\(([^)]+)\)/gi));
        if (segmentIndex < matchesArray.length) {
            breakPoints.push(currentIndex - 1);
        }
    }
    
    return { coords: allCoords, breakPoints: breakPoints };
}

function getSegmentCoords(allCoords, startDist, endDist) {
    // 先計算所有座標點的累積距離
    const coordsWithDist = [{coord: allCoords[0], dist: 0}];
    let accumulatedDist = 0;
    
    for (let i = 0; i < allCoords.length - 1; i++) {
        const segDist = calculateDistance(
            allCoords[i][0], allCoords[i][1],
            allCoords[i+1][0], allCoords[i+1][1]
        );
        accumulatedDist += segDist;
        coordsWithDist.push({coord: allCoords[i+1], dist: accumulatedDist});
    }
    
    // 找出包含 startDist 和 endDist 的兩個座標點
    let startPoint = null;
    let endPoint = null;
    
    for (let i = 0; i < coordsWithDist.length - 1; i++) {
        const curr = coordsWithDist[i];
        const next = coordsWithDist[i + 1];
        
        // 檢查 startDist 是否在這兩點之間
        if (!startPoint && curr.dist <= startDist && next.dist >= startDist) {
            // 在兩點之間插值
            const ratio = (startDist - curr.dist) / (next.dist - curr.dist);
            const lat = curr.coord[0] + (next.coord[0] - curr.coord[0]) * ratio;
            const lng = curr.coord[1] + (next.coord[1] - curr.coord[1]) * ratio;
            startPoint = [lat, lng];
        }
        
        // 檢查 endDist 是否在這兩點之間
        if (!endPoint && curr.dist <= endDist && next.dist >= endDist) {
            // 在兩點之間插值
            const ratio = (endDist - curr.dist) / (next.dist - curr.dist);
            const lat = curr.coord[0] + (next.coord[0] - curr.coord[0]) * ratio;
            const lng = curr.coord[1] + (next.coord[1] - curr.coord[1]) * ratio;
            endPoint = [lat, lng];
        }
    }
    
    // 如果找不到，用最接近的點
    if (!startPoint) {
        const closest = coordsWithDist.reduce((prev, curr) => 
            Math.abs(curr.dist - startDist) < Math.abs(prev.dist - startDist) ? curr : prev
        );
        startPoint = closest.coord;
    }
    
    if (!endPoint) {
        const closest = coordsWithDist.reduce((prev, curr) => 
            Math.abs(curr.dist - endDist) < Math.abs(prev.dist - endDist) ? curr : prev
        );
        endPoint = closest.coord;
    }
    
    // 收集起點到終點之間的所有實際座標點
    const result = [startPoint];
    
    for (let i = 0; i < coordsWithDist.length; i++) {
        const {coord, dist} = coordsWithDist[i];
        if (dist > startDist && dist < endDist) {
            result.push(coord);
        }
    }
    
    result.push(endPoint);
    
    return result;
}

function calculateTotalLength(coords) {
    let total = 0;
    for (let i = 0; i < coords.length - 1; i++) {
        total += calculateDistance(coords[i][0], coords[i][1], coords[i+1][0], coords[i+1][1]);
    }
    return total;
}

function calculateDistance(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLng/2) * Math.sin(dLng/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
}

// 儲存編輯後的段落
window.saveEditedSegment = async function(segmentNumber) {
    const diameter = document.getElementById('editSegDiameter').value.trim();
    const pipeType = document.getElementById('editSegPipeType').value.trim();
    const method = document.getElementById('editSegMethod').value;
    
    if (!method) {
        showToast('請選擇施工方式', 'warning');
        return;
    }
    
    console.log('儲存編輯:', segmentNumber);
    
    const btn = event.target;
    const originalText = btn.textContent;
    btn.textContent = '⏳ 儲存中...';
    btn.disabled = true;
    
    try {
        const result = await apiCall('updateSegmentInfo', { pipelineId: currentPipeline.id, diameter: diameter, pipeType: pipeType, method: method, segmentNumber: segmentNumber });
        
        console.log('API 回應:', result);
        
        if (result.success) {
            showToast('段落已更新！', 'success');
            map.closePopup();
            
            // 重新載入工程
            const progressData = await apiCall('getProgress', { pipelineId: currentPipeline.id });
            currentPipeline.segments = parseBranchIndexFromSegments(progressData.segments || []);
            
            showPipelineDetail(currentPipeline.id);
        } else {
            showToast('更新失敗：' + (result.error || '未知錯誤'), 'error');
            btn.textContent = originalText;
            btn.disabled = false;
        }
    } catch (error) {
        showToast('更新失敗：' + error.message, 'error');
        console.error('更新錯誤:', error);
        btn.textContent = originalText;
        btn.disabled = false;
    }
};

// 刪除這個段落
window.deleteThisSegment = async function(segmentNumber) {
    if (!await showConfirm({ title: '刪除段落', message: '確定要刪除這個段落嗎？', okText: '刪除', danger: true })) {
        return;
    }
    
    console.log('刪除段落:', segmentNumber);
    
    try {
        const result = await apiCall('deleteSegment', { pipelineId: currentPipeline.id, segmentNumber: segmentNumber });
        
        if (result.success) {
            showToast('段落已刪除', 'success');
            map.closePopup();
            
            // 重新載入工程
            const progressData = await apiCall('getProgress', { pipelineId: currentPipeline.id });
            currentPipeline.segments = parseBranchIndexFromSegments(progressData.segments || []);
            
            showPipelineDetail(currentPipeline.id);
        } else {
            showToast('刪除失敗：' + (result.error || '未知錯誤'), 'error');
        }
    } catch (error) {
        showToast('刪除失敗：' + error.message, 'error');
        console.error('刪除錯誤:', error);
    }
};

// 定義新段落
window.defineNewSegment = function() {
    defineSegmentFrom(0);
};

// 從特定距離開始定義段落
window.defineSegmentFrom = function(startFrom, endTo) {
    const coords = parseLineString(currentPipeline.linestring);
    const totalLength = Math.round(calculateTotalLength(coords));
    
    // 如果沒有指定結束距離，預設為總長
    if (!endTo) endTo = totalLength;
    
    const html = `
        <div style="padding: 10px;">
            <h3 style="margin-bottom: 15px;">📏 定義段落</h3>
            <div style="margin-bottom: 10px;">
                <label>管線總長：${totalLength}m</label>
            </div>
            <div style="margin-bottom: 10px;">
                <label>起始距離 (m)：</label>
                <input type="number" id="segStart" value="${startFrom}" min="0" max="${totalLength}" style="width: 100%; padding: 5px; margin-top: 5px;">
            </div>
            <div style="margin-bottom: 10px;">
                <label>結束距離 (m)：</label>
                <input type="number" id="segEnd" value="${endTo}" min="0" max="${totalLength}" style="width: 100%; padding: 5px; margin-top: 5px;">
            </div>
            <div style="margin-bottom: 10px;">
                <label>管徑：</label>
                <input type="text" id="segDiameter" placeholder="例如：DN300" style="width: 100%; padding: 5px; margin-top: 5px;">
            </div>
            <div style="margin-bottom: 10px;">
                <label>施工方式：</label>
                <select id="segMethod" style="width: 100%; padding: 5px; margin-top: 5px;">
                    <option value="">請選擇</option>
                    <option value="開挖">開挖</option>
                    <option value="推進">推進</option>
                    <option value="水管橋">水管橋</option>
                    <option value="潛鑽">潛鑽</option>
                    <option value="潛遁">潛遁</option>
                    <option value="隧道">隧道</option>
                </select>
            </div>
            <button onclick="saveNewSegment()" style="width: 100%; padding: 10px; background: #667eea; color: white; border: none; border-radius: 6px; cursor: pointer; font-weight: bold; margin-top: 10px;">
                💾 儲存段落
            </button>
            <button onclick="map.closePopup()" style="width: 100%; padding: 8px; background: #e0e0e0; color: #666; border: none; border-radius: 6px; cursor: pointer; margin-top: 5px;">
                取消
            </button>
        </div>
    `;
    
    L.popup()
        .setLatLng(map.getCenter())
        .setContent(html)
        .openOn(map);
};

// 儲存新段落
window.saveNewSegment = async function() {
    const start = parseInt(document.getElementById('segStart').value);
    const end = parseInt(document.getElementById('segEnd').value);
    const diameter = document.getElementById('segDiameter').value.trim();
    const method = document.getElementById('segMethod').value;
    
    if (start >= end) {
        showToast('結束距離必須大於起始距離', 'warning');
        return;
    }
    
    if (!method) {
        showToast('請選擇施工方式', 'warning');
        return;
    }
    
    console.log('儲存新段落...');
    
    // 顯示載入中
    const btn = event.target;
    const originalText = btn.textContent;
    btn.textContent = '⏳ 儲存中...';
    btn.disabled = true;
    
    try {
        // 使用 GET 請求（避免 CORS 問題）
        const segmentNumber = currentPipeline.segments.length + 1;
        const result = await apiCall('saveSegment', { pipelineId: currentPipeline.id, status: '未施工', diameter: diameter, method: method, segmentNumber: segmentNumber, startDistance: start, endDistance: end });
        
        console.log('API 回應:', result);
        
        if (result.success) {
            showToast('段落儲存成功：' + start + 'm - ' + end + 'm（' + method + '）', 'success');
            map.closePopup();
            
            // 重新載入這個工程的進度
            console.log('重新載入工程進度...');
            const progressData = await apiCall('getProgress', { pipelineId: currentPipeline.id });
            
            currentPipeline.segments = parseBranchIndexFromSegments(progressData.segments || []);
            console.log('更新後段落數:', currentPipeline.segments.length);
            
            // 重新顯示工程
            showPipelineDetail(currentPipeline.id);
        } else {
            showToast('儲存失敗：' + (result.error || '未知錯誤'), 'error');
            btn.textContent = originalText;
            btn.disabled = false;
        }
    } catch (error) {
        showToast('儲存失敗：' + error.message, 'error');
        console.error('儲存錯誤:', error);
        btn.textContent = originalText;
        btn.disabled = false;
    }
};

