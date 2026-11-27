// config/game.config.js — Blumgi Castle 全局配置。无任何 {{占位}}。
// 玩法数值来自 .analysis/source-facts.md（原工程 data.json 的 LevelManager 实例变量），
// 关卡几何 1:1 抽取见 config/levels-geometry.js。所有手感旋钮集中在这里，逻辑代码只读不写。
export const GAME = {
  id: "blumgi-castle",
  name: "Blumgi Castle",
  nameZh: "城堡投弹手",
  slug: "blumgi-castle",
  version: "1.0.0",

  // 横屏 16:9 逻辑坐标系。原作逻辑画布 3840×2160 带摄像机跟随，
  // 本作在 src/game/levels.js 做「等比 fit + 平移」的摄像机归一化，几何比例完全保留。
  design: {
    width: 1280,
    height: 720,
    fit: "bleed",
    safe: 0.05,
    maxPixelRatio: 3
  },

  // 美术：用户 Step 2 选择 3D 卡通渲染。styleLock 全项目只此一份，
  // 与 .analysis/asset-plan.md 的造型锁定串逐字一致。
  art: {
    style: "3d-cartoon",
    framing: "strip",
    styleLock: "consistent 3D cartoon render, soft clay-toy material, single unified light rig, one sun from upper-left, clean black outline, subtle white specular highlight, orthographic 3/4 side view, same character rig and proportions, perfectly centered full body, identical body height in frame, solid pure magenta #FF00FF background edge to edge, no shadow, no cast shadow, no ground line, no reflection, no vignette, no text, no border, no watermark"
  },

  // SIEGE CLAY 主题（.analysis/ui-theme.md）：暖陶土 + 靛蓝 + 火焰橙
  theme: { world: "toy", hue: 24 },

  // 逐帧资产：manifest 是产图 / 运行时 / 校验三方唯一事实来源
  frames: {
    dir: "assets/images/frames/",
    manifest: "assets/images/frame-manifest.json",
    canvas: 512,
    baseline: 20,
    ext: "webp"
  },

  images: {
    dir: "assets/images/",
    backgrounds: ["bg_sky_dawn.webp", "bg_sky_noon.webp", "bg_sky_dusk.webp"]
  },

  audio: {
    dir: "assets/audio/",
    master: 0.78,
    bgm: "bgm_main.wav",
    files: {
      click: "sfx_click.wav",
      charge: "sfx_charge.wav",
      throw: "sfx_throw.wav",
      boom: "sfx_boom.wav",
      break: "sfx_break.wav",
      splash: "sfx_splash.wav",
      land: "sfx_land.wav",
      win: "sfx_win.wav",
      lose: "sfx_lose.wav"
    }
  },

  // 广告位名严格取自 references/pipysdk-developer-guide.md §2，禁止自造。
  ads: {
    revive: "revive",
    doubleCoins: "doubleCoins",
    assist: "assist",
    stageClear: "stageClear",

    assists: {
      perRun: 3,
      refill: 3,
      maxRefillPerRun: 2
    },

    // 弹药告急补给：弹药打光且场面稳定时先给「看广告补弹」机会（每局封顶），
    // 玩家放弃才掉命装填。placement 复用 assist（帮助类，父页面能回填），
    // 广告补弹(80%) 必须比掉命装填(50%) 给得多，转化才有理由。
    ammo: {
      perRun: 2,
      refillRatio: 0.8,
      skipRatio: 0.5
    },

    interstitial: { skipFirstLevels: 3 }
  },

  // 攻城手感基线：原作 Box2D worldG=10 / worldScale=.02 换算后的可读等价物
  play: {
    gravity: 1050,            // px/s²，弹体与垮塌砖块共用
    aimMin: 8,                // 最小仰角（度）
    aimMax: 82,               // 最大仰角（度）
    aimSpeed: 62,             // 度/秒，方向键调角
    powerMin: 520,
    powerMax: 1180,
    powerSpeed: 520,          // 蓄力速度 px/s
    basePower: 0.62,          // 起始力度占比
    chargeMax: 1.0,           // 满蓄力秒数
    launcherX: 158,
    launcherY: 566,
    waterY: 622,
    projectileR: 15,
    shotCooldown: 0.42,       // 两次投弹最小间隔（秒）
    settleDelay: 1.7,         // 弹药耗尽后等待垮塌稳定再判负（秒）
    lifeRefillRatio: 0.5,     // 掉命装填比例：比广告补弹(0.8)低， scarcity 驱动广告转化
    blastRadius: 96,          // BOMB 基础爆炸半径
    blastImpulse: 430,
    tutorialBlastBonus: 1.55, // 教学关放大爆炸，保证 failSafe
    star2AmmoRatio: 0.5,      // 剩余弹药 ≥50% 得 2 星
    star3AmmoRatio: 0.72,
    coinsPerEnemy: 3,
    coinsPerStar: 5,
    startingLives: 3,
    skinCost: 30              // 金币可消费出口：解锁投弹手皮肤
  },

  // 7 类武器（原作 LevelManager.activateWeap0..6 / startWeapon 1:1 映射）
  weapons: [
    { key: "weapon.bomb", color: "#3b3f52", radius: 96, impulse: 430, damage: 1.0 },
    { key: "weapon.magnet", color: "#6b74ff", radius: 92, impulse: 380, damage: 0.9 },
    { key: "weapon.lazer", color: "#ff5ec4", radius: 74, impulse: 300, damage: 1.3 },
    { key: "weapon.saw", color: "#d9dee8", radius: 68, impulse: 340, damage: 1.45 },
    { key: "weapon.tnt", color: "#ff7a2f", radius: 148, impulse: 640, damage: 1.5 },
    { key: "weapon.multi", color: "#ffd166", radius: 72, impulse: 360, damage: 0.85 },
    { key: "weapon.portal", color: "#46d7c8", radius: 104, impulse: 470, damage: 1.15 }
  ]
};
