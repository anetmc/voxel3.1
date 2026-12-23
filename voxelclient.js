(function () {
  "use strict";

  /* ================================================================
     0. 全局参数
  ================================================================ */
  const HY = 40;                        // 最大高度（区块数组维度）
  const SEA = 8;                        // 海平面
  const CHUNK = 16;                     // 区块尺寸
  const CHUNK_BYTES = CHUNK * CHUNK * HY;
  const VIEW_R = 5;                     // 视距（以区块计）→ 80 格
  const REACH = 6;
  const GRAVITY = 26, JUMP_V = 9.2, WALK = 6.0;
  const PW = 0.35, PH = 1.75, EYE = 1.62;
  const PH_CROUCH = 1.18, EYE_CROUCH = 1.05;   // 下蹲时的身高 / 眼高
  const FLY_SPEED = 8.0, FLY_WALK = 1.7;       // 飞行垂直速度 / 水平加速倍率
  const ROT_SENS = 0.0052;
  const TAP_MS = 300, TAP_MOVE = 12, HOLD_MS = 420, ACT_MS = 380;
  const DAY_LEN = 240;                  // 一天 4 分钟

  const isTouch = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
  if (isTouch) document.body.classList.add("touch");

  /* ================================================================
     1. 方块定义（17 种）
  ================================================================ */
  // drop: 破坏后掉落（生存）；-1 无掉落；"apple" 特殊物品
  const BLOCKS = [
    { name: "草方块",   c1: "#6abe30", c2: "#4e8f22", drop: 1 },
    { name: "泥土",     c1: "#9b6a3d", c2: "#7a5230" },
    { name: "石头",     c1: "#9a9a9a", c2: "#777777", drop: 3 },
    { name: "圆石",     c1: "#8a8a8a", c2: "#6f6f6f" },
    { name: "原木",     c1: "#a07440", c2: "#7d5730" },
    { name: "木板",     c1: "#c29a5e", c2: "#a07c46" },
    { name: "树叶",     c1: "#3e9e44", c2: "#2c7a32", drop: -2 }, // -2 特殊判定
    { name: "沙子",     c1: "#e7d191", c2: "#cdb878" },
    { name: "砂岩",     c1: "#d8c48a", c2: "#b8a468" },
    { name: "砖块",     c1: "#b5563f", c2: "#94402e" },
    { name: "石砖",     c1: "#a8a8a8", c2: "#8c8c8c" },
    { name: "玻璃",     c1: "#bfe6ff", c2: "#8ec7e8", glass: true },
    { name: "雪块",     c1: "#f0f6fa", c2: "#d8e6ee" },
    { name: "水",       c1: "#3d7dd8", c2: "#2c5ea8", water: true, noPick: true },
    { name: "基岩",     c1: "#4a4a4a", c2: "#333333", unbreakable: true },
    { name: "煤矿石",   c1: "#7a7a7a", c2: "#565656" },
    { name: "铁矿石",   c1: "#caa287", c2: "#a97f5f" },
    { name: "浆果丛",   c1: "#e05a5a", c2: "#3e7d3a" },
  ];
  const B = { GRASS:0, DIRT:1, STONE:2, COBBLE:3, WOOD:4, PLANKS:5, LEAF:6, SAND:7,
              SANDSTONE:8, BRICK:9, STONEBRICK:10, GLASS:11, SNOW:12, WATER:13,
              BEDROCK:14, COAL:15, IRON:16, BERRY:17 };
  // 命令方块用固定高 id（100），避免和已存档的模组方块 id（18 起）冲突
  const CMD_ID = 100;
  BLOCKS[CMD_ID] = { name: "命令方块", c1: "#d08a44", c2: "#8a4f1e", unbreakable: true, cmd: true };

  // 食物定义：inv 里的 key、图标、名称、恢复饥饿值
  const FOODS = [
    { k: "apple",   icon: "🍎", name: "苹果",   v: 4 },
    { k: "berry",   icon: "🫐", name: "浆果",   v: 2 },
    { k: "rawmeat", icon: "🍖", name: "生肉",   v: 2 },
    { k: "meat",    icon: "🥩", name: "熟肉排", v: 8 },
    { k: "bread",   icon: "🍞", name: "面包",   v: 6 },
  ];
  function foodTotal() { return FOODS.reduce((s, f) => s + (creative ? 9 : (inv[f.k] || 0)), 0); }

  const RECIPES = [
    { label: "1 原木 → 4 木板",   inp: { 4: 1 },        out: { 5: 4 } },
    { label: "4 圆石 → 4 石砖",   inp: { 3: 4 },        out: { 10: 4 } },
    { label: "4 沙子 → 4 砂岩",   inp: { 7: 4 },        out: { 8: 4 } },
    { label: "2 泥土+1 沙子 → 4 砖块", inp: { 1: 2, 7: 1 }, out: { 9: 4 } },
    { label: "4 石砖 → 4 玻璃",   inp: { 10: 4 },       out: { 11: 4 } },
    { label: "4 浆果 → 1 面包",   inp: { berry: 4 },    out: { bread: 1 } },
    { label: "1 生肉 → 1 熟肉排", inp: { rawmeat: 1 },  out: { meat: 1 } },
  ];

  const placeable = BLOCKS.map((b, i) => b.noPick ? -1 : i).filter(i => i >= 0);

  /* ================================================================
     2. 噪声 & 世界数据（TypedArray + 区块）
  ================================================================ */
  let seed = 1, rngState = 1, seedOX = 0, seedOZ = 0;
  function setSeed(s) {
    seed = (s >>> 0) || 1;
    rngState = seed % 233280;
    seedOX = (seed % 997) * 1.37;
    seedOZ = ((seed >>> 3) % 991) * 1.31;
  }
  function rnd() { rngState = (rngState * 9301 + 49297) % 233280; return rngState / 233280; }
  // 稳定哈希（相同坐标永远得到相同随机值，用于按种子生成树木/矿脉）
  function hash2i(x, y, z, salt) {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^
            Math.imul(z | 0, 1442695041) ^ Math.imul(salt | 0, 1274126177) ^
            Math.imul(seed | 0, 2654435761);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function noise2(x, z) {
    const x0 = Math.floor(x), z0 = Math.floor(z);
    const fx = x - x0, fz = z - z0;
    const s = (a, b) => { const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return h - Math.floor(h); };
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    return s(x0, z0) * (1 - u) * (1 - v) + s(x0 + 1, z0) * u * (1 - v) +
           s(x0, z0 + 1) * (1 - u) * v + s(x0 + 1, z0 + 1) * u * v;
  }
  function fbm(x, z) {
    let v = 0, amp = 1, freq = 1, tot = 0;
    for (let o = 0; o < 4; o++) { v += noise2(x * freq, z * freq) * amp; tot += amp; amp *= .5; freq *= 2; }
    return v / tot;
  }

  /* ---------- 无限区块存储 ---------- */
  const chunks = new Map();       // "cx,cz" -> Uint8Array（id+1，0=空气）
  const pinned = new Set();       // 旧存档迁移出的区块，永不卸载
  const chunkMeshes = new Map();  // "cx,cz" -> [Mesh,...]
  const edits = new Map();        // "x,y,z" -> id+1（玩家改动，重新生成后回放）
  /* ---- 命令方块数据：坐标 -> { cmd: 指令文本, power: 是否供能 } ---- */
  const cmdBlocks = new Map();
  const cmdKey = (x, y, z) => x + "," + y + "," + z;
  /* ---- 发光方块（block.json light=1~15）---- */
  let lightDirty = true;       // 需要重新扫描世界里的发光方块
  let lightNodes = [];         // { x, y, z, level }
  let lastLightScan = -1e9;
  function cmdPoweredAt(x, y, z) {
    const r = cmdBlocks.get(cmdKey(x, y, z));
    return !!(r && r.power);
  }
  const ckey = (cx, cz) => cx + "," + cz;

  function terrainH(x, z) {
    const wx = x + seedOX, wz = z + seedOZ;
    const m = fbm(wx / 48 + 300, wz / 48 + 300);
    let h = 6 + fbm(wx, wz) * 11;
    if (m > 0.55) h += (m - 0.55) * 46;   // 山地隆起
    return Math.max(1, Math.min(30, Math.round(h)));
  }
  function biomeAt(x, z) {
    const t = fbm((x + seedOX) / 64 + 777, (z + seedOZ) / 64 + 777);
    if (t < 0.34) return "snow";
    if (t > 0.66) return "desert";
    return "plains";
  }

  // 该列是否长树（纯坐标哈希，所以跨区块边界也一致）
  function treeAt(x, z) {
    if (biomeAt(x, z) === "desert") return false;
    if (terrainH(x, z) <= SEA + 1) return false;
    return hash2i(x, 7, z, 31) < 0.014;
  }

  // 生成一个区块的数据（同种子 + 同坐标 = 完全相同的地形）
  function genChunk(cx, cz) {
    const data = new Uint8Array(CHUNK_BYTES);
    const x0 = cx * CHUNK, z0 = cz * CHUNK;
    // 地形柱 + 矿脉
    for (let lx = 0; lx < CHUNK; lx++) for (let lz = 0; lz < CHUNK; lz++) {
      const x = x0 + lx, z = z0 + lz;
      const h = terrainH(x, z), biome = biomeAt(x, z);
      const base = (lx * CHUNK + lz) * HY;
      data[base] = B.BEDROCK + 1;
      for (let y = 1; y <= h; y++) {
        let t;
        if (y === h) {
          if (h <= SEA + 1) t = B.SAND;
          else if (biome === "snow") t = B.SNOW;
          else if (biome === "desert") t = B.SAND;
          else t = B.GRASS;
        } else if (y > h - 4) {
          t = biome === "desert" ? (y > h - 2 ? B.SAND : B.SANDSTONE) : B.DIRT;
        } else {
          t = B.STONE;
          const r = hash2i(x, y, z, 51);
          if (y < 12 && r < 0.010) t = B.IRON;
          else if (y < h - 5 && r < 0.028) t = B.COAL;
        }
        data[base + y] = t + 1;
      }
      for (let y = h + 1; y <= SEA; y++) data[base + y] = B.WATER + 1;
    }
    // 树木：扫描外扩 2 格，只写入落在本区块的部分 → 跨区块的树自然拼接
    for (let tx = x0 - 2; tx < x0 + CHUNK + 2; tx++) for (let tz = z0 - 2; tz < z0 + CHUNK + 2; tz++) {
      if (!treeAt(tx, tz)) continue;
      const h = terrainH(tx, tz);
      const trunk = 4 + Math.floor(hash2i(tx, 11, tz, 71) * 3);
      const ty = h + trunk;
      const put = (px, py, pz, t) => {
        if (px < x0 || px >= x0 + CHUNK || pz < z0 || pz >= z0 + CHUNK) return;
        if (py < 0 || py >= HY) return;
        const i = ((px - x0) * CHUNK + (pz - z0)) * HY + py;
        if (data[i] === 0) data[i] = t + 1;
      };
      for (let y = 1; y <= trunk; y++) put(tx, h + y, tz, B.WOOD);
      for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = 0; dy <= 2; dy++) {
        if (Math.abs(dx) + Math.abs(dz) + dy > 3 + (dy === 0 ? 1 : 0)) continue;
        put(tx + dx, ty + dy, tz + dz, B.LEAF);
      }
      put(tx, ty, tz, B.LEAF);
    }
    // 浆果丛
    for (let lx = 0; lx < CHUNK; lx++) for (let lz = 0; lz < CHUNK; lz++) {
      const x = x0 + lx, z = z0 + lz;
      const h = terrainH(x, z);
      if (h <= SEA + 1) continue;
      if (hash2i(x, 23, z, 91) >= 0.010) continue;
      const base = (lx * CHUNK + lz) * HY;
      if (data[base + h] === B.GRASS + 1 && data[base + h + 1] === 0) data[base + h + 1] = B.BERRY + 1;
    }
    // 回放玩家改动（挖掉/放置的方块）
    if (edits.size) {
      for (const [k, v] of edits) {
        const c1 = k.indexOf(","), c2 = k.indexOf(",", c1 + 1);
        const ex = +k.slice(0, c1), ey = +k.slice(c1 + 1, c2), ez = +k.slice(c2 + 1);
        if ((ex >> 4) !== cx || (ez >> 4) !== cz || ey < 0 || ey >= HY) continue;
        data[((ex & 15) * CHUNK + (ez & 15)) * HY + ey] = v;
      }
    }
    chunks.set(ckey(cx, cz), data);
    // 生成光照（含跨区块借光），并让已有数据的邻居稍后重算
    computeChunkLight(cx, cz);
    markLightDirty(cx - 1, cz); markLightDirty(cx + 1, cz);
    markLightDirty(cx, cz - 1); markLightDirty(cx, cz + 1);
    return data;
  }

  function getB(x, y, z) {
    if (y < 0 || y >= HY) return -1;
    const cx = x >> 4, cz = z >> 4;
    let ch = chunks.get(ckey(cx, cz));
    if (!ch) ch = genChunk(cx, cz);
    const v = ch[((x & 15) * CHUNK + (z & 15)) * HY + y];
    if (v === 0) return -1;
    // 模组方块被卸载后，存档里可能残留未知 id —— 当作空气，避免崩溃
    return BLOCKS[v - 1] ? v - 1 : -1;
  }
  function setB(x, y, z, t) {
    if (y < 0 || y >= HY) return;
    const cx = x >> 4, cz = z >> 4;
    const ch = chunks.get(ckey(cx, cz)) || genChunk(cx, cz);
    const idx = ((x & 15) * CHUNK + (z & 15)) * HY + y;
    const oldv = ch[idx];
    ch[idx] = t + 1;
    edits.set(x + "," + y + "," + z, t + 1);
    // 放入/挖掉发光方块时，光源列表需要刷新
    if ((BLOCKS[t] && BLOCKS[t].light) || (oldv && BLOCKS[oldv - 1] && BLOCKS[oldv - 1].light)) lightDirty = true;
    // 光照重算（自身 + 边界相邻区块）
    markLightDirtyAround(x, z);
  }
  function solidAt(x, y, z) { const t = getB(x, y, z); return t >= 0 && !BLOCKS[t].water; }
  function waterAt(x, y, z) { return getB(x, y, z) === B.WATER; }

  function clearWorld() {
    for (const arr of chunkMeshes.values()) for (const m of arr) { scene.remove(m); m.dispose(); }
    chunkMeshes.clear();
    chunks.clear(); pinned.clear(); edits.clear(); cmdBlocks.clear(); lightDirty = true;
    lightSkyMap.clear(); lightBlkMap.clear(); lightQueue.clear(); lightQueueHi.clear();
  }

  /* ================================================================
     2.5 方块光照系统（天空光 + 发光方块，BFS 泛洪传播）
     - 每个区块两套 Uint8Array：lightSkyMap（天空光）、lightBlkMap（光源光）
     - 天空光：露天 15，穿过水/玻璃衰减，再向洞穴/屋檐下泛洪
     - 光源光：发光方块（模组 light=1~15、命令方块不发光）向四周传播
     - 不透光方块挡光；挖地洞封死 → 内部 0 → 全黑
     - 没有光照数据的区块视为全亮（避免开局闪烁）
  ================================================================ */
  const lightSkyMap = new Map(), lightBlkMap = new Map();
  const lightQueue = new Set();        // 待重算光照的区块（常规：区块生成/借光）
  const lightQueueHi = new Set();      // 优先队列：玩家改动，立即重算
  function lightAtCell(x, y, z) {      // 取一格的合成光照 0~15
    if (y < 0 || y >= HY) return 15;   // 天上/界外当全亮
    const k = ckey(x >> 4, z >> 4);
    const s = lightSkyMap.get(k);
    if (!s) return 15;
    const b = lightBlkMap.get(k);
    const i = ((x & 15) * CHUNK + (z & 15)) * HY + y;
    return Math.max(s[i], b ? b[i] : 0);
  }
  function lightTint(L) {              // 光照 0~15 → 亮度 0~1（0 → 全黑）
    const b = Math.min(15, L) / 15;
    return .04 + .96 * Math.pow(b, 1.35);
  }
  function markLightDirty(cx, cz) {
    if (chunks.has(ckey(cx, cz))) lightQueue.add(ckey(cx, cz));
  }
  function markLightDirtyHi(cx, cz) {
    if (chunks.has(ckey(cx, cz))) lightQueueHi.add(ckey(cx, cz));
  }
  function markLightDirtyAround(x, z) {   // 玩家改动 → 高优先级
    markLightDirtyHi(x >> 4, z >> 4);
    if ((x & 15) === 0) markLightDirtyHi((x >> 4) - 1, z >> 4);
    if ((x & 15) === 15) markLightDirtyHi((x >> 4) + 1, z >> 4);
    if ((z & 15) === 0) markLightDirtyHi(x >> 4, (z >> 4) - 1);
    if ((z & 15) === 15) markLightDirtyHi(x >> 4, (z >> 4) + 1);
  }
  // 区块内 BFS：向 6 个方向传播，进水衰减 3、玻璃 1、实心方块挡光
  function bfsLight(arr, q, data) {
    while (q.length) {
      const i = q.pop();
      const v = arr[i];
      if (v <= 1) continue;
      const y = i % HY;
      const rest = (i - y) / HY;
      const lz = rest % CHUNK;
      const lx = (rest - lz) / CHUNK;
      for (let d = 0; d < 6; d++) {
        let j;
        if (d === 0) { if (y === HY - 1) continue; j = i + 1; }
        else if (d === 1) { if (y === 0) continue; j = i - 1; }
        else if (d === 2) { if (lz === CHUNK - 1) continue; j = i + HY; }
        else if (d === 3) { if (lz === 0) continue; j = i - HY; }
        else if (d === 4) { if (lx === CHUNK - 1) continue; j = i + CHUNK * HY; }
        else { if (lx === 0) continue; j = i - CHUNK * HY; }
        const raw = data[j];
        let nv;
        if (raw === 0) nv = v - 1;
        else {
          const bd = BLOCKS[raw - 1];
          if (!bd || (!bd.water && !bd.glass)) continue;   // 不透光
          nv = v - (bd.water ? 3 : 1);
        }
        if (nv > arr[j]) { arr[j] = nv; q.push(j); }
      }
    }
  }
  function computeChunkLight(cx, cz) {
    const k = ckey(cx, cz);
    const data = chunks.get(k);
    if (!data) return false;
    const CELLS = CHUNK * CHUNK * HY;
    const oldS = lightSkyMap.get(k), oldB = lightBlkMap.get(k);
    const sky = new Uint8Array(CELLS), blk = new Uint8Array(CELLS);
    const qS = [], qB = [];
    // 1) 天空光种子：每列自上而下，空气 15、水按深度衰减、玻璃微衰减
    for (let lx = 0; lx < CHUNK; lx++) for (let lz = 0; lz < CHUNK; lz++) {
      const base = (lx * CHUNK + lz) * HY;
      let depth = 0;
      for (let y = HY - 1; y >= 0; y--) {
        const raw = data[base + y];
        if (raw === 0) { sky[base + y] = 15; qS.push(base + y); continue; }
        const bd = BLOCKS[raw - 1];
        if (bd && bd.water) { depth++; const v = Math.max(2, 15 - depth * 2); sky[base + y] = v; qS.push(base + y); }
        else if (bd && bd.glass) { const v = Math.max(2, 15 - depth); sky[base + y] = v; qS.push(base + y); }
        else break;   // 第一个实心方块以下靠泛洪传播
      }
    }
    // 2) 发光方块种子
    for (let i = 0; i < CELLS; i++) {
      const raw = data[i];
      if (!raw) continue;
      const bd = BLOCKS[raw - 1];
      if (bd && bd.light) { blk[i] = bd.light; qB.push(i); }
    }
    // 3) 从邻居边界“借光”
    const seedBoth = (li, ni, ns, nb) => {
      if (ns) { const v = ns[ni] - 1; if (v > sky[li]) { sky[li] = v; qS.push(li); } }
      if (nb) { const v = nb[ni] - 1; if (v > blk[li]) { blk[li] = v; qB.push(li); } }
    };
    for (const e of [[cx - 1, cz, 0, CHUNK - 1, "x"], [cx + 1, cz, CHUNK - 1, 0, "x"],
                     [cx, cz - 1, 0, CHUNK - 1, "z"], [cx, cz + 1, CHUNK - 1, 0, "z"]]) {
      const nk = ckey(e[0], e[1]);
      const ns = lightSkyMap.get(nk);
      if (!ns) continue;
      const nb = lightBlkMap.get(nk);
      for (let o = 0; o < CHUNK; o++) for (let y = 0; y < HY; y++) {
        let li, ni;
        if (e[4] === "x") { li = (e[2] * CHUNK + o) * HY + y; ni = (e[3] * CHUNK + o) * HY + y; }
        else { li = (o * CHUNK + e[2]) * HY + y; ni = (o * CHUNK + e[3]) * HY + y; }
        seedBoth(li, ni, ns, nb);
      }
    }
    bfsLight(sky, qS, data);
    bfsLight(blk, qB, data);
    // 4) 与旧数据比较：有变化才让邻居重算 + 重建网格
    let changed = true;
    if (oldS && oldB) {
      changed = false;
      for (let i = 0; i < CELLS; i++) if (oldS[i] !== sky[i] || oldB[i] !== blk[i]) { changed = true; break; }
    }
    lightSkyMap.set(k, sky);
    lightBlkMap.set(k, blk);
    return changed;
  }
  function processLightQueue(budget) {
    let n = 0;
    // 优先处理玩家改动，再处理区块生成/借光的常规重算
    for (const q of [lightQueueHi, lightQueue]) {
      for (const k of [...q]) {
        if (n >= budget) return;
        q.delete(k);
        const p = k.split(",");
        const cx = +p[0], cz = +p[1];
        if (computeChunkLight(cx, cz)) {
          rebuildChunkMesh(cx, cz);
          markLightDirty(cx - 1, cz); markLightDirty(cx + 1, cz);
          markLightDirty(cx, cz - 1); markLightDirty(cx, cz + 1);
        }
        n++;
      }
    }
  }

  /* ================================================================
     3. 场景
  ================================================================ */
  const scene = new THREE.Scene();
  const skyDay = new THREE.Color(0x87CEEB), skyNight = new THREE.Color(0x0b1026);
  scene.background = skyDay.clone();
  scene.fog = new THREE.Fog(0xa8d8f0, 50, 150);

  const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.1, 400);
  const renderer = new THREE.WebGLRenderer({ antialias: !isTouch });
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.5 : 2));
  document.getElementById("app").appendChild(renderer.domElement);

  const sun = new THREE.DirectionalLight(0xfff2d9, 1.1);
  sun.position.set(80, 120, 40);
  scene.add(sun);
  const amb = new THREE.AmbientLight(0x9db8d0, 0.8);
  scene.add(amb);

  /* ---- 发光方块的点光源池（block.json: light=1~15）---- */
  const glowPool = [];
  const GLOW_N = isTouch ? 4 : 6;
  for (let i = 0; i < GLOW_N; i++) {
    const pl = new THREE.PointLight(0xffd8a8, 0, 20, 1.6);
    pl.visible = false;
    scene.add(pl);
    glowPool.push(pl);
  }
  // 从玩家改动里收集发光方块（模组方块只会由玩家放置产生）
  function scanLightBlocks() {
    lightNodes = [];
    for (const [k, v] of edits) {
      const bd = BLOCKS[v - 1];
      if (!bd || !bd.light) continue;
      const p = k.split(",");
      lightNodes.push({ x: +p[0] + .5, y: +p[1] + .5, z: +p[2] + .5, level: bd.light });
    }
    lightDirty = false;
  }
  function updateLightPool() {
    if (!glowPool.length) return;
    const now = performance.now();
    if (lightDirty) {
      if (now - lastLightScan < 200) return;   // 连续放置时合并扫描
      lastLightScan = now;
      scanLightBlocks();
    }
    const px = player.pos.x, py = player.pos.y, pz = player.pos.z;
    const near = [];
    for (const n of lightNodes) {
      const dx = n.x - px, dy = n.y - py, dz = n.z - pz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 40 * 40) near.push({ n, d2 });
    }
    near.sort((a, b) => a.d2 - b.d2);
    for (let i = 0; i < glowPool.length; i++) {
      const pl = glowPool[i], o = near[i];
      if (!o) { pl.visible = false; continue; }
      const lv = o.n.level / 15;
      pl.visible = true;
      pl.position.set(o.n.x, o.n.y, o.n.z);
      pl.intensity = 6 * lv;
      pl.distance = 8 + 14 * lv;
    }
  }

  // 云
  const cloudGroup = new THREE.Group();
  for (let i = 0; i < 22; i++) {
    const g = new THREE.Group();
    for (let j = 0, n = 2 + Math.floor(rnd() * 4); j < n; j++) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(6 + rnd() * 10, 2, 5 + rnd() * 8),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .8 })
      );
      m.position.set((rnd() - .5) * 18, (rnd() - .5) * 2, (rnd() - .5) * 14);
      g.add(m);
    }
    g.position.set(rnd() * 160, 42 + rnd() * 10, rnd() * 160);
    cloudGroup.add(g);
  }
  scene.add(cloudGroup);

  /* ================================================================
     3.5 材质包（ZIP → 方块贴图）
  ================================================================ */
  // 文件名别名表：ZIP 内任意目录、任意大小写、带不带扩展名都能认
  const TEX_ALIASES = {
    grassSide:  ["grass", "grass_block", "grass_block_side", "grass_side", "grass_side_snowed", "grass_block_side_overlay"],
    grassTop:   ["grass_top", "grass_block_top"],
    dirt:       ["dirt", "dirt_block"],
    stone:      ["stone", "stone_block", "smooth_stone", "stone_smooth"],
    bedrock:    ["bedrock", "bedrock_block"],
    cobble:     ["cobblestone", "cobble", "cobblestone_block"],
    sand:       ["sand", "sand_block"],
    planks:     ["oak_planks", "planks", "wood_planks", "planks_oak"],
    log:        ["oak_log", "log", "log_oak", "oak_log_side", "wood"],
    leaves:     ["oak_leaves", "leaves", "leaves_oak", "leaf"],
    brick:      ["bricks", "brick", "brick_block"],
    stonebrick: ["stone_bricks", "stonebrick", "stonebricks", "stone_brick"],
    snow:       ["snow", "snow_block"],
    coal:       ["coal_ore", "coal"],
    iron:       ["iron_ore", "iron"],
    glass:      ["glass", "glass_block", "glass_pane"],
    water:      ["water", "water_still", "water_flow"],
    sandstone:  ["sandstone", "sand_stone", "sandstone_block", "sandstone_top"],
    berry:      ["berry_bush", "berries", "berry", "sweet_berry_bush", "sweet_berries", "bush"],
    berryTop:   ["berry_top", "berry_bush_top", "berries_top", "sweet_berry_bush_top", "berrytop"],
    cmdBlock:   ["command_block", "cmd_block", "commandblock", "command"],
    cmdPower:   ["command_power", "command_block_powered", "command_block_on", "cmd_power"],
  };
  const ROLE_TO_BLOCK = {
    grassSide: B.GRASS, dirt: B.DIRT, stone: B.STONE, bedrock: B.BEDROCK,
    cobble: B.COBBLE, sand: B.SAND, planks: B.PLANKS, log: B.WOOD,
    leaves: B.LEAF, brick: B.BRICK, stonebrick: B.STONEBRICK, snow: B.SNOW,
    coal: B.COAL, iron: B.IRON, glass: B.GLASS, water: B.WATER,
    sandstone: B.SANDSTONE, berry: B.BERRY, cmdBlock: CMD_ID,
  };
  const ROLE_LABEL = {
    grassSide: "草方块侧面", grassTop: "草方块顶面", dirt: "泥土", stone: "石头",
    bedrock: "基岩", cobble: "圆石", sand: "沙子", planks: "木板", log: "原木",
    leaves: "树叶", brick: "砖块", stonebrick: "石砖", snow: "雪块", coal: "煤矿石", iron: "铁矿石",
    glass: "玻璃", water: "水", sandstone: "砂岩", berry: "浆果丛", cmdBlock: "命令方块",
    cmdPower: "命令方块（供能）", berryTop: "浆果丛顶面",
  };

  /* ---- 存储后端探测：IndexedDB 不可用时（HTML 播放器 / 隐私模式等）退回 localStorage ----
     必须在材质包恢复（texPackRestore）之前定义，否则会踩 const 暂时性死区 */
  let idbMode = null;            // "idb" | "ls"（启动时探测一次）
  const idbReady = idbOpen()
    .then((db) => { idbMode = "idb"; try { db.close(); } catch (e) {} return "idb"; })
    .catch(() => { idbMode = "ls"; return "ls"; });

  const blockMats = {};        // 方块类型 -> Material / 6 面 Material 数组
  let cmdOnMat = null;         // 材质包提供的 command_power 贴图材质（供能命令方块专用）
  const iconURLs = {};         // 方块类型 -> dataURL（物品栏图标用）
  let currentPack = null;      // { name, roles: [...] }

  async function blobToIconURL(blob) {
    const bmp = await createImageBitmap(blob);
    const c = document.createElement("canvas");
    c.width = 32; c.height = 32;
    const g = c.getContext("2d");
    g.imageSmoothingEnabled = false;
    const s = Math.min(bmp.width, bmp.height);
    g.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 32, 32);
    return c.toDataURL("image/png");
  }

  function roleOfBase(base) {
    for (const role in TEX_ALIASES) if (TEX_ALIASES[role].indexOf(base) >= 0) return role;
    return null;
  }

  // 生成贴图；crop 用于从一张图里裁出顶面 / 底面
  function makeTex(src, crop) {
    let img = src;
    if (crop) {
      const c = document.createElement("canvas");
      c.width = 64; c.height = 64;
      const g = c.getContext("2d");
      g.imageSmoothingEnabled = false;
      g.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, 64, 64);
      img = c;
    }
    const t = new THREE.Texture(img);
    t.magFilter = THREE.NearestFilter;              // 像素风：放大不糊
    t.minFilter = THREE.LinearMipmapLinearFilter;   // 远处不闪
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  }
  // 把贴图里的纯白像素（FFFFFF 附近）挖成透明 —— 玻璃方块与模组 glass=true 共用同一套逻辑
  function glassifyBitmap(bmp) {
    const cv = document.createElement("canvas");
    cv.width = bmp.width; cv.height = bmp.height;
    const cg = cv.getContext("2d");
    cg.drawImage(bmp, 0, 0);
    try {
      const px = cg.getImageData(0, 0, cv.width, cv.height);
      const dd = px.data;
      for (let i = 0; i < dd.length; i += 4) {
        if (dd[i] >= 250 && dd[i + 1] >= 250 && dd[i + 2] >= 250) dd[i + 3] = 0;   // 白 → 透明
      }
      cg.putImageData(px, 0, 0);
    } catch (e) { /* 读像素失败则整张不透明 */ }
    return cv;
  }
  // 生成「白色挖空」的玻璃材质：alphaTest 镂空，跟玻璃方块渲染方式一致
  function glassMatFrom(bmp) {
    return new THREE.MeshLambertMaterial({ map: makeTex(glassifyBitmap(bmp)), alphaTest: .5 });
  }
  function clearBlockMats() {
    for (const k in blockMats) {
      const m = blockMats[k];
      (Array.isArray(m) ? m : [m]).forEach(x => { if (x.map) x.map.dispose(); x.dispose(); });
      delete blockMats[k];
    }
    if (cmdOnMat) { if (cmdOnMat.map) cmdOnMat.map.dispose(); cmdOnMat.dispose(); cmdOnMat = null; }
    ensureCmdMaterial();          // 命令方块材质是内置的，清空后要补回来
  }

  // —— 命令方块贴图（琥珀色机身 + 九宫格 + 中央面板）——
  function cmdTextureCanvas() {
    const c = document.createElement("canvas");
    c.width = c.height = 32;
    const g = c.getContext("2d");
    g.fillStyle = "#c9803a"; g.fillRect(0, 0, 32, 32);
    g.fillStyle = "rgba(255,225,180,.28)"; g.fillRect(0, 0, 32, 2); g.fillRect(0, 0, 2, 32);
    g.fillStyle = "rgba(55,22,0,.4)";      g.fillRect(0, 30, 32, 2); g.fillRect(30, 0, 2, 32);
    g.strokeStyle = "rgba(88,44,8,.55)"; g.lineWidth = 1;
    for (let i = 8; i < 32; i += 8) {
      g.beginPath(); g.moveTo(i + .5, 3); g.lineTo(i + .5, 29); g.stroke();
      g.beginPath(); g.moveTo(3, i + .5); g.lineTo(29, i + .5); g.stroke();
    }
    g.fillStyle = "#2b1a0a"; g.fillRect(9, 9, 14, 14);
    g.fillStyle = "#f2b264"; g.fillRect(11, 11, 10, 10);
    g.fillStyle = "#2b1a0a"; g.font = "bold 9px monospace";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(">", 16, 16.5);
    return c;
  }
  function ensureCmdMaterial() {
    if (blockMats[CMD_ID]) return;
    const cv2 = cmdTextureCanvas();
    blockMats[CMD_ID] = new THREE.MeshLambertMaterial({ map: makeTex(cv2) });
    iconURLs[CMD_ID] = cv2.toDataURL("image/png");
  }
  ensureCmdMaterial();
  function refreshAllChunks() {
    for (const k of [...chunkMeshes.keys()]) {
      const p = k.split(",");
      rebuildChunkMesh(+p[0], +p[1]);
    }
  }

  // 从 ZIP 的 images（role -> Blob）生成一套方块材质
  async function applyTexturePack(rec) {
    const images = (rec && rec.images) || {};
    const bmp = {};
    for (const role in images) {
      try { bmp[role] = await createImageBitmap(images[role]); } catch (e) { /* 跳过坏图 */ }
    }
    clearBlockMats();

    // 草方块：侧面 / 顶面 / 底面分开
    const gs = bmp.grassSide, gt = bmp.grassTop;
    if (gs || gt) {
      const sideTex = gs ? makeTex(gs) : makeTex(gt);
      let topTex = null, botTex = null;
      if (gt) topTex = makeTex(gt);
      else if (gs) {   // 只有一张草方块侧视图：顶部一小条当顶面，底部当底面
        topTex = makeTex(gs, { x: 0, y: 0, w: gs.width, h: Math.max(1, Math.round(gs.height * .34)) });
      }
      if (bmp.dirt) botTex = makeTex(bmp.dirt);
      else if (gs) botTex = makeTex(gs, { x: 0, y: Math.round(gs.height * .72), w: gs.width, h: Math.max(1, Math.round(gs.height * .28)) });
      const m = new THREE.MeshLambertMaterial({ map: sideTex });
      blockMats[B.GRASS] = [m, m, topTex ? new THREE.MeshLambertMaterial({ map: topTex }) : m,
                            botTex ? new THREE.MeshLambertMaterial({ map: botTex }) : m, m, m];
    }

    // 其余方块：六面同一张图
    for (const role in ROLE_TO_BLOCK) {
      if (role === "grassSide") continue;
      // 浆果丛允许只给顶面图（berry_top），没有 berry_bush 时侧面退用顶面图
      if (!bmp[role] && !(role === "berry" && bmp.berryTop)) continue;
      const t = ROLE_TO_BLOCK[role];
      const tex = makeTex(bmp[role] || bmp.berryTop);
      if (role === "glass") {
        // 玻璃：像普通方块一样正常渲染，唯一特例 —— 贴图里的纯白像素（FFFFFF 附近）
        // 会被挖成全透明（经典 Minecraft 玻璃做法：白边框其实透光，彩色部分实心）
        blockMats[t] = glassMatFrom(bmp[role]);
      } else if (role === "berry" && bmp.berryTop) {
        // 浆果丛：顶面单独用 BerryTop 贴图，其余五面用普通 Berry 贴图
        // BoxGeometry 面序：[+x, -x, +y, -y, +z, -z] = 侧 侧 顶 底 侧 侧
        const sideM = new THREE.MeshLambertMaterial({ map: tex });
        const topM = new THREE.MeshLambertMaterial({ map: makeTex(bmp.berryTop) });
        blockMats[t] = [sideM, sideM, topM, sideM, sideM, sideM];
      } else if (role === "water") {
        // 水：半透明不写深度，双面渲染（潜到水下抬头也能看到水面纹理）
        blockMats[t] = new THREE.MeshLambertMaterial({
          map: tex, transparent: true, opacity: .55, depthWrite: false, side: THREE.DoubleSide,
        });
      } else {
        blockMats[t] = new THREE.MeshLambertMaterial({ map: tex });
      }
    }

    // 供能命令方块专用贴图：材质包里有 command_power 图时，power=true 强制用它渲染
    if (bmp.cmdPower) cmdOnMat = new THREE.MeshLambertMaterial({ map: makeTex(bmp.cmdPower) });

    currentPack = rec ? { name: rec.name, roles: Object.keys(bmp), modImages: rec.modImages || {} } : null;

    // 同步物品栏 / 快捷条图标
    for (const k in iconURLs) delete iconURLs[k];
    for (const role in bmp) {
      const t = ROLE_TO_BLOCK[role];
      if (t === undefined || iconURLs[t]) continue;
      try { iconURLs[t] = await blobToIconURL(bmp[role]); } catch (e) {}
    }
    // 材质包重建会清掉全部方块材质 / 图标 —— 把模组方块的也重新生成，否则会变纯色
    await reapplyModMaterials();
    if (typeof buildBarIcons === "function") buildBarIcons();

    refreshAllChunks();
    updateTexUI();
  }

  async function clearTexturePack() {
    clearBlockMats();
    currentPack = null;
    for (const k in iconURLs) delete iconURLs[k];
    await reapplyModMaterials();   // 移除材质包同样会清空材质 —— 恢复模组方块的
    buildBarIcons();
    try { await idbTexDel("pack"); } catch (e) {}
    refreshAllChunks();
    updateTexUI();
  }

  function updateTexUI() {
    const stEl = document.getElementById("texStatus");
    const chips = document.getElementById("texChips");
    const clearBtn = document.getElementById("texClear");
    if (!stEl) return;
    if (!currentPack) {
      stEl.className = "sub";
      stEl.textContent = "当前：默认纯色方块";
      chips.innerHTML = "";
      if (clearBtn) clearBtn.disabled = true;
      return;
    }
    stEl.className = "sub ok";
    stEl.textContent = "已启用「" + currentPack.name + "」";
    const chipsHtml = currentPack.roles
      .map(r => '<span class="chip">' + (ROLE_LABEL[r] || r) + "</span>").join("");
    let modChipsHtml = "";
    const mi = currentPack.modImages || {};
    for (const k in mi) {
      const rec = MOD_DEFS.find(r => String(r.modId || "").toLowerCase() === k || String(r.name || "").toLowerCase() === k);
      modChipsHtml += '<span class="chip">🧩 ' + (rec ? rec.name : k) + "（覆盖）</span>";
    }
    chips.innerHTML = chipsHtml + modChipsHtml;
    if (clearBtn) clearBtn.disabled = false;
  }

  /* ---- ZIP 解析（中央目录 + DecompressionStream，无需外部库） ---- */
  const baseOfPath = (p) => p.split("/").pop().toLowerCase().replace(/\.[^.]+$/, "");
  // filter: 只解压需要的条目（完整材质包动辄几百张图，避免全解压）
  async function unzip(buf, filter) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    // 从尾部找 EOCD（0x06054b50）
    let eocd = -1;
    const from = Math.max(0, buf.byteLength - 65557);
    for (let i = buf.byteLength - 22; i >= from; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("不是有效的 ZIP 文件");
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder("utf-8");
    const out = [];
    for (let i = 0; i < count; i++) {
      if (off + 46 > buf.byteLength || dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true);
      const csize = dv.getUint32(off + 20, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const cmtLen = dv.getUint16(off + 32, true);
      const lho = dv.getUint32(off + 42, true);
      const name = dec.decode(u8.subarray(off + 46, off + 46 + nameLen));
      off += 46 + nameLen + extraLen + cmtLen;
      if (name.endsWith("/") || !csize) continue;
      if (filter && !filter(name)) continue;
      // 读本地头拿到真正的数据起点（本地头的 extra 长度可能不同）
      if (lho + 30 > buf.byteLength || dv.getUint32(lho, true) !== 0x04034b50) continue;
      const lName = dv.getUint16(lho + 26, true), lExtra = dv.getUint16(lho + 28, true);
      const start = lho + 30 + lName + lExtra;
      const raw = u8.subarray(start, Math.min(start + csize, buf.byteLength));
      if (method === 0) out.push({ name, blob: new Blob([raw]) });
      else if (method === 8) {
        if (typeof DecompressionStream === "undefined") throw new Error("浏览器不支持 ZIP 解压，请升级浏览器");
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        out.push({ name, blob: await new Response(stream).blob() });
      }
    }
    return out;
  }

  /* ---- 轻量 ZIP 打包（store 模式，不压缩）：用于生成 .vxls 存档文件 ---- */
  function crc32(u8) {
    let c = ~0;
    for (let i = 0; i < u8.length; i++) {
      c ^= u8[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
    }
    return ~c >>> 0;
  }
  function zipStore(files) {
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const nb = enc.encode(f.name), data = f.data || new Uint8Array(0), crc = crc32(data);
      const lh = new Uint8Array(30 + nb.length), lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);   // bit11=UTF-8 文件名, store 无压缩
      lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true);
      lv.setUint16(26, nb.length, true); lh.set(nb, 30);
      parts.push(lh, data);
      const ch = new Uint8Array(46 + nb.length), cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);   // bit11=UTF-8 文件名
      cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
      cv.setUint16(28, nb.length, true); cv.setUint32(42, offset, true); ch.set(nb, 46);
      central.push(ch);
      offset += lh.length + data.length;
    }
    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const eocd = new Uint8Array(22), ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
    return new Blob([...parts, ...central, eocd], { type: "application/zip" });
  }

  // ZIP 与 VCLR（.vclr 只是改后缀的 ZIP）共用同一套解包/应用流程
  async function importPackFile(file, btnId) {
    const stEl = document.getElementById("texStatus");
    const pickBtn = document.getElementById(btnId || "texPickZip");
    const btnLabel = pickBtn ? pickBtn.innerHTML : "";
    try {
      if (pickBtn) { pickBtn.disabled = true; pickBtn.innerHTML = "⏳<b>解析中…</b><span>" + file.name + "</span>"; }
      if (stEl) { stEl.className = "sub"; stEl.textContent = "正在解压 " + file.name + " …（.vclr 与 .zip 同为 ZIP 结构，解包方式一致）"; }
      // 收集所有模组方块的 id / 名称（小写），材质包里同名的图会覆盖模组贴图
      const modKeys = new Set();
      for (const r of MOD_DEFS) {
        if (r.modId) modKeys.add(String(r.modId).toLowerCase());
        if (r.name) modKeys.add(String(r.name).toLowerCase());
      }
      const entries = await unzip(await file.arrayBuffer(),
        (n) => /\.(png|jpe?g|webp)$/i.test(n) &&
          (!!roleOfBase(baseOfPath(n)) || modKeys.has(baseOfPath(n))));
      const images = {};
      const modImages = {};     // "模组方块 id 或名称"（小写） -> Blob
      let hits = 0;
      for (const en of entries) {
        if (en.blob.size > 6 * 1024 * 1024) continue;   // 单张图最大 6MB
        const base = baseOfPath(en.name);
        const role = roleOfBase(base);
        if (role) {
          if (images[role]) continue;                   // 同名只取第一个
          images[role] = en.blob;
          hits++;
        } else if (modKeys.has(base) && !modImages[base]) {
          modImages[base] = en.blob;
          hits++;
        }
      }
      if (!hits) throw new Error("文件里没找到 stone / dirt / grass / bedrock 等方块图（ZIP / VCLR 都按 ZIP 结构解包）");
      const rec = { id: "pack", name: file.name.replace(/\.(zip|vclr)$/i, ""), at: Date.now(), images, modImages };
      await idbTexPut(rec);
      await applyTexturePack(rec);
      if (stEl) stEl.textContent = "✅ 已替换 " + hits + " 张方块贴图";
    } catch (err) {
      if (stEl) { stEl.className = "sub err"; stEl.textContent = "❌ " + (err && err.message ? err.message : "导入失败"); }
    } finally {
      if (pickBtn) { pickBtn.disabled = false; pickBtn.innerHTML = btnLabel; }
    }
  }

  // 启动时恢复上次用的材质包（保存 promise，模组恢复要等它完成，避免竞争）
  const texPackRestore = (async () => {
    try {
      const rec = await idbTexGet("pack");
      if (rec && rec.images) await applyTexturePack(rec);
      else updateTexUI();
    } catch (e) {
      // 恢复失败也要显示原因，不能静默退回"默认纯色方块"
      const stEl = document.getElementById("texStatus");
      if (stEl) { stEl.className = "sub err"; stEl.textContent = "❌ 材质包恢复失败：" + (e && e.message ? e.message : e); }
      else updateTexUI();
    }
  })();

  /* ---- 材质包面板交互 ---- */
  const texPanel = document.getElementById("texPanel");
  function openTexPanel() { texPanel.classList.remove("hidden"); updateTexUI(); }
  document.getElementById("texBtnStart").addEventListener("click", openTexPanel);
  document.getElementById("texBtnPause").addEventListener("click", openTexPanel);
  document.getElementById("texClose").addEventListener("click", () => texPanel.classList.add("hidden"));
  texPanel.addEventListener("click", (e) => { if (e.target === texPanel) texPanel.classList.add("hidden"); });
  // 两张材质包导入卡片：ZIP 与 VCLR（.vclr 只是改了后缀的 ZIP，解包/应用流程完全一致）
  document.getElementById("texPickZip").addEventListener("click", () => document.getElementById("texFileZip").click());
  document.getElementById("texPickVclr").addEventListener("click", () => document.getElementById("texFileVclr").click());
  document.getElementById("texFileZip").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    try { e.target.value = ""; } catch (err) {}
    if (f) importPackFile(f, "texPickZip");
  });
  document.getElementById("texFileVclr").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    try { e.target.value = ""; } catch (err) {}
    if (f) importPackFile(f, "texPickVclr");
  });
  document.getElementById("texClear").addEventListener("click", clearTexturePack);

  /* ================================================================
     3.5 模组方块（block.json）
     ZIP 里的 block.json 长这样：
        newblock                ← 第一行：方块 id / 名称
        top=snow.png            ← 顶面
        side=snow_grass.png     ← 侧面
        bottom=dirt.png         ← 底面
        unbreakable=true        ← 可选：生存模式挖不动
        light=15                ← 可选：发光等级 1~15（true = 15），夜里会照亮周围
     贴图可以和 block.json 放在同一层，也可以放子目录；
     扩展名写错（比如写 .png 实际是 .jpg）也能自动找到。
  ================================================================ */
  const MOD_DEFS = [];        // 已安装模组记录（含分配的方块 id）
  let modsReady = Promise.resolve();

  // 解析 block.json 文本 → { id, name, faces, unbreakable, light, ui }
  function parseBlockManifest(txt, dirName, vxlm) {
    const faces = {};
    let id = "", name = "", unbreakable = false, light = 0, ui = false, glass = false, alpha = 1;
    for (const raw of txt.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line[0] === "#" || line.startsWith("//")) continue;
      const eq = line.indexOf("=");
      if (eq < 0) { if (!id) id = line; continue; }
      const k = line.slice(0, eq).trim().toLowerCase();
      const v = line.slice(eq + 1).trim();
      if (!v) continue;
      if (k === "top" || k === "side" || k === "bottom" || k === "all") faces[k] = v;
      else if (k === "name" || k === "displayname" || k === "display_name") name = v;
      else if (k === "id") id = v;
      else if (k === "unbreakable") unbreakable = (v === "true" || v === "1");
      else if (k === "ui") { const lv = v.toLowerCase(); ui = (lv === "true" || lv === "1" || lv === "on" || lv === "yes"); }
      else if (k === "glass") { const lv = v.toLowerCase(); glass = (lv === "true" || lv === "1" || lv === "on" || lv === "yes"); }
      else if (k === "alpha" || k === "opacity") {
        // 整体透明度：0~1（写 0~100 也认，按百分比折算）；1 = 完全不透明
        const n = parseFloat(v);
        if (isFinite(n)) { alpha = n > 1 ? n / 100 : n; alpha = Math.max(0, Math.min(1, alpha)); }
      }
      else if (k === "light" || k === "glow" || k === "luminance") {
        const lv = v.toLowerCase();
        if (lv === "true" || lv === "on" || lv === "yes") light = 15;
        else if (lv === "false" || lv === "off" || lv === "no") light = 0;
        else { const n = parseInt(v, 10); light = isFinite(n) ? Math.max(0, Math.min(15, n)) : 0; }
      }
    }
    if (!faces.side && faces.all) faces.side = faces.all;
    if (!faces.top) faces.top = faces.all || faces.side;
    if (!faces.bottom) faces.bottom = faces.all || faces.side;
    if (!faces.top && !faces.side && !faces.bottom) return null;
    const idClean = (id || "").replace(/[^\x20-\x7e\u4e00-\u9fa5_\-]/g, "").trim();
    // VXLM 格式：newblock 只是声明标记，方块 id/名称取自所在文件夹名（block.json 里写 name= 可覆盖）
    if (vxlm && (!idClean || idClean.toLowerCase() === "newblock")) return {
      id: dirName || "vxlm_block", name: name || dirName || "VXLM方块",
      faces, unbreakable, light, ui, glass, alpha,
    };
    const label = name || (idClean && idClean.toLowerCase() !== "newblock" ? idClean : (dirName || idClean || "模组方块"));
    return { id: idClean || label, name: label, faces, unbreakable, light, ui, glass, alpha };
  }

  // 在 ZIP 条目里按「文件名（忽略扩展名、忽略大小写）」找贴图，优先同目录
  function findModImage(entries, want, dir) {
    const base = String(want).split("/").pop().toLowerCase().replace(/\.[^.]+$/, "");
    let best = null;
    for (const en of entries) {
      if (!/\.(png|jpe?g|webp)$/i.test(en.name)) continue;
      if (en.name.indexOf("__MACOSX") >= 0) continue;
      if (en.name.split("/").pop().startsWith("._")) continue;
      if (baseOfPath(en.name) !== base) continue;
      if (!best) best = en;
      else if (dir && en.name.startsWith(dir) && !best.name.startsWith(dir)) best = en;
    }
    return best ? best.blob : null;
  }

  // 从贴图取一个平均色（物品栏/无贴图时的兜底色）
  function avgColor(bmp) {
    try {
      const c = document.createElement("canvas");
      c.width = 8; c.height = 8;
      const g = c.getContext("2d");
      g.drawImage(bmp, 0, 0, 8, 8);
      const d = g.getImageData(0, 0, 8, 8).data;
      let r = 0, gg = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 10) continue;   // 跳过全透明像素
        r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++;
      }
      if (!n) return "#9aa4ae";
      const h = (x) => Math.round(x).toString(16).padStart(2, "0");
      return "#" + h(r / n) + h(gg / n) + h(b / n);
    } catch (e) { return "#9aa4ae"; }
  }

  // 注册一个模组方块；blockId 指定时必须复用（读档时保证 id 一致）
  async function registerModBlock(def, blobs, blockId) {
    const bmp = {};
    for (const k of ["top", "side", "bottom"]) {
      if (!blobs[k]) continue;
      try { bmp[k] = await createImageBitmap(blobs[k]); } catch (e) {}
    }
    if (!bmp.side) bmp.side = bmp.top || bmp.bottom;
    if (!bmp.top) bmp.top = bmp.side;
    if (!bmp.bottom) bmp.bottom = bmp.side;
    if (!bmp.side) throw new Error("模组方块缺少可用的贴图");

    const id = (blockId == null) ? BLOCKS.length : blockId;
    const c1 = avgColor(bmp.side);
    // 暗一点的颜色做 c2（物品栏渐变用）
    const cr = parseInt(c1.slice(1, 3), 16), cg = parseInt(c1.slice(3, 5), 16), cb = parseInt(c1.slice(5, 7), 16);
    const c2 = "#" + [cr, cg, cb].map(v => Math.round(v * .75).toString(16).padStart(2, "0")).join("");

    // BoxGeometry 面序：[+x, -x, +y, -y, +z, -z] = 侧 侧 顶 底 侧 侧
    // glass=true：纯白像素挖空、alphaTest 镂空，跟内置玻璃完全一样的渲染规则
    // alpha=0~1：整体半透明（<1 时透明渲染，并进透明管线让邻接面不被剔除）
    const av = (def.alpha == null || !isFinite(+def.alpha)) ? 1 : Math.max(0, Math.min(1, +def.alpha));
    const faceMat = (b) => {
      const m = def.glass ? glassMatFrom(b) : new THREE.MeshLambertMaterial({ map: makeTex(b) });
      if (av < 1) { m.transparent = true; m.opacity = av; m.depthWrite = false; }
      return m;
    };
    const sideM = faceMat(bmp.side);
    const topM = faceMat(bmp.top);
    const botM = faceMat(bmp.bottom);
    // light=1~15：方块自发光（夜晚也亮），并会照亮周围
    const lv = Math.max(0, Math.min(15, (def.light | 0)));
    if (lv > 0) {
      for (const m of [sideM, topM, botM]) {
        m.emissive = new THREE.Color(0xffffff);
        m.emissiveMap = m.map;
        m.emissiveIntensity = .25 + .75 * (lv / 15);
      }
    }
    const old = blockMats[id];
    if (old) (Array.isArray(old) ? old : [old]).forEach(x => { if (x.map) x.map.dispose(); x.dispose(); });
    blockMats[id] = [sideM, sideM, topM, botM, sideM, sideM];

    BLOCKS[id] = {
      name: def.name || ("模组方块" + id), c1, c2,
      mod: true, modId: def.id || "", unbreakable: !!def.unbreakable, light: lv,
      // glass=true 或 alpha<1 都走透明渲染管线（邻接面不剔除、可透光）
      glass: !!def.glass || av < 1,
      alpha: av,   // 整体透明度 0~1，材质 opacity 真实生效
      // ui.js 源码：右键/短按这个方块时弹出自定义界面（block.json 里 ui=true 才有）
      uiScript: def.uiScript != null ? def.uiScript : ((BLOCKS[id] && BLOCKS[id].uiScript) || null),
    };
    blockColor[id] = new THREE.Color(c2);
    if (placeable.indexOf(id) < 0) placeable.push(id);
    try { iconURLs[id] = await blobToIconURL(blobs.side || blobs.top); } catch (e) {}
    lightDirty = true;
    return id;
  }

  function updateModUI() {
    const box = document.getElementById("modChips");
    const st = document.getElementById("modStatus");
    if (!box || !st) return;
    box.innerHTML = "";
    if (!MOD_DEFS.length) {
      st.className = "sub";
      st.textContent = "未安装模组方块";
      return;
    }
    for (const r of MOD_DEFS) {
      const s = document.createElement("span");
      s.className = "chip";
      s.textContent = "🧩 " + r.name + (r.light ? " ☀" : "") + " ";
      const x = document.createElement("b");
      x.textContent = "×";
      x.style.cssText = "cursor:pointer;margin-left:2px";
      x.title = "删除这个模组方块";
      x.addEventListener("click", (e) => { e.stopPropagation(); removeMod(r.id); });
      s.appendChild(x);
      box.appendChild(s);
    }
    st.className = "sub ok";
    st.textContent = "已加载 " + MOD_DEFS.length + " 个模组方块（在物品栏里可选中放置）";
  }

  async function importModFile(file, btnId) {
    const st = document.getElementById("modStatus");
    const btn = document.getElementById(btnId || "modPickZip");
    const btnLabel = btn ? btn.innerHTML : "";   // 记住卡片原始内容，finally 里还原
    // 后缀决定读取方式：.vxlm = VXLM 文件夹格式（每个子文件夹一个方块，名称取文件夹名）；
    // .zip = ZIP 格式（沿用原来的 block.json 写法）。两种文件本质上都是 ZIP 结构，只是解读规则不同。
    const isVxlm = /\.vxlm$/i.test(file.name);
    try {
      if (btn) { btn.disabled = true; btn.innerHTML = "⏳<b>解析中…</b><span>" + file.name + "</span>"; }
      if (st) {
        st.className = "sub";
        st.textContent = isVxlm
          ? "正在读取 " + file.name + " …（VXLM：每个含 block.json 的子文件夹算一个方块）"
          : "正在读取 " + file.name + " …";
      }
      const entries = await unzip(await file.arrayBuffer());
      const manifests = entries.filter(e => /(^|\/)block\.json$/i.test(e.name) &&
        e.name.indexOf("__MACOSX") < 0 && !e.name.split("/").pop().startsWith("._"));
      if (!manifests.length) throw new Error(isVxlm
        ? "VXLM 里没有找到 block.json（每个方块文件夹里要有一个）"
        : "文件里没有找到 block.json");

      let added = 0;
      for (const mf of manifests) {
        const dir = mf.name.replace(/[^/]*$/, "");
        const dirName = dir.replace(/\/$/, "").split("/").pop() || "";
        const def = parseBlockManifest(await mf.blob.text(), dirName, isVxlm);
        if (!def) throw new Error("block.json 格式不对：需要 all= / top= / side= / bottom= 这类写法");

        const blobs = {};
        for (const face of ["top", "side", "bottom"]) {
          if (!def.faces[face]) continue;
          const b = findModImage(entries, def.faces[face], dir);
          if (b) blobs[face] = b;
        }
        if (!blobs.side && !blobs.top) {
          throw new Error("找不到贴图 " + (def.faces.side || def.faces.top));
        }
        // block.json 里 ui=true → 读取同目录的 ui.js 作为点击方块时显示的 UI
        let uiScript = null;
        if (def.ui) {
          const uiEntries = entries.filter(e => /(^|\/)ui\.js$/i.test(e.name) &&
            e.name.indexOf("__MACOSX") < 0 && !e.name.split("/").pop().startsWith("._"));
          const pick = uiEntries.find(e => e.name.startsWith(dir)) || uiEntries[0];
          if (pick) {
            try { uiScript = await pick.blob.text(); } catch (e) { uiScript = null; }
          }
          if (!uiScript) addChat("系统", "⚠️ block.json 写了 ui=true，但 ZIP 里没找到 ui.js");
        }
        const rec = {
          id: "m" + Date.now() + "_" + added, name: def.name, modId: def.id,
          unbreakable: !!def.unbreakable, light: def.light | 0, glass: !!def.glass,
          alpha: (def.alpha == null || !isFinite(+def.alpha)) ? 1 : Math.max(0, Math.min(1, +def.alpha)),
          blobs, blockId: null, at: Date.now(),
          uiScript,
        };
        // 若当前材质包里有同名贴图，注册时就直接用材质包的（rec.blobs 仍存原始贴图，移除材质包可还原）
        const pb0 = packBlobFor(rec);
        rec.blockId = await registerModBlock({
          id: def.id, name: def.name, unbreakable: def.unbreakable, light: def.light | 0,
          glass: def.glass, alpha: def.alpha, uiScript,
        }, pb0 ? { side: pb0 } : blobs, null);
        MOD_DEFS.push(rec);
        await idbModPut(rec);
        added++;
      }
      buildBarIcons();
      updateModUI();
      if (st) st.textContent = "✅ 已添加 " + added + " 种新方块，打开物品栏（E）即可选用";
      addChat("系统", "🧩 模组加载完成：新增 " + added + " 种方块");
    } catch (err) {
      if (st) { st.className = "sub err"; st.textContent = "❌ " + (err && err.message ? err.message : "导入失败"); }
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = btnLabel; }
    }
  }

  async function removeMod(recId) {
    const i = MOD_DEFS.findIndex(r => r.id === recId);
    if (i < 0) return;
    const rec = MOD_DEFS[i];
    MOD_DEFS.splice(i, 1);
    try { await idbModDel(rec.id); } catch (e) {}
    const bid = rec.blockId;
    // 清掉世界里已有的这种方块（已加载区块 + 玩家改动记录）
    for (const [k, v] of [...edits]) if (v - 1 === bid) edits.delete(k);
    for (const ch of chunks.values()) {
      for (let j = 0; j < ch.length; j++) if (ch[j] === bid + 1) ch[j] = 0;
    }
    delete inv[bid];
    const m = blockMats[bid];
    if (m) (Array.isArray(m) ? m : [m]).forEach(x => { if (x.map) x.map.dispose(); x.dispose(); });
    delete blockMats[bid];
    delete BLOCKS[bid];
    delete blockColor[bid];
    delete iconURLs[bid];
    const pi = placeable.indexOf(bid);
    if (pi >= 0) placeable.splice(pi, 1);
    if (selected >= placeable.length) selected = 0;
    refreshAllChunks();
    buildBarIcons();
    updateModUI();
    updateHudStatsSafe();
    addChat("系统", "🧩 已移除模组方块「" + rec.name + "」");
  }
  function updateHudStatsSafe() { try { updateHUDStats(); } catch (e) {} }

  /* ---- 模组面板交互 ---- */
  // 两张导入卡片：ZIP 与 VXLM（.vxlm 只是改了后缀的 ZIP，解包/注册流程完全一致）
  document.getElementById("modPickZip").addEventListener("click", () => document.getElementById("modFileZip").click());
  document.getElementById("modPickVxlm").addEventListener("click", () => document.getElementById("modFileVxlm").click());
  document.getElementById("modFileZip").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    try { e.target.value = ""; } catch (err) {}
    if (f) importModFile(f, "modPickZip");
  });
  document.getElementById("modFileVxlm").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    try { e.target.value = ""; } catch (err) {}
    if (f) importModFile(f, "modPickVxlm");
  });

  // 材质包重建方块材质 / 图标时，把模组方块的材质与图标也重新生成；
  // 若材质包里有与模组方块 id / 名称同名的贴图，则优先用材质包的（覆盖模组自带贴图）
  function packBlobFor(rec) {
    const mi = (currentPack && currentPack.modImages) || {};
    return mi[String(rec.modId || "").toLowerCase()] ||
           mi[String(rec.name || "").toLowerCase()] || null;
  }
  async function reapplyModMaterials() {
    for (const rec of MOD_DEFS) {
      if (!rec.blobs) continue;
      const pb = packBlobFor(rec);
      try {
        await registerModBlock({ id: rec.modId, name: rec.name, unbreakable: rec.unbreakable,
                                 light: rec.light | 0, glass: !!rec.glass, alpha: rec.alpha, uiScript: rec.uiScript },
                               pb ? { side: pb } : rec.blobs, rec.blockId);
      } catch (e) { /* 坏模组跳过 */ }
    }
  }

  // 启动时恢复已安装模组：必须复用原来的方块 id，不然存档里的方块会错位；
  // 先等材质包恢复完成（它会 clearBlockMats 清空全部材质，模组要在它之后注册）
  modsReady = (async () => {
    try { await texPackRestore; } catch (e) {}
    try {
      const recs = await idbModAll();
      recs.sort((a, b) => (a.blockId | 0) - (b.blockId | 0));
      for (const rec of recs) {
        if (!rec.blobs) continue;
        try {
          const pb1 = packBlobFor(rec);
          await registerModBlock({ id: rec.modId, name: rec.name, unbreakable: rec.unbreakable,
                                   light: rec.light | 0, glass: !!rec.glass, alpha: rec.alpha, uiScript: rec.uiScript },
                                 pb1 ? { side: pb1 } : rec.blobs, rec.blockId);
          MOD_DEFS.push(rec);
        } catch (e) { /* 坏模组跳过 */ }
      }
      if (MOD_DEFS.length) buildBarIcons();
      updateModUI();
      if (currentPack) updateTexUI();   // 模组就位后刷新材质包面板，覆盖 chip 才能显示模组方块名
    } catch (e) { updateModUI(); }
  })();

  /* ================================================================
     4. 区块渲染（每区块 1 个不透明 + 1 个半透明 InstancedMesh）
  ================================================================ */
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const opaqueMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const transMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: .62 });
  const blockColor = BLOCKS.map(b => new THREE.Color(b.c2));
  const tmpObj = new THREE.Object3D();

  function rebuildChunkMesh(cx, cz) {
    const k = ckey(cx, cz);
    const old = chunkMeshes.get(k);
    if (old) { for (const m of old) { scene.remove(m); m.dispose(); } chunkMeshes.delete(k); }
    const ch = chunks.get(k) || genChunk(cx, cz);
    const x0 = cx * CHUNK, z0 = cz * CHUNK;
    const opq = [], trs = [];
    const texBuckets = new Map();   // 有贴图的方块类型 -> [x,y,z, ...]
    for (let lx = 0; lx < CHUNK; lx++) for (let lz = 0; lz < CHUNK; lz++) {
      const base = (lx * CHUNK + lz) * HY;
      const wx = x0 + lx, wz = z0 + lz;
      for (let y = 0; y < HY; y++) {
        const raw = ch[base + y];
        if (raw === 0) continue;
        const t = raw - 1, bd = BLOCKS[t];
        if (bd.water || bd.glass) {
          // 有材质包贴图的玻璃 / 水用专用透明材质，否则走默认半透明
          const L = lightAtCell(wx, y, wz);
          if (blockMats[t]) {
            let a = texBuckets.get(t);
            if (!a) { a = []; texBuckets.set(t, a); }
            a.push(wx, y, wz, t, L);
          } else trs.push(wx, y, wz, t, L);
          continue;
        }
        const nb = [
          getB(wx + 1, y, wz), getB(wx - 1, y, wz), getB(wx, y + 1, wz),
          getB(wx, y - 1, wz), getB(wx, y, wz + 1), getB(wx, y, wz - 1),
        ];
        if (!nb.some(n => n < 0 || BLOCKS[n].water || BLOCKS[n].glass)) continue;
        // 可见面的亮度 = 自身与六个邻居格光照的最大值
        let L = lightAtCell(wx, y, wz);
        const nbL = [
          lightAtCell(wx + 1, y, wz), lightAtCell(wx - 1, y, wz), lightAtCell(wx, y + 1, wz),
          lightAtCell(wx, y - 1, wz), lightAtCell(wx, y, wz + 1), lightAtCell(wx, y, wz - 1),
        ];
        for (let q = 0; q < 6; q++) if (nbL[q] > L) L = nbL[q];
        if (blockMats[t]) {                       // 材质包覆盖了这个方块
          // 命令方块：供能且材质包提供了 command_power 图 → 单独桶渲染供电外观
          const bk = (t === CMD_ID && cmdOnMat && cmdPoweredAt(wx, y, wz)) ? "cmdOn" : t;
          let a = texBuckets.get(bk);
          if (!a) { a = []; texBuckets.set(bk, a); }
          a.push(wx, y, wz, t, L);
        } else opq.push(wx, y, wz, t, L);
      }
    }
    const list = [];
    const tmpTint = new THREE.Color();
    const place = (mesh, arr, stride, texMode) => {
      for (let i = 0, j = 0; j < arr.length; j += stride, i++) {
        tmpObj.position.set(arr[j] + .5, arr[j + 1] + .5, arr[j + 2] + .5);
        tmpObj.updateMatrix();
        mesh.setMatrixAt(i, tmpObj.matrix);
        // 光照染色：越暗越黑（挖洞封死 = 全黑）
        const bright = lightTint(arr[j + stride - 1]);
        const t = arr[j + 3];
        if (texMode === "tex") {
          tmpTint.setScalar(bright);
        } else {
          tmpTint.copy(blockColor[t]).multiplyScalar(bright);
        }
        mesh.setColorAt(i, tmpTint);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      scene.add(mesh);
      list.push(mesh);
    };
    if (opq.length) place(new THREE.InstancedMesh(boxGeo, opaqueMat, opq.length / 5), opq, 5, "block");
    if (trs.length) place(new THREE.InstancedMesh(boxGeo, transMat, trs.length / 5), trs, 5, "block");
    for (const [t, arr] of texBuckets) {
      const mat = t === "cmdOn" ? cmdOnMat : blockMats[t];
      place(new THREE.InstancedMesh(boxGeo, mat, arr.length / 5), arr, 5, "tex");
    }
    if (list.length) chunkMeshes.set(k, list);
  }

  function refreshAround(x, z) {
    const cx = x >> 4, cz = z >> 4;
    rebuildChunkMesh(cx, cz);
    if ((x & 15) === 0) rebuildChunkMesh(cx - 1, cz);
    if ((x & 15) === 15) rebuildChunkMesh(cx + 1, cz);
    if ((z & 15) === 0) rebuildChunkMesh(cx, cz - 1);
    if ((z & 15) === 15) rebuildChunkMesh(cx, cz + 1);
  }

  /* ---- 流式加载：走近生成、走远卸载 ---- */
  let streamCx = null, streamCz = null, pendingChunks = [];
  function updateStreaming(force) {
    const pcx = Math.floor(player.pos.x / CHUNK), pcz = Math.floor(player.pos.z / CHUNK);
    if (!force && pcx === streamCx && pcz === streamCz) return;
    streamCx = pcx; streamCz = pcz;
    const need = [];
    for (let dx = -VIEW_R; dx <= VIEW_R; dx++) for (let dz = -VIEW_R; dz <= VIEW_R; dz++) {
      const d2 = dx * dx + dz * dz;
      if (d2 > VIEW_R * VIEW_R + VIEW_R) continue;
      need.push([pcx + dx, pcz + dz, d2]);
    }
    need.sort((a, b) => a[2] - b[2]);   // 近的先建
    pendingChunks = need;
    // 卸载远处的网格与数据（玩家改动存在 edits 里，不会丢）
    for (const k of [...chunkMeshes.keys()]) {
      const c = k.split(",");
      const dx = +c[0] - pcx, dz = +c[1] - pcz;
      if (dx * dx + dz * dz > (VIEW_R + 2) * (VIEW_R + 2)) {
        for (const m of chunkMeshes.get(k)) { scene.remove(m); m.dispose(); }
        chunkMeshes.delete(k);
        if (!pinned.has(k)) chunks.delete(k);
      }
    }
  }
  function processChunkQueue(budget) {
    let n = 0;
    while (pendingChunks.length && n < budget) {
      const [cx, cz] = pendingChunks.shift();
      const k = ckey(cx, cz);
      if (!chunkMeshes.has(k)) { rebuildChunkMesh(cx, cz); n++; }
      else if (!chunks.has(k)) genChunk(cx, cz);
    }
  }

  /* ================================================================
     5. 破坏粒子 & 音效
  ================================================================ */
  const particles = [];
  const pGeo = new THREE.BoxGeometry(.12, .12, .12);
  function spawnParticles(x, y, z, colorHex) {
    for (let i = 0; i < 7; i++) {
      const m = new THREE.Mesh(pGeo, new THREE.MeshBasicMaterial({ color: colorHex }));
      m.position.set(x + rnd() * .8 - .4, y + rnd() * .8 - .4, z + rnd() * .8 - .4);
      scene.add(m);
      particles.push({ m, vx: (rnd() - .5) * 4, vy: 2 + rnd() * 3, vz: (rnd() - .5) * 4, life: .8 });
    }
  }
  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { scene.remove(p.m); p.m.material.dispose(); particles.splice(i, 1); continue; }
      p.vy -= 14 * dt;
      p.m.position.x += p.vx * dt; p.m.position.y += p.vy * dt; p.m.position.z += p.vz * dt;
      p.m.material.opacity = p.life; p.m.material.transparent = true;
    }
  }

  let AC = null;
  function sfx(f, d, type, g) {
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      const o = AC.createOscillator(), v = AC.createGain();
      o.type = type || "square"; o.frequency.value = f;
      v.gain.value = g || .04;
      o.connect(v); v.connect(AC.destination);
      o.start(); o.stop(AC.currentTime + (d || .08));
    } catch (e) {}
  }

  /* ================================================================
     6. 背包 / 合成 / 模式
  ================================================================ */
  let creative = false;
  const inv = {}; // blockId -> 数量；"apple" -> 苹果数量
  function invCount(k) { return creative ? Infinity : (inv[k] || 0); }
  function invAdd(k, n) { if (!creative) inv[k] = (inv[k] || 0) + n; }
  function invTake(k, n) {
    if (creative) return true;
    if ((inv[k] || 0) >= n) { inv[k] -= n; return true; }
    return false;
  }

  /* ================================================================
     7. 玩家 & 生存数值
  ================================================================ */
  const player = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), onGround: false,
    hp: 20, hunger: 10, breath: 10, fallPeak: 0 };
  let yaw = 0, pitch = -0.1;
  let joyVec = { x: 0, y: 0 };
  let jumpHeld = false;
  let descHeld = false;                 // 降落键 / Shift 是否按住
  let flying = false;                   // 创造模式飞行
  let crouching = false;                // 生存模式下蹲
  let phCur = PH, eyeCur = EYE;         // 平滑过渡的当前身高 / 眼高
  let crouchByKey = false;              // 蹲下是否由 Shift 按住触发（松开才起身）
  let lastUnflyAt = -1e9;               // 最近一次结束飞行的时刻（避免落地瞬间立刻蹲下）
  const keys = {};
  let dead = false, started = false;

  function findSpawn() {
    for (let r = 0; r < 60; r++) {
      const x = Math.round((rnd() - .5) * r * 8);
      const z = Math.round((rnd() - .5) * r * 8);
      const h = terrainH(x, z);
      if (h <= SEA + 1) continue;
      // 头顶两格必须为空，避免出生在树冠/树叶里
      if (getB(x, h + 1, z) >= 0 || getB(x, h + 2, z) >= 0) continue;
      player.pos.set(x + .5, h + 1.2, z + .5);
      return;
    }
    player.pos.set(.5, terrainH(0, 0) + 3, .5);
  }
  function respawn() {
    findSpawn();
    player.vel.set(0, 0, 0);
    player.hp = 20; player.hunger = 10; player.breath = 10; player.fallPeak = player.pos.y;
    yaw = Math.PI * .25; pitch = -0.1;
    dead = false;
    flying = false; crouching = false; phCur = PH; eyeCur = EYE;
    document.getElementById("deathOverlay").classList.add("hidden");
    mobs.slice().forEach(killMob);
    updateMoveUI(); updateHUDStats();
    if (!isTouch) { const p = cv.requestPointerLock(); if (p && p.catch) p.catch(() => {}); }
  }
  function die(reason) {
    if (dead || creative) return;
    dead = true;
    flying = false; crouching = false; phCur = PH; eyeCur = EYE;
    updateMoveUI();
    document.getElementById("deathReason").textContent = reason;
    document.getElementById("deathOverlay").classList.remove("hidden");
    if (!isTouch && locked) document.exitPointerLock();
    sfx(90, .4, "sawtooth", .06);
  }
  function applyDamage(n, reason) {
    if (creative || dead) return;
    player.hp = Math.max(0, player.hp - n);
    const f = document.getElementById("hurtFlash");
    f.style.opacity = .8;
    setTimeout(() => { f.style.opacity = 0; }, 120);
    sfx(110, .15, "sawtooth", .05);
    updateHUDStats();
    if (player.hp <= 0) die(reason);
  }

  /* ---------- 飞行 / 下蹲 ---------- */
  function updateMoveUI() {
    const jb = document.getElementById("jumpBtn");
    if (jb) { jb.classList.toggle("fly", flying); jb.textContent = flying ? "✈" : "⤒"; }
    const db = document.getElementById("descBtn");
    if (db) db.classList.toggle("on", crouching);
    const st = document.getElementById("stateTag");
    if (st) st.textContent = flying ? " · 🕊飞行" : (crouching ? " · 🧎下蹲" : "");
  }

  // 创造模式飞行开关（双击空格 / 双击跳跃键触发）
  function setFlying(v) {
    if (v && !creative) return;   // 生存模式不能飞：静默忽略，不弹提示
    if (v === flying) return;
    flying = v;
    if (v) {
      // 起飞：取消下蹲、清空坠落高度，避免刚起飞就被判定摔伤
      crouching = false;
      player.fallPeak = player.pos.y;
      player.vel.y = 0;
      addChat("系统", "🕊 已起飞！按住 ⤒/空格 上升，按住 ⤓/Shift 下降，落地或再双击即可停下");
    } else {
      lastUnflyAt = performance.now();
      addChat("系统", "🕊 已关闭飞行，重力恢复");
    }
    updateMoveUI();
    sfx(v ? 660 : 380, .12, "sine", .05);
  }

  // 头顶是否有空间站起来（下蹲后起身的判定）
  function canStand() {
    return !collides(player.pos.x, player.pos.y, player.pos.z, PW, PH - .02);
  }

  // 生存模式下蹲开关（第二次点就是起身）
  function setCrouch(v, quiet) {
    if (flying || dead) return;
    if (v) {
      if (!player.onGround) return;      // 只能站在地上蹲
      crouching = true;
      if (!quiet) sfx(240, .08, "sine", .04);
    } else {
      if (!canStand()) {
        if (!quiet) {
          addChat("系统", "头顶有方块，暂时站不起来…");
          sfx(70, .08, "square", .03);
        }
        return;
      }
      crouching = false;
      if (!quiet) sfx(320, .08, "sine", .04);
    }
    updateMoveUI();
  }
  function toggleCrouch() { setCrouch(!crouching); }

  // 下蹲防掉落：新位置脚下的 AABB 范围内是否还有实体方块
  function supportUnder(x, z) {
    const y0 = Math.floor(player.pos.y - 0.08);
    return solidAt(Math.floor(x - PW), y0, Math.floor(z - PW)) ||
           solidAt(Math.floor(x + PW), y0, Math.floor(z - PW)) ||
           solidAt(Math.floor(x - PW), y0, Math.floor(z + PW)) ||
           solidAt(Math.floor(x + PW), y0, Math.floor(z + PW));
  }

  function collides(px, py, pz, hw, hh) {
    const minX = Math.floor(px - hw), maxX = Math.floor(px + hw);
    const minY = Math.floor(py), maxY = Math.floor(py + hh);
    const minZ = Math.floor(pz - hw), maxZ = Math.floor(pz + hw);
    for (let x = minX; x <= maxX; x++)
      for (let y = minY; y <= maxY; y++)
        for (let z = minZ; z <= maxZ; z++)
          if (solidAt(x, y, z)) return true;
    return false;
  }

  // 生存数值节奏
  let hungerAcc = 0, starveAcc = 0, regenAcc = 0;
  function updateSurvival(dt) {
    if (creative || dead) return;
    // 饥饿
    hungerAcc += dt;
    if (hungerAcc > 35) { hungerAcc = 0; player.hunger = Math.max(0, player.hunger - 1); updateHUDStats(); }
    if (player.hunger <= 0) {
      starveAcc += dt;
      if (starveAcc > 4) { starveAcc = 0; applyDamage(1, "饿死了…记得打开 🍽 食物菜单吃东西！"); }
    } else if (player.hunger >= 8 && player.hp < 20) {
      regenAcc += dt;
      if (regenAcc > 3) { regenAcc = 0; player.hp = Math.min(20, player.hp + 1); updateHUDStats(); }
    }
    // 氧气
    const headWater = waterAt(Math.floor(player.pos.x), Math.floor(player.pos.y + EYE), Math.floor(player.pos.z));
    if (headWater) {
      player.breath -= dt;
      if (player.breath <= 0) { player.breath = 0; applyDamage(1, "淹死了…"); }
    } else {
      player.breath = Math.min(10, player.breath + dt * 4);
    }
    document.getElementById("breathBar").style.display = headWater ? "block" : "none";
    document.getElementById("breathFill").style.width = (player.breath * 10) + "%";
  }

  function updatePlayer(dt) {
    // 输入合成
    let ix = 0, iz = 0;
    if (keys["KeyW"]) iz -= 1; if (keys["KeyS"]) iz += 1;
    if (keys["KeyA"]) ix -= 1; if (keys["KeyD"]) ix += 1;
    ix += joyVec.x; iz += joyVec.y;
    const il = Math.hypot(ix, iz);
    if (il > 1) { ix /= il; iz /= il; }

    // 下蹲时身高 / 眼高平滑过渡
    const tPH = crouching ? PH_CROUCH : PH, tEYE = crouching ? EYE_CROUCH : EYE;
    const kSm = Math.min(1, dt * 14);
    phCur += (tPH - phCur) * kSm;
    eyeCur += (tEYE - eyeCur) * kSm;

    // 电脑端：Shift 按住 = 蹲下（站起需头顶有空间；刚落地时留一点缓冲）
    if (!isTouch && !flying) {
      const shiftDown = keys["ShiftLeft"] || keys["ShiftRight"];
      if (shiftDown && player.onGround && !crouching && performance.now() - lastUnflyAt > 350) {
        crouchByKey = true; setCrouch(true, true);
      } else if (!shiftDown && crouchByKey) {
        if (crouching) setCrouch(false, true);
        if (!crouching) crouchByKey = false;   // 头顶被挡时保持标记，走出来会自动起身
      }
    }

    const inWater = waterAt(Math.floor(player.pos.x), Math.floor(player.pos.y + .4), Math.floor(player.pos.z)) ||
                    waterAt(Math.floor(player.pos.x), Math.floor(player.pos.y + eyeCur * .8), Math.floor(player.pos.z));
    let spd = WALK * (inWater ? .6 : 1);
    if (crouching) spd *= .45;        // 蹲着走更慢
    if (flying) spd *= FLY_WALK;      // 飞行时水平更快
    const sinY = Math.sin(yaw), cosY = Math.cos(yaw);
    player.vel.x = (ix * cosY + iz * sinY) * spd;
    player.vel.z = (-ix * sinY + iz * cosY) * spd;

    const pressUp = jumpHeld || keys["Space"];
    const pressDown = descHeld || keys["ShiftLeft"] || keys["ShiftRight"];

    if (flying) {
      // 飞行：无重力，按住上升键升、按住降落键降
      player.vel.y = (pressUp ? FLY_SPEED : 0) - (pressDown ? FLY_SPEED : 0);
      player.fallPeak = player.pos.y;
    } else if (inWater) {
      player.vel.y -= GRAVITY * .22 * dt;
      if (pressUp) player.vel.y = Math.min(player.vel.y + 34 * dt, 3.2);
      if (pressDown) player.vel.y -= 26 * dt;
      player.vel.y = Math.max(player.vel.y, pressDown ? -5.5 : -3);  // 按住可加速下潜
      player.fallPeak = player.pos.y;
    } else {
      player.vel.y -= GRAVITY * dt;
      if (pressDown) player.vel.y -= GRAVITY * .7 * dt;              // 空中按住降落键快速下坠
      if (pressUp && player.onGround) { player.vel.y = JUMP_V; player.onGround = false; }
    }

    const p = player.pos;
    const edgeGuard = crouching && player.onGround && !flying;   // 蹲着不会走出方块边缘
    let nx = p.x + player.vel.x * dt;
    if (!collides(nx, p.y, p.z, PW, phCur) && (!edgeGuard || supportUnder(nx, p.z))) p.x = nx;
    let nz = p.z + player.vel.z * dt;
    if (!collides(p.x, p.y, nz, PW, phCur) && (!edgeGuard || supportUnder(p.x, nz))) p.z = nz;
    let ny = p.y + player.vel.y * dt;
    if (!collides(p.x, ny, p.z, PW, phCur)) { p.y = ny; player.onGround = false; }
    else {
      if (player.vel.y < 0) {
        player.onGround = true;
        if (flying) setFlying(false);        // 创造飞行落地后自动结束飞行
        else {
          // 摔落伤害
          const fallDist = player.fallPeak - p.y;
          if (fallDist > 3.5) applyDamage(Math.round(fallDist - 3), "从高处摔下去了…");
        }
      }
      player.vel.y = 0;
    }
    if (flying) player.fallPeak = p.y;
    else if (!player.onGround && !inWater) player.fallPeak = Math.max(player.fallPeak, p.y);
    else if (player.onGround) player.fallPeak = p.y;
    if (p.y < -20) { player.pos.set(p.x, 30, p.z); player.vel.set(0, 0, 0); }

    camera.position.set(p.x, p.y + eyeCur, p.z);
    camera.rotation.set(0, 0, 0);
    camera.rotateY(yaw);
    camera.rotateX(pitch);
  }

  /* ================================================================
     8. 僵尸
  ================================================================ */
  const mobs = [];
  const zGeoBody = new THREE.BoxGeometry(.5, 1.1, .3);
  const zGeoHead = new THREE.BoxGeometry(.45, .45, .45);
  const zGeoLeg = new THREE.BoxGeometry(.46, .6, .28);
  function makeZombieMesh() {
    const g = new THREE.Group();
    const mats = {
      body: new THREE.MeshLambertMaterial({ color: 0x2f7d3f }),
      head: new THREE.MeshLambertMaterial({ color: 0x4ea54e }),
      leg:  new THREE.MeshLambertMaterial({ color: 0x2b3a8f }),
    };
    const body = new THREE.Mesh(zGeoBody, mats.body); body.position.y = 1.15;
    const head = new THREE.Mesh(zGeoHead, mats.head); head.position.y = 1.93;
    const leg = new THREE.Mesh(zGeoLeg, mats.leg); leg.position.y = .3;
    g.add(body); g.add(head); g.add(leg);
    return { g, mats };
  }
  function spawnZombie() {
    for (let tr = 0; tr < 6; tr++) {
      const a = rnd() * Math.PI * 2, d = 16 + rnd() * 14;
      const x = Math.floor(player.pos.x + Math.cos(a) * d);
      const z = Math.floor(player.pos.z + Math.sin(a) * d);
      let hy = -1;
      for (let y = HY - 2; y > 0; y--) if (solidAt(x, y, z)) { hy = y; break; }
      if (hy < 0 || waterAt(x, hy + 1, z)) continue;
      const { g, mats } = makeZombieMesh();
      g.position.set(x + .5, hy + 1, z + .5);
      scene.add(g);
      mobs.push({ g, mats, pos: g.position, vel: new THREE.Vector3(), hp: 9,
        hurtT: 0, atkT: 0, wanderT: 0, wdir: new THREE.Vector3(), onGround: false });
      return;
    }
  }
  function killMob(m) {
    scene.remove(m.g);
    m.mats.body.dispose(); m.mats.head.dispose(); m.mats.leg.dispose();
    const i = mobs.indexOf(m);
    if (i >= 0) mobs.splice(i, 1);
  }
  function hitMob(m, dmg, dir) {
    m.hp -= dmg; m.hurtT = .25;
    m.mats.body.color.set(0xff5555); m.mats.head.color.set(0xff7777);
    m.vel.x += dir.x * 5; m.vel.z += dir.z * 5; m.vel.y = 4;
    sfx(220, .1, "square", .05);
    if (m.hp <= 0) {
      killMob(m);
      if (!creative) {
        const n = 1 + Math.floor(rnd() * 2);
        invAdd("rawmeat", n);
        addChat("系统", "僵尸被击杀了！掉了 " + n + " 块生肉 🍖（可合成熟肉排）");
      } else addChat("系统", "僵尸被击杀了！");
      sfx(140, .2, "triangle", .05);
      renderInv();
    }
  }
  function updateMobs(dt, night) {
    // 生成
    if (!creative && !dead && night && mobs.length < 10) {
      if (rnd() < dt * .45) spawnZombie();
    }
    const pp = player.pos;
    for (let i = mobs.length - 1; i >= 0; i--) {
      const m = mobs[i];
      if (!night) { m.hp -= dt * 5; if (m.hp <= 0) { killMob(m); continue; } } // 白天燃烧
      if (m.hurtT > 0) {
        m.hurtT -= dt;
        if (m.hurtT <= 0) { m.mats.body.color.set(0x2f7d3f); m.mats.head.color.set(0x4ea54e); }
      }
      // 光照染色：僵尸所在处越暗越黑
      if (m.hurtT <= 0) {
        const mb = lightTint(lightAtCell(Math.floor(m.pos.x), Math.floor(m.pos.y + 1.2), Math.floor(m.pos.z)));
        m.mats.body.color.setHex(0x2f7d3f).multiplyScalar(mb);
        m.mats.head.color.setHex(0x4ea54e).multiplyScalar(mb);
        m.mats.leg.color.setHex(0x2b3a8f).multiplyScalar(mb);
      }
      // 目标
      const dx = pp.x - m.pos.x, dz = pp.z - m.pos.z;
      const dist = Math.hypot(dx, dz);
      let mx = 0, mz = 0;
      if (!dead && dist < 26) { mx = dx / dist; mz = dz / dist; }
      else {
        m.wanderT -= dt;
        if (m.wanderT <= 0) { m.wanderT = 2 + rnd() * 3; m.wdir.set(rnd() - .5, 0, rnd() - .5); }
        mx = m.wdir.x; mz = m.wdir.z;
      }
      const inWater = waterAt(Math.floor(m.pos.x), Math.floor(m.pos.y + .4), Math.floor(m.pos.z));
      const spd = inWater ? 1.2 : 1.9;
      m.vel.x = mx * spd; m.vel.z = mz * spd;
      if (inWater) { m.vel.y = Math.min(m.vel.y + 20 * dt, 2.4); }
      else m.vel.y -= GRAVITY * dt;

      const oldX = m.pos.x, oldZ = m.pos.z;
      let nx = m.pos.x + m.vel.x * dt;
      if (!collides(nx, m.pos.y, m.pos.z, .3, 1.9)) m.pos.x = nx;
      let nz = m.pos.z + m.vel.z * dt;
      if (!collides(m.pos.x, m.pos.y, nz, .3, 1.9)) m.pos.z = nz;
      let ny = m.pos.y + m.vel.y * dt;
      if (!collides(m.pos.x, ny, m.pos.z, .3, 1.9)) { m.pos.y = ny; m.onGround = false; }
      else { if (m.vel.y < 0) m.onGround = true; m.vel.y = 0; }
      // 撞墙跳跃
      const moved2 = Math.hypot(m.pos.x - oldX, m.pos.z - oldZ);
      const want2 = spd * dt;
      if (moved2 < want2 * .4 && m.onGround) m.vel.y = 8;
      if (m.pos.y < -20) { killMob(m); continue; }
      // 面向玩家
      m.g.rotation.y = Math.atan2(dx, dz);
      // 攻击
      m.atkT -= dt;
      const pd = Math.hypot(pp.x - m.pos.x, pp.z - m.pos.z);
      if (!creative && !dead && pd < 1.1 && Math.abs(pp.y - m.pos.y) < 1.7 && m.atkT <= 0) {
        m.atkT = 1.0;
        applyDamage(2, "被僵尸抓住了…天黑请点灯（多插火把是不可能的，快跑！）");
      }
    }
  }

  /* ================================================================
     9. 射线 & 交互动作
  ================================================================ */
  const tmpDir = new THREE.Vector3();
  function raycast() {
    camera.getWorldDirection(tmpDir);
    const o = camera.position;
    let x = Math.floor(o.x), y = Math.floor(o.y), z = Math.floor(o.z);
    const stepX = Math.sign(tmpDir.x), stepY = Math.sign(tmpDir.y), stepZ = Math.sign(tmpDir.z);
    const dX = Math.abs(1 / tmpDir.x), dY = Math.abs(1 / tmpDir.y), dZ = Math.abs(1 / tmpDir.z);
    let tX = dX * (stepX > 0 ? (x + 1 - o.x) : (o.x - x));
    let tY = dY * (stepY > 0 ? (y + 1 - o.y) : (o.y - y));
    let tZ = dZ * (stepZ > 0 ? (z + 1 - o.z) : (o.z - z));
    let face = [0, 0, 0], t = 0;
    while (t <= REACH) {
      const blk = getB(x, y, z);
      if (blk >= 0 && !BLOCKS[blk].noPick) return { x, y, z, face, type: blk, t };
      if (tX < tY && tX < tZ) { x += stepX; t = tX; tX += dX; face = [-stepX, 0, 0]; }
      else if (tY < tZ) { y += stepY; t = tY; tY += dY; face = [0, -stepY, 0]; }
      else { z += stepZ; t = tZ; tZ += dZ; face = [0, 0, -stepZ]; }
    }
    return null;
  }
  function mobRay(maxT) {
    camera.getWorldDirection(tmpDir);
    const o = camera.position;
    let best = null;
    for (const m of mobs) {
      const cx = m.pos.x - o.x, cy = m.pos.y + 1.1 - o.y, cz = m.pos.z - o.z;
      const t = cx * tmpDir.x + cy * tmpDir.y + cz * tmpDir.z;
      if (t < .3 || t > maxT) continue;
      const px = cx - tmpDir.x * t, py = cy - tmpDir.y * t, pz = cz - tmpDir.z * t;
      if (Math.hypot(px, py, pz) < .95 && (!best || t < best.t)) best = { m, t };
    }
    return best;
  }

  const hl = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
    new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: .6 })
  );
  hl.visible = false;
  scene.add(hl);

  function breakBlock() {
    const hit = raycast();
    if (!hit) return false;
    return breakCell(hit);
  }
  // 破坏一个格子的核心逻辑（breakBlock 与调试钩子共用）
  function breakCell(hit) {
    const bd = BLOCKS[hit.type];
    // 创造模式可以破坏任何方块（包括基岩 / unbreakable 模组方块）
    if (bd.unbreakable && !creative) { sfx(60, .06, "square", .03); return false; }
    spawnParticles(hit.x + .5, hit.y + .5, hit.z + .5, bd.c1);
    setB(hit.x, hit.y, hit.z, -1);
    if (hit.type === CMD_ID) { cmdBlocks.delete(cmdKey(hit.x, hit.y, hit.z)); netSendCmd(cmdKey(hit.x, hit.y, hit.z), "", false, true); }   // 拆掉命令方块，指令数据一起清除
    netSendBlock(hit.x, hit.y, hit.z, -1);   // 联机：广播方块改动
    refreshAround(hit.x, hit.z);
    sfx(180, .07, "square", .035);
    // 掉落
    if (!creative) {
      if (hit.type === B.LEAF) {
        const r = rnd();
        if (r < .22) { invAdd("apple", 1); addChat("系统", "获得了 1 个苹果 🍎"); }
        else if (r < .7) invAdd(B.LEAF, 1);
      } else if (hit.type === B.BERRY) {
        const n = 2 + (rnd() < .5 ? 1 : 0);
        invAdd("berry", n);
        invAdd(B.BERRY, 1);
        addChat("系统", "摘到了 " + n + " 颗浆果 🫐");
      } else {
        const drop = bd.drop === undefined ? hit.type : bd.drop;
        if (drop >= 0) invAdd(drop, 1);
      }
      renderInv();
    }
    return true;
  }
  function placeBlock() {
    const hit = raycast();
    if (!hit) return;
    if (hit.type === CMD_ID) { openCmdBlock(hit); return; }   // 对着命令方块使用 = 编辑指令
    const bdHit = BLOCKS[hit.type];
    if (bdHit && bdHit.uiScript) { openBlockUi(hit); return; } // 带 ui.js 的模组方块 = 打开自定义界面
    const id = placeable[selected];
    if (!invTake(id, 1)) { sfx(70, .08, "square", .03); return; } // 没方块了
    const nx = hit.x + hit.face[0], ny = hit.y + hit.face[1], nz = hit.z + hit.face[2];
    if (ny < 0 || ny >= HY) return;
    const p = player.pos;
    if (nx + 1 > p.x - PW && nx < p.x + PW && nz + 1 > p.z - PW && nz < p.z + PW &&
        ny + 1 > p.y && ny < p.y + PH) { invAdd(id, 1); return; }
    if (getB(nx, ny, nz) < 0) { setB(nx, ny, nz, id); refreshAround(nx, nz); netSendBlock(nx, ny, nz, id); sfx(320, .06, "square", .03); renderInv(); }
    else invAdd(id, 1);
  }
  function attack() {
    const bhit = raycast();
    const mhit = mobRay(bhit ? bhit.t : REACH);
    if (mhit) {
      camera.getWorldDirection(tmpDir);
      hitMob(mhit.m, 3, tmpDir);
      return true;
    }
    return breakBlock();
  }
  const foodMenu = document.getElementById("foodMenu");
  function eatFood(k) {
    const f = FOODS.find(x => x.k === k);
    if (!f) return;
    if (creative) { player.hunger = 10; updateHUDStats(); sfx(500, .1, "sine", .05); return; }
    if ((inv[k] || 0) > 0 && player.hunger < 10) {
      inv[k]--;
      player.hunger = Math.min(10, player.hunger + f.v);
      player.hp = Math.min(20, player.hp + 1);
      sfx(520, .1, "sine", .05);
      addChat("系统", "吃了 " + f.icon + f.name + "（饥饿+" + f.v + "）");
      updateHUDStats(); renderInv(); renderFoodMenu();
    } else sfx(70, .08, "square", .03);
  }
  function quickEat() { // Q 键快速进食：优先吃恢复最多的
    if (creative) { player.hunger = 10; updateHUDStats(); sfx(500, .1, "sine", .05); return; }
    const f = FOODS.filter(x => (inv[x.k] || 0) > 0).sort((a, b) => b.v - a.v)[0];
    if (f) eatFood(f.k); else sfx(70, .08, "square", .03);
  }
  function renderFoodMenu() {
    const list = document.getElementById("foodList");
    list.innerHTML = "";
    FOODS.forEach((f) => {
      const row = document.createElement("div");
      row.className = "food-row";
      const c = creative ? "∞" : (inv[f.k] || 0);
      row.innerHTML = '<div class="txt">' + f.icon + " " + f.name + " ×" + c +
        '<div class="sub">饥饿 +' + f.v + "</div></div>";
      const btn = document.createElement("button");
      btn.textContent = "吃";
      btn.disabled = !creative && !(inv[f.k] > 0);
      btn.addEventListener("click", () => eatFood(f.k));
      row.appendChild(btn);
      list.appendChild(row);
    });
  }
  function toggleFoodMenu() {
    const open = foodMenu.classList.toggle("open");
    if (open) renderFoodMenu();
  }
  foodMenu.addEventListener("click", (e) => { if (e.target === foodMenu) foodMenu.classList.remove("open"); });

  /* ================================================================
     10. 物品栏 UI / 快捷条 / 合成
  ================================================================ */
  let selected = 0;
  const hotbarEl = document.getElementById("hotbar");
  const invGrid = document.getElementById("invGrid");
  const invCur = document.getElementById("invCur");
  const craftList = document.getElementById("craftList");

  const hotTypes = placeable.slice(0, 8);
  function buildBarIcons() {
    hotbarEl.innerHTML = ""; invGrid.innerHTML = "";
    hotTypes.forEach((id, i) => {
      const b = BLOCKS[id];
      const d = document.createElement("div");
      d.className = "slot" + (i === selected ? " active" : "");
      d.style.setProperty("--c1", b.c1);
      d.style.setProperty("--c2", b.c2);
      d.innerHTML = '<div class="cube"></div><span class="num">' + (i + 1) + '</span><span class="cnt"></span>';
      if (iconURLs[id]) d.querySelector(".cube").style.backgroundImage = 'url("' + iconURLs[id] + '")';
      d.addEventListener("click", () => select(i));
      hotbarEl.appendChild(d);
    });
    placeable.forEach((id) => {
      const b = BLOCKS[id];
      const g = document.createElement("div");
      g.className = "inv-item";
      g.style.setProperty("--c1", b.c1);
      g.style.setProperty("--c2", b.c2);
      g.dataset.bid = id;
      g.innerHTML = '<div class="cube"></div><span>' + b.name + '<br><b class="icnt"></b></span>';
      if (iconURLs[id]) g.querySelector(".cube").style.backgroundImage = 'url("' + iconURLs[id] + '")';
      g.addEventListener("click", () => { select(placeable.indexOf(id)); closeInv(); });
      invGrid.appendChild(g);
    });
    if (typeof selected === "number") select(selected);
    renderInv();
  }
  buildBarIcons();
  function select(i) {
    selected = Math.max(0, Math.min(placeable.length - 1, i));
    invCur.textContent = BLOCKS[placeable[selected]].name;
    [...hotbarEl.children].forEach((s, k) => s.classList.toggle("active", k === selected));
    [...invGrid.children].forEach((g) => g.classList.toggle("sel", placeable.indexOf(+g.dataset.bid) === selected));
  }
  function renderInv() {
    [...invGrid.children].forEach((g) => {
      const id = +g.dataset.bid;
      const c = invCount(id);
      g.querySelector(".icnt").textContent = creative ? "∞" : "×" + (inv[id] || 0);
      g.classList.toggle("zero", !creative && !(inv[id] > 0));
    });
    [...hotbarEl.children].forEach((s, k) => {
      const id = hotTypes[k];
      s.querySelector(".cnt").textContent = creative ? "" : (inv[id] || 0);
    });
    // 合成按钮状态
    [...craftList.children].forEach((row) => {
      const r = row._recipe;
      const ok = Object.keys(r.inp).every(k => invCount(k) >= r.inp[k]);
      row.querySelector("button").disabled = !ok;
    });
    document.getElementById("eatBtn").textContent = "🍽";
    document.getElementById("foodBox").innerHTML =
      FOODS.map(f => f.icon + " " + f.name + " ×" + (creative ? "∞" : (inv[f.k] || 0))).join("　");
  }
  RECIPES.forEach((r) => {
    const row = document.createElement("div");
    row.className = "craft-row";
    row._recipe = r;
    row.innerHTML = '<span class="txt">' + r.label + '</span><button>合成</button>';
    row.querySelector("button").addEventListener("click", () => {
      const ok = Object.keys(r.inp).every(k => invTake(k, r.inp[k]));
      if (!ok) return;
      Object.keys(r.out).forEach(k => invAdd(k, r.out[k]));
      sfx(660, .12, "sine", .05);
      addChat("系统", "合成成功：" + r.label);
      renderInv();
    });
    craftList.appendChild(row);
  });

  /* ================================================================
     11. E 物品栏 / T 聊天
  ================================================================ */
  const invOverlay = document.getElementById("invOverlay");
  const chatOverlay = document.getElementById("chatOverlay");
  let invOpen = false, chatOpen = false, cmdOpen = false;
  let blockUiOpen = false, blockUiCtx = null;   // 模组方块自定义 UI（ui.js）状态

  let pauseOpen = false;
  const pauseMenu = document.getElementById("pauseMenu");
  function maybePause() {
    if (!started || pauseOpen || dead || invOpen || chatOpen || cmdOpen || blockUiOpen || netOpen) return;
    pauseOpen = true;
    document.getElementById("pauseSaveName").textContent = "存档：" + (currentSaveName || "-");
    pauseMenu.classList.remove("hidden");
    if (!isTouch && locked) document.exitPointerLock();
  }
  function openInv() {
    invOpen = true; renderInv();
    invOverlay.classList.add("open");
    if (!isTouch && locked) document.exitPointerLock();
  }
  function closeInv() {
    invOpen = false;
    invOverlay.classList.remove("open");
    if (!isTouch && started) { const p = cv.requestPointerLock(); if (p && p.catch) p.catch(() => {}); }
  }
  invOverlay.addEventListener("click", (e) => { if (e.target === invOverlay) closeInv(); });

  const chatHistory = document.getElementById("chatHistory");
  const chatInput = document.getElementById("chatInput");
  const chatLog = document.getElementById("chatLog");
  function addChat(who, text) {
    const esc = String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const mk = () => {
      const m = document.createElement("div");
      m.className = "chat-msg";
      m.innerHTML = '<span class="who">' + who + ':</span> ' + esc;
      return m;
    };
    const m1 = mk(); chatLog.appendChild(m1);
    setTimeout(() => { m1.classList.add("fade"); setTimeout(() => m1.remove(), 900); }, 8000);
    while (chatLog.children.length > 6) chatLog.firstChild.remove();
    const m2 = mk(); chatHistory.appendChild(m2);
    chatHistory.scrollTop = chatHistory.scrollHeight;
  }
  function openChat() {
    chatOpen = true;
    chatOverlay.classList.add("open");
    if (!isTouch && locked) document.exitPointerLock();
    setTimeout(() => chatInput.focus(), 60);
  }
  function closeChat() { chatOpen = false; chatOverlay.classList.remove("open"); chatInput.blur();
    if (!isTouch && started) { const p = cv.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } }
  function sendChat() {
    const v = chatInput.value.trim();
    if (v) {
      if (v[0] === "/") {
        const r = runCommand(v, "我");
        if (r.msg) addChat("系统", r.msg);
      } else if (/^timeset\b/i.test(v) || /^time\s+set\b/i.test(v)) {   // 老写法：不带斜杠也认
        const r = runCommand(v, "我");
        if (r.msg) addChat("系统", r.msg);
      } else {
        addChat("我", v);
        netPost("chat", { text: v });   // 联机：把聊天广播出去
      }
      chatInput.value = "";
    }
    closeChat();
  }
  document.getElementById("btnT").addEventListener("click", () => chatOpen ? closeChat() : openChat());
  document.getElementById("chatClose").addEventListener("click", closeChat);
  document.getElementById("chatSend").addEventListener("click", sendChat);
  chatInput.addEventListener("keydown", (e) => { if (e.key === "Enter") sendChat(); e.stopPropagation(); });
  chatOverlay.addEventListener("click", (e) => { if (e.target === chatOverlay) closeChat(); });

  /* ================================================================
     11.5 指令系统（聊天栏 / 命令方块共用）
  ================================================================ */
  // 一天 = DAY_LEN 秒，t01 = 0 日出 → 0.25 正午 → 0.5 日落 → 0.75 午夜
  const TIME_PRESETS = {
    morning:   { t01: .06, label: "清晨" },
    noon:      { t01: .25, label: "正午" },
    afternoon: { t01: .40, label: "午后" },
    twilight:  { t01: .51, label: "黄昏" },
    midnight:  { t01: .75, label: "午夜" },
  };
  function setDayTime(t01) {              // t01: 0~1，一天中的位置
    t01 = ((t01 % 1) + 1) % 1;
    elapsed = Math.floor(elapsed / DAY_LEN) * DAY_LEN + t01 * DAY_LEN;
    const elev = Math.sin(t01 * Math.PI * 2);
    wasNight = (elev + .18) / .36 < .25;  // 静默同步，避免误报“天黑了/天亮了”
  }
  function cmdTimeset(arg) {
    arg = (arg || "").trim().toLowerCase();
    if (!arg) return { ok: false, msg: "用法：/timeset <morning|noon|afternoon|twilight|midnight|0~24000>" };
    let t01 = null, name = arg;
    if (TIME_PRESETS[arg]) { t01 = TIME_PRESETS[arg].t01; name = TIME_PRESETS[arg].label; }
    else if (/^\d+$/.test(arg)) {         // 兼容 Minecraft 风格 tick（0~24000）
      const tick = Math.min(+arg, 24000);
      t01 = tick / 24000; name = tick + " tick";
    }
    if (t01 === null) return { ok: false, msg: "⚠️ 不认识的时间「" + arg + "」，可用：morning / noon / afternoon / twilight / midnight 或 0~24000 数字" };
    setDayTime(t01);
    return { ok: true, msg: "⏰ 时间已设为 " + name + "（当前第 " + (Math.floor(elapsed / DAY_LEN) + 1) + " 天）" };
  }

  function resolveItem(tok) {
    if (!tok) return null;
    const t = String(tok).toLowerCase();
    const alias = { command_block: CMD_ID, commandblock: CMD_ID, cmd: CMD_ID, 命令方块: CMD_ID };
    if (alias[t] !== undefined) return { key: alias[t], name: BLOCKS[alias[t]].name };
    for (const f of FOODS) if (f.k.toLowerCase() === t || f.name === tok) return { key: f.k, name: f.name };
    for (let i = 0; i < BLOCKS.length; i++) {
      const b = BLOCKS[i];
      if (!b) continue;
      if (b.name === tok || b.name.toLowerCase() === t || String(i) === t) return { key: i, name: b.name };
    }
    return null;
  }
  function numArg(tok, base) {
    if (tok == null) return NaN;
    tok = String(tok);
    if (tok[0] === "~") { const r = tok.slice(1); return base + (r === "" ? 0 : +r); }
    return +tok;
  }
  function cmdGive(rest) {
    const a = rest.split(/\s+/).filter(Boolean);
    const it = resolveItem(a[0]);
    if (!it) return { ok: false, msg: "⚠️ 未知物品「" + (a[0] || "") + "」" };
    let n = parseInt(a[1], 10); if (!(n > 0)) n = 1; n = Math.min(n, 64);
    invAdd(it.key, n); renderInv();
    return { ok: true, msg: "🎁 获得 " + it.name + " ×" + n };
  }
  function cmdTp(rest) {
    const a = rest.split(/\s+/).filter(Boolean);
    if (a.length < 3) return { ok: false, msg: "用法：/tp <x> <y> <z>（支持 ~ 相对坐标）" };
    const x = numArg(a[0], player.pos.x), y = numArg(a[1], player.pos.y), z = numArg(a[2], player.pos.z);
    if (![x, y, z].every(isFinite)) return { ok: false, msg: "坐标不合法" };
    player.pos.set(x, y, z); player.vel.set(0, 0, 0);
    refreshAround(Math.floor(x), Math.floor(z));
    return { ok: true, msg: "🌀 已传送到 " + x.toFixed(1) + ", " + y.toFixed(1) + ", " + z.toFixed(1) };
  }
  function cmdSetblock(rest) {
    const a = rest.split(/\s+/).filter(Boolean);
    if (a.length < 4) return { ok: false, msg: "用法：/setblock <x> <y> <z> <方块> [power=true]" };
    const x = Math.floor(numArg(a[0], player.pos.x)), y = Math.floor(numArg(a[1], player.pos.y)), z = Math.floor(numArg(a[2], player.pos.z));
    if (![x, y, z].every(isFinite)) return { ok: false, msg: "坐标不合法" };
    const it = resolveItem(a[3]);
    if (!it) return { ok: false, msg: "⚠️ 未知方块「" + a[3] + "」" };
    setB(x, y, z, it.key);
    netSendBlock(x, y, z, it.key);   // 联机：广播
    let powered = false;
    if (it.key === CMD_ID) {
      powered = /power\s*=\s*(true|1|on)/i.test(rest);
      const cur = cmdBlocks.get(cmdKey(x, y, z)) || {};
      cmdBlocks.set(cmdKey(x, y, z), { cmd: cur.cmd || "", power: powered });
      netSendCmd(cmdKey(x, y, z), cur.cmd || "", powered);
    } else cmdBlocks.delete(cmdKey(x, y, z));
    refreshAround(x, z);
    return { ok: true, msg: "🧱 已放置 " + it.name + (powered ? "（power=true，通电状态）" : "") };
  }
  function cmdGamemode(rest) {
    const a = rest.trim().toLowerCase();
    if (a === "creative" || a === "1" || a === "c" || a === "创造") {
      if (!creative) toggleMode();
      return { ok: true, msg: "" };
    }
    if (a === "survival" || a === "0" || a === "s" || a === "生存") {
      if (creative) toggleMode();
      return { ok: true, msg: "" };
    }
    return { ok: false, msg: "用法：/gamemode creative|survival" };
  }

  // 统一指令入口：who = 执行者名（"我" / "命令方块"）
  function runCommand(raw, who) {
    const s = String(raw || "").trim().replace(/^\/+/, "");
    if (!s) return { ok: false, msg: "空指令" };
    const m = s.match(/^(\S+)(?:\s+([\s\S]*))?$/);
    const name = m[1].toLowerCase(), rest = (m[2] || "").trim();
    switch (name) {
      case "timeset": return cmdTimeset(rest);
      case "time": return /^set\b/i.test(rest) ? cmdTimeset(rest.replace(/^set\s*/i, "")) : { ok: false, msg: "用法：/timeset <时间>" };
      case "give": return cmdGive(rest);
      case "say": addChat(who || "命令方块", rest || "…"); return { ok: true, msg: "" };
      case "tp": return cmdTp(rest);
      case "setblock": return cmdSetblock(rest);
      case "gamemode": case "gm": return cmdGamemode(rest);
      case "help": return { ok: true, msg: "📖 指令：/timeset · /give · /say · /tp · /setblock · /gamemode" };
      default: return { ok: false, msg: "⚠️ 未知指令：" + name + "（/help 查看）" };
    }
  }

  /* ---- 命令方块：编辑界面 ---- */
  const cmdOverlay = document.getElementById("cmdOverlay");
  const cmdTextEl = document.getElementById("cmdText");
  const cmdPosEl = document.getElementById("cmdPos");
  const cmdPowerBtn = document.getElementById("cmdPower");
  const cmdStatusEl = document.getElementById("cmdStatus");
  let cmdTarget = null, cmdPowerState = false;

  function openCmdBlock(hit) {
    cmdTarget = { x: hit.x, y: hit.y, z: hit.z };
    const rec = cmdBlocks.get(cmdKey(hit.x, hit.y, hit.z));
    cmdPowerState = !!(rec && rec.power);
    cmdTextEl.value = (rec && rec.cmd) || "";
    cmdPosEl.textContent = hit.x + ", " + hit.y + ", " + hit.z;
    cmdStatusEl.textContent = "";
    updateCmdPowerUI();
    cmdOpen = true;
    cmdOverlay.classList.add("open");
    if (!isTouch && locked) document.exitPointerLock();
    setTimeout(() => cmdTextEl.focus(), 60);
  }
  function updateCmdPowerUI() {
    cmdPowerBtn.textContent = "⚡ power = " + cmdPowerState;
    cmdPowerBtn.classList.toggle("on", cmdPowerState);
  }
  function persistCmd() {
    if (!cmdTarget) return null;
    const k = cmdKey(cmdTarget.x, cmdTarget.y, cmdTarget.z);
    const cmd = cmdTextEl.value.trim();
    if (!cmd && !cmdPowerState) { cmdBlocks.delete(k); netSendCmd(k, "", false, true); }
    else { cmdBlocks.set(k, { cmd, power: cmdPowerState }); netSendCmd(k, cmd, cmdPowerState); }
    refreshAround(cmdTarget.x, cmdTarget.z);   // 更新外观（供能时发亮）
    return cmdBlocks.get(k) || null;
  }
  function closeCmdBlock() {
    cmdOpen = false; cmdOverlay.classList.remove("open");
    cmdTarget = null; cmdTextEl.blur();
    if (!isTouch && started) { const p = cv.requestPointerLock(); if (p && p.catch) p.catch(() => {}); }
  }
  function doCmdRun() {
    const rec = persistCmd();
    if (!rec || !rec.cmd) { cmdStatusEl.textContent = "先输入一条指令"; sfx(70, .08, "square", .03); return; }
    const r = runCommand(rec.cmd, "命令方块");
    cmdStatusEl.textContent = r.ok ? "▶ 已执行一次" : r.msg;
    if (r.msg && !r.ok) addChat("系统", r.msg);
  }
  cmdTextEl.addEventListener("keydown", (e) => { if (e.key === "Enter") { doCmdRun(); e.preventDefault(); } e.stopPropagation(); });
  cmdPowerBtn.addEventListener("click", () => {
    const was = cmdPowerState;
    cmdPowerState = !cmdPowerState;
    updateCmdPowerUI();
    const rec = persistCmd();
    if (!was && cmdPowerState && rec && rec.cmd) {
      const r = runCommand(rec.cmd, "命令方块");
      cmdStatusEl.textContent = r.ok ? "⚡ 已供能，并立即执行一次" : r.msg;
      if (r.msg && !r.ok) addChat("系统", r.msg);
    } else {
      cmdStatusEl.textContent = cmdPowerState ? "⚡ 供能中：每秒循环执行" : "已断电，停止循环";
    }
  });
  document.getElementById("cmdRun").addEventListener("click", doCmdRun);
  document.getElementById("cmdDone").addEventListener("click", () => { persistCmd(); closeCmdBlock(); });
  cmdOverlay.addEventListener("click", (e) => { if (e.target === cmdOverlay) { persistCmd(); closeCmdBlock(); } });
  document.addEventListener("keydown", (e) => {
    if (cmdOpen && e.key === "Escape") { persistCmd(); closeCmdBlock(); }
  });

  /* ================================================================
     模组方块自定义 UI（block.json 里 ui=true + ZIP 内 ui.js）
     ui.js 是一段普通 JS 脚本，运行时可用变量 ctx：
       ctx.x / ctx.y / ctx.z     被点击方块的坐标
       ctx.id                    方块数字 id；ctx.block = 方块定义（name/modId/…）
       ctx.player                玩家对象
       ctx.getBlock(x,y,z)       → 方块 id（-1 空气）
       ctx.setBlock(x,y,z,id)    改方块（自动刷新画面）
       ctx.chat("文字")          聊天栏消息
       ctx.title = "标题"        改面板标题
       ctx.html = "<b>…</b>"     直接设置面板内容（HTML）
       ctx.body                  面板内容 DOM 元素（也可以自己 appendChild）
       ctx.close()               关闭面板
       ctx.refresh()             重新执行本脚本
       ctx.onClose = fn          面板关闭时回调
     脚本 return 的字符串 / DOM 元素也会直接作为面板内容。
  ================================================================ */
  const blockUiOverlay = document.getElementById("blockUi");
  const blockUiTitleEl = document.getElementById("blockUiTitle");
  const blockUiBodyEl = document.getElementById("blockUiBody");

  function closeBlockUi() {
    if (!blockUiOpen) return;
    blockUiOpen = false;
    blockUiOverlay.classList.add("hidden");
    blockUiBodyEl.innerHTML = "";
    const c = blockUiCtx; blockUiCtx = null;
    if (c && typeof c.onClose === "function") { try { c.onClose(); } catch (e) {} }
  }

  function openBlockUi(hit) {
    const bd = BLOCKS[hit.type];
    if (!bd || !bd.uiScript) return;
    blockUiOpen = true;
    blockUiTitleEl.textContent = bd.name || "方块";
    blockUiBodyEl.innerHTML = "";
    blockUiOverlay.classList.remove("hidden");
    if (!isTouch && locked) document.exitPointerLock();

    const ctx = {
      x: hit.x, y: hit.y, z: hit.z, id: hit.type, block: bd, player,
      getBlock: (x, y, z) => getB(Math.floor(x), Math.floor(y), Math.floor(z)),
      setBlock: (x, y, z, id2) => { setB(Math.floor(x), Math.floor(y), Math.floor(z), id2); refreshAround(Math.floor(x), Math.floor(z)); },
      chat: (t) => addChat(bd.name || "方块", String(t)),
      close: closeBlockUi,
      body: blockUiBodyEl,
    };
    ctx.refresh = () => runBlockUiScript(bd, ctx);
    Object.defineProperty(ctx, "title", {
      get() { return blockUiTitleEl.textContent; },
      set(v) { if (v != null) blockUiTitleEl.textContent = String(v); },
    });
    // 脚本执行后写 html 也生效（不破坏直接 appendChild 的写法）
    let htmlVal = "";
    Object.defineProperty(ctx, "html", {
      get() { return htmlVal; },
      set(v) { htmlVal = v == null ? "" : String(v); blockUiBodyEl.innerHTML = htmlVal; },
    });
    blockUiCtx = ctx;
    runBlockUiScript(bd, ctx);
  }

  function runBlockUiScript(bd, ctx) {
    blockUiBodyEl.innerHTML = "";
    try {
      // 只包一层函数作用域，不是沙箱；脚本可信（用户自己装的模组）
      const fn = new Function("ctx", '"use strict";\n' + (bd.uiScript || ""));
      const out = fn(ctx);
      if (typeof out === "string") blockUiBodyEl.innerHTML = out;
      else if (out && out.nodeType === 1) blockUiBodyEl.appendChild(out);
    } catch (e) {
      const p = document.createElement("p");
      p.className = "sub err";
      p.textContent = "⚠️ UI 脚本出错：" + (e && e.message ? e.message : e);
      blockUiBodyEl.appendChild(p);
    }
  }

  document.getElementById("blockUiClose").addEventListener("click", closeBlockUi);
  blockUiOverlay.addEventListener("click", (e) => { if (e.target === blockUiOverlay) closeBlockUi(); });
  document.addEventListener("keydown", (e) => {
    if (blockUiOpen && e.key === "Escape") closeBlockUi();
  });

  // 供能的命令方块每秒跑一次（按真实时间计时，低帧率下也不会漏触发）
  let cmdNextAt = 0;  function tickCmdBlocks() {
    if (!cmdBlocks.size) return;
    const now = performance.now();
    if (now < cmdNextAt) return;
    cmdNextAt = now + 1000;
    for (const [k, rec] of [...cmdBlocks]) {
      if (!rec.power || !rec.cmd) continue;
      const r = runCommand(rec.cmd, "命令方块");
      if (r.msg && !r.ok) addChat("系统", "命令方块(" + k + ") " + r.msg);
    }
  }

  // 模式切换
  const modeTxt = document.getElementById("modeTxt"), modeTag = document.getElementById("modeTag");
  function toggleMode() {
    creative = !creative;
    const label = creative ? "创造" : "生存";
    modeTxt.textContent = label; modeTag.textContent = label;
    if (creative) { mobs.slice().forEach(killMob); player.hp = 20; player.hunger = 10; }
    else {
      // 切回生存时补发新手包，并强制结束飞行 / 下蹲
      inv[5] = (inv[5] || 0) + 32; inv[3] = (inv[3] || 0) + 32; inv.apple = (inv.apple || 0) + 2;
      if (flying) { flying = false; player.vel.y = 0; player.fallPeak = player.pos.y; }
      if (crouching) crouching = false;
      updateMoveUI();
    }
    addChat("系统", "已切换到「" + label + "模式」" + (creative ? "（无限方块、无伤害，双击空格/跳跃键可飞行）" : "（小心夜晚的僵尸！）"));
    renderInv(); updateHUDStats();
  }
  document.getElementById("modeBtn").addEventListener("click", toggleMode);

  /* ================================================================
     12. HUD
  ================================================================ */
  const heartsEl = document.getElementById("hearts");
  const hungerEl = document.getElementById("hungerBar");
  for (let i = 0; i < 10; i++) {
    const h = document.createElement("span"); h.textContent = "❤"; heartsEl.appendChild(h);
    const f = document.createElement("span"); f.textContent = "🍗"; hungerEl.appendChild(f);
  }
  function updateHUDStats() {
    const hpFull = creative ? 10 : Math.ceil(player.hp / 2);
    const hgFull = creative ? 10 : player.hunger;
    [...heartsEl.children].forEach((s, i) => s.style.opacity = i < hpFull ? 1 : .18);
    [...hungerEl.children].forEach((s, i) => s.style.opacity = i < hgFull ? 1 : .18);
  }

  /* ================================================================
     13. 输入：触屏 + 键鼠 自适应
  ================================================================ */
  const cv = renderer.domElement;
  // —— 触屏：滑动视角 / 长按破坏 / 短按放置 ——
  let dragId = null, sx = 0, sy = 0, lx = 0, ly = 0, startT = 0, moved = false, didAct = false;
  let lpTimer = null, actInt = null;
  function stopRep() { if (actInt) { clearInterval(actInt); actInt = null; } }
  function clearHold() { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } stopRep(); }

  cv.addEventListener("pointerdown", (e) => {
    if (!started || dead) return;
    if (!isTouch) { if (!locked) requestLock(); return; }
    if (dragId !== null) return;
    dragId = e.pointerId;
    sx = lx = e.clientX; sy = ly = e.clientY;
    startT = performance.now(); moved = false; didAct = false;
    lpTimer = setTimeout(() => {
      if (!moved) {
        didAct = attack();
        actInt = setInterval(() => { if (!moved) attack(); else clearHold(); }, ACT_MS);
      }
    }, HOLD_MS);
    try { cv.setPointerCapture(e.pointerId); } catch (err) {}
  });
  cv.addEventListener("pointermove", (e) => {
    if (e.pointerId !== dragId) return;
    const dx = e.clientX - lx, dy = e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    yaw -= dx * ROT_SENS;
    pitch -= dy * ROT_SENS;
    pitch = Math.max(-Math.PI / 2 + .01, Math.min(Math.PI / 2 - .01, pitch));
    if (Math.hypot(e.clientX - sx, e.clientY - sy) > TAP_MOVE) { moved = true; clearHold(); }
  });
  function onTouchUp(e) {
    if (e.pointerId !== dragId) return;
    clearHold();
    const dur = performance.now() - startT;
    if (!didAct && !moved && dur < TAP_MS) placeBlock();
    dragId = null;
  }
  cv.addEventListener("pointerup", onTouchUp);
  cv.addEventListener("pointercancel", onTouchUp);
  cv.addEventListener("contextmenu", (e) => e.preventDefault());

  // —— 桌面：指针锁定 + 鼠标 ——
  let locked = false;
  function requestLock() { cv.requestPointerLock(); }
  document.addEventListener("pointerlockchange", () => {
    locked = document.pointerLockElement === cv;
    if (!locked) { stopRep(); maybePause(); }
    else {
      document.getElementById("startOverlay").classList.add("hidden");
      pauseOpen = false;
      pauseMenu.classList.add("hidden");
    }
  });
  document.addEventListener("mousemove", (e) => {
    if (!locked) return;
    yaw -= e.movementX * 0.0022;
    pitch -= e.movementY * 0.0022;
    pitch = Math.max(-Math.PI / 2 + .01, Math.min(Math.PI / 2 - .01, pitch));
  });
  let mouseDown = false;
  document.addEventListener("mousedown", (e) => {
    if (!locked || dead) return;
    if (e.button === 0) {
      attack(); mouseDown = true;
      clearInterval(actInt);
      actInt = setInterval(() => { if (locked && mouseDown) attack(); }, 260);
    } else if (e.button === 2) placeBlock();
  });
  document.addEventListener("mouseup", (e) => { if (e.button === 0) { mouseDown = false; stopRep(); } });
  document.addEventListener("wheel", (e) => {
    if (!locked) return;
    select((selected + (e.deltaY > 0 ? 1 : -1) + placeable.length) % placeable.length);
  });

  // —— 键盘（双端通用） ——
  let lastSpaceAt = 0;   // 空格双击计时
  document.addEventListener("keydown", (e) => {
    // L = 联机面板开关（面板打开时也能按 L 关闭，所以放在总守卫之前）
    if (e.code === "KeyL" && !e.repeat && started && !dead && !chatOpen && !pauseOpen && !cmdOpen && !blockUiOpen) {
      netTogglePanel(!netOpen);
      return;
    }
    if (chatOpen || pauseOpen || dead || cmdOpen || blockUiOpen || netOpen) return;
    keys[e.code] = true;
    if (e.code === "Space") e.preventDefault();
    // 创造模式：双击空格 = 起飞 / 降落
    if (e.code === "Space" && !e.repeat) {
      const now = performance.now();
      if (now - lastSpaceAt < 360) { lastSpaceAt = 0; setFlying(!flying); }
      else lastSpaceAt = now;
    }
    if (e.code === "KeyE") { invOpen ? closeInv() : openInv(); }
    if (e.code === "KeyT") { chatOpen ? closeChat() : openChat(); }
    if (e.code === "KeyQ") quickEat();
    if (e.code === "KeyV") toggleMode();
    if (e.code.startsWith("Digit")) {
      const n = parseInt(e.code.slice(5)) - 1;
      if (n >= 0 && n < hotTypes.length) select(n);
    }
  });
  document.addEventListener("keyup", (e) => { keys[e.code] = false; });

  // 阻止手机浏览器默认手势
  document.addEventListener("touchmove", (e) => {
    if (e.target.closest && (e.target.closest("#chatHistory") || e.target.closest("#invPanel"))) return;
    e.preventDefault();
  }, { passive: false });
  document.addEventListener("gesturestart", (e) => e.preventDefault());

  // —— 摇杆 ——
  const joyZone = document.getElementById("joyZone");
  const joyBase = document.getElementById("joyBase");
  const joyKnob = document.getElementById("joyKnob");
  let joyId = null, joyCX = 0, joyCY = 0;
  const JR = 45;
  function updateJoy(px, py) {
    let dx = px - joyCX, dy = py - joyCY;
    const len = Math.hypot(dx, dy);
    if (len > JR) { dx = dx / len * JR; dy = dy / len * JR; }
    joyVec.x = dx / JR; joyVec.y = dy / JR;
    joyKnob.style.transform = "translate(calc(-50% + " + dx + "px), calc(-50% + " + dy + "px))";
  }
  joyZone.addEventListener("pointerdown", (e) => {
    if (joyId !== null) return;
    joyId = e.pointerId;
    const r = joyBase.getBoundingClientRect();
    joyCX = r.left + r.width / 2; joyCY = r.top + r.height / 2;
    updateJoy(e.clientX, e.clientY);
    try { joyZone.setPointerCapture(e.pointerId); } catch (err) {}
  });
  joyZone.addEventListener("pointermove", (e) => { if (e.pointerId === joyId) updateJoy(e.clientX, e.clientY); });
  function joyUp(e) {
    if (e.pointerId !== joyId) return;
    joyId = null; joyVec.x = 0; joyVec.y = 0;
    joyKnob.style.transform = "translate(-50%,-50%)";
  }
  joyZone.addEventListener("pointerup", joyUp);
  joyZone.addEventListener("pointercancel", joyUp);

  // —— 跳跃 / 降落 / 吃 / E 按钮 ——
  const jumpBtn = document.getElementById("jumpBtn");
  const descBtn = document.getElementById("descBtn");
  let lastJumpTap = 0;        // 跳跃键双击计时
  let descDownAt = 0;         // 降落键按下时间（区分短按/长按）
  let descFromGround = false; // 按下时是否站在地面上（只有这种短按才切换蹲）
  jumpBtn.addEventListener("pointerdown", (e) => {
    jumpHeld = true;
    // 手机：连续点两下跳跃键 = 起飞 / 降落
    const now = performance.now();
    if (now - lastJumpTap < 450) { lastJumpTap = 0; setFlying(!flying); }
    else lastJumpTap = now;
    try { jumpBtn.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
  });
  jumpBtn.addEventListener("pointerup", () => { jumpHeld = false; });
  jumpBtn.addEventListener("pointercancel", () => { jumpHeld = false; });

  // 降落键：按住 = 下降 / 下坠；松开时若为短按 = 生存模式蹲下·起身
  descBtn.addEventListener("pointerdown", (e) => {
    descHeld = true; descDownAt = performance.now();
    descFromGround = player.onGround && !flying;   // 只有从地面按下的短按才算"蹲"
    try { descBtn.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
  });
  function descUp() {
    const wasShort = performance.now() - descDownAt < 300;
    descHeld = false;
    if (wasShort && descFromGround) toggleCrouch();
    descFromGround = false;
  }
  descBtn.addEventListener("pointerup", descUp);
  descBtn.addEventListener("pointercancel", descUp);

  document.getElementById("eatBtn").addEventListener("click", toggleFoodMenu);
  document.getElementById("btnE").addEventListener("click", openInv);

  addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  /* ================================================================
     14. 开始 / 死亡 界面
  ================================================================ */
  const ctrlList = document.getElementById("ctrlList");
  const CTRL = isTouch ? [
    ["左摇杆", "移动"], ["滑动屏幕", "切换视角"],
    ["短按 / 长按", "放置 / 破坏·攻击"],
    ["⤒ 点两下", "（创造）飞行 / 降落"],
    ["⤓ 按住", "下降（飞行/水中/空中）"],
    ["⤓ 点一下", "（生存）蹲下 / 起身"],
    ["🍽 / E / T", "食物 / 物品栏 / 聊天"],
    ["短按命令方块", "编辑指令"],
    ["模式键", "生存 ↔ 创造"],
  ] : [
    ["W A S D", "移动"], ["鼠标", "视角"],
    ["空格", "跳跃"], ["空格 双击", "（创造）飞行 / 降落"],
    ["左键 / 右键", "破坏 / 放置·使用"], ["Shift", "下蹲 / 飞行时下降"],
    ["E", "物品栏·合成"], ["T / Q / V", "聊天 / 吃苹果 / 切换模式"],
    ["L / Esc", "联机面板 / 暂停菜单"],
    ["右键命令方块", "编辑指令"],
  ];
  CTRL.forEach(([k, v]) => {
    const a = document.createElement("span"); a.className = "key"; a.textContent = k;
    const b = document.createElement("span"); b.textContent = v;
    ctrlList.appendChild(a); ctrlList.appendChild(b);
  });

  /* ================================================================
     14. IndexedDB 存档 / 标题界面 / 暂停菜单
  ================================================================ */
  let currentSaveId = null, currentSaveName = null;

  function idbOpen() {
    return new Promise((res, rej) => {
      let done = false;
      const fail = (why) => { if (!done) { done = true; rej(new Error(why)); } };
      // 一些内嵌浏览器 / HTML 播放器里 indexedDB.open 永远不回调 —— 3 秒超时判定不可用
      const tm = setTimeout(() => fail("IndexedDB 无响应"), 3000);
      try {
        if (typeof indexedDB === "undefined") throw new Error("浏览器不支持 IndexedDB");
        const r = indexedDB.open("voxelcraft-plus", 3);
        r.onupgradeneeded = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains("saves")) db.createObjectStore("saves", { keyPath: "id" });
          if (!db.objectStoreNames.contains("textures")) db.createObjectStore("textures", { keyPath: "id" });
          if (!db.objectStoreNames.contains("mods")) db.createObjectStore("mods", { keyPath: "id" });
        };
        r.onsuccess = () => { if (!done) { done = true; clearTimeout(tm); res(r.result); } };
        r.onerror = () => { clearTimeout(tm); fail(r.error ? String(r.error) : "IndexedDB 打开失败"); };
      } catch (e) { clearTimeout(tm); fail(e && e.message ? e.message : String(e)); }
    });
  }

  function lsGet(store, id) {   // 同步读（不含 Blob 解码）
    try {
      const a = JSON.parse(localStorage.getItem("vcplus_" + store) || "[]");
      return a.find(r => r.id === id) || null;
    } catch (e) { return null; }
  }
  function blobToDataURL(b) {
    return new Promise((res) => {
      try {
        const r = new FileReader();
        r.onload = () => res(r.result); r.onerror = () => res(null);
        r.readAsDataURL(b);
      } catch (e) { res(null); }
    });
  }
  async function dataURLToBlob(u) {
    try { return await (await fetch(u)).blob(); } catch (e) { return null; }
  }
  // Blob 无法 JSON 化 —— 存 localStorage 前转 dataURL，读出后转回 Blob
  async function lsEncode(v) {
    if (v instanceof Blob) return { __blob: await blobToDataURL(v) };
    if (Array.isArray(v)) { const o = []; for (const x of v) o.push(await lsEncode(x)); return o; }
    if (v && typeof v === "object") { const o = {}; for (const k in v) o[k] = await lsEncode(v[k]); return o; }
    return v;
  }
  async function lsDecode(v) {
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = await lsDecode(v[i]); return v; }
    if (v && typeof v === "object") {
      if (typeof v.__blob === "string") { const b = await dataURLToBlob(v.__blob); if (b) return b; }
      const o = {}; for (const k in v) o[k] = await lsDecode(v[k]); return o;
    }
    return v;
  }
  async function lsAllDecoded(store) {
    let a = [];
    try { a = JSON.parse(localStorage.getItem("vcplus_" + store) || "[]"); } catch (e) {}
    for (let i = 0; i < a.length; i++) a[i] = await lsDecode(a[i]);
    return a;
  }
  async function lsPutRec(store, rec) {
    const a = (await lsAllDecoded(store)).filter(r => r.id !== rec.id);
    a.push(await lsEncode(rec));
    localStorage.setItem("vcplus_" + store, JSON.stringify(a));   // 超容量会抛错，由调用方提示
  }
  async function lsDelRec(store, id) {
    const a = (await lsAllDecoded(store)).filter(r => r.id !== id);
    try { localStorage.setItem("vcplus_" + store, JSON.stringify(a)); } catch (e) {}
  }

  async function idbTexGet(id) {
    await idbReady;
    if (idbMode === "ls") return await lsDecode(lsGet("textures", id));
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const rq = db.transaction("textures", "readonly").objectStore("textures").get(id);
      rq.onsuccess = () => res(rq.result || null);
      rq.onerror = () => rej(rq.error);
    });
  }
  async function idbTexPut(rec) {
    await idbReady;
    if (idbMode === "ls") return void await lsPutRec("textures", rec);
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction("textures", "readwrite");
      tx.objectStore("textures").put(rec);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }
  async function idbTexDel(id) {
    await idbReady;
    if (idbMode === "ls") return void await lsDelRec("textures", id);
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction("textures", "readwrite");
      tx.objectStore("textures").delete(id);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }
  /* ---- 模组存储（mods 仓库） ---- */
  async function idbModAll() {
    await idbReady;
    if (idbMode === "ls") return await lsAllDecoded("mods");
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const rq = db.transaction("mods", "readonly").objectStore("mods").getAll();
      rq.onsuccess = () => res(rq.result || []);
      rq.onerror = () => rej(rq.error);
    });
  }
  async function idbModPut(rec) {
    await idbReady;
    if (idbMode === "ls") return void await lsPutRec("mods", rec);
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction("mods", "readwrite");
      tx.objectStore("mods").put(rec);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }
  async function idbModDel(id) {
    await idbReady;
    if (idbMode === "ls") return void await lsDelRec("mods", id);
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction("mods", "readwrite");
      tx.objectStore("mods").delete(id);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }
  async function idbAll() {
    await idbReady;
    if (idbMode === "ls") return await lsAllDecoded("saves");
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const rq = db.transaction("saves", "readonly").objectStore("saves").getAll();
      rq.onsuccess = () => res(rq.result || []);
      rq.onerror = () => rej(rq.error);
    });
  }
  async function idbPut(rec) {
    await idbReady;
    if (idbMode === "ls") return void await lsPutRec("saves", rec);
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction("saves", "readwrite");
      tx.objectStore("saves").put(rec);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }
  async function idbDel(id) {
    await idbReady;
    if (idbMode === "ls") return void await lsDelRec("saves", id);
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction("saves", "readwrite");
      tx.objectStore("saves").delete(id);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }

  function escHtml(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

  async function renderSaveList() {
    const listEl = document.getElementById("saveList");
    let saves;
    try { saves = await idbAll(); }
    catch (e) { listEl.innerHTML = '<div class="save-tip">存档读取失败：' + escHtml(e) + '</div>'; return; }
    saves.sort((a, b) => b.savedAt - a.savedAt);
    listEl.innerHTML = "";
    if (!saves.length) {
      listEl.innerHTML = '<div class="save-tip">还没有存档，给新世界起个名字吧！</div>';
      return;
    }
    saves.forEach((s) => {
      const card = document.createElement("div");
      card.className = "save-card";
      const day = Math.floor((s.elapsed || 0) / DAY_LEN) + 1;
      const info = document.createElement("div");
      info.className = "info";
      info.innerHTML = '<div class="nm">' + escHtml(s.name) + '</div><div class="meta">' +
        (s.mode === "creative" ? "创造" : "生存") + " · 第 " + day + " 天 · " +
        new Date(s.savedAt).toLocaleString() + '</div>';
      const ops = document.createElement("div");
      ops.className = "ops";
      const be = document.createElement("button");
      be.className = "btn-enter"; be.textContent = "进入";
      be.addEventListener("click", () => enterWorld(s));
      const bd = document.createElement("button");
      bd.className = "btn-del"; bd.textContent = "删除";
      bd.addEventListener("click", async () => {
        if (confirm("确定删除存档「" + s.name + "」吗？不可恢复！")) { await idbDel(s.id); renderSaveList(); }
      });
      ops.appendChild(be); ops.appendChild(bd);
      card.appendChild(info); card.appendChild(ops);
      listEl.appendChild(card);
    });
  }

  function buildSaveRecord() {
    return {
      v: 2,
      id: currentSaveId, name: currentSaveName, seed, savedAt: Date.now(),
      mode: creative ? "creative" : "survival",
      elapsed,
      selected,
      edits: [...edits],   // 只存玩家改动 → 存档很小
      cmds: [...cmdBlocks], // 命令方块：["x,y,z", {cmd, power}]
      legacy: pinned.size ? [...pinned].map(k => [k, chunks.get(k)]) : null,
      player: {
        x: player.pos.x, y: player.pos.y, z: player.pos.z, yaw, pitch,
        hp: player.hp, hunger: player.hunger, breath: player.breath, fallPeak: player.fallPeak,
      },
      inv: Object.assign({}, inv),
    };
  }

  async function saveGame(silent) {
    if (!currentSaveId) return;
    try {
      await idbPut(buildSaveRecord());
      if (!silent) addChat("系统", "💾 已保存到存档「" + currentSaveName + "」");
    } catch (e) {
      addChat("系统", "⚠️ 保存失败：" + e);
    }
  }

  /* ---- VXLS 存档导出 / 导入 ----
     VXLS 结构：ZIP 内一个顶层文件夹，下面 world/ 存世界数据、user/ 存玩家数据、readme/ 忽略。
     读取时按所在文件夹判断数据归属（文件名不限），同时兼容旧版「根目录 save.json」。 */
  function makeVxlsData() {
    const rec = buildSaveRecord();
    rec.mods = MOD_DEFS.map(r => ({ modId: r.modId, name: r.name, blockId: r.blockId }));
    const enc = new TextEncoder();
    const safe = (currentSaveName || "存档").replace(/[\\/:*?"<>|]/g, "_");
    // 世界数据：种子 / 方块改动 / 命令方块 / 旧版整块 / 版本 / 时间
    const worldObj = {};
    for (const k of ["v", "seed", "savedAt", "edits", "cmds", "legacy"]) if (k in rec) worldObj[k] = rec[k];
    // 玩家数据：名字 / 位置 / 物品栏 / 模式 / 选中槽 / 模组
    const userObj = {};
    for (const k of ["id", "name", "mode", "elapsed", "selected", "player", "inv", "mods"]) if (k in rec) userObj[k] = rec[k];
    const root = safe + "/";
    const readme = "VXLS 存档\r\n" +
      "world/  世界数据（种子、方块改动、命令方块、时间）\r\n" +
      "user/   玩家数据（名称、位置、物品栏、游戏模式）\r\n" +
      "readme/ 说明文件，导入时忽略\r\n";
    const files = [
      { name: root, data: null },                                        // 顶层文件夹
      { name: root + "world/", data: null },
      { name: root + "user/", data: null },
      { name: root + "readme/", data: null },
      { name: root + "world/world.json", data: enc.encode(JSON.stringify(worldObj)) },
      { name: root + "user/user.json", data: enc.encode(JSON.stringify(userObj)) },
      { name: root + "readme/readme.txt", data: enc.encode(readme) },
    ];
    const blob = zipStore(files);
    // 备用面板/粘贴导入仍用完整 JSON（单个对象），保证复制粘贴链路不变
    return { blob, json: JSON.stringify(rec), safe };
  }
  function makeVxlsBlob() { return makeVxlsData().blob; }

  // 把 VXLS 解压条目解析成一个完整存档记录；readme 完全忽略，world/user 按文件夹归属合并
  async function parseVxlsEntries(entries) {
    const usable = entries.filter(e => {
      const n = e.name;
      if (n.indexOf("__MACOSX") >= 0) return false;
      if (n.split("/").pop().startsWith("._")) return false;
      if (/(^|\/)readme(\/|$)/i.test(n)) return false;    // readme 文件夹/文件直接忽略
      return true;
    });
    const jsonOf = async (list) => {
      const out = {};
      for (const e of list) {
        try { Object.assign(out, JSON.parse(await e.blob.text())); } catch (err) {}
      }
      return out;
    };
    // 新格式：world/ 和 user/ 目录下任意 .json 文件（可多个，浅合并）
    const worldFiles = usable.filter(e => /(^|\/)world\/[^/]+\.json$/i.test(e.name));
    const userFiles = usable.filter(e => /(^|\/)user\/[^/]+\.json$/i.test(e.name));
    if (worldFiles.length || userFiles.length) {
      const w = await jsonOf(worldFiles), u = await jsonOf(userFiles);
      const rec = Object.assign({}, w, u);
      if (!rec.seed || (!rec.edits && !rec.world)) throw new Error("world / user 文件夹里没有有效的世界数据");
      return rec;
    }
    // 兼容旧格式：任意位置的 save.json
    const sf = usable.find(e => /(^|\/)save\.json$/i.test(e.name)) || usable.find(e => /\.json$/i.test(e.name));
    if (!sf) throw new Error("VXLS 里没有找到 world / user 文件夹或 save.json");
    return JSON.parse(await sf.blob.text());
  }

  const isIOSDevice = /iP(hone|od|ad)/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  // iOS / 应用内窗口：<a download> 基本无效。必须同步触发系统分享，全程保持用户手势。
  function exportVxls() {
    if (!currentSaveId) return;
    saveGame(true);     // 后台保存，绝不 await：await 会断开 iOS 的用户手势链
    let data;
    try { data = makeVxlsData(); }
    catch (e) { addChat("系统", "⚠️ 导出失败：" + e); return; }
    const { blob, json, safe } = data;
    const fileName = safe + ".vxls";

    // 1) 系统分享面板：iOS Safari 15+ / 支持 Web Share L2 的浏览器，可「存储到文件」
    if (isTouch && navigator.share && navigator.canShare) {
      let file = null;
      try { file = new File([blob], fileName, { type: "application/zip" }); } catch (e) {}
      let can = false;
      try { can = !!file && navigator.canShare({ files: [file] }); } catch (e) {}
      if (can) {
        try {
          navigator.share({ files: [file], title: fileName }).then(() => {
            addChat("系统", "📤 存档「" + currentSaveName + "」已通过系统分享导出");
          }).catch((err) => {
            if (err && err.name === "AbortError") return;   // 用户主动取消，不算失败
            showSaveShareFallback(fileName, json);
          });
          return;
        } catch (e) {}
      }
    }

    // 2) iOS 应用内 WebView 没有系统分享：<a download> 会静默失败，直接给备用面板
    if (isIOSDevice) { showSaveShareFallback(fileName, json); return; }

    // 3) 桌面 / Android：常规下载
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = fileName;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      addChat("系统", "📤 存档「" + currentSaveName + "」已导出为 " + fileName);
    } catch (e) {
      showSaveShareFallback(fileName, json);
    }
  }

  let vxlsFallbackJson = "";
  function showSaveShareFallback(fileName, json) {
    vxlsFallbackJson = json;
    const ov = document.getElementById("saveShareOverlay");
    const tip = document.getElementById("saveShareTip");
    const res = document.getElementById("saveShareResult");
    const ta = document.getElementById("saveShareText");
    if (!ov) return;
    if (tip) tip.textContent = "「" + fileName + "」已生成。当前应用内无法直接下载，请用下面的方式保存：";
    if (res) res.textContent = "";
    if (ta) ta.value = json;          // 可长按全选复制的兜底文本
    ov.classList.remove("hidden");
  }
  // 备用面板按钮：在点击时重新构造 File，持有新的用户手势
  document.getElementById("saveShareAgain").addEventListener("click", () => {
    const r = document.getElementById("saveShareResult");
    if (!navigator.share || !vxlsFallbackJson) {
      if (r) r.textContent = "当前应用未提供系统分享，请用「复制存档数据」保存。";
      return;
    }
    try {
      const rec = JSON.parse(vxlsFallbackJson);
      const name = String(rec.name || "存档").replace(/[\\/:*?"<>|]/g, "_") + ".vxls";
      const file = new File([makeVxlsBlob()], name, { type: "application/zip" });
      navigator.share({ files: [file], title: name }).then(() => {
        document.getElementById("saveShareOverlay").classList.add("hidden");
        addChat("系统", "📤 存档已通过系统分享导出");
      }).catch((e) => {
        if (r) r.textContent = (e && e.name === "AbortError") ? "已取消分享。" : "分享失败：" + e;
      });
    } catch (e) { if (r) r.textContent = "分享失败：" + e; }
  });
  document.getElementById("saveShareCopy").addEventListener("click", async () => {
    const text = vxlsFallbackJson;
    if (!text) return;
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text); ok = true;
      }
    } catch (e) {}
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text; ta.style.cssText = "position:fixed;opacity:0;left:0;top:0";
        document.body.appendChild(ta); ta.focus(); ta.select(); ta.setSelectionRange(0, text.length);
        ok = document.execCommand("copy"); ta.remove();
      } catch (e) {}
    }
    const r = document.getElementById("saveShareResult");
    if (r) r.textContent = ok
      ? "✅ 已复制存档数据。到选世界页点「粘贴存档数据导入」即可恢复。"
      : "❌ 自动复制失败，请长按下方文本框全选复制。";
  });
  document.getElementById("saveShareClose").addEventListener("click", () => {
    document.getElementById("saveShareOverlay").classList.add("hidden");
  });

  function applyImportedRecord(rec) {
    if (!rec || (!rec.edits && !rec.world) || !rec.seed) throw new Error("不是有效的存档数据");
    const imported = Object.assign({}, rec, {
      id: "s" + Date.now() + "_" + Math.floor(Math.random() * 1000),
      name: String(rec.name || "导入存档").slice(0, 16) + "（导入）",
      savedAt: Date.now(),
    });
    return imported;
  }
  function finishImport(imported, rec, st) {
    return idbPut(imported).then(async () => {
      await renderSaveList();
      const miss = (rec.mods || []).filter(m => !MOD_DEFS.some(r => String(r.name) === String(m.name)));
      if (st) {
        st.className = "sub ok";
        st.textContent = "✅ 已导入「" + imported.name + "」，点击存档卡片即可进入" +
          (miss.length ? "（⚠️ 缺少模组：" + miss.map(m => m.name).join("、") + "，请先导入对应 .vxlm）" : "");
      }
    });
  }
  async function importVxlsFile(file) {
    const st = document.getElementById("importSaveStatus");
    try {
      if (st) { st.className = "sub"; st.textContent = "正在读取 " + file.name + " …"; }
      const entries = await unzip(await file.arrayBuffer());
      const rec = await parseVxlsEntries(entries);
      const imported = applyImportedRecord(rec);
      await finishImport(imported, rec, st);
    } catch (e) {
      if (st) { st.className = "sub err"; st.textContent = "❌ 导入失败：" + (e && e.message ? e.message : e); }
    }
  }
  async function importSavePasted() {
    const st = document.getElementById("importSaveStatus");
    const ta = document.getElementById("importSavePaste");
    try {
      const t = (ta ? ta.value : "").trim();
      if (!t) throw new Error("请先粘贴存档数据");
      const rec = JSON.parse(t);
      const imported = applyImportedRecord(rec);
      await finishImport(imported, rec, st);
      if (ta) ta.value = "";
    } catch (e) {
      if (st) { st.className = "sub err"; st.textContent = "❌ 粘贴导入失败：" + (e && e.message ? e.message : e); }
    }
  }

  function addChatSafe(text) {   // 存档系统等早期场景的消息：聊天未就绪时先攒着
    try { addChat("系统", text); }
    catch (e) { window.__pendingChats = (window.__pendingChats || []).concat(text); }
  }

  async function createSave() {
    const input = document.getElementById("saveName");
    const btn = document.getElementById("createBtn");
    const name = input.value.trim() || "新世界 " + new Date().toLocaleDateString();
    btn.disabled = true; btn.textContent = "生成中…";
    await new Promise(r => setTimeout(r, 30)); // 让按钮先刷新
    const s = Math.floor(Math.random() * 200000) + 1;
    setSeed(s);
    clearWorld();
    const rec = {
      v: 2, id: "s" + Date.now(), name, seed: s, savedAt: Date.now(),
      mode: "survival", elapsed: 0, edits: [], legacy: null, selected: 0,
      player: null,
      inv: { 5: 64, 3: 64, 9: 32, 11: 16, apple: 3, berry: 4 },
    };
    try { await idbPut(rec); }
    catch (e) {
      // 存储完全不可用也照样进世界（本次运行内存有效），游戏内保存时会再提示
      addChatSafe("⚠️ 当前环境无法保存存档（存储被禁用），只能玩到本次关闭为止");
    }
    btn.disabled = false; btn.textContent = "➕ 新建世界";
    input.value = "";
    enterWorld(rec);
  }

  async function enterWorld(rec) {
    try { (window.__pendingChats || []).forEach((t) => addChat("系统", t)); window.__pendingChats = []; } catch (e) {}
    try { await modsReady; } catch (e) {}   // 先装好模组方块，存档里的自定义 id 才能对上
    currentSaveId = rec.id;
    currentSaveName = rec.name;
    setSeed(rec.seed || 1);
    clearWorld();
    mobs.slice().forEach(killMob);
    if (rec.v === 2) {
      if (rec.legacy) for (const [k, arr] of rec.legacy) {
        chunks.set(k, arr instanceof Uint8Array ? arr : new Uint8Array(arr));
        pinned.add(k);
        const p = k.split(",");
        markLightDirty(+p[0], +p[1]);   // 旧版整块存档没有光照数据，补算
      }
      if (rec.edits) for (const [k, v] of rec.edits) edits.set(k, v);
      lightDirty = true;
      if (rec.cmds) for (const [k, v] of rec.cmds) if (v && typeof v === "object") cmdBlocks.set(k, { cmd: v.cmd || "", power: !!v.power });
    } else if (rec.world) {
      // 旧版存档（160×160 固定世界）自动迁移：拆成 10×10 个固定区块，之后世界可继续向外无限延伸
      for (let cx = 0; cx < 10; cx++) for (let cz = 0; cz < 10; cz++) {
        const arr = new Uint8Array(CHUNK_BYTES);
        const x0 = cx * CHUNK, z0 = cz * CHUNK;
        for (let lx = 0; lx < CHUNK; lx++) for (let lz = 0; lz < CHUNK; lz++) {
          const bx = x0 + lx, bz = z0 + lz;
          const src = (bx * 160 + bz) * HY;
          const dst = (lx * CHUNK + lz) * HY;
          for (let y = 0; y < HY; y++) arr[dst + y] = rec.world[src + y];
        }
        chunks.set(ckey(cx, cz), arr);
        pinned.add(ckey(cx, cz));
      }
      addChat("系统", "检测到旧版存档，已自动迁移为无限世界（原有区域完整保留）。");
    }
    if (rec.player) {
      player.pos.set(rec.player.x, rec.player.y, rec.player.z);
      yaw = rec.player.yaw; pitch = rec.player.pitch;
      player.hp = rec.player.hp; player.hunger = rec.player.hunger; player.breath = rec.player.breath;
      player.fallPeak = rec.player.fallPeak !== undefined ? rec.player.fallPeak : rec.player.y;
    } else {
      findSpawn();
      player.fallPeak = player.pos.y;
    }
    player.vel.set(0, 0, 0);
    player.onGround = false;
    // 重置飞行 / 下蹲状态（读档后总是从站立落地状态开始）
    flying = false; crouching = false; descHeld = false; phCur = PH; eyeCur = EYE;
    // 预生成出生点附近区块（其余由流式加载补齐）
    updateStreaming(true);
    processChunkQueue(999);
    for (const k in inv) delete inv[k];
    Object.assign(inv, rec.inv || {});
    elapsed = rec.elapsed || 0;
    creative = rec.mode === "creative";
    const label = creative ? "创造" : "生存";
    modeTxt.textContent = label; modeTag.textContent = label;
    const elev0 = Math.sin((elapsed % DAY_LEN) / DAY_LEN * Math.PI * 2);
    wasNight = (elev0 + .18) / .36 < .25;
    select(rec.selected || 0);
    dead = false;
    document.getElementById("deathOverlay").classList.add("hidden");
    pauseOpen = false; pauseMenu.classList.add("hidden");
    started = true;
    document.getElementById("startOverlay").classList.add("hidden");
    renderInv(); updateHUDStats(); updateMoveUI();
    if (!isTouch) requestLock();
    addChat("系统", rec.player ? "欢迎回到「" + rec.name + "」！进度已加载。" : "新世界「" + rec.name + "」已生成，祝你玩得开心！");
  }

  // 暂停菜单按钮
  document.getElementById("btnResume").addEventListener("click", () => {
    pauseOpen = false;
    pauseMenu.classList.add("hidden");
    if (!isTouch) { const p = cv.requestPointerLock(); if (p && p.catch) p.catch(() => {}); }
  });
  // 暂停菜单里的联机入口（鼠标解锁状态下可点击）
  document.getElementById("btnNetPause").addEventListener("click", () => {
    pauseOpen = false;
    pauseMenu.classList.add("hidden");
    netTogglePanel(true);
  });
  document.getElementById("btnSave").addEventListener("click", async (e) => {
    await saveGame(false);
    e.target.textContent = "💾 已保存 ✓";
    setTimeout(() => { e.target.textContent = "💾 保存存档"; }, 1500);
  });
  document.getElementById("btnQuit").addEventListener("click", async () => {
    await saveGame(true);
    location.reload();
  });
  document.getElementById("btnExportVxls").addEventListener("click", async (e) => {
    exportVxls();
    e.target.textContent = "📤 已导出 ✓";
    setTimeout(() => { e.target.textContent = "📤 导出存档（.vxls）"; }, 1500);
  });
  document.getElementById("btnMenu").addEventListener("click", () => {
    if (started && !pauseOpen && !dead) maybePause();
  });
  document.getElementById("createBtn").addEventListener("click", createSave);
  document.getElementById("importSaveBtn").addEventListener("click", () => document.getElementById("importSaveFile").click());
  document.getElementById("importSaveFile").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    try { e.target.value = ""; } catch (err) {}
    if (f) importVxlsFile(f);
  });
  document.getElementById("importSavePasteBtn").addEventListener("click", importSavePasted);
  document.getElementById("saveName").addEventListener("keydown", (e) => {
    if (e.key === "Enter") createSave();
    e.stopPropagation();
  });
  document.getElementById("respawnBtn").addEventListener("click", respawn);

  /* ================================================================
     14.5 局域网联机（P2P 转发，无需公网服务器）
     - 主机电脑运行 lan-server.js（零依赖 Node 转发站）
     - 主机与朋友都连它：下行 SSE / 上行 POST，消息由服务器转发
     - 主机 = 世界权威：加入者收到 seed/时间/改动/命令方块快照
     - 实时同步：方块改动、位置(10Hz)、聊天、时间(5Hz)、命令方块
     - 怪物各设备独立，不同步
  ================================================================ */
  let netOpen = false;
  const NET = {
    on: false, host: false, es: null, id: 0, url: "", name: "",
    players: new Map(),   // id -> { name, tx,ty,tz, yaw, mv }
    meshes: new Map(),    // id -> THREE.Group
    posTimer: 0, timeTimer: 0, wasConnected: false,
  };
  const netOverlay = document.getElementById("netOverlay");
  const netStatusEl = document.getElementById("netStatus");
  const netPlayersEl = document.getElementById("netPlayers");
  const netNameEl = document.getElementById("netName");

  function netSetStatus(t, cls) {
    netStatusEl.textContent = t;
    netStatusEl.className = "sub" + (cls ? " " + cls : "");
  }
  function netTogglePanel(open) {
    netOpen = open;
    netOverlay.classList.toggle("hidden", !open);
    if (open) {
      if (!isTouch && locked) document.exitPointerLock();
      try { netNameEl.value = localStorage.getItem("vcNetName") || netNameEl.value; } catch (e) {}
      for (const k in keys) keys[k] = false;
    }
  }
  document.getElementById("btnNet").addEventListener("click", () => {
    if (!started || dead) { addChat("系统", "先进入一个世界，再开始联机"); return; }
    netTogglePanel(!netOpen);
  });
  document.getElementById("netClose").addEventListener("click", () => netTogglePanel(false));
  netOverlay.addEventListener("click", (e) => { if (e.target === netOverlay) netTogglePanel(false); });
  document.addEventListener("keydown", (e) => { if (netOpen && e.key === "Escape") netTogglePanel(false); });
  document.getElementById("netTabHost").addEventListener("click", () => netShowTab(true));
  document.getElementById("netTabJoin").addEventListener("click", () => netShowTab(false));
  function netShowTab(host) {
    document.getElementById("netHostBox").style.display = host ? "" : "none";
    document.getElementById("netJoinBox").style.display = host ? "none" : "";
    document.getElementById("netTabHost").classList.toggle("on", host);
    document.getElementById("netTabJoin").classList.toggle("on", !host);
    try {
      const last = localStorage.getItem(host ? "vcNetHostAddr" : "vcNetJoinAddr");
      if (last) (host ? document.getElementById("netHostAddr") : document.getElementById("netJoinAddr")).value = last;
    } catch (e) {}
  }
  document.getElementById("netHostBtn").addEventListener("click", () => netConnect(document.getElementById("netHostAddr").value, true));
  document.getElementById("netJoinBtn").addEventListener("click", () => netConnect(document.getElementById("netJoinAddr").value, false));
  document.getElementById("netLeave").addEventListener("click", () => { netDisconnect(); });

  function netShowLeave(show) { document.getElementById("netLeave").style.display = show ? "" : "none"; }

  // 上行：POST 一条消息（服务器转发给所有人，不含自己）
  function netPost(type, data, to) {
    if (!NET.es || !NET.id) return;
    try {
      fetch(NET.url + "/post?id=" + NET.id, {
        method: "POST", mode: "cors",
        headers: { "Content-Type": "text/plain" },   // 简单请求，免预检
        body: JSON.stringify({ type, data: data || {}, to: to || 0 }),
      }).catch(() => {});
    } catch (e) {}
  }

  function netConnect(addr, asHost) {
    const a = String(addr || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
    if (!a) { netSetStatus("⚠️ 请先填写服务器地址（主机填 127.0.0.1:8788）", "err"); return; }
    if (!/:\d+$/.test(a)) { netSetStatus("⚠️ 地址要带端口，例如 " + (asHost ? "127.0.0.1:8788" : "192.168.1.8:8788"), "err"); return; }
    netDisconnect(true);   // 先断开旧连接（会重置 host 标记），再设置新状态
    NET.url = "http://" + a;
    NET.host = asHost;
    NET.name = netNameEl.value.trim() || (asHost ? "主机" : "玩家" + Math.floor(Math.random() * 90 + 10));
    try { localStorage.setItem("vcNetName", NET.name); localStorage.setItem(asHost ? "vcNetHostAddr" : "vcNetJoinAddr", a); } catch (e) {}
    netSetStatus("⏳ 正在连接 " + NET.url + " …");
    const es = new EventSource(NET.url + "/events?name=" + encodeURIComponent(NET.name));
    NET.es = es;
    NET.on = true;
    es.onopen = () => {
      if (NET.wasConnected) netClearPlayers();   // 重连：旧玩家列表作废，服务器会重发
      NET.wasConnected = true;
      netSetStatus(NET.host ? "🏠 已连接！把这个地址告诉朋友：" + a : "🔗 已连接，等待主机同步世界…", "ok");
      netShowLeave(true);
      updateNetPlayersUI();
    };
    es.onerror = () => {
      netSetStatus("⚠️ 连不上 " + NET.url + "（主机要先运行 lan-server.js，见下方说明），自动重试中…", "err");
    };
    es.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch (err) { return; } netHandle(m); };
    updateNetPlayersUI();
  }

  function netDisconnect(silent) {
    if (NET.es) { try { NET.es.close(); } catch (e) {} }
    NET.es = null; NET.id = 0; NET.on = false; NET.host = false; NET.wasConnected = false;
    netClearPlayers();
    if (!silent) { netSetStatus("未连接"); netShowLeave(false); updateNetPlayersUI(); addChat("联机", "已断开联机"); }
  }

  // ---- 收到消息 ----
  function netHandle(m) {
    const d = m.data || {};
    switch (m.type) {
      case "hello":
        NET.id = d.id;
        // 服务器先私发 id，这里再自我介绍（此时发才不会因为 id 未就绪被丢弃）
        netPost("hi", { name: NET.name, host: NET.host });
        break;
      case "hi":   // 只有主机回应：给新玩家私发世界快照
        if (NET.host && !d.host && NET.id) netPost("welcome", netSnapshot(), m.from);
        break;
      case "welcome":
        if (!NET.host) netApplySnapshot(d);
        break;
      case "join":
        if (!NET.players.has(m.from)) NET.players.set(m.from, { name: d.name || "玩家" + m.from });
        if (m.from !== NET.id) {
          addChat("联机", (d.name || "玩家") + " 加入了");
          if (NET.host) netSetStatus("🏠 " + [...NET.players.values()].map(p => p.name).concat(NET.name).join("、") + " 在线", "ok");
        }
        updateNetPlayersUI();
        break;
      case "leave": {
        const p = NET.players.get(m.from);
        if (p) {
          addChat("联机", p.name + " 离开了");
          netRemoveMesh(m.from);
          NET.players.delete(m.from);
          updateNetPlayersUI();
        }
        break;
      }
      case "pos": {
        let p = NET.players.get(m.from);
        if (!p) { p = { name: d.nm || "玩家" + m.from }; NET.players.set(m.from, p); updateNetPlayersUI(); }
        if (d.nm && p.name !== d.nm) p.name = d.nm;
        p.tx = +d.x; p.ty = +d.y; p.tz = +d.z; p.yaw = +d.yaw || 0; p.mv = !!d.mv;
        netEnsureMesh(m.from, p);
        break;
      }
      case "block": {
        const x = Math.floor(d.x), y = Math.floor(d.y), z = Math.floor(d.z), t = +d.t;
        setB(x, y, z, t);
        refreshAround(x, z);
        break;
      }
      case "cmd": {
        if (d.rm) cmdBlocks.delete(d.key);
        else cmdBlocks.set(d.key, { cmd: d.cmd || "", power: !!d.power });
        break;
      }
      case "chat": {
        const p = NET.players.get(m.from);
        addChat(p ? p.name : "玩家" + m.from, String(d.text || ""));
        break;
      }
      case "time": {
        if (!NET.host) {
          elapsed = +d.elapsed || elapsed;
          const t01 = (elapsed % DAY_LEN) / DAY_LEN;
          const elev = Math.sin(t01 * Math.PI * 2);
          wasNight = (elev + .18) / .36 < .25;   // 静默同步
        }
        break;
      }
    }
  }

  // ---- 世界快照（主机 → 加入者） ----
  function netSnapshot() {
    const sx = Math.floor(player.pos.x), sy = Math.floor(player.pos.y), sz = Math.floor(player.pos.z);
    return {
      seed, elapsed: Math.round(elapsed * 100) / 100, creative,
      mods: MOD_DEFS.map(r => r.name),
      edits: [...edits], cmds: [...cmdBlocks],
      spawn: [sx + .5, sy + 1.5, sz + 2.5],   // 出生在主机旁边一点
    };
  }
  function netApplySnapshot(d) {
    try {
      setSeed(d.seed || 1);
      clearWorld();
      mobs.slice().forEach(killMob);
      for (const [k, v] of (d.edits || [])) edits.set(k, v);
      for (const [k, v] of (d.cmds || [])) if (v && typeof v === "object") cmdBlocks.set(k, { cmd: v.cmd || "", power: !!v.power });
      lightDirty = true;
      const sp = d.spawn || [0.5, 30, 0.5];
      player.pos.set(sp[0], sp[1], sp[2]);
      player.vel.set(0, 0, 0); player.onGround = false; player.fallPeak = player.pos.y;
      yaw = Math.PI * .25; pitch = -0.1;
      flying = false; crouching = false; descHeld = false; phCur = PH; eyeCur = EYE;
      elapsed = d.elapsed || 0;
      const t01 = (elapsed % DAY_LEN) / DAY_LEN;
      wasNight = (Math.sin(t01 * Math.PI * 2) + .18) / .36 < .25;
      updateStreaming(true);
      processChunkQueue(999);
      netSetStatus("🔗 已进入主机的世界！一起玩吧", "ok");
      addChat("联机", "世界同步完成（seed " + (d.seed || 1) + "），你出现在主机旁边");
      const hm = d.mods || [], lm = MOD_DEFS.map(r => r.name);
      const miss = hm.filter(n => lm.indexOf(n) < 0);
      if (miss.length) addChat("联机", "⚠️ 主机装了你没装的模组方块：" + miss.join("、") + "（会显示为异常方块，去装同一个模组 ZIP 可修复）");
    } catch (e) {
      netSetStatus("❌ 同步世界失败：" + (e && e.message ? e.message : e), "err");
    }
  }

  // ---- 远端玩家渲染 ----
  function netEnsureMesh(id, p) {
    let g = NET.meshes.get(id);
    if (g) return g;
    const hue = (id * 63) % 360;
    const g2 = new THREE.Group();
    const leg = new THREE.Mesh(new THREE.BoxGeometry(.42, .7, .26), new THREE.MeshLambertMaterial({ color: 0x2e3d52 }));
    leg.position.y = .35;
    const body = new THREE.Mesh(new THREE.BoxGeometry(.5, .7, .3), new THREE.MeshLambertMaterial({ color: new THREE.Color("hsl(" + hue + ",65%,55%)") }));
    body.position.y = 1.05;
    const head = new THREE.Mesh(new THREE.BoxGeometry(.45, .45, .45), new THREE.MeshLambertMaterial({ color: 0xe8c39a }));
    head.position.y = 1.63;
    g2.add(leg, body, head);
    const cvn = document.createElement("canvas"); cvn.width = 256; cvn.height = 64;
    const c2 = cvn.getContext("2d");
    c2.fillStyle = "rgba(0,0,0,.45)"; c2.fillRect(0, 0, 256, 64);
    c2.font = "bold 32px sans-serif"; c2.textAlign = "center";
    c2.fillStyle = "#7ee787"; c2.fillText(p.name, 128, 42);
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cvn), transparent: true, depthTest: false }));
    tag.scale.set(1.7, .42, 1); tag.position.y = 2.3;
    g2.add(tag);
    g2.position.set(p.tx != null ? p.tx : player.pos.x, p.ty != null ? p.ty : player.pos.y + 1, p.tz != null ? p.tz : player.pos.z);
    scene.add(g2);
    NET.meshes.set(id, g2);
    return g2;
  }
  function netRemoveMesh(id) {
    const g = NET.meshes.get(id);
    if (!g) return;
    scene.remove(g);
    g.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
    });
    NET.meshes.delete(id);
  }
  function netClearPlayers() {
    for (const id of [...NET.meshes.keys()]) netRemoveMesh(id);
    NET.players.clear();
    updateNetPlayersUI();
  }
  function updateNetPlayersUI() {
    const names = [];
    if (NET.on) names.push(NET.name + (NET.host ? "（主机·我）" : "（我）"));
    for (const p of NET.players.values()) names.push(p.name);
    netPlayersEl.innerHTML = names.map(n => '<span class="chip">👤 ' + n + "</span>").join("");
  }

  // ---- 方块 / 命令方块同步（本地改完就广播） ----
  function netSendBlock(x, y, z, t) { netPost("block", { x, y, z, t }); }
  function netSendCmd(key, cmd, power, rm) { netPost("cmd", { key, cmd: cmd || "", power: !!power, rm: !!rm }); }

  // ---- 每帧 ----
  function netFrame(dt) {
    if (!NET.on || !NET.id) return;
    NET.posTimer -= dt;
    if (NET.posTimer <= 0) {
      NET.posTimer = .1;   // 10Hz 位置上报
      netPost("pos", {
        x: +player.pos.x.toFixed(2), y: +player.pos.y.toFixed(2), z: +player.pos.z.toFixed(2),
        yaw: +yaw.toFixed(2),
        mv: (Math.abs(player.vel.x) + Math.abs(player.vel.z) > .5) ? 1 : 0,
        nm: NET.name,
      });
    }
    if (NET.host) {
      NET.timeTimer -= dt;
      if (NET.timeTimer <= 0) { NET.timeTimer = 5; netPost("time", { elapsed: Math.round(elapsed * 100) / 100 }); }
    }
    for (const [id, g] of NET.meshes) {
      const p = NET.players.get(id);
      if (!p || p.tx == null) continue;
      const k = Math.min(1, dt * 8);
      g.position.x += (p.tx - g.position.x) * k;
      g.position.y += (p.ty - g.position.y) * k;
      g.position.z += (p.tz - g.position.z) * k;
      let dy = (p.yaw || 0) - g.rotation.y;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      g.rotation.y += dy * k;
    }
  }

  /* ================================================================
     15. 昼夜 & 主循环
  ================================================================ */
  const fpsEl = document.getElementById("fps"), posEl = document.getElementById("posText"),
        dayEl = document.getElementById("dayText"), waterTint = document.getElementById("waterTint"),
        darkTint = document.getElementById("darkTint");
  let elapsed = 0, last = performance.now(), fpsAcc = 0, fpsN = 0, fpsT = 0, wasNight = false;

  function updateDayNight() {
    const t01 = (elapsed % DAY_LEN) / DAY_LEN;
    const ang = t01 * Math.PI * 2;
    const elev = Math.sin(ang);
    const daylight = Math.max(0, Math.min(1, (elev + .18) / .36));
    scene.background.copy(skyDay).lerp(skyNight, 1 - daylight);
    scene.fog.color.copy(scene.background);
    sun.position.set(Math.cos(ang) * 100, Math.max(elev, -.2) * 100 + 25, 40);
    sun.intensity = .22 + .95 * daylight;
    amb.intensity = .3 + .5 * daylight;
    const night = daylight < .25;
    if (night !== wasNight) {
      wasNight = night;
      const dayNum = Math.floor(elapsed / DAY_LEN) + 1;
      addChat("系统", night ? "🌙 天黑了…第 " + dayNum + " 个夜晚，小心僵尸！" : "☀️ 天亮了，僵尸被阳光烧掉了！");
      if (!night) sfx(880, .2, "sine", .04); else sfx(140, .3, "triangle", .04);
    }
    dayEl.textContent = "第 " + (Math.floor(elapsed / DAY_LEN) + 1) + " 天 " + (night ? "🌙" : "☀");
    return night;
  }

  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min((now - last) / 1000, .05);
    last = now;
    if (started && !dead && !pauseOpen) {
      elapsed += dt;
      updatePlayer(dt);
      updateSurvival(dt);
      const night = updateDayNight();
      updateMobs(dt, night);
      tickCmdBlocks();
      updateLightPool();
      netFrame(dt);   // 联机：位置上报 + 远端玩家插值（未联机时内部直接返回）
    } else {
      updateDayNight();
    }
    // 区块光照重算（限流：每帧最多 6 个区块）
    if (started) processLightQueue(6);
    updateParticles(dt);
    cloudGroup.position.x = (cloudGroup.position.x + dt * .7) % 200;

    // 区块流式加载：每帧补建几块，避免卡顿
    if (started) { updateStreaming(false); processChunkQueue(3); }

    const hit = (started && !dead) ? raycast() : null;
    if (hit) { hl.visible = true; hl.position.set(hit.x + .5, hit.y + .5, hit.z + .5); }
    else hl.visible = false;

    const headWater = waterAt(Math.floor(camera.position.x), Math.floor(camera.position.y), Math.floor(camera.position.z));
    waterTint.style.opacity = headWater ? 1 : 0;

    // 黑暗滤镜：玩家所在位置的光照越低屏幕越黑（全封闭无光 = 全黑）
    const pLight = lightAtCell(Math.floor(camera.position.x), Math.floor(camera.position.y), Math.floor(camera.position.z));
    const pBright = lightTint(pLight);
    darkTint.style.opacity = Math.max(0, (0.18 - pBright) / 0.18) * 0.94;

    fpsAcc += 1 / Math.max(dt, .0001); fpsN++; fpsT += dt;
    if (fpsT > .5) { fpsEl.textContent = Math.round(fpsAcc / fpsN); fpsAcc = 0; fpsN = 0; fpsT = 0; }
    posEl.textContent = player.pos.x.toFixed(0) + "," + player.pos.y.toFixed(0) + "," + player.pos.z.toFixed(0);

    renderer.render(scene, camera);
  }

  /* ================================================================
     16. 启动
  ================================================================ */
  select(0); renderInv(); updateHUDStats();
  requestAnimationFrame(loop);
  renderSaveList();
  // 每 90 秒自动保存
  setInterval(() => { if (started && !dead && !pauseOpen) saveGame(true); }, 90000);
  addEventListener("beforeunload", () => { if (started && !dead) { try { saveGame(true); } catch (e) {} } });
  // 调试钩子：可在控制台查看区块/编辑数量
  window.__voxel = {
    get chunkData() { return chunks.size; },
    get chunkMeshes() { return chunkMeshes.size; },
    get edits() { return edits.size; },
    get seed() { return seed; },
    get player() { return player; },
    get flying() { return flying; },
    get crouching() { return crouching; },
    get eyeH() { return +eyeCur.toFixed(2); },
    get bodyH() { return +phCur.toFixed(2); },
    get creative() { return creative; },
    get elapsed() { return +elapsed.toFixed(2); },
    get cmdList() { return [...cmdBlocks].map(([k, v]) => ({ pos: k, cmd: v.cmd, power: v.power })); },
    get scene() { return scene; },   // 调试/自动化测试用
    get blocks() { return BLOCKS.map((b, i) => b ? { id: i, name: b.name, light: b.light || 0, mod: !!b.mod, ub: !!b.unbreakable, glass: !!b.glass, alpha: (b.alpha == null ? 1 : b.alpha) } : null).filter(Boolean); },
    get lightSources() { return lightNodes.map(n => ({ ...n })); },
    lightAt(x, y, z) { return lightAtCell(Math.floor(x), Math.floor(y), Math.floor(z)); },
    get lightQueueSize() { return lightQueue.size; },
    relight(x, z) { computeChunkLight(x >> 4, z >> 4); return lightAtCell(x, 8, z); },
    get screenDark() { return +darkTint.style.opacity || 0; },
    runCommand(s) { return runCommand(s, "调试"); },
    // 调试：放置命令方块并写入指令（可指定供能）
    setCmdBlock(x, y, z, cmd, power) {
      setB(x, y, z, CMD_ID);
      cmdBlocks.set(cmdKey(x, y, z), { cmd: cmd || "", power: !!power });
      refreshAround(x, z);
      return { x, y, z, cmd: cmd || "", power: !!power };
    },
    openCmdAt(x, y, z) { openCmdBlock({ x, y, z }); return cmdOpen; },
    // 调试：设置时间（t01: 0~1 或预设名）
    timeSet(v) {
      if (typeof v === "string" && TIME_PRESETS[v.toLowerCase()]) { setDayTime(TIME_PRESETS[v.toLowerCase()].t01); return { elapsed: +elapsed.toFixed(2) }; }
      setDayTime(+v);
      return { elapsed: +elapsed.toFixed(2) };
    },
    get texturePack() {
      return {
        name: currentPack ? currentPack.name : null,
        roles: currentPack ? currentPack.roles.slice() : [],
        blocks: Object.keys(blockMats).map(Number),
      };
    },
    // 调试：手动推进一帧物理（用于自动化测试）
    step(dt) {
      updatePlayer(dt || 1 / 60);
      return { flying, crouching, onGround: player.onGround, y: +player.pos.y.toFixed(2), vy: +player.vel.y.toFixed(2) };
    },
    profile(cx, cz) {
      const t0 = performance.now();
      genChunk(cx, cz);
      const t1 = performance.now();
      rebuildChunkMesh(cx, cz);
      return { gen: +(t1 - t0).toFixed(1), mesh: +(performance.now() - t1).toFixed(1) };
    },
    // 调试：改方块并刷新周边区块渲染（setB 内部已记录到 edits）
    setBlock(x, y, z, t) {
      setB(x, y, z, t);
      refreshAround(x, z);
    },
    refreshAll() { refreshAllChunks(); },
    // 调试：传送 + 视角 + 飞行（自动化测试用）
    teleport(x, y, z, yawv, pitchv, flyOn) {
      if (flyOn && !creative) toggleMode();
      if (flyOn && !flying) setFlying(true);
      player.pos.set(x, y, z);
      player.vel.set(0, 0, 0);
      if (yawv !== undefined) yaw = yawv;
      if (pitchv !== undefined) pitch = pitchv;
      refreshAround(Math.floor(x), Math.floor(z));
      return { x: player.pos.x, y: +player.pos.y.toFixed(2), flying };
    },
    setLook(yawv, pitchv) {
      if (yawv !== undefined) yaw = yawv;
      if (pitchv !== undefined) pitch = pitchv;
    },
    // 调试：切换生存/创造
    setMode(c) { if (c !== creative) toggleMode(); },
    // 调试：对准准星挖一次（端到端测试用）
    dig() { return breakBlock(); },
    // 调试：破坏指定坐标（确定性测试用）
    digAt(x, y, z) {
      const t = getB(x, y, z);
      if (t < 0) return null;
      return { type: t, broke: breakCell({ x, y, z, face: [0, 1, 0], type: t, t: 0 }) };
    },
    // 调试：读方块类型
    getBlock(x, y, z) { return getB(x, y, z); },
    get blockMats() { return blockMats; },
    get blockCount() { return BLOCKS.length; },
    get placeableLast() { return placeable.length ? placeable[placeable.length - 1] : null; },
    // 调试：模组方块清单
    get modBlocks() {
      return MOD_DEFS.map((r) => {
        const b = BLOCKS[r.blockId] || {};
        const m = blockMats[r.blockId];
        return {
          rid: r.id, id: r.blockId, name: b.name,
          mats: !!m, matCount: Array.isArray(m) ? m.length : (m ? 1 : 0),
          icon: !!iconURLs[r.blockId],
        };
      });
    },
    // 调试：联机状态（自动化测试用）
    get net() {
      return {
        on: NET.on, host: NET.host, id: NET.id, url: NET.url, name: NET.name,
        status: netStatusEl.textContent,
        players: [...NET.players].map(([id, p]) => ({ id, name: p.name, tx: p.tx, ty: p.ty, tz: p.tz })),
        meshCount: NET.meshes.size,
      };
    },
    netBlockAt(x, y, z, t) { setB(x, y, z, t); refreshAround(x, z); netSendBlock(x, y, z, t); return true; },
    netChat(text) { addChat("我", text); netPost("chat", { text }); },
    netConnect_(addr, host) { netConnect(addr, host); },
    // 调试：手动推进一帧联机逻辑（无头浏览器 rAF 节流时测试用）
    netStep(dt) { netFrame(dt || 0.1); return NET.on; },
    // 调试：生成 VXLS 字节 / 直接导入 VXLS 字节（自动化测试用）
    async makeVxlsBytes() { return Array.from(new Uint8Array(await makeVxlsBlob().arrayBuffer())); },
    async importVxlsBytes(bytes) {
      const f = new File([new Uint8Array(bytes)], "test.vxls", { type: "application/zip" });
      await importVxlsFile(f);
      return document.getElementById("importSaveStatus").textContent;
    },
    get saveRecord() { return buildSaveRecord(); },
  };
})();
