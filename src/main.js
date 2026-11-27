// src/main.js — 启动编排：域名锁 → 主题 → 词条 → 预载（真实百分比）→ SDK → 游戏 → 输入/UI 绑定
import { GAME } from "config/game.config.js";
import { applyTheme } from "art/theme.js";
import { enforceDomainLock, startDomainRedirect } from "core/domainlock.js";
import { applyStatic, t } from "core/i18n.js";
import { preloadArt } from "core/assets.js";
import { createViewport } from "core/viewport.js";
import { Animator } from "core/animator.js";
import { GameAudio } from "core/audio.js";
import { Ads } from "core/ads.js";
import { Assist } from "core/assist.js";
import { UI } from "ui/ui.js";
import { Game } from "game/main.js";
import { Input, isTouchDevice } from "game/input.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let viewport = null;
function fitStage() {
  viewport = createViewport(GAME.design, {
    fit: GAME.design.fit,
    safe: GAME.design.safe,
    maxPixelRatio: GAME.design.maxPixelRatio
  });
  return viewport;
}

async function loadManifest() {
  try {
    const res = await fetch(GAME.frames.manifest, { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } catch (err) {
    console.warn("[boot] 帧清单读取失败，按空清单启动：", err?.message || err);
    return { dir: GAME.frames.dir, ext: GAME.frames.ext, characters: {}, fx: {} };
  }
}

async function boot() {
  fitStage();
  applyTheme(GAME.theme);
  applyStatic(document);

  const ui = new UI();
  ui.setBoot(0);
  ui.setTitle(t("brand.name"));

  // 域名锁：只登记判定；起表放到 boot 完成之后（见文件末尾），
  // 保证「加载完成后 3 秒」而不是「脚本启动后 3 秒」。
  enforceDomainLock(() => ui.toast(t("toast.redirect"), 3200));

  const started = performance.now();
  const manifest = await loadManifest();
  const { images, missing } = await preloadArt(GAME, manifest, (p) => ui.setBoot(p));
  if (missing.length) console.info(`[boot] ${missing.length} 个资源未就绪（占位或未生成）`);

  const audio = new GameAudio(GAME.audio).build();
  const ads = new Ads(GAME.ads);
  const sdkOk = await ads.init();
  if (!sdkOk) console.info("[boot] pipysdk 未就绪，广告入口自动隐藏");

  const animator = new Animator({ images, manifest });
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-label", GAME.name);
  document.getElementById("game-root").appendChild(canvas);

  const touch = isTouchDevice();
  const game = new Game({ canvas, ui, audio, ads, animator, input: null, isTouch: touch, viewport });
  viewport.onChange(() => game.resize());
  const input = new Input(document.getElementById("stage"), {
    onPause: () => game.togglePause(),
    onFirstAction: () => audio.unlock()
  });
  game.input = input;

  // 瞄准键与发射键：键鼠与触屏共用同一套按钮状态
  input.bindPad(document.getElementById("pad-left"), "left");
  input.bindPad(document.getElementById("pad-right"), "right");
  input.bindFire(document.getElementById("btn-fire"));
  if (touch) ui.setTouch(true);

  const unlock = () => {
    audio.unlock();
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);

  // 广告期间暂停 + 静音，结束后恢复
  ads.onStart(() => {
    audio.suspend();
    if (game.state === "play") { game.pause(); game._resumeAfterAd = true; }
  });
  ads.onEnd(() => {
    audio.restore();
    if (game._resumeAfterAd) { game._resumeAfterAd = false; game.resume(); }
  });

  let mode = "campaign";
  const toHome = () => {
    ui.hideAll();
    ui.showHud(false);
    ui.keybar(false);
    ui.hint(false);
    game.state = "menu";
    ui.showMenu(true);
    ui.setMode(mode);
    ui.setSkinState({ owned: game.skinOwned, cost: GAME.play.skinCost, coins: game.coins });
  };

  // UI → 游戏指令
  ui.on("play", () => { audio.play("click"); game.startRun(mode); });
  ui.on("mode", (m) => { audio.play("click"); mode = m; game.setMode(m); ui.setMode(m); });
  ui.on("skin", () => { audio.play("click"); game.buySkin(); });
  ui.on("weapon", (i) => game._selectWeapon(i));
  ui.on("next", () => { audio.play("click"); game._nextLevel(); });
  ui.on("restart", () => { audio.play("click"); game.startLevel(game.levelIndex); });
  ui.on("resume", () => { audio.play("click"); game.resume(); });
  ui.on("pause", () => { audio.play("click"); game.pause(); });
  ui.on("home", () => { audio.play("click"); toHome(); });
  ui.on("retry", () => { audio.play("click"); game.startRun(mode); });
  ui.on("revive", () => { audio.play("click"); game.revive(); });
  ui.on("double", () => { audio.play("click"); game.doubleCoins(); });
  ui.on("assist", () => { audio.play("click"); game.assistAction(); });
  ui.on("reloadAd", () => { audio.play("click"); game.reloadAmmo(); });
  ui.on("reloadSkip", () => { audio.play("click"); game.declineReload(); });
  ui.on("sound", () => {
    const muted = audio.toggleMute();
    ui.setMuted(muted);
    ui.toast(muted ? t("toast.audioOff") : t("toast.audioOn"), 1200);
    if (!muted) audio.play("click");
  });

  ui.setMuted(audio.muted);
  ui.setAssist(new Assist(GAME.ads.assists).snapshot());
  ui.setSkinState({ owned: game.skinOwned, cost: GAME.play.skinCost, coins: game.coins });
  ui.setMode(mode);

  // 切后台自动暂停 + 临时静音；回到前台必须恢复（此前漏了 restore，声音一去不回）
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && game.state === "play") {
      game.pause();
      audio.suspend?.();
    } else if (!document.hidden) {
      audio.restore?.();
    }
  });

  // 主循环：performance.now 驱动，后台节流不会造成瞬移 / 连击结算错乱
  let last = performance.now();
  const frame = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    game.update(dt);
    game.render();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  await sleep(Math.max(0, 600 - (performance.now() - started)));
  ui.setBoot(1);
  ui.bootDone();
  startDomainRedirect();
  ui.showHud(false);
  ui.showMenu(true);

  // 调试与冒烟契约：tools/smoke.cjs 只认这一份接口
  window.PipyGame = {
    api: 1,
    game, ui, audio, ads, input, manifest, viewport,
    debug: {
      start: () => { game.startRun(mode); return game.state; },
      snapshot: () => game.snapshot(),
      pause: () => { game.pause(); return game.state; },
      resume: () => { game.resume(); return game.state; },
      next: () => { game._nextLevel(); return game.state; },
      setMode: (m) => { mode = m; game.setMode(m); ui.setMode(m); }
    }
  };
}

boot().catch((err) => {
  console.error("[boot] 启动失败", err);
  const tip = document.getElementById("boot-tip");
  if (tip) tip.textContent = "Load failed";
  // 启动失败也必须让未授权域名跳走，否则改坏资源就能白嫖
  startDomainRedirect();
});
