const API_URL = 'https://pipe-map-worker.cyclura-rhino.workers.dev';

// Google Maps Embed API 金鑰（街景用，選填）
//   留空  → 點街景會開新分頁到 Google 地圖（完全免費、免設定）
//   有填  → 街景直接嵌在系統裡的面板
//
// 取得方式：Google Cloud Console → 啟用「Maps Embed API」→ 建立 API 金鑰。
// Maps Embed API 官方載明「免費且無使用次數限制」，但仍需綁定帳單帳戶。
// ⚠️ 建立金鑰後請在 Console 設定「HTTP 參照網址限制」，限定為
//    https://yichunlee.github.io/*  ，避免金鑰被他人盜用。
// ⚠️ 不要改用 Maps JavaScript API 的 Dynamic Street View 或
//    Street View Static API——那兩個是按次計費的。
const GOOGLE_MAPS_EMBED_KEY = 'AIzaSyB6OslLoTfFBOw_3xsnf_1xP1j6Qbens1k';

let currentUser = null; // { email, name, picture, role }
let userToken = null; // Google ID Token

let map = null;
let allProjects = [];
let allPipelines = [];
let currentProject = null;
let currentPipeline = null;
let allPolylines = [];

// 🚀 效能優化：追蹤每個小段的 polyline 物件,用於局部更新
// 格式: { "段落編號-小段索引": { polyline, segment, smallIndex, color } }
let smallSegmentPolylines = {};

// 批次選取功能變數
let batchSelectMode = false;
let selectedSmallSegments = []; // {segmentNumber, smallIndex, polyline}
let lastClickedSmallSegment = null; // 用於 Shift 範圍選取

// 測量功能變數
let measureMode = false;
let measurePoints = [];
let measureLine = null;
let measureMarkers = [];
let measureLabel = null;

// 施工日期標籤
let dateLabelsVisible = false;
let dateLabels = [];
let dateLabelArrows = [];
let ganttItemsCache = [];

// 🆕 計畫總覽（大地圖）上的制水閥標記
let projectValveMarkers = [];

// 路徑編輯模式變數
let isEditingPath = false;
let editingPolyline = null;
let editingNodes = [];
let segmentBreakPoints = []; // 記錄分段點的索引位置
let originalSegmentBreaks = []; // 原始的分段點位置
let branchStructure = null; // 分支結構 { branches: [], junctionPoints: [] }
let editingBranches = []; // 編輯中的分支 polylines
let junctionMarkers = []; // 交叉點標記
let originalCoords = [];

// 分支繪製模式變數
let isBranchDrawingMode = false; // 是否在分支繪製模式
let branchDrawingNodes = []; // 正在繪製的分支節點
let branchDrawingLine = null; // 繪製中的分支預覽線
let branchStartNode = null; // 分支起始節點 {branchIndex, nodeIndex, coord}
let branchDrawingMarkers = []; // 繪製模式的標記
let branchDrawingHint = null; // 提示訊息 div

// 🆕 分支編輯模式變數
let isBranchEditMode = false; // 是否在分支編輯模式
let branchEditJunctions = []; // Y接點標記 [{coord, marker, distance}]
let branchEditNewBranches = []; // 新繪製的支線 [{coords, polyline}]
let branchEditCurrentDrawing = null; // 當前正在繪製的支線 {startCoord, coords, polyline, markers}
let branchEditMainPolyline = null; // 主幹預覽線

// 工法顏色配置（改用飽和度更高的顏色）
const METHOD_COLORS = {
    '埋設': { color: '#F44336' },   // 紅色
    '推進': { color: '#2196F3' },   // 藍色
    '水管橋': { color: '#4CAF50' }, // 綠色
    '潛鑽': { color: '#FFC107' },   // 黃色
    '潛遁': { color: '#9C27B0' },   // 紫色
    '隧道': { color: '#FF5722' }    // 橘色
};

// 自動生成易區分的顏色（用於不同的管徑-管種-施工方式組合）
const DISTINCT_COLORS = [
    '#E91E63', // 粉紅
    '#9C27B0', // 紫色
    '#673AB7', // 深紫
    '#3F51B5', // 靛藍
    '#2196F3', // 藍色
    '#03A9F4', // 淺藍
    '#00BCD4', // 青色
    '#009688', // 藍綠
    '#4CAF50', // 綠色
    '#8BC34A', // 淺綠
    '#CDDC39', // 萊姆綠
    '#FFEB3B', // 黃色
    '#FFC107', // 琥珀
    '#FF9800', // 橙色
    '#FF5722', // 深橙
    '#F44336', // 紅色
    '#795548', // 棕色
    '#607D8B', // 藍灰
    '#E91E63', // 玫瑰紅
    '#00E676'  // 螢光綠
];

// 🎨 2026-12-01：標籤「文字」用的顏色。黃、萊姆綠、螢光綠、淺藍這類淺色當文字放在白底
// 或淺色底圖上幾乎看不到，這裡把它調深（同色系、只加黑），直到對白底的對比度 ≥ 4.5（WCAG AA）。
// 只用在文字；線條、邊框、圓點仍用原本的顏色，所以一看就知道是同一個工法／工程。
const _readableColorCache = {};
function readableTextColor(color) {
    if (!color) return color;
    if (_readableColorCache[color]) return _readableColorCache[color];
    let m = String(color).trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    let r, g, b;
    if (m) {
        let hex = m[1];
        if (hex.length === 3) hex = hex.split('').map(ch => ch + ch).join('');
        r = parseInt(hex.slice(0, 2), 16); g = parseInt(hex.slice(2, 4), 16); b = parseInt(hex.slice(4, 6), 16);
    } else if ((m = String(color).match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i))) {
        r = +m[1]; g = +m[2]; b = +m[3];
    } else {
        return color;   // hsl()、顏色名稱等：不處理，維持原樣
    }
    const lum = (R, G, B) => {
        const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(R) + 0.7152 * f(G) + 0.0722 * f(B);
    };
    const contrastWithWhite = (R, G, B) => 1.05 / (lum(R, G, B) + 0.05);
    let k = 1, R = r, G = g, B = b;
    while (contrastWithWhite(R, G, B) < 4.5 && k > 0.05) {
        k -= 0.05;
        R = Math.round(r * k); G = Math.round(g * k); B = Math.round(b * k);
    }
    const out = (k === 1) ? color
        : '#' + [R, G, B].map(v => v.toString(16).padStart(2, '0')).join('');
    _readableColorCache[color] = out;
    return out;
}

// 為每個組合分配顏色
const methodKeyColorMap = {}; // {methodKey: color}
let colorIndex = 0;

function getColorForMethodKey(methodKey) {
    if (!methodKeyColorMap[methodKey]) {
        methodKeyColorMap[methodKey] = DISTINCT_COLORS[colorIndex % DISTINCT_COLORS.length];
        colorIndex++;
    }
    return methodKeyColorMap[methodKey];
}

// 🔍 解析段落資料中的 branchIndex (從備註欄位提取)
// 從 notes 欄位解析節點區間（格式：node:節點1-2|branchIndex:0）
function parseNodeFromNotes(notes) {
    if (!notes) return '';
    const match = String(notes).match(/node:([^|]+)/);
    return match ? match[1].trim() : '';
}

// 組合 notes 字串（保留 branchIndex，加入/更新 node）
function buildNotes(nodeStr, branchIndex) {
    const parts = [];
    if (nodeStr && nodeStr.trim()) parts.push('node:' + nodeStr.trim());
    if (branchIndex !== undefined && branchIndex !== null && String(branchIndex) !== '') {
        parts.push('branchIndex:' + branchIndex);
    }
    return parts.join('|');
}

function parseBranchIndexFromSegments(segments) {
    if (!segments || !Array.isArray(segments)) return segments;
    
    segments.forEach(seg => {
        if (seg.notes && seg.notes.includes('branchIndex:')) {
            const match = seg.notes.match(/branchIndex:(\d+)/);
            if (match) {
                seg.branchIndex = parseInt(match[1], 10);
            }
        }
        // 同時解析節點區間
        seg.nodeRange = parseNodeFromNotes(seg.notes);
    });
    
    return segments;
}

