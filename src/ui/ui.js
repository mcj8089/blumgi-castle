// src/ui/ui.js — 全部 UI 组件（首页三模式 / HUD 火焰弹药 / 武器栏 / 触屏键 / 结算 / 引导）
// 原则：结构在 index.html，文字全部走 t()，样式全在 styles.css；动态节点一律 createElement + textContent。
import { t, applyStatic } from "core/i18n.js";
import { GAME } from "config/game.config.js";

const $ = (id) => document.getElementById(id);

export class UI {
  constructor() {
    this.el = {
      boot: $("boot"), bootFill: $("boot-fill"), bootPct: $("boot-pct"), bootTip: $("boot-tip"),
      hud: $("hud"), level: $("hud-level"), score: $("hud-score"), coins: $("hud-coins"),
      enemies: $("hud-enemies"), ammo: $("hud-ammo"),
      keybar: $("keybar"), keyMove: $("keybar-move"), keyPause: $("keybar-pause"),
      hint: $("hint"), hintText: $("hint-text"),
      touch: $("touch"), padLeft: $("pad-left"), padRight: $("pad-right"),
      fire: $("btn-fire"), chargeFill: $("charge-fill"), weaponbar: $("weaponbar"),
      toast: $("toast"), banner: $("banner"),
      menu: $("ov-menu"), pause: $("ov-pause"), over: $("ov-over"), clear: $("ov-clear"),
      reload: $("ov-reload"), btnReloadAd: $("btn-reload-ad"), btnReloadSkip: $("btn-reload-skip"),
      overScore: $("over-score"), overBest: $("over-best"), overCoins: $("over-coins"),
      clearScore: $("clear-score"), clearShots: $("clear-shots"), clearCoins: $("clear-coins"),
      clearStars: $("clear-stars"), menuCoins: $("menu-coins"),
      btnPlay: $("btn-play"), btnResume: $("btn-resume"), btnRetry: $("btn-retry"),
      btnHome: $("btn-home"), btnPauseHome: $("btn-pause-home"), btnClearHome: $("btn-clear-home"),
      btnRevive: $("btn-revive"), btnDouble: $("btn-double"), btnClearDouble: $("btn-clear-double"),
      btnNext: $("btn-next"), btnSkin: $("btn-skin"), btnRestart: $("btn-restart"),
      btnAssist: $("btn-assist"), assistBadge: $("assist-badge"),
      btnPause: $("btn-pause"), btnSound: $("btn-sound"), menuTitle: $("menu-title"),
      modeCampaign: $("mode-campaign"), modeArena: $("mode-arena"), modePro: $("mode-pro")
    };
    this._handlers = new Map();
    this._bannerTimer = 0;
    this._toastTimer = 0;
    this._weaponSig = "";
    this._ammoSig = -1;
    applyStatic(document);
    this._bind();
  }

  on(name, fn) {
    if (!this._handlers.has(name)) this._handlers.set(name, []);
    this._handlers.get(name).push(fn);
  }

  _emit(name, data) {
    for (const fn of this._handlers.get(name) || []) fn(data);
  }

  _bind() {
    const click = (el, name, data) => {
      if (!el) return;
      el.addEventListener("click", (e) => { e.preventDefault(); this._emit(name, data); });
    };
    click(this.el.btnPlay, "play");
    click(this.el.btnResume, "resume");
    click(this.el.btnReloadAd, "reloadAd");
    click(this.el.btnReloadSkip, "reloadSkip");
    click(this.el.btnRetry, "retry");
    click(this.el.btnHome, "home");
    click(this.el.btnPauseHome, "home");
    click(this.el.btnClearHome, "home");
    click(this.el.btnRevive, "revive");
    click(this.el.btnDouble, "double");
    click(this.el.btnClearDouble, "double");
    click(this.el.btnNext, "next");
    click(this.el.btnSkin, "skin");
    click(this.el.btnRestart, "restart");
    click(this.el.btnAssist, "assist");
    click(this.el.btnPause, "pause");
    click(this.el.btnSound, "sound");
    click(this.el.modeCampaign, "mode", "campaign");
    click(this.el.modeArena, "mode", "arena");
    click(this.el.modePro, "mode", "pro");
  }

  setMode(mode) {
    const map = { campaign: this.el.modeCampaign, arena: this.el.modeArena, pro: this.el.modePro };
    for (const [k, el] of Object.entries(map)) el?.classList.toggle("is-active", k === mode);
  }

  // ---------------------------------------------------------------- 开屏
  /** 真实进度：0..1 → 数字百分比 + 进度条（禁止静态假进度） */
  setBoot(p) {
    const pct = Math.max(0, Math.min(1, Number(p) || 0));
    const n = Math.round(pct * 100);
    if (this.el.bootPct) this.el.bootPct.textContent = String(n);
    if (this.el.bootFill) this.el.bootFill.style.width = `${n}%`;
  }

  bootDone() {
    if (!this.el.boot) return;
    this.el.boot.classList.add("is-done");
    setTimeout(() => { this.el.boot.hidden = true; }, 500);
  }

  // ---------------------------------------------------------------- HUD
  showHud(on = true) {
    if (this.el.hud) this.el.hud.hidden = !on;
    if (this.el.touch) this.el.touch.classList.toggle("is-play", !!on);
  }

  /** 火焰弹药：原作 HUD 左上角一串火苗图标，用 DOM 逐颗生成（零 innerHTML） */
  _renderAmmo(ammo, maxAmmo) {
    const box = this.el.ammo;
    if (!box) return;
    const sig = ammo * 100 + maxAmmo;
    if (sig === this._ammoSig) return;
    this._ammoSig = sig;
    box.textContent = "";
    for (let i = 0; i < maxAmmo; i += 1) {
      const s = document.createElement("span");
      s.className = i < ammo ? "flame" : "flame is-out";
      s.textContent = "◆";
      box.appendChild(s);
    }
    box.setAttribute("aria-label", `${ammo} shots left`);
  }

  /** 6 格武器栏：只列出本关实际可用武器（原作 activateWeap0..6） */
  _renderWeapons(list, active) {
    const box = this.el.weaponbar;
    if (!box) return;
    const sig = `${list.join(",")}|${active}`;
    if (sig === this._weaponSig) return;
    this._weaponSig = sig;
    box.textContent = "";
    for (let i = 0; i < 6; i += 1) {
      const w = list[i];
      const b = document.createElement("button");
      b.type = "button";
      b.className = "slot" + (w === active ? " is-active" : "") + (w == null ? " is-locked" : "");
      b.disabled = w == null;
      if (w != null) {
        const swatch = document.createElement("span");
        swatch.className = "slot__swatch";
        swatch.style.background = GAME.weapons[w].color;
        b.appendChild(swatch);
        const label = document.createElement("span");
        label.className = "slot__label";
        label.textContent = t(GAME.weapons[w].key);
        b.appendChild(label);
        const idx = w;
        b.setAttribute("aria-label", t(GAME.weapons[w].key));
        b.addEventListener("click", (e) => { e.preventDefault(); this._emit("weapon", idx); });
      } else {
        b.setAttribute("aria-label", "Locked weapon");
        b.textContent = "—";
      }
      box.appendChild(b);
    }
  }

  setHud({ level = 1, score = 0, coins = 0, ammo = 0, maxAmmo = 0,
    enemies = 0, goal = 1, lives = 3, maxLives = 3,
    mode = "campaign", weapon = 0, weaponList = [0], stars = 0 } = {}) {
    if (this.el.level) this.el.level.textContent = String(level);
    if (this.el.score) this.el.score.textContent = String(score);
    if (this.el.coins) this.el.coins.textContent = String(coins);
    if (this.el.enemies) this.el.enemies.textContent = `${Math.max(0, goal - enemies)}/${goal}`;
    if (this.el.menuCoins) this.el.menuCoins.textContent = String(coins);
    this._renderAmmo(ammo, Math.max(maxAmmo, ammo, 1));
    this._renderWeapons(weaponList, weapon);
    void lives; void maxLives; void stars; void mode;
  }

  setCharge(on, power) {
    if (this.el.fire) this.el.fire.classList.toggle("is-charging", !!on);
    if (this.el.chargeFill) this.el.chargeFill.style.width = `${Math.round((power || 0) * 100)}%`;
  }

  setFireEnabled(on) {
    if (this.el.fire) this.el.fire.disabled = !on;
  }

  setSkinState({ owned = false, cost = 0, coins = 0 } = {}) {
    const b = this.el.btnSkin;
    if (!b) return;
    b.disabled = owned;
    b.textContent = owned ? t("menu.skinOwned") : t("menu.skin", { n: cost });
    if (this.el.menuCoins) this.el.menuCoins.textContent = String(coins);
  }

  /** 助攻按钮三态：次数常显，用光不消失 */
  setAssist({ left = 0, canRefill = false, refillSize = 3 } = {}) {
    const btn = this.el.btnAssist;
    if (!btn) return;
    const state = left > 0 ? "ready" : canRefill ? "refill" : "empty";
    btn.dataset.state = state;
    btn.disabled = state === "empty";
    if (this.el.assistBadge) this.el.assistBadge.textContent = state === "refill" ? `+${refillSize}` : String(left);
    btn.setAttribute("aria-label", t(state === "refill" ? "btn.assistRefill" : "btn.assist",
      { n: state === "refill" ? refillSize : left }));
  }

  // ---------------------------------------------------------------- 覆盖层
  _open(el, on) {
    if (!el) return;
    el.classList.toggle("is-open", !!on);
  }

  showMenu(on) { this._open(this.el.menu, on); }
  showPause(on) { this._open(this.el.pause, on); }

  /** 弹药告急面板：广告补弹为主按钮，掉命装填为次按钮（次数用尽时不弹这个面板） */
  showReload({ adShots = 0, skipShots = 0, left = 0 } = {}) {
    if (this.el.btnReloadAd) this.el.btnReloadAd.textContent = t("reload.ad", { n: adShots });
    if (this.el.btnReloadSkip) this.el.btnReloadSkip.textContent = t("reload.skip", { n: skipShots });
    const desc = document.querySelector("#ov-reload .panel__desc");
    if (desc) desc.textContent = t("reload.desc", { left });
    this._open(this.el.reload, true);
  }

  hideReload() { this._open(this.el.reload, false); }

  showOver({ score = 0, best = 0, coins = 0, canRevive = false, canDouble = false } = {}) {
    if (this.el.overScore) this.el.overScore.textContent = String(score);
    if (this.el.overBest) this.el.overBest.textContent = String(best);
    if (this.el.overCoins) this.el.overCoins.textContent = String(coins);
    this.setAdButtons(canRevive, canDouble);
    this._open(this.el.over, true);
  }

  showClear({ stars = 1, score = 0, coins = 0, shots = 0, canDouble = false } = {}) {
    if (this.el.clearScore) this.el.clearScore.textContent = String(score);
    if (this.el.clearShots) this.el.clearShots.textContent = String(shots);
    if (this.el.clearCoins) this.el.clearCoins.textContent = String(coins);
    if (this.el.clearStars) {
      [...this.el.clearStars.children].forEach((s, i) => s.classList.toggle("is-on", i < stars));
    }
    if (this.el.btnClearDouble) this.el.btnClearDouble.hidden = !canDouble;
    this._open(this.el.clear, true);
  }

  hideOver() { this._open(this.el.over, false); }
  hideClear() { this._open(this.el.clear, false); }
  hideAll() {
    this.showMenu(false); this.showPause(false); this.hideOver(); this.hideClear(); this.hideReload();
  }

  // ---------------------------------------------------------------- 提示
  banner(text, ms = 1500) {
    if (!this.el.banner) return;
    this.el.banner.textContent = text;
    this.el.banner.classList.add("is-open");
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => this.el.banner.classList.remove("is-open"), ms);
  }

  toast(text, ms = 1800) {
    if (!this.el.toast) return;
    this.el.toast.textContent = text;
    this.el.toast.classList.add("is-open");
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.el.toast.classList.remove("is-open"), ms);
  }

  // ---------------------------------------------------------------- 引导
  keybar(on, { dim = false } = {}) {
    if (!this.el.keybar) return;
    this.el.keybar.classList.toggle("is-open", !!on);
    this.el.keybar.classList.toggle("is-dim", !!dim);
    if (this.el.keyMove) this.el.keyMove.textContent = t("key.left");
    if (this.el.keyPause) this.el.keyPause.textContent = t("key.charge");
  }

  hint(on, text = "", { x = 640, y = 470 } = {}) {
    if (!this.el.hint) return;
    if (text && this.el.hintText) this.el.hintText.textContent = text;
    this.el.hint.style.left = `${x}px`;
    this.el.hint.style.top = `${y}px`;
    this.el.hint.classList.toggle("is-open", !!on);
  }

  setTouch(on) { if (this.el.touch) this.el.touch.classList.toggle("is-on", !!on); }

  setMuted(muted) {
    document.body.classList.toggle("is-muted", !!muted);
    if (this.el.btnSound) this.el.btnSound.setAttribute("aria-label", t(muted ? "btn.soundOn" : "btn.soundOff"));
  }

  setTitle(text) { if (this.el.menuTitle) this.el.menuTitle.textContent = text; }

  /** 广告按钮可用性：频控外隐藏，点了没填充就提示，绝不白送奖励 */
  setAdButtons(canRevive, canDouble) {
    if (this.el.btnRevive) this.el.btnRevive.hidden = !canRevive;
    if (this.el.btnDouble) this.el.btnDouble.hidden = !canDouble;
  }
}
