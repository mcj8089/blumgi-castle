// src/game/levels.js — 把 30 个章节骨架关 + 144 份原作几何展开成运行时关卡表。
//
// 原作是 Construct 3（逻辑画布 3840×2160，带摄像机跟随），.analysis/gen_levels.py 已把
// 每关实例 ÷3 抽成 config/levels-geometry.js。这里做「等比 fit + 平移」的摄像机归一化：
// 只施加统一的相似变换（uniform scale + translate），砖块之间的相对位置、支撑关系、
// 尺寸比例完全保留，等价于原作把镜头拉远/推近看整座城堡。不做任何非等比拉伸。
import { LEVELS } from "config/levels.js";
import { GEOMETRY, LEVEL_ORDER } from "config/levels-geometry.js";
import { GAME } from "config/game.config.js";

const STAGE = { x0: 340, x1: 1225, y0: 108, y1: 592 };
const MAX_BLOCKS = 360;
const MAX_ENEMIES = 6;

// 砖块材质（原作 Light / Medium / Dark / GrassLight / GrassDark 五档）
export const MATERIALS = [
  { fill: "#e0b07a", edge: "#8c5b34", hp: 1.0, name: "light clay" },
  { fill: "#c98d5c", edge: "#75482a", hp: 1.35, name: "baked brick" },
  { fill: "#8f6a58", edge: "#4c3227", hp: 1.8, name: "dark stone" },
  { fill: "#9fc470", edge: "#4e7038", hp: 0.85, name: "moss top" },
  { fill: "#6f9a52", edge: "#3d5c2c", hp: 1.15, name: "grass block" }
];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** 分位数裁掉离群坐标（原作部分关卡是横向卷轴，装饰实例会落在画面外几千米） */
function pct(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[clamp(Math.floor(sorted.length * p), 0, sorted.length - 1)];
}

/**
 * 生成一关的运行时几何。
 * @returns {{blocks:Array, enemies:Array, waterY:number, ammo:number, weapons:number[],
 *            startWeapon:number, transform:object, source:string}}
 */
export function buildGeometry(source, opts = {}) {
  const g = GEOMETRY[source] || {};
  const raw = Array.isArray(g.b) ? g.b : [];
  const rawE = Array.isArray(g.e) ? g.e : [];

  // ① 巨型实例是海床/背景墙，不进砖块物理；只留结构件
  const parts = raw.filter((b) => b[2] > 0 && b[3] > 0 && b[2] < 420 && b[3] < 340);
  const xs = parts.map((b) => b[0]).sort((a, b) => a - b);
  const ys = parts.map((b) => b[1]).sort((a, b) => a - b);
  const bx0 = pct(xs, 0.015), bx1 = pct(xs, 0.985);
  const by0 = pct(ys, 0.015), by1 = pct(ys, 0.985);
  const bw = Math.max(120, bx1 - bx0);
  const bh = Math.max(100, by1 - by0);

  // ② 统一相似变换：城堡落在画面右侧，左侧留给投弹手与抛物线
  let s = Math.min((STAGE.x1 - STAGE.x0) / bw, (STAGE.y1 - STAGE.y0) / bh, 1.0);
  s = clamp(s, 0.22, 1.0);
  const tx = STAGE.x0 + ((STAGE.x1 - STAGE.x0) - bw * s) / 2 - bx0 * s;
  const ty = STAGE.y0 + ((STAGE.y1 - STAGE.y0) - bh * s) / 2 - by0 * s;
  const toX = (x) => x * s + tx;
  const toY = (y) => y * s + ty;

  // ③ 砖块：原作 x/y 是中心点，w/h 是尺寸，angle 单位弧度
  let blocks = parts.map((b, i) => {
    const w = clamp(b[2] * s, 7, 240);
    const h = clamp(b[3] * s, 7, 210);
    const mat = clamp(Math.round(Number(b[4]) || 0), 0, MATERIALS.length - 1);
    return {
      id: i,
      x: toX(b[0]), y: toY(b[1]),
      w, h,
      angle: Number(b[6]) || 0,
      mat,
      // 原数据 b[5] 是 C3 的 solid 标志（95% 砖块都是 1），不是地基标志；
      // 全量采纳会把整座城钉死——打穿底部也不塌。真正的锚固在 physics.js 里按
      // 「脚下没有承重块」重新判定，见 SiegeWorld 构造函数。
      anchored: false,
      supports: [],
      hp: MATERIALS[mat].hp * (1 + clamp(h / 160, 0, 0.6)),
      maxHp: 0,
      alive: true,
      dynamic: false,
      vx: 0, vy: 0, vr: 0,
      hitFlash: 0
    };
  });
  blocks.forEach((b) => { b.maxHp = b.hp; });
  if (blocks.length > MAX_BLOCKS) {
    // 极端关卡（>360 块）按到画面中心的距离保留密度，避免低端机掉帧
    const cx = (STAGE.x0 + STAGE.x1) / 2, cy = (STAGE.y0 + STAGE.y1) / 2;
    blocks = blocks
      .map((b) => ({ b, d: Math.hypot(b.x - cx, b.y - cy) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_BLOCKS)
      .map((o) => o.b);
    blocks.forEach((b, i) => { b.id = i; });
  }

  // ③.5 水位提前算好（空几何兜底与敌人吸附都要用）
  const gw = Number(g.w);
  const base = Number.isFinite(gw) && gw > 300 && gw <= 706 ? gw : 600;
  const waterY = clamp(GAME.play.waterY - 12 + (base - 600) * 0.075, 596, 640);

  // ③.6 空几何兜底：个别原作关（如 Level_X100）没有任何结构件，敌人会悬空漂浮、
  // 永远死不掉，关卡不可能通关。给每只敌人一块独立支撑板，「打板 → 落水」仍然成立。
  if (!blocks.length) {
    const padY = waterY - 90;
    const padList = (rawE.length ? rawE : [[(STAGE.x0 + STAGE.x1) / 2, 300]]).map((e, i) => ({
      id: i,
      x: clamp(toX(e[0]), 90, 1190),
      y: Math.min(toY(e[1]) + 90, padY),
      w: 76, h: 16, angle: 0, mat: 1,
      anchored: false, supports: [],
      hp: MATERIALS[1].hp, maxHp: MATERIALS[1].hp,
      alive: true, dynamic: false, vx: 0, vy: 0, vr: 0, hitFlash: 0
    }));
    blocks = padList;
  }

  // ⑤ 敌人：优先站到最近的上方砖块顶面，保证「打塌支撑 → 落水」成立
  let enemies = rawE.slice(0, MAX_ENEMIES).map((e, i) => ({
    id: i, x: clamp(toX(e[0]), 60, 1220), y: clamp(toY(e[1]), 70, 560),
    vx: 0, vy: 0, alive: true, falling: false, support: -1,
    blink: Math.random() * 3, angle: 0
  }));
  if (!enemies.length) {
    const top = blocks.reduce((a, b) => (!a || b.y < a.y ? b : a), null);
    enemies = [{ id: 0, x: top ? top.x : 780, y: top ? top.y - 30 : 300,
      vx: 0, vy: 0, alive: true, falling: false, support: -1, blink: 0, angle: 0 }];
  }
  for (const en of enemies) {
    let best = -1, bestTop = Infinity;
    for (const b of blocks) {
      const top = b.y - b.h / 2;
      const overlap = Math.abs(b.x - en.x) < b.w / 2 + 16;
      if (overlap && top >= en.y - 46 && top < bestTop) { bestTop = top; best = b.id; }
    }
    if (best < 0) {
      // 没有正下方砖块就找同高度最近的，横向吸附过去
      let bd = Infinity;
      for (const b of blocks) {
        const d = Math.abs(b.x - en.x) + Math.abs((b.y - b.h / 2) - en.y) * 0.4;
        if (d < bd) { bd = d; best = b.id; bestTop = b.y - b.h / 2; }
      }
    }
    const b = blocks[best];
    if (b) { en.x = b.x; en.support = best; en.y = b.y - b.h / 2 - 19; }
  }

  // 水位已在 ③.5 提前算好（waterY）

  const weapons = (Array.isArray(g.wp) && g.wp.length ? g.wp : [0])
    .map((v) => clamp(Math.round(Number(v) || 0), 0, GAME.weapons.length - 1));
  const ammo = clamp(Math.round(Number(g.a) || 7), 3, 12);

  return {
    blocks, enemies, waterY, ammo, weapons,
    startWeapon: clamp(Math.round(Number(g.sw) || 0), 0, GAME.weapons.length - 1),
    firstShot: Math.round(Number(g.fs) || 2),
    gap: Math.round(Number(g.gap) || 2),
    source,
    transform: { scale: s, tx, ty }
  };
}

/** 骨架关名 → 设计行。144 个原作 layout 名与 30 行 + 114 variants 全覆盖。 */
const ROW_BY_SOURCE = new Map();
for (const row of LEVELS) {
  ROW_BY_SOURCE.set(row.source, row);
  for (const v of row.variants || []) ROW_BY_SOURCE.set(v, row);
}

/**
 * 运行时全量表：顺序严格沿用 LEVEL_ORDER（104 主线 + 15 Arena + 25 Pro）。
 * 变体关继承所属章节骨架的设计字段（难度 / 动词 / twist / hintKey），
 * 但几何、弹药、武器都取自己那份原始 layout，绝不复用骨架关的几何。
 */
export const RUNTIME_LEVELS = LEVEL_ORDER.map((source, i) => {
  const row = ROW_BY_SOURCE.get(source) || LEVELS[0];
  const geo = buildGeometry(source);
  const isVariant = row.source !== source;
  return {
    ...row,
    id: i + 1,
    index: i,
    source,
    geo,
    isVariant,
    // 变体关沿用骨架关词条；骨架关自己的 hintKey 直接指向 lv.N
    titleKey: isVariant ? row.titleKey : row.titleKey,
    hintKey: isVariant ? row.hintKey : row.hintKey
  };
});

/** 三种模式的关卡区间，与原作首页三张卡一一对应 */
export const MODES = {
  campaign: { first: 0, last: 103, label: "mode.campaign" },
  arena: { first: 104, last: 118, label: "mode.arena" },
  pro: { first: 119, last: 143, label: "mode.pro" }
};

export function modeRange(mode) {
  return MODES[mode] || MODES.campaign;
}
