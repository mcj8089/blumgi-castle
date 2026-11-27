// src/core/audio.js — 音频：BGM 循环 + 短音效，首次交互解锁
// 用户要求：进游戏默认开启声音，不恢复历史静音记录（旧版会读 localStorage 导致
// 一次误触静音后永远无声）。静音按钮仍可用，但只在当前页面会话内生效。
export class GameAudio {
  constructor(cfg) {
    this.cfg = cfg || {};
    this.dir = this.cfg.dir || "assets/audio/";
    this.files = this.cfg.files || {};
    this.master = typeof this.cfg.master === "number" ? this.cfg.master : 0.8;
    // 默认开启声音：不读历史静音记录，每次进游戏都有声音
    this.muted = false;
    this.unlocked = false;
    this.bgmEl = null;
    this.pool = new Map();
  }

  /** 建立音频元素（不 await，不挡开屏：浏览器自动播放策略下它本就不会先播） */
  build() {
    const mk = (file, loop) => {
      if (!file) return null;
      const el = document.createElement("audio");
      el.src = this.dir + file;
      el.preload = "auto";
      el.loop = !!loop;
      el.volume = this.master;
      el.muted = this.muted;
      return el;
    };
    this.bgmEl = mk(this.cfg.bgm, true);
    for (const [name, file] of Object.entries(this.files)) {
      this.pool.set(name, mk(file, false));
    }
    return this;
  }

  /** 首次用户交互后调用（解锁 WebAudio / 允许 play） */
  unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    this.music();
  }

  music() {
    if (!this.bgmEl || this.muted) return;
    this.bgmEl.muted = false;
    this.bgmEl.volume = this.master * 0.55;
    const p = this.bgmEl.play();
    if (p && p.catch) p.catch(() => { /* 自动播放被拦：等下次交互 */ });
  }

  play(name, opts = {}) {
    const el = this.pool.get(name);
    if (!el || this.muted) return;
    // 自愈：解锁后若 BGM 仍被自动播放策略拦停，随任意音效播放时机重试
    if (this.bgmEl && this.unlocked && this.bgmEl.paused) this.music();
    try {
      el.pause();
      el.currentTime = 0;
      el.volume = Math.min(1, this.master * (opts.volume ?? 1));
      const p = el.play();
      if (p && p.catch) p.catch(() => { /* 静默失败：音效缺失不阻断玩法 */ });
    } catch (_) { /* 忽略 */ }
  }

  setMuted(next, persist = true) {
    this.muted = !!next;
    // 静音只在当前会话生效，不落盘（用户要求：默认开启声音；
    // 广告/失焦的临时静音传 persist=false，也绝不写 localStorage）
    void persist;
    for (const el of this.pool.values()) el.muted = this.muted;
    if (this.bgmEl) {
      this.bgmEl.muted = this.muted;
      if (this.muted) this.bgmEl.pause();
      else this.music();
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** 广告/失焦时统一静音，结束后恢复原状态（不落盘） */
  suspend() { this._wasMuted = this.muted; this.setMuted(true, false); }
  restore() { this.setMuted(this._wasMuted ?? false, false); }
}
