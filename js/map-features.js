// ========== 段落右鍵選單功能 ==========

function showSegmentContextMenu(e, segment, color) {
    L.DomEvent.stopPropagation(e);
    L.DomEvent.preventDefault(e);
    
    const segLength = segment.endDistance - segment.startDistance;
    const numSmallSegments = Math.ceil(segLength / 10);
    
    // 計算完工狀態
    const smallSegmentsStatus = segment.smallSegments || '';
    const statusArray = smallSegmentsStatus.split(',').map(s => s.trim());
    let completedCount = 0;
    for (let i = 0; i < numSmallSegments; i++) {
        const statusValue = statusArray[i] || '0';
        if (statusValue !== '0' && statusValue.trim() !== '') {
            completedCount++;
        }
    }
    
    const methodLabel = [segment.diameter, segment.pipeType, segment.method].filter(Boolean).join(' ');
    
    L.popup()
        .setLatLng(e.latlng)
        .setContent(`
            <div class="popup-title">段落 ${segment.segmentNumber}</div>
            <div class="popup-info">📏 ${segment.startDistance}m - ${segment.endDistance}m (${Math.round(segLength)}m)</div>
            <div class="popup-info">⚙️ ${methodLabel}</div>
            <div class="popup-info">📊 完工：${completedCount}/${numSmallSegments} 個小段</div>
            <div style="margin-top: 12px; display: flex; flex-direction: column; gap: 8px;">
                <button class="popup-button" onclick="markWholeSegmentComplete('${segment.segmentNumber}')">
                    ✓ 標記整段完工
                </button>
                <button class="popup-button" onclick="markWholeSegmentIncomplete('${segment.segmentNumber}')" style="background: #e74c3c;">
                    ❌ 標記整段未完工
                </button>
            </div>
        `)
        .openOn(map);
}

// 標記整個段落為完工
window.markWholeSegmentComplete = async function(segmentNumber) {
    if (!requireLogin()) return;
    map.closePopup();
    const segment = currentPipeline.segments.find(s => s.segmentNumber == segmentNumber);
    if (!segment) {
        showToast('找不到段落！', 'error');
        return;
    }
    
    const segLength = segment.endDistance - segment.startDistance;
    const numSmallSegments = Math.ceil(segLength / 10);
    
    const confirmed = await showConfirm({ title: '整段標記完工', message: `確定要將段落 ${segmentNumber} 的全部 ${numSmallSegments} 個小段標記為完工嗎？`, okText: '全段完工', icon: '✅' });
    if (!confirmed) return;
    
    // 🚀 Optimistic UI：先立即更新所有小段的視覺
    const visualUpdates = [];
    for (let i = 0; i < numSmallSegments; i++) {
        visualUpdates.push({
            segmentNumber: segmentNumber,
            smallIndex: i,
            isCompleted: true
        });
    }
    batchUpdateSmallSegmentVisuals(visualUpdates);
    
    // 同步更新 segment.smallSegments，確保後續點擊小段時狀態正確
    const _today = new Date();
    const _sv = _today.getFullYear() + '-' + String(_today.getMonth()+1).padStart(2,'0') + '-' + String(_today.getDate()).padStart(2,'0');
    segment.smallSegments = new Array(numSmallSegments).fill(_sv).join(',');
    
    console.log('🔄 背景儲存中...');
    
    try {
        // 取得今天日期
        const today = new Date();
        const year = today.getFullYear();
        const month = String(today.getMonth() + 1).padStart(2, '0');
        const day = String(today.getDate()).padStart(2, '0');
        const statusValue = `${year}-${month}-${day}`;
        
        // 建立完整的狀態陣列
        const statusArray = new Array(numSmallSegments).fill(statusValue);
        const statusString = statusArray.join(',');
        
        // 一次性更新整個段落
        const result = await apiCall('updateWholeSegment', { pipelineId: currentPipeline.id, statusString: statusString, segmentNumber: segmentNumber });
        
        if (!result.success) {
            throw new Error(result.error || '更新失敗');
        }
        
        console.log('✅ 背景儲存完成');
        
        // 清空選取陣列
        selectedSmallSegments = [];
        lastClickedSmallSegment = null;
        
        // 🚀 效能優化：不重繪地圖,只更新資料和統計面板
        const progressData = await apiCall('getProgress', { pipelineId: currentPipeline.id });
        
        if (progressData.segments) {
            const segments = parseBranchIndexFromSegments(progressData.segments);
            const pipelineIndex = allPipelines.findIndex(p => p.id === currentPipeline.id);
            if (pipelineIndex !== -1) {
                allPipelines[pipelineIndex].segments = segments;
            }
            currentPipeline.segments = segments;
        }
        
        showStatsPanel();
        // 即時更新地圖 label：完工 = 全段長度
        const _segLen = segment.endDistance - segment.startDistance;
        updateSegmentLabel(segmentNumber, _segLen, _segLen);
        map.closePopup();
        console.log('✅ 段落標記完成！');
    } catch (error) {
        // 發生錯誤時回退視覺狀態
        console.error('❌ 儲存失敗,回退視覺狀態:', error.message);
        const rollbackUpdates = visualUpdates.map(u => ({
            ...u,
            isCompleted: false
        }));
        batchUpdateSmallSegmentVisuals(rollbackUpdates);
        showToast('更新失敗：' + error.message, 'error');
    }
};

// 標記整個段落為未完工
window.markWholeSegmentIncomplete = async function(segmentNumber) {
    if (!requireLogin()) return;
    map.closePopup();
    const segment = currentPipeline.segments.find(s => s.segmentNumber == segmentNumber);
    if (!segment) {
        showToast('找不到段落！', 'error');
        return;
    }
    
    const segLength = segment.endDistance - segment.startDistance;
    const numSmallSegments = Math.ceil(segLength / 10);
    
    const confirmed = await showConfirm({ title: '整段取消完工', message: `確定要取消段落 ${segmentNumber} 的全部 ${numSmallSegments} 個小段的完工狀態嗎？`, okText: '取消完工', danger: true });
    if (!confirmed) return;
    
    // 🚀 Optimistic UI：先立即更新所有小段的視覺
    const visualUpdates = [];
    for (let i = 0; i < numSmallSegments; i++) {
        visualUpdates.push({
            segmentNumber: segmentNumber,
            smallIndex: i,
            isCompleted: false
        });
    }
    batchUpdateSmallSegmentVisuals(visualUpdates);
    
    // 同步更新 segment.smallSegments，確保後續點擊小段時狀態正確
    segment.smallSegments = new Array(numSmallSegments).fill('0').join(',');
    
    console.log('🔄 背景儲存中...');
    
    try {
        // 建立完整的狀態陣列（全部為 0）
        const statusArray = new Array(numSmallSegments).fill('0');
        const statusString = statusArray.join(',');
        
        // 一次性更新整個段落
        const result = await apiCall('updateWholeSegment', { pipelineId: currentPipeline.id, statusString: statusString, segmentNumber: segmentNumber });
        
        if (!result.success) {
            throw new Error(result.error || '更新失敗');
        }
        
        console.log('✅ 背景儲存完成');
        
        // 清空選取陣列
        selectedSmallSegments = [];
        lastClickedSmallSegment = null;
        
        // 🚀 效能優化：不重繪地圖,只更新資料和統計面板
        const progressData = await apiCall('getProgress', { pipelineId: currentPipeline.id });
        
        if (progressData.segments) {
            const segments = parseBranchIndexFromSegments(progressData.segments);
            const pipelineIndex = allPipelines.findIndex(p => p.id === currentPipeline.id);
            if (pipelineIndex !== -1) {
                allPipelines[pipelineIndex].segments = segments;
            }
            currentPipeline.segments = segments;
        }
        
        showStatsPanel();
        // 即時更新地圖 label：未完工 = 0m
        updateSegmentLabel(segmentNumber, 0, segment.endDistance - segment.startDistance);
        map.closePopup();
        console.log('✅ 段落標記完成！');
    } catch (error) {
        // 發生錯誤時回退視覺狀態
        console.error('❌ 儲存失敗,回退視覺狀態:', error.message);
        const rollbackUpdates = visualUpdates.map(u => ({
            ...u,
            isCompleted: true
        }));
        batchUpdateSmallSegmentVisuals(rollbackUpdates);
        showToast('更新失敗：' + error.message, 'error');
    }
};

function showSmallSegmentPopup(latlng, segment, smallIndex, smallStart, smallEnd, isCompleted) {
    const statusIcon = isCompleted ? '🟢' : '⚪';
    
    const smallSegmentsStatus = segment.smallSegments || '';
    const statusArray = smallSegmentsStatus.split(',').map(s => s.trim());
    const statusValue = statusArray[smallIndex] || '0';
    
    // 取得小段自己的管線資料（優先用 smallSegmentDetails，否則繼承大段）
    let smallDiameter = segment.diameter || '未設定';
    let smallPipeType = segment.pipeType || '未設定';
    let smallMethod = segment.method || '未設定';
    
    if (segment.smallSegmentDetails && segment.smallSegmentDetails[smallIndex]) {
        const detail = segment.smallSegmentDetails[smallIndex];
        smallDiameter = detail.diameter || segment.diameter || '未設定';
        smallPipeType = detail.pipe_type || segment.pipeType || '未設定';
        smallMethod = detail.method || segment.method || '未設定';
    }
    
    let statusText = '未完工';
    if (isCompleted) {
        if (statusValue === '1') {
            statusText = '已完工';
        } else if (statusValue.includes('-')) {
            statusText = `完工日期：${statusValue}`;
        } else {
            statusText = '已完工';
        }
    }
    
    const popup = L.popup()
        .setLatLng(latlng)
        .setContent(`
            <div class="popup-title">小段 #${smallIndex + 1}</div>
            <div class="popup-info">📍 位置：${smallStart}m - ${smallEnd}m (${smallEnd - smallStart}m)</div>
            <div class="popup-info">🔧 管徑：${smallDiameter}</div>
            <div class="popup-info">🔩 管種：${smallPipeType}</div>
            <div class="popup-info">⚙️ 施工方式：${smallMethod}</div>
            <div class="popup-info">📊 狀態：${statusText} ${statusIcon}</div>
            <div style="font-size: 11px; color: #666; margin-top: 8px; padding-top: 8px; border-top: 1px solid #eee;">
                所屬段落：段落${segment.segmentNumber} (${segment.startDistance}-${segment.endDistance}m)
            </div>
            <button class="popup-button" onclick="toggleSmallSegment(&quot;${segment.segmentNumber}&quot;, ${smallIndex}, ${!isCompleted})">
                ${isCompleted ? '❌ 標記未完工' : '✓ 標記完工'}
            </button>
            <button class="popup-button" style="background:#ff9800;margin-top:4px;" onclick="editSmallSegmentInfo(&quot;${segment.segmentNumber}&quot;, ${smallIndex}, &quot;${smallDiameter}&quot;, &quot;${smallPipeType}&quot;, &quot;${smallMethod}&quot;)">
                ✏️ 編輯管線資料
            </button>
            ${permitButtonHtml(latlng)}
        `)
        .openOn(map);
}

// 編輯小段管線資料
window.editSmallSegmentInfo = function(segmentNumber, smallIndex, currentDiameter, currentPipeType, currentMethod) {
    map.closePopup();
    
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;';
    
    overlay.innerHTML = `
        <div style="background:white;padding:24px;border-radius:12px;width:320px;box-shadow:0 8px 32px rgba(0,0,0,0.2);">
            <div style="font-size:16px;font-weight:600;margin-bottom:16px;color:#333;">✏️ 編輯小段 #${smallIndex + 1} 管線資料</div>
            
            <div style="margin-bottom:12px;">
                <label style="display:block;font-size:13px;color:#555;margin-bottom:4px;">管徑</label>
                <input type="text" id="editSmallDiameter" value="${currentDiameter !== '未設定' ? currentDiameter : ''}" placeholder="例如：2200" 
                    style="width:100%;padding:8px;border:1px solid #ddd;border-radius:6px;font-size:14px;">
            </div>
            
            <div style="margin-bottom:12px;">
                <label style="display:block;font-size:13px;color:#555;margin-bottom:4px;">管種</label>
                <select id="editSmallPipeType" style="width:100%;padding:8px;border:1px solid #ddd;border-radius:6px;font-size:14px;background:white;">
                    <option value="DIP" ${currentPipeType === 'DIP' ? 'selected' : ''}>DIP</option>
                    <option value="PVC" ${currentPipeType === 'PVC' ? 'selected' : ''}>PVC</option>
                    <option value="HDPE" ${currentPipeType === 'HDPE' ? 'selected' : ''}>HDPE</option>
                    <option value="鋼管" ${currentPipeType === '鋼管' ? 'selected' : ''}>鋼管</option>
                </select>
            </div>
            
            <div style="margin-bottom:20px;">
                <label style="display:block;font-size:13px;color:#555;margin-bottom:4px;">施工方式</label>
                <select id="editSmallMethod" style="width:100%;padding:8px;border:1px solid #ddd;border-radius:6px;font-size:14px;background:white;">
                    <option value="埋設" ${currentMethod === '埋設' ? 'selected' : ''}>埋設</option>
                    <option value="推進" ${currentMethod === '推進' ? 'selected' : ''}>推進</option>
                    <option value="水管橋" ${currentMethod === '水管橋' ? 'selected' : ''}>水管橋</option>
                    <option value="潛鑽" ${currentMethod === '潛鑽' ? 'selected' : ''}>潛鑽</option>
                    <option value="潛盾" ${currentMethod === '潛盾' ? 'selected' : ''}>潛盾</option>
                    <option value="隧道" ${currentMethod === '隧道' ? 'selected' : ''}>隧道</option>
                    <option value="其他" ${currentMethod === '其他' ? 'selected' : ''}>其他</option>
                </select>
            </div>
            
            <div style="display:flex;gap:10px;">
                <button onclick="submitEditSmallSegmentInfo('${segmentNumber}', ${smallIndex})" 
                    style="flex:1;padding:10px;background:#4CAF50;color:white;border:none;border-radius:6px;cursor:pointer;font-weight:600;">
                    💾 儲存
                </button>
                <button onclick="this.closest('div').parentElement.remove()" 
                    style="padding:10px 16px;background:#f5f5f5;border:none;border-radius:6px;cursor:pointer;">
                    取消
                </button>
            </div>
        </div>
    `;
    
    document.body.appendChild(overlay);
    overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };
};

window.submitEditSmallSegmentInfo = async function(segmentNumber, smallIndex) {
    const diameter = document.getElementById('editSmallDiameter').value.trim();
    const pipeType = document.getElementById('editSmallPipeType').value;
    const method = document.getElementById('editSmallMethod').value;
    
    if (!diameter) {
        showToast('請輸入管徑', 'warning');
        return;
    }
    
    try {
        const result = await apiCall('updateSmallSegmentInfo', {
            pipelineId: currentPipeline.id,
            segmentNumber: segmentNumber,
            smallIndex: smallIndex,
            diameter: diameter,
            pipeType: pipeType,
            method: method,
        });
        
if (result.success) {
    const seg = currentPipeline.segments.find(s => String(s.segmentNumber) === String(segmentNumber));
    if (seg && seg.smallSegmentDetails && seg.smallSegmentDetails[smallIndex]) {
        seg.smallSegmentDetails[smallIndex].diameter = diameter;
        seg.smallSegmentDetails[smallIndex].pipe_type = pipeType;
        seg.smallSegmentDetails[smallIndex].method = method;
    }
    document.querySelectorAll('div[style*="inset:0"]').forEach(el => el.remove());
    showStatsPanel();
    showPipelineDetail(currentPipeline.id, true);
    showToast('小段資料已更新', 'success');
}
    } catch (error) {
        showToast('更新失敗：' + error.message, 'error');
    }
};

// 切換小段狀態
window.toggleSmallSegment = async function(segmentNumber, smallIndex, newStatus) {
    if (!requireLogin()) return;
    console.log('========== 切換小段 DEBUG ==========');
    console.log('currentPipeline:', currentPipeline);
    console.log('currentPipeline.id:', currentPipeline ? currentPipeline.id : 'currentPipeline is null');
    console.log('currentPipeline.segments:', currentPipeline ? currentPipeline.segments : 'currentPipeline is null');
    console.log('segmentNumber:', segmentNumber, 'type:', typeof segmentNumber);
    console.log('smallIndex:', smallIndex, 'type:', typeof smallIndex);
    console.log('newStatus:', newStatus);
    console.log('=====================================');
    
    if (!currentPipeline) {
        showToast('錯誤：目前沒有選擇工程！', 'error');
        return;
    }
    
    if (!currentPipeline.id) {
        showToast('錯誤：工程 ID 不存在！', 'error');
        console.error('currentPipeline 物件:', currentPipeline);
        return;
    }
    
    console.log(`切換小段: 段落${segmentNumber}, 小段${smallIndex}, 新狀態=${newStatus ? '完工' : '未完工'}`);
    console.log('工程ID:', currentPipeline.id);
    
    // 檢查段落是否存在
    const segment = currentPipeline.segments.find(s => s.segmentNumber == segmentNumber);
    if (!segment) {
        showToast('找不到段落 #' + segmentNumber, 'error');
        console.error('找不到段落', segmentNumber, '可用段落:', currentPipeline.segments.map(s => s.segmentNumber));
        return;
    }
    
    try {
        // 🆕 如果是標記完工，使用今天日期；如果取消完工，使用 "0"
        let statusValue;
        if (newStatus) {
            const today = new Date();
            const year = today.getFullYear();
            const month = String(today.getMonth() + 1).padStart(2, '0');
            const day = String(today.getDate()).padStart(2, '0');
            statusValue = `${year}-${month}-${day}`;
        } else {
            statusValue = '0';
        }
        
        // 🚀 Optimistic UI：先立即更新視覺，背景再存檔
        updateSmallSegmentVisual(segmentNumber, smallIndex, newStatus);
        // 同步更新 segment.smallSegments 字串，確保後續點擊判斷正確
        if (segment) {
            const arr = (segment.smallSegments || '').split(',').map(s => s.trim());
            while (arr.length <= smallIndex) arr.push('0');
            arr[smallIndex] = statusValue;
            segment.smallSegments = arr.join(',');
        }
        
        const result = await apiCall('updateSmallSegment', { pipelineId: currentPipeline.id, segmentNumber: segmentNumber, smallIndex: smallIndex, status: statusValue });
        
        if (result.success) {
            map.closePopup();
            
            // 🚀 Optimistic UI 已在前面做了，不需要重繪地圖
            // 只更新本地資料和統計面板
            const progressData = await apiCall('getProgress', { pipelineId: currentPipeline.id });
            
            if (progressData.segments) {
                const segments = parseBranchIndexFromSegments(progressData.segments);
                const pipelineIndex = allPipelines.findIndex(p => p.id === currentPipeline.id);
                if (pipelineIndex !== -1) allPipelines[pipelineIndex].segments = segments;
                currentPipeline.segments = segments;
                
                // 更新地圖 label（不重繪整個地圖）
                const seg = segments.find(s => String(s.segmentNumber) === String(segmentNumber));
                if (seg) {
                    const segLen = seg.endDistance - seg.startDistance;
                    const numSmall = Math.ceil(segLen / 10);
                    const statusArr = (seg.smallSegments || '').split(',').map(s => s.trim());
                    let completed = 0;
                    for (let i = 0; i < numSmall; i++) {
                        const v = statusArr[i] || '0';
                        if (v !== '0' && v !== '') completed += Math.min(10, segLen - i * 10);
                    }
                    updateSegmentLabel(segmentNumber, completed, segLen);
                }
            }
            
            showStatsPanel();
        } else {
            // 失敗：回退視覺狀態
            updateSmallSegmentVisual(segmentNumber, smallIndex, !newStatus);
            if (segment) {
                const arr = (segment.smallSegments || '').split(',').map(s => s.trim());
                while (arr.length <= smallIndex) arr.push('0');
                arr[smallIndex] = newStatus ? '0' : '1';
                segment.smallSegments = arr.join(',');
            }
            showToast('更新失敗：' + (result.error || '未知錯誤'), 'error');
        }
    } catch (error) {
        // 失敗：回退視覺狀態
        updateSmallSegmentVisual(segmentNumber, smallIndex, !newStatus);
        showToast('更新失敗：' + error.message, 'error');
        console.error('更新錯誤:', error);
    }
};

// ========== 地圖備註功能 ==========
let mapNotes = [];
let noteMarkers = [];
let segmentLabels = []; // 段落標籤陣列 [{marker, segmentNumber, color, methodLabel, segLength}]

// 更新地圖上特定段落的 label 文字
function updateSegmentLabel(segmentNumber, completedLength, segLength) {
    const item = segmentLabels.find(l => String(l.segmentNumber) === String(segmentNumber));
    if (!item) return;
    const newText = `${item.methodLabel} ${Math.round(completedLength)}m/${Math.round(item.segLength || segLength)}m`;
    item.marker.setIcon(L.divIcon({
        className: 'segment-label',
        html: `<div style="background:transparent;color:${readableTextColor(item.color)};padding:3px 6px;border-radius:3px;font-size:10px;font-weight:700;white-space:nowrap;border:none;pointer-events:none;text-shadow:-1px -1px 0 white,1px -1px 0 white,-1px 1px 0 white,1px 1px 0 white,0 0 3px white,0 0 3px white;">${newText}</div>`,
        iconSize: null,
        iconAnchor: [-50, 15]
    }));
}
let photoPreviewElement = null; // 照片預覽元素

// 顯示照片預覽
function showPhotoPreview(e, photoUrl, label) {
    // 移除舊的預覽
    hidePhotoPreview();
    
    // 創建預覽元素
    photoPreviewElement = document.createElement('div');
    photoPreviewElement.className = 'marker-photo-preview';
    
    const img = document.createElement('img');
    img.src = photoUrl;
    img.onerror = function() {
        hidePhotoPreview(); // 圖片載入失敗就隱藏
    };
    
    const labelDiv = document.createElement('div');
    labelDiv.className = 'marker-photo-preview-label';
    labelDiv.textContent = label;
    
    photoPreviewElement.appendChild(img);
    photoPreviewElement.appendChild(labelDiv);
    document.body.appendChild(photoPreviewElement);
    
    // 定位預覽框（在標記旁邊）
    const x = e.originalEvent.pageX + 15;
    const y = e.originalEvent.pageY - 100;
    
    photoPreviewElement.style.left = x + 'px';
    photoPreviewElement.style.top = y + 'px';
}

// 隱藏照片預覽
function hidePhotoPreview() {
    if (photoPreviewElement) {
        photoPreviewElement.remove();
        photoPreviewElement = null;
    }
}

// 載入地圖備註
async function loadMapNotes() {
    try {
        // 如果有選擇工程，只載入該工程的備註
        const params = {};
        if (currentPipeline && currentPipeline.id) {
            params.pipelineId = currentPipeline.id;
        }
        
        const result = await apiCall('getMapNotes', params);
        
        if (result.notes) {
            mapNotes = result.notes;
            displayMapNotes();
        }
    } catch (error) {
        reportLoadFail('mapNotes', error, '地圖備註');
    }
}

// 顯示地圖備註
function displayMapNotes() {
    // 清除舊的標記
    noteMarkers.forEach(marker => map.removeLayer(marker));
    noteMarkers = [];
    
    // 只在詳細檢視模式（有選擇工程時）才顯示備註
    if (!currentPipeline || !currentPipeline.id) {
        return;
    }
    
    // 顯示備註（加入前端二次過濾，確保只顯示當前工程的備註）
    mapNotes.forEach(note => {
        // 🔒 前端二次過濾：只顯示 pipelineId 符合的備註
        if (note.pipelineId && note.pipelineId !== currentPipeline.id) {
            console.log('過濾掉不符的備註:', note.id, '工程ID:', note.pipelineId);
            return; // 跳過不符的備註
        }
        
        // 判斷是否為節點（text 以 __node__ 開頭）
        const isNode = note.text && note.text.startsWith('__node__');
        const nodeName = isNode ? note.text.replace('__node__', '').split('\n')[0].trim() : '';
        const noteIcon = isNode
            ? L.divIcon({
                className: 'note-marker-custom',
                html: `<div style="background:#3f51b5;color:white;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:bold;white-space:nowrap;cursor:pointer;box-shadow:0 2px 5px rgba(0,0,0,0.3);border:2px solid white;line-height:20px;">${nodeName}</div>`,
                iconSize: null,
                iconAnchor: [0, 10],
                popupAnchor: [0, -14]
            })
            : L.divIcon({
                className: 'note-marker-custom',
                html: `<div style="color:#FF0000;font-size:24px;text-shadow:0 2px 4px rgba(0,0,0,0.5),0 0 3px white;display:flex;align-items:center;justify-content:center;cursor:pointer;">⭐</div>`,
                iconSize: [24, 24],
                iconAnchor: [12, 12],
                popupAnchor: [0, -12]
            });
        const marker = L.marker([note.lat, note.lng], { icon: noteIcon }).addTo(map);
        
        // 懸停預覽照片
        if (note.photo) {
            marker.on('mouseover', function(e) {
                showPhotoPreview(e, note.photo, isNode ? ('📍 ' + nodeName) : '⭐ 備註');
            });
            marker.on('mouseout', function() {
                hidePhotoPreview();
            });
        }
        
        const noteBodyText = isNode
            ? note.text.replace('__node__', '').replace(nodeName, '').replace(/^\n/, '').trim()
            : (note.text || '');
        marker.bindPopup(`
            <div style="min-width: 240px; max-width: 300px;" id="note-popup-${note.id}">
                <div style="font-weight: bold; margin-bottom: 8px; color: ${isNode ? '#3f51b5' : '#FF0000'};">${isNode ? '📍 ' + nodeName : '⭐ 備註'}</div>
                ${note.photo ? `<img src="${note.photo}" onclick="window.open('${note.photo}', '_blank')" style="width: 100%; max-height: 200px; object-fit: cover; border-radius: 4px; margin-bottom: 8px; border: 1px solid #ddd; cursor: pointer;" title="點擊放大查看">` : ''}
                
                <!-- 檢視模式 -->
                <div id="note-view-${note.id}">
                    ${isNode ? `<div style="font-size:12px;color:#555;margin-bottom:6px;"><b>節點名稱：</b>${nodeName}</div>` : ''}
                    ${noteBodyText ? `<div style="margin-bottom: 8px; white-space: pre-wrap; font-size:13px;">${noteBodyText}</div>` : ''}
                    <div style="font-size: 11px; color: #999; border-top: 1px solid #eee; padding-top: 5px; margin-top: 5px;">${note.creator || '未知'} · ${note.timestamp || ''}</div>
                    <div style="display: flex; gap: 5px; margin-top: 8px;">
                        <button onclick="startEditNote('${note.id}', ${isNode})" style="flex: 1; padding: 6px 8px; background: ${isNode ? '#3f51b5' : '#FFC107'}; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 11px;">✏️ 編輯</button>
                        <button onclick="deleteMapNote('${note.id}')" style="flex: 1; padding: 6px 8px; background: #f44336; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 11px;">🗑️ 刪除</button>
                    </div>
                </div>
                
                <!-- 編輯模式 -->
                <div id="note-edit-${note.id}" style="display:none;">
                    ${isNode ? `<div style="font-size:12px;color:#555;margin-bottom:4px;"><b>節點名稱</b></div>
                    <input id="note-nodename-${note.id}" value="${nodeName}" style="width:100%;padding:6px;border:2px solid #3f51b5;border-radius:4px;margin-bottom:8px;box-sizing:border-box;font-weight:bold;font-size:13px;">` : ''}
                    <div style="font-size:12px;color:#555;margin-bottom:4px;"><b>${isNode ? '備註（選填）' : '備註內容'}</b></div>
                    <textarea id="note-text-edit-${note.id}" style="width: 100%; height: 70px; padding: 6px; border: 1px solid #ddd; border-radius: 4px; resize: vertical; font-family: inherit; font-size: 13px; box-sizing: border-box;">${noteBodyText}</textarea>
                    <div style="display: flex; gap: 5px; margin-top: 8px;">
                        <button onclick="saveEditNote('${note.id}', ${isNode})" style="flex: 1; padding: 6px 8px; background: #4CAF50; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 11px;">💾 儲存</button>
                        <button onclick="cancelEditNote('${note.id}')" style="flex: 1; padding: 6px 8px; background: #e0e0e0; color: #666; border: none; border-radius: 4px; cursor: pointer; font-size: 11px;">取消</button>
                    </div>
                </div>
            </div>
        `);
        
        noteMarkers.push(marker);
    });
    applyMarkerVisibility();
}

// 顯示新增備註彈窗
function showAddNotePopup(latlng) {
    const popup = L.popup()
        .setLatLng(latlng)
        .setContent(`
            <div style="min-width: 280px;">
                <div style="font-weight: bold; margin-bottom: 10px; color: #FFC107;">📝 新增地圖標記</div>
                
                <div style="display:flex;gap:6px;margin-bottom:10px;">
                    <button id="btn_type_note" onclick="switchNoteType('note')" style="flex:1;padding:6px;border:2px solid #FFC107;border-radius:6px;background:#FFC107;color:white;font-size:12px;cursor:pointer;font-weight:bold;">⭐ 備註</button>
                    <button id="btn_type_node" onclick="switchNoteType('node')" style="flex:1;padding:6px;border:2px solid #ddd;border-radius:6px;background:white;color:#666;font-size:12px;cursor:pointer;">📍 節點</button>
                </div>
                
                <div id="node_name_row" style="display:none;margin-bottom:8px;">
                    <input type="text" id="nodeName" placeholder="節點名稱（如：節點1）" style="width:100%;padding:8px;border:2px solid #3f51b5;border-radius:4px;box-sizing:border-box;font-weight:bold;">
                </div>
                
                <textarea id="noteText" placeholder="備註內容（選填）..." style="width: 100%; height: 70px; padding: 8px; border: 1px solid #ddd; border-radius: 4px; resize: vertical; font-family: inherit; box-sizing:border-box;"></textarea>
                <input type="text" id="noteCreator" placeholder="建立者名稱（選填）" style="width: 100%; padding: 8px; margin-top: 8px; border: 1px solid #ddd; border-radius: 4px; box-sizing:border-box;">
                
                <div style="margin-top: 10px;">
                    <label style="display: block; margin-bottom: 5px; font-size: 13px; color: #666;">📷 上傳照片（選填）</label>
                    <input type="file" id="notePhoto" accept="image/*" style="width: 100%; padding: 5px; border: 1px solid #ddd; border-radius: 4px; font-size: 12px;">
                    <div id="photoPreview" style="margin-top: 8px;"></div>
                </div>
                
                <button onclick="saveMapNote(${latlng.lat}, ${latlng.lng})" style="width: 100%; margin-top: 10px; padding: 10px; background: #FFC107; color: white; border: none; border-radius: 6px; cursor: pointer; font-weight: bold;">
                    💾 儲存
                </button>
                <button onclick="map.closePopup()" style="width: 100%; margin-top: 5px; padding: 8px; background: #e0e0e0; color: #666; border: none; border-radius: 6px; cursor: pointer;">
                    取消
                </button>
            </div>
        `)
        .openOn(map);
    
    // 監聽照片選擇
    setTimeout(() => {
        const photoInput = document.getElementById('notePhoto');
        if (photoInput) {
            photoInput.addEventListener('change', function(e) {
                const file = e.target.files[0];
                if (file) {
                    const reader = new FileReader();
                    reader.onload = function(e) {
                        const preview = document.getElementById('photoPreview');
                        if (preview) {
                            preview.innerHTML = `<img src="${e.target.result}" style="max-width: 100%; max-height: 150px; border-radius: 4px; border: 1px solid #ddd;">`;
                        }
                    };
                    reader.readAsDataURL(file);
                }
            });
        }
    }, 100);
}

// 切換備註/節點類型
window._noteType = 'note';
window.switchNoteType = function(type) {
    window._noteType = type;
    const isNode = type === 'node';
    document.getElementById('node_name_row').style.display = isNode ? 'block' : 'none';
    document.getElementById('btn_type_note').style.cssText = 
        isNode ? 'flex:1;padding:6px;border:2px solid #ddd;border-radius:6px;background:white;color:#666;font-size:12px;cursor:pointer;'
               : 'flex:1;padding:6px;border:2px solid #FFC107;border-radius:6px;background:#FFC107;color:white;font-size:12px;cursor:pointer;font-weight:bold;';
    document.getElementById('btn_type_node').style.cssText = 
        isNode ? 'flex:1;padding:6px;border:2px solid #3f51b5;border-radius:6px;background:#3f51b5;color:white;font-size:12px;cursor:pointer;font-weight:bold;'
               : 'flex:1;padding:6px;border:2px solid #ddd;border-radius:6px;background:white;color:#666;font-size:12px;cursor:pointer;';
    const noteText = document.getElementById('noteText');
    if (noteText) noteText.placeholder = isNode ? '備註內容（選填）...' : '輸入備註內容...';
};

// 壓縮照片
async function compressImageForNote(file, maxWidth = 1200, quality = 0.8) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                // 計算壓縮後的尺寸
                let width = img.width;
                let height = img.height;
                
                if (width > maxWidth) {
                    height = (height * maxWidth) / width;
                    width = maxWidth;
                }
                
                // 創建 canvas 進行壓縮
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                
                // 轉換成 base64（JPEG 格式，品質 0.8）
                const compressedBase64 = canvas.toDataURL('image/jpeg', quality);
                
                console.log('原始檔案大小:', (file.size / 1024).toFixed(2), 'KB');
                console.log('壓縮後大小:', (compressedBase64.length * 0.75 / 1024).toFixed(2), 'KB');
                
                resolve(compressedBase64);
            };
            img.onerror = reject;
            img.src = e.target.result;
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

// 儲存地圖備註
window.saveMapNote = async function(lat, lng) {
    if (!requireLogin()) return;
    if (!requireLogin()) return;
    const isNode = window._noteType === 'node';
    const rawText = document.getElementById('noteText').value.trim();
    const nodeName = isNode ? (document.getElementById('nodeName') ? document.getElementById('nodeName').value.trim() : '') : '';
    
    if (isNode && !nodeName) {
        showToast('請輸入節點名稱', 'warning');
        return;
    }
    if (!isNode && !rawText) {
        showToast('請輸入備註內容', 'warning');
        return;
    }
    
    // 節點：text = __node__節點名稱\n備註文字；備註：text = 原始文字
    const text = isNode ? ('__node__' + nodeName + (rawText ? '\n' + rawText : '')) : rawText;
    const creator = document.getElementById('noteCreator').value.trim() || '匿名';
    const photoInput = document.getElementById('notePhoto');
    
    // 儲存後重設類型
    window._noteType = 'note';
    
    let photoBase64 = '';
    
    // 處理照片
    if (photoInput && photoInput.files && photoInput.files[0]) {
        const file = photoInput.files[0];
        
        try {
            // 壓縮照片（照片存 Google Drive，不受字元限制，品質可以好一點）
            console.log('開始壓縮照片...');
            photoBase64 = await compressImageForNote(file, 1600, 0.85);
            
            // 超過 3MB 再壓一次
            if (photoBase64.length > 3 * 1024 * 1024) {
                console.log('照片仍然太大，降低品質重新壓縮...');
                photoBase64 = await compressImageForNote(file, 1200, 0.75);
            }
            
            console.log('照片壓縮完成！大小：' + Math.round(photoBase64.length / 1024) + 'KB');
        } catch (error) {
            console.error('照片壓縮失敗:', error);
            showToast('照片處理失敗，備註文字已繼續儲存', 'warning');
            photoBase64 = '';
        }
    }
    
    try {
        const result = await apiCall('addMapNote', {
                lat: lat, lng: lng, text: text, creator: creator,
                pipelineId: currentPipeline ? currentPipeline.id : ''
            }, { body: { photo: photoBase64 }, errorPrefix: '新增失敗' });
        map.closePopup();
        await loadMapNotes();
        showToast('備註已新增！', 'success');
    } catch (error) {
        showToast('新增失敗：' + error.message, 'error');
        console.error('新增備註錯誤:', error);
    }
};

// 刪除地圖備註
window.deleteMapNote = async function(noteId) {
    if (!requireLogin()) return;
    if (!requireLogin()) return;
    if (!await showConfirm({ title: '刪除備註', message: '確定要刪除這個備註嗎？', okText: '刪除', danger: true })) {
        return;
    }
    
    try {
        const result = await apiCall('deleteMapNote', { noteId: noteId });
        
        if (result.success) {
            map.closePopup();
            await loadMapNotes();
            showToast('備註已刪除！', 'success');
        } else {
            showToast('刪除失敗：' + (result.error || '未知錯誤'), 'error');
        }
    } catch (error) {
        showToast('刪除失敗：' + error.message, 'error');
        console.error('刪除備註錯誤:', error);
    }
};
// 切換備註為編輯模式
window.startEditNote = function(noteId, isNode) {
    document.getElementById('note-view-' + noteId).style.display = 'none';
    document.getElementById('note-edit-' + noteId).style.display = 'block';
    const editEl = document.getElementById('note-text-edit-' + noteId);
    if (editEl) editEl.focus();
};

// 取消編輯
window.cancelEditNote = function(noteId) {
    document.getElementById('note-view-' + noteId).style.display = 'block';
    document.getElementById('note-edit-' + noteId).style.display = 'none';
};

// 儲存編輯後的備註
window.saveEditNote = async function(noteId, isNode) {
    if (!requireLogin()) return;
    if (!requireLogin()) return;
    const bodyText = (document.getElementById('note-text-edit-' + noteId) ? document.getElementById('note-text-edit-' + noteId).value.trim() : '');
    let newText;
    if (isNode) {
        const nodeNameEl = document.getElementById('note-nodename-' + noteId);
        const newNodeName = nodeNameEl ? nodeNameEl.value.trim() : '';
        if (!newNodeName) { showToast('節點名稱不能為空', 'warning'); return; }
        newText = '__node__' + newNodeName + (bodyText ? '\n' + bodyText : '');
    } else {
        if (!bodyText) { showToast('備註內容不能為空', 'warning'); return; }
        newText = bodyText;
    }
    
    try {
        const result = await apiCall('updateMapNote', { noteId: noteId, text: newText });
        
        if (result.success) {
            map.closePopup();
            await loadMapNotes();
            showToast(isNode ? '節點已更新！' : '備註已更新！', 'success');
        } else {
            showToast('更新失敗：' + (result.error || '未知錯誤'), 'error');
        }
    } catch (error) {
        showToast('更新失敗：' + error.message, 'error');
    }
};

// ========== 地圖備註功能結束 ==========
// ========== 右鍵選單 ==========
window.showRightClickMenu = function(latlng, clientX, clientY) {
    // 移除舊選單
    const old = document.getElementById('rightClickMenu');
    if (old) old.remove();
    
    const menu = document.createElement('div');
    menu.id = 'rightClickMenu';
    menu.style.cssText = 'position:fixed; left:' + clientX + 'px; top:' + clientY + 'px; background:white; border-radius:8px; box-shadow:0 4px 15px rgba(0,0,0,0.2); z-index:9999; overflow:hidden; min-width:160px;';
    const lat = latlng.lat;
    const lng = latlng.lng;
    const ganttRectItem = currentPipeline
        ? '<div class="rcm-item" style="border-top:2px solid #e8f5e9;background:#f9fffe;" onclick="closeRightClickMenu();startGanttRectSelect()">🗺️ <span>圈選建甘特</span></div>'
        : '';
    menu.innerHTML =
        '<div class="rcm-item" onclick="closeRightClickMenu();showAddNotePopup({lat:' + lat + ',lng:' + lng + '})">📝 <span>新增備註</span></div>' +
        '<div class="rcm-item" style="border-top:1px solid #f0f0f0;" onclick="closeRightClickMenu();showAddPanelPopup({lat:' + lat + ',lng:' + lng + '})">🔌 <span>新增配電盤/儀表箱</span></div>' +
        '<div class="rcm-item" style="border-top:1px solid #f0f0f0;" onclick="closeRightClickMenu();startDrawPermitZone()">🔴 <span>繪製挖掘許可範圍</span></div>' +
        ganttRectItem;
    
    document.body.appendChild(menu);
    
    // 點其他地方關閉
    setTimeout(() => {
        document.addEventListener('click', closeRightClickMenu, { once: true });
        map.once('click', closeRightClickMenu);
    }, 100);
}

window.closeRightClickMenu = function() {
    const menu = document.getElementById('rightClickMenu');
    if (menu) menu.remove();
}
// ========== 右鍵選單結束 ==========

// ========== 地圖便利貼功能 ==========
let stickyNotes = [];
let stickyRectangles = [];
let _stickyDrawing = false;
let _stickyStartLatLng = null;
let _stickyPreviewRect = null;

// 覆寫右鍵選單加入「新增便利貼」
window.showRightClickMenu = function(latlng, clientX, clientY) {
    const old = document.getElementById('rightClickMenu');
    if (old) old.remove();
    const menu = document.createElement('div');
    menu.id = 'rightClickMenu';
    menu.style.cssText = 'position:fixed;left:' + clientX + 'px;top:' + clientY + 'px;background:white;border-radius:8px;box-shadow:0 4px 15px rgba(0,0,0,0.2);z-index:9999;overflow:hidden;min-width:160px;';
    const lat = latlng.lat;
    const lng = latlng.lng;
    const ganttRectItem = currentPipeline
        ? '<div class="rcm-item" style="border-top:2px solid #e8f5e9;background:#f9fffe;" onclick="closeRightClickMenu();startGanttRectSelect()">🗺️ <span>圈選建甘特</span></div>'
        : '';
    // 大地圖（無 currentPipeline）只顯示便利貼
    if (!currentPipeline) {
        menu.innerHTML = '<div class="rcm-item" style="color:#b8860b;" onclick="closeRightClickMenu();startStickyNoteRect()">🟡 <span>新增便利貼</span></div>';
    } else {
        menu.innerHTML =
            '<div class="rcm-item" onclick="closeRightClickMenu();showAddNotePopup({lat:' + lat + ',lng:' + lng + '})">📝 <span>新增備註</span></div>' +
            '<div class="rcm-item" style="border-top:1px solid #f0f0f0;" onclick="closeRightClickMenu();showAddPanelPopup({lat:' + lat + ',lng:' + lng + '})">🔌 <span>新增配電盤/儀表箱</span></div>' +
            '<div class="rcm-item" style="border-top:1px solid #f0f0f0;" onclick="closeRightClickMenu();startDrawPermitZone()">🔴 <span>繪製挖掘許可範圍</span></div>' +
            '<div class="rcm-item" style="border-top:1px solid #f0f0f0;color:#b8860b;" onclick="closeRightClickMenu();startStickyNoteRect()">🟡 <span>新增便利貼</span></div>' +
            ganttRectItem +
            '<div class="rcm-item" style="border-top:2px solid #fff3e0;background:#fffaf7;" onclick="closeRightClickMenu();startCompleteRectSelect()">🏗️ <span>圈選更新完工</span></div>' +
            '<div class="rcm-item" style="border-top:1px solid #f0f0f0;background:#f7fbff;" onclick="closeRightClickMenu();startAttrsRectSelect()">📏 <span>圈選設定屬性</span></div>' +
            '<div class="rcm-item" style="border-top:1px solid #f0f0f0;" onclick="closeRightClickMenu();toggleMeasureMode()">📏 <span>測量距離</span></div>';
    }
    document.body.appendChild(menu);
    setTimeout(() => {
        document.addEventListener('click', closeRightClickMenu, { once: true });
        map.once('click', closeRightClickMenu);
    }, 100);
};

window.startStickyNoteRect = function() {
    if (_stickyDrawing) return;
    if (!currentUser) { showToast('便利貼需要登入後才能使用', 'warning'); return; }
    _stickyDrawing = true;
    _stickyStartLatLng = null;
    showToast('請在地圖上拖曳框選便利貼範圍', 'info', 4000);
    map.dragging.disable();
    map.getContainer().style.cursor = 'crosshair';
    map.once('mousedown', function(e) {
        _stickyStartLatLng = e.latlng;
        _stickyPreviewRect = L.rectangle(
            [_stickyStartLatLng, _stickyStartLatLng],
            { color: '#f5c518', weight: 2, fillColor: '#fffde7', fillOpacity: 0.4, dashArray: '6,4' }
        ).addTo(map);
        function onMove(ev) {
            if (_stickyPreviewRect) _stickyPreviewRect.setBounds(L.latLngBounds(_stickyStartLatLng, ev.latlng));
        }
        function onUp(ev) {
            map.off('mousemove', onMove);
            map.off('mouseup', onUp);
            map.dragging.enable();
            map.getContainer().style.cursor = '';
            _stickyDrawing = false;
            if (_stickyPreviewRect) { map.removeLayer(_stickyPreviewRect); _stickyPreviewRect = null; }
            const bounds = L.latLngBounds(_stickyStartLatLng, ev.latlng);
            const size = map.latLngToContainerPoint(bounds.getNorthEast())
                .distanceTo(map.latLngToContainerPoint(bounds.getSouthWest()));
            if (size < 20) { showToast('範圍太小，請重新框選', 'warning'); return; }
            showStickyNoteForm(bounds, null);
        }
        map.on('mousemove', onMove);
        map.on('mouseup', onUp);
    });
};

function showStickyNoteForm(bounds, existingNote) {
    const old = document.getElementById('_stickyForm');
    if (old) old.remove();
    const COLORS = [
        { bg: '#fffde7', border: '#f5c518', label: '黃' },
        { bg: '#e8f5e9', border: '#43a047', label: '綠' },
        { bg: '#e3f2fd', border: '#1e88e5', label: '藍' },
        { bg: '#fce4ec', border: '#e53935', label: '紅' },
        { bg: '#f3e5f5', border: '#8e24aa', label: '紫' },
    ];
    window._pendingStickyBounds = bounds;
    window._pendingStickyColors = COLORS;
    window._pendingStickySelColor = existingNote ? (existingNote.color || 0) : 0;
    window._editingStickyNote = existingNote || null;

    const backdrop = document.createElement('div');
    backdrop.id = '_stickyForm';
    backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.35);z-index:9990;display:flex;align-items:center;justify-content:center;';
    const selColor = window._pendingStickySelColor;
    backdrop.innerHTML =
        '<div style="background:white;border-radius:12px;padding:20px;width:320px;box-shadow:0 8px 30px rgba(0,0,0,0.25);">' +
        '<div style="font-size:15px;font-weight:bold;margin-bottom:12px;">🟡 便利貼內容</div>' +
        '<textarea id="_stickyText" rows="5" placeholder="輸入便利貼文字\u2026" style="width:100%;padding:8px;border:1px solid #ddd;border-radius:6px;font-size:13px;box-sizing:border-box;resize:vertical;">' + (existingNote ? existingNote.text.replace(/</g,'&lt;') : '') + '</textarea>' +
        '<div style="margin-top:10px;margin-bottom:6px;font-size:12px;color:#666;">顏色</div>' +
        '<div style="display:flex;gap:8px;margin-bottom:14px;" id="_stickyColors">' +
        COLORS.map(function(c, i) {
            return '<div data-ci="' + i + '" onclick="selectStickyColor(' + i + ')" style="width:28px;height:28px;border-radius:50%;background:' + c.bg + ';border:3px solid ' + (i===selColor?c.border:'#ccc') + ';cursor:pointer;box-shadow:' + (i===selColor?'0 0 0 2px '+c.border:'none') + ';transition:all 0.15s;" title="' + c.label + '色"></div>';
        }).join('') +
        '</div>' +
        '<div style="display:flex;gap:8px;">' +
        '<button onclick="document.getElementById(\'_stickyForm\').remove()" style="flex:1;padding:9px;background:#f5f5f5;border:none;border-radius:6px;cursor:pointer;font-size:13px;">取消</button>' +
        (existingNote ? '<button onclick="deleteStickyNote(\'' + existingNote.id + '\')" style="flex:1;padding:9px;background:#e53935;color:white;border:none;border-radius:6px;cursor:pointer;font-size:13px;">刪除</button>' : '') +
        '<button onclick="saveStickyNote()" style="flex:1;padding:9px;background:#f5c518;color:#333;border:none;border-radius:6px;cursor:pointer;font-size:13px;font-weight:bold;">貼上</button>' +
        '</div></div>';
    document.body.appendChild(backdrop);
    backdrop.addEventListener('click', function(e) { if (e.target === backdrop) backdrop.remove(); });
    document.getElementById('_stickyText').focus();
}

window.selectStickyColor = function(idx) {
    window._pendingStickySelColor = idx;
    var COLORS = window._pendingStickyColors;
    document.querySelectorAll('#_stickyColors [data-ci]').forEach(function(el) {
        var i = parseInt(el.dataset.ci);
        el.style.border = '3px solid ' + (i === idx ? COLORS[i].border : '#ccc');
        el.style.boxShadow = i === idx ? '0 0 0 2px ' + COLORS[i].border : 'none';
    });
};

// 🆕 便利貼右下角縮放把手：可同時調整寬度與高度。
// 原本用 CSS resize，但便利貼整張是可拖曳的 Leaflet 標記，
// 滑鼠按在角落想縮放時事件被「拖曳搬移」搶走，把手根本動不了。
// 改成自製把手：mousedown 時擋掉事件冒泡（不觸發標記拖曳），
// 用 document 層級的 mousemove 調整尺寸，mouseup 時只儲存 width/height 兩欄。
window._startStickyResize = function(e, handleEl) {
    e.preventDefault();
    e.stopPropagation();
    var body = handleEl.parentElement;
    var noteId = body.dataset.noteid;
    var note = stickyNotes.find(function(n){ return n.id === noteId; });
    if (!note) return;
    if (typeof map !== 'undefined' && map.dragging) map.dragging.disable();
    var startX = e.clientX, startY = e.clientY;
    var startW = body.offsetWidth, startH = body.offsetHeight;

    function onMove(ev) {
        var w = Math.max(80, Math.min(500, startW + (ev.clientX - startX)));
        var h = Math.max(40, Math.min(600, startH + (ev.clientY - startY)));
        body.style.width = w + 'px';
        body.style.height = h + 'px';
    }
    async function onUp() {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        if (typeof map !== 'undefined' && map.dragging) map.dragging.enable();
        var w = body.offsetWidth, h = body.offsetHeight;
        if (w === startW && h === startH) return;
        try {
            // 後端已改為部分更新：只會動 width/height 兩欄，文字與座標不受影響
            await apiCall('updateStickyNote', { noteId: noteId, width: w, height: h });
            note.width = w;
            note.height = h;
        } catch(err) { showToast('儲存尺寸失敗', 'error'); }
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
};

window.saveStickyNote = async function() {
    if (!requireLogin()) return;
    var text = (document.getElementById('_stickyText').value || '').trim();
    if (!text) { showToast('請輸入便利貼文字', 'warning'); return; }
    var bounds = window._pendingStickyBounds;
    var ci = window._pendingStickySelColor || 0;
    var editing = window._editingStickyNote;
    var payload = {
        text: text,
        color: ci,
        swLat: bounds.getSouthWest().lat,
        swLng: bounds.getSouthWest().lng,
        neLat: bounds.getNorthEast().lat,
        neLng: bounds.getNorthEast().lng,
        pipelineId: currentPipeline ? currentPipeline.id : (currentProject ? '__project__' + currentProject.name : ''),
    };
    try {
        var result;
        if (editing) {
            payload.noteId = editing.id;
            result = await apiCall('updateStickyNote', payload);
        } else {
            result = await apiCall('addStickyNote', payload);
        }
        if (result.success) {
            document.getElementById('_stickyForm').remove();
            showToast('便利貼已儲存', 'success');
            await loadStickyNotes();
        } else { showToast(result.error || '儲存失敗', 'error'); }
    } catch(e) { showToast(e.message, 'error'); }
};

window.deleteStickyNote = async function(id) {
    if (!requireLogin()) return;
    try {
        var result = await apiCall('deleteStickyNote', { noteId: id });
        if (result.success) {
            document.getElementById('_stickyForm').remove();
            showToast('便利貼已刪除', 'success');
            await loadStickyNotes();
        } else { showToast(result.error || '刪除失敗', 'error'); }
    } catch(e) { showToast(e.message, 'error'); }
};

async function loadStickyNotes() {
    clearStickyNotes();
    var stickyPipelineId = currentPipeline ? currentPipeline.id : (currentProject ? '__project__' + currentProject.name : null);
    if (!stickyPipelineId) return;
    // 便利貼登入後才能看；訪客直接略過，不當成載入失敗
    if (!userToken) { stickyNotes = []; return; }
    // 自動載入時不主動跳出重新登入視窗，只提示一次
    if (isTokenExpired()) {
        stickyNotes = [];
        if (!window._stickyExpiredShown) {
            window._stickyExpiredShown = true;
            showToast('登入已過期，重新登入後才會顯示便利貼', 'info', 5000);
        }
        return;
    }
    try {
        var result = await apiCall('getStickyNotes', { pipelineId: stickyPipelineId });
        stickyNotes = result.notes || [];
        displayStickyNotes();
        // 縮放時重繪（控制顯示/隱藏）
        map.off('zoomend', displayStickyNotes);
        map.on('zoomend', displayStickyNotes);
    } catch(e) { reportLoadFail('stickyNotes', e, '便利貼'); }
}

function displayStickyNotes() {
    clearStickyNotes();
    var COLORS = [
        { bg: '#fffde7', border: '#f5c518' },
        { bg: '#e8f5e9', border: '#43a047' },
        { bg: '#e3f2fd', border: '#1e88e5' },
        { bg: '#fce4ec', border: '#e53935' },
        { bg: '#f3e5f5', border: '#8e24aa' },
    ];
    stickyNotes.forEach(function(note) {
        var sw = L.latLng(note.swLat, note.swLng);
        var ne = L.latLng(note.neLat, note.neLng);
        var bounds = L.latLngBounds(sw, ne);
        var ci = note.color || 0;
        var c = COLORS[ci] || COLORS[0];
        // 不顯示外框矩形
        var center = bounds.getCenter();
        var zoom = map.getZoom();
        var noteId = note.id;
        var openEdit = function() { showStickyNoteForm(bounds, note); };
        var noteHtml, iconSize, iconAnchor;
        if (zoom < 17) {
            // zoom 太小：顯示小圖示
            noteHtml = '<div title="' + note.text.replace(/"/g,"'") + '" style="background:' + c.bg + ';border:2px solid ' + c.border + ';border-radius:50%;width:22px;height:22px;display:flex;align-items:center;justify-content:center;font-size:13px;cursor:pointer;box-shadow:1px 2px 5px rgba(0,0,0,0.2);">📝</div>';
            iconSize = [22, 22];
            iconAnchor = [11, 11];
        } else {
            // zoom 夠大：顯示完整便利貼，右下角把手可調整寬度與高度
            var noteW = note.width || 160;
            var heightStyle = note.height ? 'height:' + note.height + 'px;' : '';
            noteHtml = '<div class="_sticky-body" data-noteid="' + noteId + '" style="position:relative;background:' + c.bg + ';border:1.5px solid ' + c.border + ';border-radius:6px;padding:5px 8px;font-size:11px;color:#333;white-space:pre-wrap;word-break:break-word;width:' + noteW + 'px;' + heightStyle + 'min-width:80px;max-width:500px;line-height:1.5;box-shadow:1px 2px 5px rgba(0,0,0,0.18);overflow:auto;cursor:move;box-sizing:border-box;">'
                + note.text.replace(/</g,'&lt;').replace(/\n/g,'<br>')
                + '<div onmousedown="window._startStickyResize&&window._startStickyResize(event,this)" title="拖曳調整大小" style="position:absolute;right:0;bottom:0;width:16px;height:16px;cursor:nwse-resize;background:linear-gradient(135deg,transparent 50%,' + c.border + ' 50%);border-radius:0 0 5px 0;opacity:0.75;"></div>'
                + '</div>';
            iconSize = [noteW, 10];
            iconAnchor = [noteW/2, 5];
        }
        var label = L.marker(center, {
            icon: L.divIcon({
                className: 'sticky-note-marker',
                html: noteHtml,
                iconSize: iconSize,
                iconAnchor: iconAnchor,
            }),
            zIndexOffset: 800,
            interactive: true,
            draggable: zoom >= 17,
        }).addTo(map);

        // 拖拉結束後儲存新位置
        label.on('dragend', (function(n, b) {
            return async function(ev) {
                var newCenter = ev.target.getLatLng();
                var dlat = newCenter.lat - b.getCenter().lat;
                var dlng = newCenter.lng - b.getCenter().lng;
                var newSw = L.latLng(b.getSouthWest().lat + dlat, b.getSouthWest().lng + dlng);
                var newNe = L.latLng(b.getNorthEast().lat + dlat, b.getNorthEast().lng + dlng);
                var newBounds = L.latLngBounds(newSw, newNe);
                try {
                    await apiCall('updateStickyNote', {
                        noteId: n.id, text: n.text, color: n.color,
                        swLat: newBounds.getSouthWest().lat, swLng: newBounds.getSouthWest().lng,
                        neLat: newBounds.getNorthEast().lat, neLng: newBounds.getNorthEast().lng,
                    });
                    n.swLat = newBounds.getSouthWest().lat; n.swLng = newBounds.getSouthWest().lng;
                    n.neLat = newBounds.getNorthEast().lat; n.neLng = newBounds.getNorthEast().lng;
                } catch(e) { showToast('儲存位置失敗', 'error'); }
            };
        })(note, bounds));

        // 點擊開啟編輯（雙擊，避免跟拖拉衝突）
        label.on('dblclick', function(e) { L.DomEvent.stop(e); openEdit(); });

        (function(lbl, n) {
            setTimeout(function() {
                var wrapper = lbl.getElement();
                if (!wrapper) return;
                wrapper.addEventListener('mousedown', function(e) { e.stopPropagation(); });
            }, 50);
        })(label, note);
        stickyRectangles.push(label);
    });
}

function clearStickyNotes() {
    stickyRectangles.forEach(function(l) { try { map.removeLayer(l); } catch(e) {} });
    stickyRectangles = [];
}

// 掛載到 loadMapNotes 流程
var _origLoadMapNotes2 = window.loadMapNotes;
window.loadMapNotes = async function() {
    if (_origLoadMapNotes2) await _origLoadMapNotes2();
    await loadStickyNotes();
};
// ========== 地圖便利貼功能結束 ==========

// ========== 施工日期標註功能（改良版）==========

// 載入甘特圖項目用於日期標註
async function loadGanttItemsForLabels() {
    if (!currentPipeline) return;
    
    try {
        const result = await apiCall('getGanttItems', { pipelineId: currentPipeline.id });
        ganttItemsCache = result.items || [];
        console.log('載入甘特圖項目用於日期標註:', ganttItemsCache.length, '個項目');
        
        // 監聽地圖縮放事件，自動調整標籤顯示（先移除舊的，避免每開一次工程就多掛一個）
        map.off('zoomend', _refreshDateLabels);
        map.on('zoomend', _refreshDateLabels);
    } catch (error) {
        reportLoadFail('ganttLabels', error, '甘特圖項目', { batch: true });
        ganttItemsCache = [];
    }
}

// 切換日期標註顯示/隱藏
window.toggleDateLabels = function() {
    dateLabelsVisible = !dateLabelsVisible;
    const btn = document.getElementById('dateLabelButton');
    
    if (dateLabelsVisible) {
        btn.classList.add('active');
        showDateLabels();
    } else {
        btn.classList.remove('active');
        clearDateLabels();
    }
};

function _refreshDateLabels() {
    if (dateLabelsVisible) showDateLabels();
}

// ── 地圖甘特圖外框設定 ──
const GANTT_FRAME_METERS = 30;        // 外框離管線左右各幾公尺
const GANTT_FRAME_MIN_PX = 12;        // 地圖縮小時外框離管線的最小像素（否則 30m 會縮到貼在管線上）
const GANTT_FRAME_COLOR = '#F2FF00';  // 螢光黃

// 沿管線兩側各外擴 d 公尺，回傳外框座標 [[lat,lng],...]；兩端平切在施工段的起訖點
function _ganttFrameOutline(coords, d) {
    const rad = Math.PI / 180, R = 6371000;
    const lat0 = coords[0][0], lng0 = coords[0][1], k = Math.cos(lat0 * rad);
    const pts = [];
    coords.forEach(c => {
        const p = [(c[1] - lng0) * rad * R * k, (c[0] - lat0) * rad * R];
        const q = pts[pts.length - 1];
        if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05) pts.push(p);
    });
    if (pts.length < 2) return null;

    const segs = [];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
        const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], len = Math.hypot(dx, dy);
        segs.push({ a: pts[i], ux: dx / len, uy: dy / len, len });
        total += len;
    }
    const step = Math.max(3, total / 400);
    const distToLine = (x, y) => {
        let best = Infinity;
        for (const s of segs) {
            const t = Math.max(0, Math.min(s.len, (x - s.a[0]) * s.ux + (y - s.a[1]) * s.uy));
            const e = Math.hypot(x - s.a[0] - s.ux * t, y - s.a[1] - s.uy * t);
            if (e < best) best = e;
        }
        return best;
    };
    const side = (sgn) => {
        const out = [];
        segs.forEach((s, i) => {
            const nx = -s.uy * sgn, ny = s.ux * sgn;
            const n = Math.max(1, Math.ceil(s.len / step));
            for (let j = 0; j <= n; j++) {
                const t = s.len * j / n;
                out.push([s.a[0] + s.ux * t + nx * d, s.a[1] + s.uy * t + ny * d]);
            }
            // 轉彎外側補圓弧
            const nxt = segs[i + 1];
            if (nxt) {
                const turn = Math.atan2(s.ux * nxt.uy - s.uy * nxt.ux, s.ux * nxt.ux + s.uy * nxt.uy);
                if (turn * sgn < 0) {
                    const a0 = Math.atan2(ny, nx), m = Math.ceil(Math.abs(turn) / 0.2);
                    for (let j = 1; j < m; j++) {
                        const a = a0 + turn * j / m;
                        out.push([nxt.a[0] + Math.cos(a) * d, nxt.a[1] + Math.sin(a) * d]);
                    }
                }
            }
        });
        // 轉彎內側的線會互相交叉，把離管線不足 d 的點去掉
        const kept = out.filter(p => distToLine(p[0], p[1]) > d * 0.985);
        return kept.length >= 2 ? kept : [out[0], out[out.length - 1]];
    };
    return side(1).concat(side(-1).reverse())
        .map(p => [lat0 + p[1] / R / rad, lng0 + p[0] / R / k / rad]);
}

// 民國日期（116/02/15）
function _rocDate(date) {
    return (date.getFullYear() - 1911) + '/' + String(date.getMonth() + 1).padStart(2, '0') + '/' + String(date.getDate()).padStart(2, '0');
}

// 顯示甘特圖標註：施工段用螢光黃粗虛線框住，說明文字放在框外
function showDateLabels() {
    if (!currentPipeline || ganttItemsCache.length === 0) {
        console.log('無甘特圖項目可顯示');
        return;
    }
    
    clearDateLabels();
    
    const zoom = map.getZoom();
    const showAllLabels = zoom >= 15; // 縮放等級 >= 15 時顯示所有標籤，更小時擠不下的就不顯示
    const jobs = [];                  // 先收集所有施工段，再一起畫框、排文字
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    ganttItemsCache.forEach((item, index) => {
        // 只顯示尚未開始的項目（開始日期 > 今天）
const itemEnd = new Date(item.endDate);
if (itemEnd < today) return; // 已完全結束的才不顯示

        const label = item.label || '';
// 優先用新欄位，fallback 用 label 解析
let segmentNumber, fromSmall, toSmall;
if (item.segmentNumber) {
    segmentNumber = item.segmentNumber;
    fromSmall = item.fromSmall != null ? Number(item.fromSmall) : 0;
    toSmall   = item.toSmall   != null ? Number(item.toSmall)   : 0;
} else {
    // 舊格式：「xxx - 段落N #from～#to」
    const segMatch = label.match(/段落([\w-]+)/);
    const rangeMatch = label.match(/#(\d+)～#(\d+)/);
    if (segMatch && rangeMatch) {
        segmentNumber = segMatch[1];
        fromSmall = parseInt(rangeMatch[1]) - 1;
        toSmall   = parseInt(rangeMatch[2]) - 1;
    } else {
        // 新格式：「prefix - 起點至終點（Xm）」→ 用節點名稱比對 branch
        // 支援多種 label 格式的節點名稱解析
        let nodeMatch = label.match(/- (.+)至(.+?)[（(]/);
        if (!nodeMatch) nodeMatch = label.match(/(\S+)至(\S+?)\s*[（(]/);
        if (!nodeMatch) return;
        const fromNodeName = nodeMatch[1].trim();
        const toNodeName   = nodeMatch[2].trim();
        // 從 label 前綴推斷 prefix（管徑/管種/工法）
        const dashIdx = label.lastIndexOf(' - ');
        const prefix = dashIdx >= 0 ? label.substring(0, dashIdx).trim() : '';
        // 掃描所有 branch 找到符合節點名稱的
        let found = false;
        const branches = currentPipeline.branches || {};
        for (const [bk, bsegs] of Object.entries(branches)) {
            const firstSeg = bsegs.find(s => s.diameter || s.pipeType || s.method);
            if (firstSeg) {
                const bp = [firstSeg.diameter||'', firstSeg.pipeType||'', firstSeg.method||''].filter(Boolean).join(' ');
                if (prefix && bp !== prefix) continue;
            }
            const fi = bsegs.findIndex(s => s.nodeName === fromNodeName);
            const ti = bsegs.findIndex(s => s.nodeName === toNodeName);
            if (fi < 0 || ti < 0) continue;
            segmentNumber = bk;
            fromSmall = bsegs[fi].smallIndex;
            toSmall   = bsegs[ti].smallIndex;
            found = true;
            break;
        }
        if (!found) return;
    }
}
        
// 新架構：從 branches 取得小段資料
const branchSegs = (currentPipeline.branches || {})[segmentNumber] || [];
let startDistance, endDistance;

if (branchSegs.length > 0) {
    const fromSeg = branchSegs.find(s => s.smallIndex === fromSmall);
    const toSeg = branchSegs.find(s => s.smallIndex === toSmall);
    if (!fromSeg || !toSeg) return;
    startDistance = fromSeg.startDistance;
    endDistance = toSeg.endDistance;
} else {
    // 舊架構 fallback
    const segment = (currentPipeline.segments || []).find(s => String(s.segmentNumber) === String(segmentNumber));
    if (!segment) return;
    const segmentLength = segment.endDistance - segment.startDistance;
    const numSmallSegments = Math.ceil(segmentLength / 10);
    const validFrom = Math.max(0, Math.min(fromSmall, numSmallSegments - 1));
    const validTo = Math.max(0, Math.min(toSmall, numSmallSegments - 1));
    startDistance = segment.startDistance + (validFrom * 10);
    endDistance = segment.startDistance + Math.min((validTo + 1) * 10, segmentLength);
}
        
        // 取得這一段管線的座標（支援 MULTILINESTRING）
        const isMULTI = currentPipeline.linestring.trim().toUpperCase().startsWith('MULTILINESTRING');
        let lineCoords;
        if (isMULTI) {
            const branch = parseLineStringWithBranches(currentPipeline.linestring)
                .branches[parseInt(String(segmentNumber).replace('B', '')) || 0];
            lineCoords = branch && branch.coords;
        } else {
            lineCoords = parseLineString(currentPipeline.linestring);
        }
        if (!lineCoords || lineCoords.length < 2) return;
        const coords = getSegmentCoordsFromBranch(lineCoords, startDistance, endDistance);
        if (coords.length < 2) return;

        const startDate = new Date(item.startDate);
        const endDate = new Date(item.endDate);
        const days = Math.ceil((endDate - startDate) / (1000 * 60 * 60 * 24));
        const pipelineLength = Math.round(endDistance - startDistance);

        const fromSeg = branchSegs.find(s => s.smallIndex === fromSmall);
        const toSeg = branchSegs.find(s => s.smallIndex === toSmall);
        const spec = fromSeg || branchSegs[0] || {};
        const specStr = [spec.diameter, spec.pipeType, spec.method].filter(Boolean).join(' ');
        const fromName = (fromSeg && fromSeg.nodeName) || `#${fromSmall + 1}`;
        const toName = (toSeg && toSeg.nodeName) || `#${toSmall + 1}`;
        const working = startDate <= new Date();   // 已完工的前面已略過

        jobs.push({
            coords,
            html: `<div style="display:inline-block;background:#fff;border:1px solid #555;border-left:5px solid ${working ? '#e53935' : '#1976d2'};border-radius:5px;padding:4px 9px;font-size:12px;line-height:1.45;color:#222;white-space:nowrap;box-shadow:0 1px 5px rgba(0,0,0,0.3);">` +
                (item.notes ? `<div style="font-weight:bold;color:#b71c1c;">${escapeHtml(item.notes)}</div>` : '') +
                `<div style="font-weight:bold;font-size:13px;">${escapeHtml(fromName)}～${escapeHtml(toName)}</div>` +
                `<div><b style="color:${working ? '#e53935' : '#1976d2'};">${working ? '施工中' : '預定施工'}</b> ${_rocDate(startDate)}～${_rocDate(endDate)}（${days}天）</div>` +
                `<div style="font-size:11px;color:#666;">${pipelineLength}m${specStr ? '　' + escapeHtml(specStr) : ''}</div></div>`
        });
    });
    if (!jobs.length) return;

    // ========== 畫外框 ==========
    // 用獨立的 SVG 圖層：蓋在管線上方但不攔截點擊
    if (!map.getPane('ganttFramePane')) {
        const pane = map.createPane('ganttFramePane');
        pane.style.zIndex = 410;
        pane.style.pointerEvents = 'none';
    }
    if (!window._ganttFrameRenderer || window._ganttFrameRenderer._ganttMap !== map) {
        window._ganttFrameRenderer = L.svg({ pane: 'ganttFramePane', padding: 0.5 });
        window._ganttFrameRenderer._ganttMap = map;
    }
    const base = { pane: 'ganttFramePane', renderer: window._ganttFrameRenderer, interactive: false, fill: false, lineCap: 'butt' };
    const center = map.getCenter();
    const metersPerPx = 156543.03392 * Math.cos(center.lat * Math.PI / 180) / Math.pow(2, zoom);
    const offset = Math.max(GANTT_FRAME_METERS, GANTT_FRAME_MIN_PX * metersPerPx);
    const w = zoom >= 16 ? 5 : 4;
    const add = layer => { layer.addTo(map); dateLabelArrows.push(layer); return layer; };

    jobs.forEach(j => { j.frame = _ganttFrameOutline(j.coords, offset); });
    const framed = jobs.filter(j => j.frame);
    // 螢光黃在淺色底圖上不明顯，底下墊一層稍寬的深色虛線當描邊
    framed.forEach(j => add(L.polygon(j.frame, Object.assign({}, base, { color: '#333', weight: w + 3, opacity: 0.75, dashArray: '17 9', smoothFactor: 0.5 }))));
    framed.forEach(j => add(L.polygon(j.frame, Object.assign({}, base, { color: GANTT_FRAME_COLOR, weight: w, opacity: 1, dashArray: '14 12', dashOffset: '-1.5', smoothFactor: 0.5 }))));

    // ========== 排文字：放在框外，並避開其他外框、管線和文字 ==========
    const toPx = c => map.latLngToLayerPoint(c);
    const framePx = framed.map(j => j.frame.map(toPx));
    const allLines = currentPipeline.linestring.trim().toUpperCase().startsWith('MULTILINESTRING')
        ? parseLineStringWithBranches(currentPipeline.linestring).branches.map(b => b.coords)
        : [parseLineString(currentPipeline.linestring)];
    const pipePx = [];
    allLines.forEach(line => {
        const px = line.map(toPx);
        for (let i = 0; i < px.length - 1; i++) {
            const n = Math.min(200, Math.max(1, Math.ceil(px[i].distanceTo(px[i + 1]) / 15)));
            for (let k = 0; k < n; k++) pipePx.push([px[i].x + (px[i + 1].x - px[i].x) * k / n, px[i].y + (px[i + 1].y - px[i].y) * k / n]);
        }
    });
    const inPoly = (x, y, poly) => {
        let inside = false;
        for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
            if ((poly[i].y > y) !== (poly[k].y > y) &&
                x < (poly[k].x - poly[i].x) * (y - poly[i].y) / (poly[k].y - poly[i].y) + poly[i].x) inside = !inside;
        }
        return inside;
    };
    const measurer = document.createElement('div');
    measurer.style.cssText = 'position:absolute;visibility:hidden;left:-9999px;top:0;';
    map.getContainer().appendChild(measurer);
    const placed = [];

    framed.forEach(j => {
        measurer.innerHTML = j.html;
        const lw = measurer.firstChild.offsetWidth, lh = measurer.firstChild.offsetHeight;
        const line = j.coords.map(toPx);
        const segLens = line.slice(1).map((p, i) => p.distanceTo(line[i]));
        const lineLen = segLens.reduce((s, v) => s + v, 0);
        const half = offset / metersPerPx;
        let best = null;
        for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
            let d = lineLen * f, i = 0;
            while (i < segLens.length - 1 && d > segLens[i]) { d -= segLens[i]; i++; }
            if (!segLens[i]) continue;
            const ux = (line[i + 1].x - line[i].x) / segLens[i], uy = (line[i + 1].y - line[i].y) / segLens[i];
            const px = line[i].x + ux * d, py = line[i].y + uy * d;
            for (const s of [1, -1]) {
                const nx = -uy * s, ny = ux * s;
                for (const gap of [14, 40, 80, 130]) {
                    const reach = half + gap + Math.abs(nx) * lw / 2 + Math.abs(ny) * lh / 2;
                    const x = px + nx * reach, y = py + ny * reach;
                    const x0 = x - lw / 2 - 4, x1 = x + lw / 2 + 4, y0 = y - lh / 2 - 4, y1 = y + lh / 2 + 4;
                    let hitLabel = 0, hitFrame = 0, hitPipe = 0;
                    placed.forEach(b => { if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) hitLabel++; });
                    framePx.forEach(poly => {
                        for (let a = 0; a <= 6; a++) for (let b = 0; b <= 2; b++) {
                            if (inPoly(x0 + (x1 - x0) * a / 6, y0 + (y1 - y0) * b / 2, poly)) hitFrame++;
                        }
                        poly.forEach(p => { if (p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1) hitFrame++; });
                    });
                    pipePx.forEach(p => { if (p[0] > x0 && p[0] < x1 && p[1] > y0 && p[1] < y1) hitPipe++; });
                    const score = hitLabel * 1000 + hitFrame * 50 + hitPipe * 20 + gap * 0.3 + Math.abs(f - 0.5) * 30;
                    if (!best || score < best.score) {
                        best = { score, hitLabel, x, y, box: [x0, y0, x1, y1], edge: L.point(px + nx * half, py + ny * half) };
                    }
                }
            }
        }
        if (!best || (best.hitLabel && !showAllLabels)) return;
        placed.push(best.box);
        const at = map.layerPointToLatLng([best.x, best.y]);
        add(L.polyline([map.layerPointToLatLng(best.edge), at], Object.assign({}, base, { color: '#333', weight: 1.5, opacity: 0.8 })));
        const marker = L.marker(at, {
            icon: L.divIcon({ className: 'schedule-label-icon', html: j.html, iconSize: [lw, lh], iconAnchor: [lw / 2, lh / 2] }),
            interactive: false,
            zIndexOffset: 1000
        }).addTo(map);
        dateLabels.push(marker);
    });
    measurer.remove();
}

// 清除日期標註
function clearDateLabels() {
    dateLabels.forEach(marker => map.removeLayer(marker));
    dateLabels = [];
    dateLabelArrows.forEach(arrow => map.removeLayer(arrow));
    dateLabelArrows = [];
}

// 格式化日期（YYYY/MM/DD）
function formatDate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}/${m}/${d}`;
}

// 根據距離取得座標點
function getCoordAtDistance(coords, targetDistance) {
    let accumulated = 0;
    
    for (let i = 0; i < coords.length - 1; i++) {
        const p1 = coords[i];
        const p2 = coords[i + 1];
        const segLength = getDistance(p1, p2);
        
        if (accumulated + segLength >= targetDistance) {
            const ratio = (targetDistance - accumulated) / segLength;
            return [
                p1[0] + (p2[0] - p1[0]) * ratio,
                p1[1] + (p2[1] - p1[1]) * ratio
            ];
        }
        
        accumulated += segLength;
    }
    
    return coords[coords.length - 1];
}

// 🆕 分支版本:根據距離獲取分支上的座標
function getCoordAtDistanceFromBranch(branchCoords, targetDistance) {
    return getCoordAtDistance(branchCoords, targetDistance);
}

// 計算兩點間距離（公尺）- Haversine 公式
function getDistance(p1, p2) {
    const R = 6371000;
    const lat1 = p1[0] * Math.PI / 180;
    const lat2 = p2[0] * Math.PI / 180;
    const dLat = (p2[0] - p1[0]) * Math.PI / 180;
    const dLon = (p2[1] - p1[1]) * Math.PI / 180;
    
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
            Math.cos(lat1) * Math.cos(lat2) *
            Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    
    return R * c;
}

// 🆕 從分支座標中提取指定距離範圍的座標片段
function getSegmentCoordsFromBranch(branchCoords, startDist, endDist) {
    const result = [];
    let accumulatedDist = 0;
    let started = false;
    
    for (let i = 0; i < branchCoords.length - 1; i++) {
        const p1 = branchCoords[i];
        const p2 = branchCoords[i + 1];
        const segDist = getDistance(p1, p2);
        const nextAccDist = accumulatedDist + segDist;
        
        // 段落起點在這段線段內
        if (!started && accumulatedDist <= startDist && startDist < nextAccDist) {
            // 內插起點座標
            const ratio = (startDist - accumulatedDist) / segDist;
            const startPoint = [
                p1[0] + (p2[0] - p1[0]) * ratio,
                p1[1] + (p2[1] - p1[1]) * ratio
            ];
            result.push(startPoint);
            started = true;
        }
        
        // 🔧 修正：如果已經開始，加入下一個點 p2（在範圍內時）
        if (started && nextAccDist <= endDist) {
            result.push(p2);
        }
        
        // 段落終點在這段線段內
        if (started && accumulatedDist < endDist && endDist < nextAccDist) {
            // 內插終點座標
            const ratio = (endDist - accumulatedDist) / segDist;
            const endPoint = [
                p1[0] + (p2[0] - p1[0]) * ratio,
                p1[1] + (p2[1] - p1[1]) * ratio
            ];
            result.push(endPoint);
            break;
        }
        
        accumulatedDist = nextAccDist;
    }
    
    // 如果只有起點沒有終點（endDist 超過路徑總長），補上最後一個座標點
    if (result.length === 1 && branchCoords.length >= 2) {
        result.push(branchCoords[branchCoords.length - 1]);
    }
    
    if (result.length < 2) {
        console.warn(`⚠️ getSegmentCoordsFromBranch 返回座標不足: ${result.length} 點 (${startDist}-${endDist}m)`);
    }
    
    return result;
}

// 供新視窗呼叫：刷新地圖上的日期標註
window.refreshDateLabels = async function() {
    console.log('收到新視窗的更新通知，刷新日期標註...');
    await loadGanttItemsForLabels();
    if (dateLabelsVisible) {
        showDateLabels();
    }
};

// 監聽來自甘特圖新視窗的訊息
window.addEventListener('message', async function(event) {
    console.log('主頁面收到訊息:', event.data);

    if (event.data && event.data.type === 'unitPriceChanged') {
        // 即時刷新 blob 內的 unitPrices 並重繪圖表
        if (event.data.unitPrices && window.ganttWindow && !window.ganttWindow.closed) {
            // This runs in main page - forward to blob via its own listener
        }
        return;
    }

    if (event.data && event.data.type === 'ganttHighlight') {
        // blob 視窗點 bar → 主頁螢光高亮對應管段
        if (typeof highlightGanttSegment === 'function') {
            highlightGanttSegment({ label: event.data.label });
        }
        return;
    }

    if (event.data && event.data.type === 'ganttAuthExpired') {
        // blob 視窗登入過期 → 主頁提示重新登入
        showToast('甘特圖視窗登入已過期，請關閉甘特視窗後重新登入，再重新開啟', 'error');
        return;
    }
    
    if (event.data && event.data.type === 'ganttChanged') {
        console.log('收到甘特圖變更通知，刷新日期標註...');
        await loadGanttItemsForLabels();
        if (dateLabelsVisible) {
            showDateLabels();
        }
    }
});

