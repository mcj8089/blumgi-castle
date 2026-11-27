// src/game/physics.js — 轻量 2D 冲量物理：砖块支撑图 + 连锁垮塌 + 弹体抛物线 + 落水判定
//
// 原作是 Box2D WASM（worldG=10 / worldScale=.02）。这里自研等价玩法层：
//   · 静态砖块靠「支撑连通性」维持；承重块被打掉后，所有失去连通路径的砖块一起转为动态 → 连锁垮塌
//   · 动态砖块走重力 + 轴分离碰撞 + 落水下沉；不做全刚体旋转约束，换来说明确可读、可预测的塌方
//   · 弹体按子步积分避免穿砖；行为（分裂 / 传送 / 锯片 / TNT / 激光）由 main.js 的武器层驱动
import { GAME } from "config/game.config.js";
import { MATERIALS } from "game/levels.js";

const P = GAME.play;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** 点到 AABB 的距离（0 表示在矩形内） */
function rectDist(px, py, b) {
  const dx = Math.max(Math.abs(px - b.x) - b.w / 2, 0);
  const dy = Math.max(Math.abs(py - b.y) - b.h / 2, 0);
  return Math.hypot(dx, dy);
}

function overlap(a, b, pad = 0) {
  return Math.abs(a.x - b.x) < (a.w + b.w) / 2 + pad &&
         Math.abs(a.y - b.y) < (a.h + b.h) / 2 + pad;
}

export class SiegeWorld {
  /**
   * @param {object} geo buildGeometry() 的输出
   * @param {object} mech applyMechanics() 的机制旗标
   * @param {(e:object)=>void} onEvent 事件回调（音效 / 粒子 / 计分由游戏层处理）
   */
  constructor(geo, mech, onEvent) {
    this.geo = geo;
    this.mech = mech || {};
    this.onEvent = onEvent || (() => {});
    this.blocks = geo.blocks.map((b) => ({ ...b, supports: [], hitFlash: 0 }));
    this.enemies = geo.enemies.map((e) => ({ ...e }));
    this.projectiles = [];
    this.debris = [];
    this.waterY = geo.waterY;
    this.baseWaterY = geo.waterY;
    this.time = 0;
    this.settledTimer = 0;
    this.chainBonus = 0;
    this._supportsDirty = false;
    this._buildSupports();
    // 锚固判定：原数据 grounded 是 C3 的 solid 标志（95% 砖块都是 1），不能当地基用。
    // 真正的地基 = 脚下没有任何承重块的贴地块。这样打掉承重柱/承重板后，
    // 上方所有失去支撑路径的砖块都会进入 recomputeStability 的垮塌集合。
    for (const b of this.blocks) b.anchored = b.alive && b.supports.length === 0;
  }

  emit(type, data = {}) { this.onEvent({ type, ...data }); }

  // ---------------------------------------------------------------- 支撑图
  _buildSupports() {
    const list = this.blocks.filter((b) => b.alive);
    for (const b of list) {
      b.supports = [];
      const bottom = b.y + b.h / 2;
      for (const o of list) {
        if (o === b) continue;
        const top = o.y - o.h / 2;
        const gap = top - bottom;
        const xOverlap = (b.w + o.w) / 2 - Math.abs(b.x - o.x);
        if (gap > -10 && gap < 14 && xOverlap > Math.min(b.w, o.w) * 0.28) {
          b.supports.push(o.id);
        }
      }
    }
  }

  /** 单块砖的正下方承重列表（与 _buildSupports 同一判定，落定时局部刷新用） */
  _supportsUnder(b) {
    const out = [];
    const bottom = b.y + b.h / 2;
    for (const o of this.blocks) {
      if (o === b || !o.alive || o.dynamic) continue;
      const gap = (o.y - o.h / 2) - bottom;
      const xOverlap = (b.w + o.w) / 2 - Math.abs(b.x - o.x);
      if (gap > -10 && gap < 14 && xOverlap > Math.min(b.w, o.w) * 0.28) out.push(o.id);
    }
    return out;
  }

  /** BFS：从锚固砖块向上扩散，任何失去连通路径的静态砖块立即转为动态（连锁垮塌） */
  recomputeStability() {
    const byId = new Map(this.blocks.map((b) => [b.id, b]));
    const stable = new Set();
    const queue = [];
    for (const b of this.blocks) {
      if (b.alive && !b.dynamic && b.anchored) { stable.add(b.id); queue.push(b); }
    }
    let guard = 0;
    while (queue.length && guard++ < 4000) {
      const cur = queue.shift();
      for (const b of this.blocks) {
        if (!b.alive || b.dynamic || stable.has(b.id)) continue;
        if (b.supports.some((id) => stable.has(id))) { stable.add(b.id); queue.push(b); }
      }
    }
    let collapsed = 0;
    for (const b of this.blocks) {
      if (!b.alive || b.dynamic || stable.has(b.id)) continue;
      b.dynamic = true;
      b.vy = 12 + Math.random() * 40;
      b.vx = (Math.random() - 0.5) * 55;
      b.vr = (Math.random() - 0.5) * 2.4;
      collapsed += 1;
    }
    if (collapsed > 0) {
      this.chainBonus += collapsed;
      this.emit("collapse", { count: collapsed });
    }
    void byId;
  }

  get aliveBlocks() { return this.blocks.filter((b) => b.alive); }
  get enemiesLeft() { return this.enemies.filter((e) => e.alive).length; }
  get totalEnemies() { return this.enemies.length; }
  get settled() {
    if (this.projectiles.length) return false;
    for (const b of this.blocks) {
      if (b.alive && b.dynamic && (Math.abs(b.vy) > 26 || Math.abs(b.vx) > 26)) return false;
    }
    for (const e of this.enemies) if (e.alive && e.falling) return false;
    return true;
  }

  // ---------------------------------------------------------------- 爆炸
  /**
   * 冲击波：内圈碎砖、外圈推开砖块与敌人；销毁后重算支撑图。
   * @returns {{broken:number, pushed:number}}
   */
  detonate(x, y, opts = {}) {
    const radius = opts.radius || P.blastRadius;
    const impulse = opts.impulse || P.blastImpulse;
    const damage = opts.damage || 1;
    let broken = 0, pushed = 0;

    for (const b of this.blocks) {
      if (!b.alive) continue;
      const d = rectDist(x, y, b);
      if (d > radius) continue;
      const fall = 1 - d / radius;
      if (d < radius * 0.45) {
        b.hp -= damage * (1.6 + fall * 1.4);
        if (b.hp <= 0) {
          b.alive = false;
          broken += 1;
          this._debris(b, x, y, impulse * fall * 0.4);
          continue;
        }
      } else {
        b.hp -= damage * fall * 0.55;
        if (b.hp <= 0) { b.alive = false; broken += 1; this._debris(b, x, y, impulse * fall * 0.3); continue; }
      }
      b.hitFlash = 0.22;
      const dx = b.x - x, dy = b.y - y;
      const len = Math.max(24, Math.hypot(dx, dy));
      const mag = impulse * fall * (this.mech.braced && b.mat === 2 ? 1.35 : 1) / (1 + b.w / 180);
      if (!b.anchored) {
        b.dynamic = true;
        b.vx += (dx / len) * mag;
        b.vy += (dy / len) * mag - 60 * fall;
        b.vr += (Math.random() - 0.5) * 4 * fall;
        pushed += 1;
      }
    }

    // 敌人被直接命中或脚下砖块消失 → 立刻脱离支撑
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (Math.hypot(e.x - x, e.y - y) < radius * 0.9) {
        const dx = e.x - x, dy = e.y - y;
        const len = Math.max(20, Math.hypot(dx, dy));
        e.falling = true;
        e.support = -1;
        e.vx += (dx / len) * impulse * 0.42;
        e.vy += (dy / len) * impulse * 0.30 - 110;
      }
    }

    if (this.mech.magnetPull && opts.magnet) {
      // 磁铁：把附近砖块再向爆心拉一瞬，形成「吸过来再散开」的独特手感
      for (const b of this.blocks) {
        if (!b.alive || b.anchored) continue;
        const d = rectDist(x, y, b);
        if (d < radius * 1.5) {
          b.dynamic = true;
          b.vx -= (b.x - x) * 1.4;
          b.vy -= (b.y - y) * 0.7;
        }
      }
    }

    if (this.mech.selfDamage && x < 330) {
      for (const b of this.blocks) {
        if (b.alive && b.x < 380 && b.y > 480) { b.hp -= 0.4; if (b.hp <= 0) b.alive = false; }
      }
    }

    this.emit("explode", { x, y, radius, broken });
    if (broken) this.emit("break", { x, y, count: broken });
    this._buildSupports();
    this.recomputeStability();
    return { broken, pushed };
  }

  /** 激光/锯片：沿一条线切掉砖块（cut=true 时的精确解法） */
  cutLine(x, y, dirX, dirY, length = 320) {
    let broken = 0;
    for (const b of this.blocks) {
      if (!b.alive) continue;
      const rx = b.x - x, ry = b.y - y;
      const along = rx * dirX + ry * dirY;
      const across = Math.abs(rx * -dirY + ry * dirX);
      if (along > -12 && along < length && across < Math.max(b.w, b.h) / 2 + 18) {
        b.alive = false;
        this._debris(b, x, y, 120);
        broken += 1;
      }
    }
    this.emit("cut", { x, y, count: broken });
    this._buildSupports();
    this.recomputeStability();
    return broken;
  }

  _debris(b, x, y, force) {
    const n = Math.min(4, 2 + Math.floor(b.w / 40));
    for (let i = 0; i < n; i += 1) {
      this.debris.push({
        x: b.x + (Math.random() - 0.5) * b.w,
        y: b.y + (Math.random() - 0.5) * b.h,
        vx: (Math.random() - 0.5) * force + (b.x - x) * 0.6,
        vy: -Math.random() * force * 0.7 - 40,
        life: 0.5 + Math.random() * 0.5,
        size: 3 + Math.random() * 5,
        color: MATERIALS[b.mat].fill
      });
    }
    if (this.debris.length > 220) this.debris.splice(0, this.debris.length - 220);
  }

  addProjectile(p) { this.projectiles.push(p); }

  // ---------------------------------------------------------------- 主步进
  /**
   * @param {number} dt 秒
   * @param {(p:object, hit:object)=>void} onImpact 弹体命中回调（由游戏层决定武器行为）
   */
  step(dt, onImpact) {
    this.time += dt;
    if (this.mech.flood) {
      this.waterY = Math.max(this.baseWaterY - 46, this.waterY - 5.5 * dt);
    }
    this._stepProjectiles(dt, onImpact);
    this._stepBlocks(dt);
    this._stepEnemies(dt);
    for (let i = this.debris.length - 1; i >= 0; i -= 1) {
      const d = this.debris[i];
      d.vy += P.gravity * dt;
      d.x += d.vx * dt; d.y += d.vy * dt;
      d.life -= dt;
      if (d.life <= 0 || d.y > this.waterY + 20) this.debris.splice(i, 1);
    }
    for (const b of this.blocks) if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt);
    if (this.settled) this.settledTimer += dt; else this.settledTimer = 0;
    // 垮塌落定后整体重建支撑图：瓦砾堆进入支撑体系，贴地瓦砾成为新地基，
    // 保证「塌完再打」时稳定性判定反映的是当前场面而不是打塌前的旧结构
    if (this._supportsDirty && this.settled) {
      this._supportsDirty = false;
      this._buildSupports();
      for (const b of this.blocks) {
        if (b.alive && !b.dynamic && b.supports.length === 0) b.anchored = true;
      }
    }
  }

  _stepProjectiles(dt, onImpact) {
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      const p = this.projectiles[i];
      p.life += dt;
      if (p.fuse != null) {
        p.fuse -= dt;
        if (p.fuse <= 0) { this.projectiles.splice(i, 1); onImpact(p, { kind: "fuse" }); continue; }
      }
      // 磁铁：飞行中被最近的敌人横向吸偏
      if (this.mech.magnetPull || p.weapon === 1) {
        let best = null, bd = Infinity;
        for (const e of this.enemies) {
          if (!e.alive) continue;
          const d = Math.hypot(e.x - p.x, e.y - p.y);
          if (d < bd) { bd = d; best = e; }
        }
        if (best && bd < 420) {
          p.vx += (best.x - p.x) * 0.55 * dt;
          p.vy += (best.y - p.y) * 0.22 * dt;
        }
      }
      // 子步积分：高速弹体一次移动可能跨过一整块砖
      const steps = 3;
      let hit = null;
      for (let k = 0; k < steps && !hit; k += 1) {
        const h = dt / steps;
        p.vy += P.gravity * h;
        p.x += p.vx * h;
        p.y += p.vy * h;
        for (const b of this.blocks) {
          if (b.alive && Math.abs(p.x - b.x) < b.w / 2 + p.r &&
              Math.abs(p.y - b.y) < b.h / 2 + p.r) { hit = { kind: "block", block: b }; break; }
        }
        // 弹体×敌人直接碰撞：碰到即引爆，不再让炮弹从敌人身上无害地划过
        if (!hit) {
          for (const e of this.enemies) {
            if (!e.alive) continue;
            // 敌人身体近似 22px 半径的方盒（绘制中心 ≈ e.y）
            if (Math.abs(p.x - e.x) < 22 + p.r && Math.abs(p.y - e.y) < 24 + p.r) {
              hit = { kind: "enemy", enemy: e }; break;
            }
          }
        }
        if (!hit && p.y + p.r >= this.waterY) hit = { kind: "water" };
        if (!hit && (p.x > 1340 || p.x < -60 || p.y > 780 || p.life > 9)) hit = { kind: "out" };
      }
      p.spin = (p.spin || 0) + dt * 9;
      if (p.apexDone === false && p.vy >= 0) {
        p.apexDone = true;
        hit = { kind: "apex" };
      }
      if (hit) {
        // apex 是「途中事件」，默认不消耗弹体；武器层要分裂/传送时置 p.dead 主动回收
        if (hit.kind !== "apex" || p.dead) this.projectiles.splice(i, 1);
        onImpact(p, hit);
      }
    }
  }

  _stepBlocks(dt) {
    for (const b of this.blocks) {
      if (!b.alive || !b.dynamic) continue;
      b.vy += P.gravity * dt;
      b.vx *= 1 - 0.7 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.vr * dt;
      b.vr *= 1 - 0.9 * dt;

      // 与静态砖块的轴分离落地：只解竖直方向，够用且不会互相弹飞
      if (b.vy > 0) {
        for (const o of this.blocks) {
          if (o === b || !o.alive || o.dynamic) continue;
          if (!overlap(b, o, 2)) continue;
          const top = o.y - o.h / 2;
          if (b.y + b.h / 2 > top && b.y < o.y) {
            b.y = top - b.h / 2;
            b.vy *= -0.16;
            b.vx *= 0.72;
            if (Math.abs(b.vy) < 26) {
              b.vy = 0; b.dynamic = false; b.anchored = false;
              // 落定砖按当前位置重建承重列表：下一发炸弹的稳定性判定
              // 不能再用打塌前的旧支撑关系，否则落定的瓦砾会无故二次弹跳
              b.supports = this._supportsUnder(b);
              this._supportsDirty = true;
            }
          }
        }
      }
      if (b.y - b.h / 2 > this.waterY) {
        b.alive = false;
        this.emit("splash", { x: b.x, y: this.waterY, small: true });
      } else if (b.x < -120 || b.x > 1400 || b.y > 900) {
        b.alive = false;
      }
    }
  }

  _stepEnemies(dt) {
    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.blink += dt;
      if (!e.falling) {
        if (e.support >= 0) {
          // 支撑失效 → 开始下坠
          const s = this.blocks[e.support];
          if (!s || !s.alive || s.dynamic) {
            e.falling = true;
            e.support = -1;
            e.vy = 20;
            if (this.mech.followFall) {
              // bait2：一只掉下去，最近的另一只跟着踩空
              for (const o of this.enemies) {
                if (o !== e && o.alive && !o.falling && Math.abs(o.x - e.x) < 190) {
                  o.falling = true; o.support = -1; o.vy = 30;
                }
              }
            }
          } else {
            e.x = s.x;
            e.y = s.y - s.h / 2 - 19 + Math.sin(e.blink * 2.2) * 1.5;
          }
        } else {
          // 没有任何支撑块（几何空缺 / 吸附失败）：直接坠落，保证关卡永远可解
          e.falling = true;
          e.vy = 20;
        }
      }
      if (e.falling) {
        e.vy += P.gravity * dt;
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        e.angle += dt * 3.2;
        if (e.y + 18 >= this.waterY) {
          e.alive = false;
          this.emit("kill", { x: e.x, y: this.waterY, id: e.id });
          this.emit("splash", { x: e.x, y: this.waterY });
        }
      }
      e.x = clamp(e.x, 30, 1250);
    }
  }
}
