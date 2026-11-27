// src/game/main.js — Blumgi Castle 玩法主体：蓄力抛物线投弹 → 爆炸拆砖 → 城堡垮塌 → 小怪落水
//
// 保留的骨架职责：
//   1) startRun / startLevel / pause / resume / gameOver / revive / levelClear 生命周期
//   2) MECHANIC_HOOKS —— config/levels.js 里 18 个 newMechanic 全部有真实实现入口
//   3) 广告节点：newRun / revive / doubleCoins / assist / levelCleared / gameOver + 插屏
//   4) 引导推进：瞄准 → 蓄力 → 投弹，玩家照做后自动进入下一步，走完即退出
import { GAME } from "config/game.config.js";
import { t } from "core/i18n.js";
import { Sprite } from "core/animator.js";
import { Assist } from "core/assist.js";
import { RUNTIME_LEVELS, MATERIALS, modeRange } from "game/levels.js";
import { SiegeWorld } from "game/physics.js";

const W = GAME.design.width;
const H = GAME.design.height;
const SAVE_KEY = `pipy:${GAME.slug}:v1`;
const BEST_KEY = "pipy:best";
const MAX_LIVES = 3;
const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);

// ---------------------------------------------------------------- 机制注册表
// 关卡表的 newMechanic / reuse 必须在这里有实现，否则静态检查判「换皮关卡」。
// 每个 hook 只打开一个真实行为旗标；具体强度读关卡数值字段。
const MECHANIC_HOOKS = {
  throw(g) { g.mech.canCharge = true; g.mech.tutorialAssist = !!g.level.failSafe; },
  topple(g) { g.mech.supportCollapse = true; g.mech.chainRadius = 0; },
  chain(g) { g.mech.chainRadius = Math.max(g.mech.chainRadius || 0, 26); },
  magnetize(g) { g.mech.magnetPull = true; },
  cut(g) { g.mech.cut = true; g.mech.pierce = 1; },
  saw(g) { g.mech.spinBounce = true; g.mech.pierce = 1; },
  detonate(g) { g.mech.timedFuse = true; },
  split(g) { g.mech.splitOnApex = true; },
  teleport(g) { g.mech.portalOnApex = true; },
  bait(g) { g.mech.bait = true; g.mech.followFall = false; },
  sacrifice(g) { g.mech.selfDamage = true; },
  brace(g) { g.mech.braced = true; },
  ricochet(g) { g.mech.waterBounce = true; },
  flood(g) { g.mech.flood = true; },
  commit(g) { g.mech.commitBonus = true; },
  bait2(g) { g.mech.followFall = true; },
  chain2(g) { g.mech.chainRadius = Math.max(g.mech.chainRadius || 0, 52); },
  topple2(g) { g.mech.twinTowers = true; g.mech.chainRadius = Math.max(g.mech.chainRadius || 0, 34); }
};

// 关卡表里的数值旋钮，带进 mech 供物理与计分使用
const LEVEL_TUNING = ["difficulty", "ammo", "obstacles", "spawnMs", "fallSpeed", "par", "moveLimit"];

export function applyMechanics(game, level) {
  game.level = level;
  game.mech = {
    canCharge: false, supportCollapse: false, chainRadius: 0, magnetPull: false,
    cut: false, pierce: 0, spinBounce: false, timedFuse: false,
    splitOnApex: false, portalOnApex: false, bait: false, followFall: false,
    selfDamage: false, braced: false, waterBounce: false, flood: false,
    commitBonus: false, twinTowers: false, tutorialAssist: false
  };
  for (const k of LEVEL_TUNING) if (typeof level[k] === "number") game.mech[k] = level[k];
  const list = [...(level.reuse || []), level.newMechanic].filter(Boolean);
  for (const name of list) {
    const hook = MECHANIC_HOOKS[name];
    if (hook) hook(game, level);
  }
  // 武器本身也会打开对应机制（原作 startWeapon / activateWeap 决定当关能用啥）
  const w = clamp(level.geo?.startWeapon ?? level.startWeapon ?? 0, 0, GAME.weapons.length - 1);
  if (w === 1) game.mech.magnetPull = true;
  if (w === 2) game.mech.cut = true;
  if (w === 3) game.mech.spinBounce = true;
  if (w === 4) game.mech.timedFuse = true;
  if (w === 5) game.mech.splitOnApex = true;
  if (w === 6) game.mech.portalOnApex = true;
  return game.mech;
}

export class Game {
  constructor({ canvas, ui, audio, ads, animator, input, isTouch = false, viewport = null }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.ui = ui;
    this.audio = audio;
    this.ads = ads;
    this.animator = animator;
    this.input = input;
    this.viewport = viewport;
    this.isTouch = !!isTouch;
    this.reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.state = "menu";              // menu | play | pause | reload | over | clear
    this.mode = "campaign";
    this.levelIndex = 0;
    this.level = RUNTIME_LEVELS[0];
    this.mech = {};
    this.world = null;
    this.score = 0;
    this.caught = 0;
    this.goal = 1;
    this.coins = 0;
    this.best = 0;
    this.lives = GAME.play.startingLives;
    this.ammo = 7;
    this.maxAmmo = 7;
    this.weapon = 0;
    this.weaponList = [0];
    this.stars = 0;
    this.revived = false;
    this.time = 0;
    this.shake = 0;
    this.shotCooldown = 0;
    this.endTimer = 0;
    this.clearTimer = 0;
    this.reloadCount = 0;
    this.rivalTimer = 0;
    this.ammoRefills = 0;             // 本局已用掉的「看广告补弹」次数（跨关保留，startRun 回满）
    this.aim = 45;
    this.power = GAME.play.basePower;
    this.charging = false;
    this._chargeWasHeld = false;
    this.particles = [];
    this.fx = [];
    this.guide = { stage: 0, aimSeen: false, chargeSeen: false, fired: false };
    this.saved = this.loadSave();
    this.best = this.saved.best;
    this.coins = this.saved.coins;
    this.skinOwned = !!this.saved.skin;
    this.assist = new Assist(GAME.ads.assists);

    this.hero = this._sprite("hero", "idle", 0.225);
    this.enemyIdle = this._sprite("enemy", "idle", 0.105);
    this.enemyFall = this._sprite("enemy", "fall", 0.105);
    this.bombSprite = this._sprite("bomb", "spin", 0.075);
    this.fxFrames = { explosion: "explosion", splash: "splash", confetti: "confetti" };
    this.bgImages = (GAME.images.backgrounds || []).map((n) => {
      const img = animator?.images?.get(`${GAME.images.dir}${n}`);
      return img || null;
    }).filter(Boolean);

    this.resize();
    if (!this.viewport) window.addEventListener("resize", () => this.resize());
  }

  _sprite(name, action, scale) {
    if (!this.animator || !this.animator.has(name, action)) return null;
    return new Sprite(this.animator, name, action, { scale });
  }

  // ---------------------------------------------------------------- 存档
  loadSave() {
    const out = { best: 0, level: 0, coins: 0, skin: 0 };
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const v = JSON.parse(raw);
        out.best = Number(v.best) || 0;
        out.level = Math.max(0, Number(v.level) || 0);
        out.coins = Math.max(0, Number(v.coins) || 0);
        out.skin = Number(v.skin) || 0;
      } else {
        out.best = Number(localStorage.getItem(BEST_KEY) || 0);
      }
    } catch (_) { /* 隐私模式 / 坏档：按新档处理，不卡开屏 */ }
    return out;
  }

  save() {
    this.saved = { best: this.best, level: this.levelIndex, coins: this.coins, skin: this.skinOwned ? 1 : 0 };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.saved)); } catch (_) { /* 配额满静默降级 */ }
  }

  /** 调试与冒烟契约（tools/smoke.cjs 只认这一份，不许测试去翻内部字段） */
  snapshot() {
    const shots = this.world ? this.world.projectiles : [];
    const enemies = this.world ? this.world.enemies.filter((e) => e.alive) : [];
    const reticle = this._reticle();
    return {
      state: this.state,
      level: this.level?.id ?? 1,
      levelIndex: this.levelIndex,
      mode: this.mode,
      score: this.score,
      best: this.best,
      coins: this.coins,
      caught: this.caught,
      goal: this.goal,
      progress: this.goal ? Math.min(1, this.caught / this.goal) : 0,
      lives: this.lives,
      ammo: this.ammo,
      maxAmmo: this.maxAmmo,
      ammoRefills: this.ammoRefills,
      enemiesLeft: enemies.length,
      aim: Math.round(this.aim),
      power: Math.round(this.power * 100) / 100,
      charging: this.charging,
      weapon: this.weapon,
      stars: this.stars,
      player: { x: Math.round(reticle.x), y: Math.round(reticle.y) },
      items: [
        ...shots.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), kind: "bomb" })),
        ...enemies.map((e) => ({ x: Math.round(e.x), y: Math.round(e.y), kind: "enemy" }))
      ]
    };
  }

  resize() {
    const vp = this.viewport;
    const px = vp ? vp.pixelRatio : (window.devicePixelRatio || 1);
    const vw = vp ? vp.state.vw : W;
    const vh = vp ? vp.state.vh : H;
    const bw = Math.round(vw * px), bh = Math.round(vh * px);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw; this.canvas.height = bh;
    }
    this.px = px; this.vw = vw; this.vh = vh;
  }

  // ---------------------------------------------------------------- 生命周期
  startRun(mode = "campaign") {
    this.mode = mode;
    const range = modeRange(mode);
    this.score = 0;
    this.lives = GAME.play.startingLives;
    this.revived = false;
    this.reloadCount = 0;
    this.ammoRefills = 0;
    const saved = clamp(this.saved.level || 0, range.first, range.last);
    this.levelIndex = mode === "campaign" ? saved : range.first;
    this.guide = { stage: 0, aimSeen: false, chargeSeen: false, fired: false };
    this.assist.reset();
    this.ui.setAssist(this.assist.snapshot());
    this.ads.newRun();
    this.ui.hideAll();
    this.startLevel(this.levelIndex);
  }

  startLevel(index) {
    this.levelIndex = clamp(index, 0, RUNTIME_LEVELS.length - 1);
    this.level = RUNTIME_LEVELS[this.levelIndex];
    const lv = this.level;
    applyMechanics(this, lv);
    this.world = new SiegeWorld(lv.geo, this.mech, (e) => this._worldEvent(e));
    this.levelStartAt = performance.now();
    this.caught = 0;
    this.goal = this.world.totalEnemies;
    this.ammo = clamp(lv.geo.ammo || lv.ammo || 7, 3, 12);
    this.maxAmmo = this.ammo;
    this.weaponList = lv.geo.weapons.length ? lv.geo.weapons : [0];
    this.weapon = this.weaponList.includes(lv.geo.startWeapon) ? lv.geo.startWeapon : this.weaponList[0];
    this.aim = 45;
    this.power = GAME.play.basePower;
    this.charging = false;
    this.shotCooldown = 0;
    this.endTimer = 0;
    this.clearTimer = 0;
    this.reloadCount = 0;
    this.rivalTimer = 3.2;
    this.stars = 0;
    this.particles = [];
    this.fx = [];
    this.state = "play";
    this.ui.hideAll();
    this.ui.showHud(true);
    this._syncHud();
    this.ui.banner(`${t("banner.level", { n: lv.id })} · ${t(lv.hintKey)}`, 2400);

    if (lv.tutorial) {
      this.guide.stage = 1;
      this.guide.aimSeen = false; this.guide.chargeSeen = false; this.guide.fired = false;
      if (this.isTouch) { this.ui.keybar(false); this.ui.hint(true, t("guide.drag"), { x: 470, y: 430 }); }
      else { this.ui.hint(false); this.ui.keybar(true); this.ui.hint(true, t("guide.aim"), { x: 470, y: 400 }); }
    } else {
      this.guide.stage = 0;
      this.ui.keybar(false);
      this.ui.hint(false);
    }
    this.hero?.set("idle", { force: true });
  }

  pause() {
    if (this.state !== "play") return;
    this.state = "pause";
    this.charging = false;
    this.ui.showPause(true);
  }

  resume() {
    if (this.state !== "pause") return;
    this.state = "play";
    this.ui.showPause(false);
  }

  togglePause() {
    if (this.state === "play") this.pause();
    else if (this.state === "pause") this.resume();
  }

  /** 运营漏斗 payload：时长 / 进度 / 复活标记缺一不可 */
  _funnelPayload() {
    return {
      level: this.level.id,
      score: this.score,
      coins: this.coins,
      mode: this.mode,
      durationMs: Math.round(performance.now() - (this.levelStartAt || performance.now())),
      progress: this.goal ? Math.round((this.caught / this.goal) * 100) / 100 : 0,
      revived: !!this.revived
    };
  }

  gameOver() {
    if (this.state === "over") return;
    this.state = "over";
    this.best = Math.max(this.best, this.score);
    this.save();
    this.audio.play("lose");
    this.ads.gameOver(this._funnelPayload());
    this.ui.keybar(false);
    this.ui.hint(false);
    const refresh = () => {
      const canRevive = this.ads.canShow(GAME.ads.revive);
      const canDouble = !canRevive && this.ads.canShow(GAME.ads.doubleCoins);
      this.ui.showOver({ score: this.score, best: this.best, coins: this.coins, canRevive, canDouble });
      return canRevive || canDouble;
    };
    refresh();
    let polls = 0;
    this._pollOver = setInterval(() => {
      polls += 1;
      if (this.state !== "over" || polls > 5 || refresh()) clearInterval(this._pollOver);
    }, 900);
  }

  /** 复活（激励视频）：只有 true 才恢复，绝不白送 */
  async revive() {
    const ok = await this.ads.rewarded(GAME.ads.revive);
    if (!ok) { this.ui.toast(t("toast.adFail")); return; }
    this.revived = true;
    this.ads.track("revive_used", this._funnelPayload());
    this.ammo = Math.max(4, Math.round(this.maxAmmo * 0.7));
    this.lives = GAME.play.startingLives;
    this.state = "play";
    this.reloadCount = 0;
    this.ui.hideOver();
    this._syncHud();
    this.ui.banner(t("ad.revive.title"), 1100);
  }

  /** 弹药告急面板：看广告立即补弹（每局封顶 ads.ammo.perRun）；
   *  只有 rewarded 返回 true 才装填，绝不白送；没填充保持面板并提示。 */
  async reloadAmmo() {
    if (this.state !== "reload") return;
    const ok = await this.ads.rewarded(GAME.ads.assist);
    if (!ok) { this.ui.toast(t("toast.adFail")); return; }
    this.ammoRefills += 1;
    this._refillAmmo(GAME.ads.ammo.refillRatio);
    this.ads.track("ammo_refill", { level: this.level.id, refills: this.ammoRefills });
    this.ui.banner(t("banner.reload", { n: this.ammo }), 1200);
  }

  /** 放弃补弹：掉一命换少量弹药（比广告补弹少）；没命了直接结算 */
  declineReload() {
    if (this.state !== "reload") return;
    this.lives -= 1;
    if (this.lives > 0) {
      this._refillAmmo(GAME.ads.ammo.skipRatio);
      this.ui.banner(t("toast.noAmmo"), 900);
      this._syncHud();
    } else {
      this.state = "play";
      this.ui.hideReload();
      this.gameOver();
    }
  }

  _refillAmmo(ratio) {
    this.ammo = Math.max(3, Math.round(this.maxAmmo * ratio));
    this.endTimer = 0;
    this.state = "play";
    this.ui.hideReload();
    this._syncHud();
  }

  /** 结算金币翻倍：翻倍的是可消费货币（解锁皮肤），不是死分数 */
  async doubleCoins() {
    const ok = await this.ads.rewarded(GAME.ads.doubleCoins);
    if (!ok) { this.ui.toast(t("toast.adFail")); return; }
    this.coins *= 2;
    this.save();
    this.ads.track("coins_doubled", { coins: this.coins, level: this.level.id });
    this.ui.showOver({ score: this.score, best: this.best, coins: this.coins, canRevive: false, canDouble: false });
  }

  /** 助攻：先花次数，用光才走激励视频补充；顺序反了等于逼有次数的玩家先看广告 */
  async assistAction() {
    if (this.state !== "play") return;
    if (this.assist.canUse) { this.useAssist(); return; }
    if (!this.assist.canRefill) { this.ui.toast(t("assist.empty")); return; }
    const ok = await this.ads.rewarded(GAME.ads.assist);
    if (!ok) { this.ui.toast(t("toast.adFail")); return; }
    this.assist.refill();
    const snap = this.assist.snapshot();
    this.ui.setAssist(snap);
    this.ads.track("assist_refill", { level: this.level.id, refills: snap.refills });
    this.ui.banner(t("assist.refill", { n: snap.refillSize }), 1200);
    this.audio.play("win");
  }

  /** 消耗 1 次助攻：在最近的敌人脚下炸开一个「解围」冲击波 + 补 1 发弹药 */
  useAssist() {
    if (!this.assist.use()) return false;
    const e = this.world.enemies.find((x) => x.alive);
    const x = e ? e.x : 800, y = e ? e.y + 26 : 380;
    this.world.detonate(x, y, { radius: 132, impulse: 520, damage: 1.6 });
    this.ammo = Math.min(12, this.ammo + 1);
    this.maxAmmo = Math.max(this.maxAmmo, this.ammo);
    this.audio.play("boom");
    this._addFx("explosion", x, y, 0.52);
    this.ui.setAssist(this.assist.snapshot());
    this._syncHud();
    return true;
  }

  /** 皮肤：金币可消费出口，让 doubleCoins 不是死位 */
  buySkin() {
    if (this.skinOwned) return false;
    if (this.coins < GAME.play.skinCost) { this.ui.toast(t("toast.skinNo")); return false; }
    this.coins -= GAME.play.skinCost;
    this.skinOwned = true;
    this.save();
    this.ui.toast(t("toast.skinOk"));
    this.ui.setSkinState({ owned: true, cost: GAME.play.skinCost, coins: this.coins });
    return true;
  }

  setMode(mode) { this.mode = modeRange(mode) ? mode : "campaign"; }

  // ---------------------------------------------------------------- 输入 / 投弹
  _reticle() {
    const p = GAME.play;
    const v = p.powerMin + this.power * (p.powerMax - p.powerMin);
    const a = this.aim * DEG;
    return { x: p.launcherX + Math.cos(a) * v * 0.62, y: p.launcherY - Math.sin(a) * v * 0.48 };
  }

  _fire() {
    if (this.state !== "play" || this.ammo <= 0 || this.shotCooldown > 0) return;
    const p = GAME.play;
    const v = p.powerMin + this.power * (p.powerMax - p.powerMin);
    const a = this.aim * DEG;
    const w = clamp(this.weapon, 0, GAME.weapons.length - 1);
    this.world.addProjectile({
      x: p.launcherX + 30, y: p.launcherY - 46,
      vx: Math.cos(a) * v, vy: -Math.sin(a) * v,
      r: p.projectileR, weapon: w, life: 0, spin: 0,
      apexDone: false, bounces: 0, fuse: w === 4 ? 1.1 : null,
      dead: false
    });
    this.ammo -= 1;
    this.shotCooldown = p.shotCooldown;
    this.audio.play("throw");
    this.hero?.set("throw", { force: true });
    this.shake = this.reduced ? 0 : 0.35;
    if (this.guide.stage === 3) {
      this.guide.fired = true;
      this.guide.stage = 4;
      this.ui.keybar(false);
      this.ui.hint(false);
    }
    this._syncHud();
  }

  _selectWeapon(index) {
    if (!this.weaponList.includes(index)) return;
    this.weapon = index;
    this.audio.play("click");
    this.ui.banner(t("banner.weapon", { n: t(GAME.weapons[index].key) }), 900);
    this._syncHud();
  }

  // ---------------------------------------------------------------- 武器行为
  _onImpact(p, hit) {
    const wdef = GAME.weapons[p.weapon] || GAME.weapons[0];
    const mech = this.mech;

    if (hit.kind === "apex") {
      if (mech.splitOnApex || p.weapon === 5) {
        p.dead = true;
        for (let i = -1; i <= 1; i += 1) {
          this.world.addProjectile({
            x: p.x + i * 12, y: p.y, vx: p.vx * 0.72 + i * 155, vy: p.vy * 0.35 - 90,
            r: 11, weapon: 0, life: 0, spin: 0, apexDone: true, bounces: 0, fuse: null, dead: false
          });
        }
        this._addFx("explosion", p.x, p.y, 0.22);
      }
      if (mech.portalOnApex || p.weapon === 6) {
        p.dead = true;
        const e = this.world.enemies.find((x) => x.alive);
        const tx = e ? e.x : 850, ty = e ? e.y - 150 : 240;
        this._addFx("splash", p.x, p.y, 0.3);
        this.world.addProjectile({
          x: tx, y: ty, vx: 0, vy: 420, r: 14, weapon: 0, life: 0, spin: 0,
          apexDone: true, bounces: 0, fuse: null, dead: false
        });
        this._addFx("splash", tx, ty, 0.3);
      }
      return;
    }

    if (hit.kind === "water" && (mech.waterBounce || p.weapon === 3) && p.bounces < 1) {
      p.bounces += 1;
      p.y = this.world.waterY - p.r - 2;
      p.vy = -Math.abs(p.vy) * 0.62;
      p.vx *= 0.86;
      p.life = 0;
      p.apexDone = true;
      this.world.addProjectile(p);
      this.audio.play("land");
      return;
    }
    if (hit.kind === "out") { this.audio.play("land"); return; }

    const x = p.x, y = Math.min(p.y, this.world.waterY - 4);
    if (mech.cut || p.weapon === 2) {
      const len = Math.hypot(p.vx, p.vy) || 1;
      this.world.cutLine(x, y, p.vx / len, p.vy / len, 340);
    }
    if (mech.spinBounce || p.weapon === 3) {
      this.world.cutLine(x, y, 0, -1, 90);
    }
    const bonus = mech.tutorialAssist ? GAME.play.tutorialBlastBonus : 1;
    const radius = (wdef.radius + (mech.chainRadius || 0) * 0.35) * bonus;
    const impulse = wdef.impulse * bonus;
    this.world.detonate(x, y, {
      radius, impulse, damage: wdef.damage * bonus, magnet: p.weapon === 1
    });
    this._addFx("explosion", x, y, radius / 190);
    this.audio.play("boom");
    this.shake = this.reduced ? 0 : Math.min(1, 0.45 + radius / 260);

    // 教学关 failSafe：真实命中之后，让剩余小怪脚下的承重块一起松脱。
    // 这是「首关不可能失败」的实现，不是伪造进度——玩家仍须瞄准并投出一发。
    if (mech.tutorialAssist) {
      for (const e of this.world.enemies) {
        if (!e.alive || e.support < 0) continue;
        const b = this.world.blocks[e.support];
        if (b) { b.alive = false; this.world._debris(b, e.x, e.y, 160); }
      }
      this.world._buildSupports();
      this.world.recomputeStability();
    }
  }

  _worldEvent(e) {
    if (e.type === "splash") {
      this._addFx("splash", e.x, e.y, e.small ? 0.20 : 0.42);
      if (!e.small) this.audio.play("splash");
      for (let i = 0; i < (e.small ? 4 : 12); i += 1) {
        this.particles.push({ x: e.x, y: e.y, vx: rand(-130, 130), vy: rand(-260, -60),
          life: rand(0.3, 0.7), r: rand(2, 5), color: "#bfefff" });
      }
    } else if (e.type === "kill") {
      this.caught += 1;
      this.score += 250 + Math.round(80 * (this.ammo / Math.max(1, this.maxAmmo)));
      this.coins += GAME.play.coinsPerEnemy;
      this.audio.play("splash");
      this._syncHud();
    } else if (e.type === "collapse") {
      this.score += Math.min(120, e.count * 8);
      if (e.count >= 3) this.ui.banner(t("banner.combo"), 900);
      this.audio.play("break");
    } else if (e.type === "break") {
      if (e.count > 2) this.audio.play("break");
    } else if (e.type === "explode") {
      for (let i = 0; i < 10; i += 1) {
        const a = rand(0, Math.PI * 2), s = rand(60, 250);
        this.particles.push({ x: e.x, y: e.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 70,
          life: rand(0.25, 0.6), r: rand(2, 6), color: i % 2 ? "#ffd166" : "#ff8a3d" });
      }
    }
  }

  _addFx(name, x, y, scale = 0.5) {
    this.fx.push({ name, x, y, scale: clamp(scale, 0.18, 1.1), age: 0, life: name === "confetti" ? 1.3 : 0.62 });
    if (this.fx.length > 18) this.fx.shift();
  }

  _syncHud() {
    this.ui.setHud({
      level: this.level.id, score: this.score, coins: this.coins,
      ammo: this.ammo, maxAmmo: this.maxAmmo,
      enemies: Math.max(0, this.goal - this.caught), goal: this.goal,
      lives: this.lives, maxLives: MAX_LIVES,
      mode: this.mode, weapon: this.weapon, weaponList: this.weaponList,
      stars: this.stars
    });
  }

  // ---------------------------------------------------------------- 过关 / 失败
  levelClear() {
    if (this.state !== "play") return;
    this.state = "clear";
    const ratio = this.ammo / Math.max(1, this.maxAmmo);
    this.stars = ratio >= GAME.play.star3AmmoRatio ? 3 : ratio >= GAME.play.star2AmmoRatio ? 2 : 1;
    const gain = this.stars * GAME.play.coinsPerStar + (this.mech.commitBonus ? this.ammo * 2 : 0);
    this.coins += gain;
    this.score += this.stars * 120;
    this.best = Math.max(this.best, this.score);
    // 结算面板会停留 2.4s 才自动进下一关；玩家在这期间关页面 / 切后台，
    // 若只靠 _nextLevel() 落盘就会丢掉本关星级、金币和最高分。过关即写盘。
    this.save();
    this.audio.play("win");
    this.ads.levelCleared(this._funnelPayload());
    this._addFx("confetti", W / 2, 250, 1.0);
    this.ui.banner(t("banner.clear"), 1200);
    this.ui.keybar(false);
    this.ui.hint(false);
    const canDouble = this.ads.canShow(GAME.ads.doubleCoins);
    this.ui.showClear({ stars: this.stars, score: this.score, coins: this.coins,
      shots: this.ammo, canDouble });
    this.clearTimer = 0;
    this.hero?.set("cheer", { force: true });
  }

  _nextLevel() {
    if (this.state !== "clear") return;
    const range = modeRange(this.mode);
    let n = this.levelIndex + 1;
    if (n > range.last) n = range.first;
    this.levelIndex = n;
    this.save();
    const skip = GAME.ads.interstitial?.skipFirstLevels ?? 3;
    const go = () => { this.startLevel(n); };
    if (this.level.id <= skip) { go(); return; }
    this.ads.interstitial(GAME.ads.stageClear).then(go);
  }

  /** 弹药耗尽且场面稳定 → 判负；failSafe 首关改为自动装填，绝不失败 */
  _checkEnd(dt) {
    if (this.state !== "play") return;
    if (this.goal > 0 && this.caught >= this.goal) { this.levelClear(); return; }
    if (this.ammo > 0 || this.world.projectiles.length) { this.endTimer = 0; return; }
    if (!this.world.settled) { this.endTimer = 0; return; }
    this.endTimer += dt;
    if (this.endTimer < GAME.play.settleDelay) return;
    this.endTimer = 0;
    if (this.mech.tutorialAssist || this.level.failSafe) {
      this.reloadCount += 1;
      this.ammo = Math.max(3, Math.round(this.maxAmmo * 0.7));
      this.ui.toast(t("toast.reloading"), 1100);
      this._syncHud();
      if (this.reloadCount >= 2) {
        // 二次装填仍没打完：让剩余承重块整体松脱，保证教学关一定能过
        for (const e of this.world.enemies) {
          if (!e.alive || e.support < 0) continue;
          const b = this.world.blocks[e.support];
          if (b) b.alive = false;
        }
        this.world._buildSupports();
        this.world.recomputeStability();
      }
      return;
    }
    // 弹药告急：先给「看广告补弹」机会（每局封顶），玩家放弃才掉命装填。
    // 广告位不可用或次数用尽时不弹面板，直接走掉命路径——绝不卡住玩法。
    const ammoCfg = GAME.ads.ammo;
    if (this.ammoRefills < ammoCfg.perRun && this.ads.canShow(GAME.ads.assist)) {
      this.state = "reload";
      this.ui.showReload({
        adShots: Math.max(3, Math.round(this.maxAmmo * ammoCfg.refillRatio)),
        skipShots: Math.max(3, Math.round(this.maxAmmo * ammoCfg.skipRatio)),
        left: ammoCfg.perRun - this.ammoRefills
      });
      return;
    }
    this.lives -= 1;
    if (this.lives > 0) {
      this.ammo = Math.max(3, Math.round(this.maxAmmo * GAME.play.lifeRefillRatio));
      this.ui.banner(t("toast.noAmmo"), 900);
      this._syncHud();
    } else {
      this.gameOver();
    }
  }

  // ---------------------------------------------------------------- 主循环
  update(dt) {
    if (this.hero) this.hero.update(dt);
    if (this.enemyIdle) this.enemyIdle.update(dt);
    if (this.enemyFall) this.enemyFall.update(dt);
    if (this.bombSprite) this.bombSprite.update(dt);
    this.time += dt;
    for (let i = this.fx.length - 1; i >= 0; i -= 1) {
      this.fx[i].age += dt;
      if (this.fx[i].age >= this.fx[i].life) this.fx.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 620 * dt; p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 2.6);
    if (this.state === "clear") {
      this.clearTimer += dt;
      if (this.clearTimer > 2.4) this._nextLevel();
    }
    if (this.state !== "play" || !this.world) return;
    if (this.shotCooldown > 0) this.shotCooldown = Math.max(0, this.shotCooldown - dt);

    // 瞄准：键盘 / 触屏方向键共用 axis
    const ax = this.input ? this.input.axis : 0;
    if (ax !== 0) {
      this.aim = clamp(this.aim + ax * GAME.play.aimSpeed * dt, GAME.play.aimMin, GAME.play.aimMax);
      if (this.guide.stage === 1 && !this.guide.aimSeen) {
        this.guide.aimSeen = true; this.guide.stage = 2;
        this.ui.keybar(true, { dim: true });
        this.ui.hint(true, this.isTouch ? t("guide.tapFire") : t("guide.charge"), { x: 470, y: 400 });
      }
    }
    // 力度：↑↓ 微调，或按住蓄力自动爬升
    if (this.input) {
      if (this.input.keys.up) this.power = clamp(this.power + dt * 0.7, 0.1, 1);
      if (this.input.keys.down) this.power = clamp(this.power - dt * 0.7, 0.1, 1);
    }
    const held = !!(this.input && this.input.chargeHeld);
    if (held && !this._chargeWasHeld) {
      this.charging = true;
      this.audio.play("charge");
      if (this.guide.stage === 2 && !this.guide.chargeSeen) {
        this.guide.chargeSeen = true; this.guide.stage = 3;
        this.ui.hint(true, this.isTouch ? t("guide.tapFire") : t("guide.fire"), { x: 470, y: 400 });
      }
    }
    if (this.charging) this.power = clamp(this.power + dt / GAME.play.chargeMax, 0.1, 1);
    if (!held && this._chargeWasHeld) {
      this.charging = false;
      this._fire();
    }
    this._chargeWasHeld = held;
    this.ui.setCharge(this.charging, this.power);

    // 竞技场：右侧 AI 对手定时轰一发（原作 2P 的本地对手简化版）
    if (this.mode === "arena") {
      this.rivalTimer -= dt;
      if (this.rivalTimer <= 0) {
        this.rivalTimer = 3.6;
        const e = this.world.enemies.find((x) => x.alive);
        const tx = e ? e.x + rand(-70, 70) : rand(600, 1000);
        this.world.addProjectile({
          x: 1240, y: 180, vx: -rand(250, 380), vy: rand(40, 130),
          r: 13, weapon: 0, life: 0, spin: 0, apexDone: true, bounces: 0, fuse: null, dead: false,
          rival: true
        });
        void tx;
      }
    }

    this.world.step(dt, (p, hit) => this._onImpact(p, hit));
    this._checkEnd(dt);
  }

  // ---------------------------------------------------------------- 渲染
  render() {
    const ctx = this.ctx;
    const px = this.px || 1;
    ctx.setTransform(px, 0, 0, px, 0, 0);
    ctx.clearRect(0, 0, this.vw || W, this.vh || H);
    ctx.save();
    if (this.viewport) ctx.translate(this.viewport.state.ox, this.viewport.state.oy);
    const s = this.viewport ? this.viewport.scale : 1;
    ctx.scale(s, s);

    const v = (this.viewport && this.viewport.vis) || { x0: 0, y0: 0, x1: W, y1: H };
    ctx.save();
    if (this.shake > 0) ctx.translate(rand(-6, 6) * this.shake, rand(-5, 5) * this.shake);
    this._drawBackground(ctx, v);
    ctx.restore();

    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    if (this.shake > 0) ctx.translate(rand(-5, 5) * this.shake, rand(-5, 5) * this.shake);
    if (this.world) {
      this._drawWater(ctx);
      this._drawBlocks(ctx);
      this._drawDebris(ctx);
      this._drawEnemies(ctx);
      this._drawProjectiles(ctx);
      this._drawLauncher(ctx);
      this._drawFx(ctx);
      this._drawParticles(ctx);
      if (this.state === "play" && this.ammo > 0) this._drawAim(ctx);
    }
    ctx.restore();
    ctx.restore();
  }

  _drawBackground(ctx, v) {
    const bw = v.x1 - v.x0, bottom = Math.max(H, v.y1);
    const bg = this.bgImages[this.levelIndex % Math.max(1, this.bgImages.length)];
    if (bg) {
      const ir = bg.naturalWidth / bg.naturalHeight;
      let dw = bw, dh = bw / ir;
      if (dh < bottom - v.y0) { dh = bottom - v.y0; dw = dh * ir; }
      ctx.drawImage(bg, v.x0 + (bw - dw) / 2, v.y0 + (bottom - v.y0 - dh) / 2, dw, dh);
    } else {
      const g = ctx.createLinearGradient(0, v.y0, 0, bottom);
      g.addColorStop(0, "#8ad5f2"); g.addColorStop(0.6, "#cfeeff"); g.addColorStop(1, "#ffe6bd");
      ctx.fillStyle = g; ctx.fillRect(v.x0, v.y0, bw, bottom - v.y0);
    }
    // 活背景：低幅漂移光斑 + 呼吸暖光，纯程序绘制不依赖额外生图
    const t = this.time;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const glow = ctx.createRadialGradient(v.x1 - 220, v.y0 + 130, 20, v.x1 - 220, v.y0 + 130, 320);
    glow.addColorStop(0, `rgba(255,236,170,${0.24 + Math.sin(t * 0.7) * 0.05})`);
    glow.addColorStop(1, "rgba(255,236,170,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(v.x0, v.y0, bw, Math.min(460, bottom - v.y0));
    ctx.restore();
    ctx.fillStyle = "rgba(255,255,255,.24)";
    for (let i = 0; i < 4; i += 1) {
      const x = v.x0 + ((t * 9 + i * 370) % (bw + 420)) - 210;
      const y = v.y0 + 80 + (i % 3) * 62;
      ctx.beginPath(); ctx.ellipse(x, y, 78, 22, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(x + 48, y + 7, 48, 17, 0, 0, Math.PI * 2); ctx.fill();
    }
    // 远景城堡剪影
    ctx.fillStyle = "rgba(58,72,96,.16)";
    for (let i = 0; i < 7; i += 1) {
      const x = v.x0 + i * (bw / 7) + 20;
      const y = 452 + (i % 3) * 12;
      ctx.fillRect(x, y, 54, 150);
      ctx.fillRect(x - 6, y - 16, 12, 18);
      ctx.fillRect(x + 20, y - 16, 12, 18);
      ctx.fillRect(x + 46, y - 16, 12, 18);
    }
  }

  _drawWater(ctx) {
    const wy = this.world.waterY;
    const g = ctx.createLinearGradient(0, wy, 0, H);
    g.addColorStop(0, "#5ec8e8"); g.addColorStop(0.35, "#2f9fd0"); g.addColorStop(1, "#155b8c");
    ctx.fillStyle = g;
    ctx.fillRect(0, wy, W, H - wy);
    ctx.strokeStyle = "rgba(255,255,255,.55)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 12) {
      const y = wy + Math.sin(x * 0.021 + this.time * 2.1) * 4;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,.16)";
    ctx.lineWidth = 2;
    for (let k = 1; k <= 3; k += 1) {
      ctx.beginPath();
      for (let x = 0; x <= W; x += 16) {
        const y = wy + 18 * k + Math.sin(x * 0.017 + this.time * 1.4 + k) * 5;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  _drawBlocks(ctx) {
    for (const b of this.world.blocks) {
      if (!b.alive) continue;
      const m = MATERIALS[b.mat];
      ctx.save();
      ctx.translate(b.x, b.y);
      if (b.angle) ctx.rotate(b.angle);
      const w = b.w, h = b.h;
      ctx.fillStyle = b.hitFlash > 0 ? "#fff1cf" : m.fill;
      ctx.strokeStyle = m.edge;
      ctx.lineWidth = Math.max(1.5, Math.min(3, w / 22));
      const r = Math.min(5, w / 6, h / 6);
      ctx.beginPath();
      ctx.moveTo(-w / 2 + r, -h / 2);
      ctx.arcTo(w / 2, -h / 2, w / 2, h / 2, r);
      ctx.arcTo(w / 2, h / 2, -w / 2, h / 2, r);
      ctx.arcTo(-w / 2, h / 2, -w / 2, -h / 2, r);
      ctx.arcTo(-w / 2, -h / 2, w / 2, -h / 2, r);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      // 双层材质：顶缘内高光 + 底缘内阴影
      ctx.fillStyle = "rgba(255,255,255,.28)";
      ctx.fillRect(-w / 2 + 2, -h / 2 + 2, Math.max(0, w - 4), Math.min(3, h / 6));
      ctx.fillStyle = "rgba(40,24,16,.16)";
      ctx.fillRect(-w / 2 + 2, h / 2 - Math.min(4, h / 5), Math.max(0, w - 4), Math.min(3, h / 6));
      if (b.mat >= 3) {
        ctx.fillStyle = "#7fb85a";
        ctx.fillRect(-w / 2 + 1, -h / 2 - 2, w - 2, 4);
      }
      if (b.anchored) {
        ctx.fillStyle = "rgba(60,40,30,.22)";
        ctx.fillRect(-w / 2 + 2, h / 2 - 4, w - 4, 3);
      }
      ctx.restore();
    }
  }

  _drawDebris(ctx) {
    for (const d of this.world.debris) {
      ctx.globalAlpha = clamp(d.life * 2, 0, 1);
      ctx.fillStyle = d.color;
      ctx.fillRect(d.x - d.size / 2, d.y - d.size / 2, d.size, d.size);
    }
    ctx.globalAlpha = 1;
  }

  _drawEnemies(ctx) {
    for (const e of this.world.enemies) {
      if (!e.alive) continue;
      const sp = e.falling ? this.enemyFall : this.enemyIdle;
      ctx.save();
      ctx.translate(e.x, e.y + 19);
      if (e.angle) ctx.rotate(Math.min(0.6, e.angle));
      if (sp) {
        // 待机冻结单帧（物理层已有 sin 呼吸浮动）；逐帧 idle 形体不一致会来回扭曲
        sp.index = e.falling ? Math.min(sp.frames.length - 1, Math.floor(e.blink * 14)) : 0;
        sp.draw(ctx, 0, 0);
      } else {
        ctx.fillStyle = "#8ed6b0"; ctx.strokeStyle = "#2f5c45"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(0, -18, 17, 20, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(-6, -24, 5, 0, Math.PI * 2);
        ctx.arc(6, -24, 5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawProjectiles(ctx) {
    for (const p of this.world.projectiles) {
      const wd = GAME.weapons[p.weapon] || GAME.weapons[0];
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin || 0);
      if (this.bombSprite) {
        ctx.globalAlpha = 0.32;
        ctx.fillStyle = wd.color;
        ctx.beginPath(); ctx.arc(0, 0, p.r + 3, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
        // 旋转用 ctx.rotate(p.spin) 完成；spin 逐帧形体不一致会来回晃，冻结在单帧上
        const bs = this.bombSprite;
        bs.index = 0;
        const halfH = (bs.frames[0]?.naturalHeight || 512) * bs.scale / 2;
        bs.draw(ctx, 0, halfH);
      } else {
        ctx.fillStyle = wd.color; ctx.strokeStyle = "#1b1f2b"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 0, p.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
  }

  _drawLauncher(ctx) {
    const p = GAME.play;
    // 小岛底座
    ctx.fillStyle = "#7b9e5a"; ctx.strokeStyle = "#3e5c30"; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.ellipse(p.launcherX, p.launcherY + 12, 96, 30, 0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    // 投弹手（皮肤：拥有后换一条亮青围巾）
    if (this.hero) {
      ctx.save();
      if (this.skinOwned) { ctx.filter = "hue-rotate(150deg) saturate(1.15)"; }
      if (this.hero.action === "idle") {
        // 待机冻结单帧 + 程序化呼吸浮动（浮动/微摆来自变换，不来自帧差）
        this.hero.index = 0;
        const bob = Math.sin(this.time * 2.3) * 2.4;
        ctx.translate(p.launcherX, p.launcherY + 8);
        ctx.rotate(Math.sin(this.time * 2.3 + 0.9) * 0.016);
        this.hero.draw(ctx, 0, bob);
      } else {
        this.hero.draw(ctx, p.launcherX, p.launcherY + 8);
      }
      ctx.restore();
    }
    // 手臂上的准星臂（随仰角旋转）
    const a = this.aim * DEG;
    ctx.save();
    ctx.translate(p.launcherX + 8, p.launcherY - 62);
    ctx.rotate(-a);
    ctx.fillStyle = "#3a3550"; ctx.strokeStyle = "#1c192b"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(0, -7, 52, 14, 7) : ctx.rect(0, -7, 52, 14);
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  _drawAim(ctx) {
    const p = GAME.play;
    const v = p.powerMin + this.power * (p.powerMax - p.powerMin);
    const a = this.aim * DEG;
    ctx.save();
    for (let i = 1; i <= 11; i += 1) {
      const t = i * 0.085;
      const x = p.launcherX + 30 + Math.cos(a) * v * t;
      const y = p.launcherY - 46 - Math.sin(a) * v * t + (GAME.play.gravity * t * t) / 2;
      if (y > p.launcherY + 20 || x > W - 20) break;
      ctx.globalAlpha = 0.62 - i * 0.035;
      ctx.fillStyle = "#fff6dc";
      ctx.beginPath(); ctx.arc(x, y, Math.max(2, 5 - i * 0.22), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // 力度环
    ctx.strokeStyle = "rgba(255,255,255,.28)"; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(p.launcherX, p.launcherY - 62, 40, -Math.PI / 2, Math.PI * 1.5); ctx.stroke();
    ctx.strokeStyle = "#ff9a3d"; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(p.launcherX, p.launcherY - 62, 40, -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * this.power); ctx.stroke();
    ctx.restore();
  }

  _drawFx(ctx) {
    for (const f of this.fx) {
      const frames = this.animator?.fxFrames?.(f.name) || this._fxFrames(f.name);
      if (!frames.length) continue;
      const idx = Math.min(frames.length - 1, Math.floor((f.age / f.life) * frames.length));
      const img = frames[idx];
      const size = 512 * f.scale;
      ctx.save();
      ctx.globalAlpha = clamp(1 - Math.max(0, f.age / f.life - 0.7) / 0.3, 0, 1);
      ctx.drawImage(img, f.x - size / 2, f.y - size / 2, size, size);
      ctx.restore();
    }
  }

  _fxFrames(name) {
    if (!this.animator) return [];
    const def = (this.animator.manifest?.fx || {})[name];
    if (!def) return [];
    const out = [];
    for (let i = 1; i <= Number(def.frames || 0); i += 1) {
      const url = `${this.animator.dir}fx/${name}_${String(i).padStart(2, "0")}.${this.animator.ext}`;
      const img = this.animator.images.get(url);
      if (img) out.push(img);
    }
    return out;
  }

  _drawParticles(ctx) {
    for (const p of this.particles) {
      ctx.globalAlpha = clamp(p.life * 2.2, 0, 1);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
