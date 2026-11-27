// src/game/input.js — 键鼠 + 触屏统一输入（玩法只读 axis / chargeHeld，不关心来源）
//
// 原作交互：左右瞄准键调角度、右下 FIRE 发射。本作补全「按住蓄力、松手投出」，
// 键鼠用 ← → 调角 / ↑ ↓ 微调力度 / 空格或按住画面蓄力；触屏用方向键 + FIRE 按钮。

const LEFT = new Set(["ArrowLeft", "a", "A"]);
const RIGHT = new Set(["ArrowRight", "d", "D"]);
const UP = new Set(["ArrowUp", "w", "W"]);
const DOWN = new Set(["ArrowDown", "s", "S"]);
const PAUSE = new Set(["Escape", "p", "P"]);
const CHARGE = new Set([" ", "Spacebar"]);

export class Input {
  constructor(stageEl, { onPause, onFirstAction, onFire } = {}) {
    this.stage = stageEl;
    this.onPause = onPause;
    this.onFirstAction = onFirstAction;
    this.onFire = onFire;
    this.keys = { left: false, right: false, up: false, down: false };
    this.chargeHeld = false;
    this.pointerAim = null;      // 拖动瞄准（设计坐标 y），可选
    this.used = false;
    this._bind();
  }

  get axis() {
    return (this.keys.right ? 1 : 0) - (this.keys.left ? 1 : 0);
  }

  _markUsed() {
    if (this.used) return;
    this.used = true;
    if (this.onFirstAction) this.onFirstAction();
  }

  _setCharge(on) {
    if (this.chargeHeld === !!on) return;
    this.chargeHeld = !!on;
    if (on) this._markUsed();
    if (!on && this.onFire) this.onFire();
  }

  _bind() {
    this._onKeyDown = (e) => {
      if (LEFT.has(e.key)) { this.keys.left = true; this._markUsed(); e.preventDefault(); }
      else if (RIGHT.has(e.key)) { this.keys.right = true; this._markUsed(); e.preventDefault(); }
      else if (UP.has(e.key)) { this.keys.up = true; this._markUsed(); e.preventDefault(); }
      else if (DOWN.has(e.key)) { this.keys.down = true; this._markUsed(); e.preventDefault(); }
      else if (CHARGE.has(e.key)) { this._setCharge(true); e.preventDefault(); }
      else if (PAUSE.has(e.key)) { if (this.onPause) this.onPause(); e.preventDefault(); }
    };
    this._onKeyUp = (e) => {
      if (LEFT.has(e.key)) this.keys.left = false;
      else if (RIGHT.has(e.key)) this.keys.right = false;
      else if (UP.has(e.key)) this.keys.up = false;
      else if (DOWN.has(e.key)) this.keys.down = false;
      else if (CHARGE.has(e.key)) this._setCharge(false);
    };
    this._onBlur = () => {
      this.keys.left = this.keys.right = this.keys.up = this.keys.down = false;
      this._setCharge(false);
      this.pointerAim = null;
    };
    this._onPointerUp = () => this._setCharge(false);

    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    window.addEventListener("blur", this._onBlur);
    window.addEventListener("pointerup", this._onPointerUp);
    window.addEventListener("pointercancel", this._onPointerUp);

    // 画面任意空白处按住 = 蓄力（不抢按钮点击）
    this.stage.addEventListener("pointerdown", (e) => {
      if (e.target.closest && e.target.closest("button")) return;
      this._setCharge(true);
    });
    this.stage.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  /** 触屏方向键：按住生效，抬起失效（瞄准，不移动角色） */
  bindPad(btn, dir) {
    if (!btn) return;
    const on = (e) => {
      e.preventDefault();
      this.keys[dir] = true;
      this._markUsed();
      btn.classList.add("is-on");
    };
    const off = () => { this.keys[dir] = false; btn.classList.remove("is-on"); };
    btn.addEventListener("pointerdown", on);
    btn.addEventListener("pointerup", off);
    btn.addEventListener("pointerleave", off);
    btn.addEventListener("pointercancel", off);
  }

  /** 触屏 FIRE 按钮：按住蓄力，松手投出 */
  bindFire(btn) {
    if (!btn) return;
    const on = (e) => { e.preventDefault(); this._setCharge(true); btn.classList.add("is-on"); };
    const off = () => { this._setCharge(false); btn.classList.remove("is-on"); };
    btn.addEventListener("pointerdown", on);
    btn.addEventListener("pointerup", off);
    btn.addEventListener("pointerleave", off);
    btn.addEventListener("pointercancel", off);
  }

  destroy() {
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    window.removeEventListener("blur", this._onBlur);
    window.removeEventListener("pointerup", this._onPointerUp);
    window.removeEventListener("pointercancel", this._onPointerUp);
  }
}

/** 触摸设备才显示方向键 / FIRE 按钮（PC 用键盘与鼠标） */
export function isTouchDevice() {
  return (navigator.maxTouchPoints || 0) > 0 || "ontouchstart" in window;
}
