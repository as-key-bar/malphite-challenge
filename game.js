(() => {
  'use strict';

  // Canvas & DOM elements
  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');

  const overlay = document.getElementById('overlay');
  const overlayBadge = document.getElementById('overlay-badge');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayDesc = document.getElementById('overlay-desc');
  const reactionDisplay = document.getElementById('reaction-display');
  const reactionMsEl = document.getElementById('reaction-ms');
  const jokeQuoteEl = document.getElementById('joke-quote');
  const startBtn = document.getElementById('start-btn');
  const diffBtns = document.querySelectorAll('.diff-btn');

  const statusBanner = document.getElementById('status-banner');
  const statusText = document.getElementById('status-text');

  const statStreakEl = document.getElementById('stat-streak');
  const statBestEl = document.getElementById('stat-best');
  const statLastEl = document.getElementById('stat-last');
  const rankingBtn = document.getElementById('ranking-btn');
  const overlayRankingBtn = document.getElementById('overlay-ranking-btn');
  const muteBtn = document.getElementById('mute-btn');

  const submitScoreBox = document.getElementById('submit-score-box');
  const submitStreakCountEl = document.getElementById('submit-streak-count');
  const playerNameInput = document.getElementById('player-name-input');
  const submitScoreBtn = document.getElementById('submit-score-btn');
  const submitFeedbackEl = document.getElementById('submit-feedback');

  const leaderboardModal = document.getElementById('leaderboard-modal');
  const refreshLeaderboardBtn = document.getElementById('refresh-leaderboard-btn');
  const closeLeaderboardBtn = document.getElementById('close-leaderboard-btn');
  const backendStatusEl = document.getElementById('backend-status');
  const lbTabs = document.querySelectorAll('.lb-tab');
  const lbTbody = document.getElementById('lb-tbody');

  const STORAGE_NAME_KEY = 'malphite_player_name';
  const STORAGE_AUTO_SUBMIT_KEY = 'malphite_auto_submit';
  const STORAGE_LOCAL_LB_KEY = 'malphite_local_leaderboard';

  const btnFlashD = document.getElementById('btn-flash-d');
  const btnFlashF = document.getElementById('btn-flash-f');
  const cdDEl = document.getElementById('cd-d');
  const cdFEl = document.getElementById('cd-f');
  const hudHpFill = document.getElementById('hud-hp-fill');
  const hudHpText = document.getElementById('hud-hp-text');

  // Difficulty settings (calibrated to Full HD 1920x1080 baseline: 302px - 464px)
  const DIFFICULTIES = {
    normal: { minTravelMs: 290, maxTravelMs: 320, label: 'Normal' },
    ranked: { minTravelMs: 200, maxTravelMs: 240, label: 'Ranked' },
    challenger: { minTravelMs: 150, maxTravelMs: 200, label: 'Challenger' },
  };

  const WIN_JOKES = [
    '相手マルファイト「……は？スクリプトか？」',
    '味方サポート「ナイスフラッシュ！今のはFaker」',
    'マルファイトが味方から ? ピンを6連打されています。',
    'オールチャット: "nice flash ashe"',
    '完璧な反応！マルファイトは岩に還りました。',
  ];

  const LOSE_JOKES = [
    '味方サポート「フラッシュ上がってたよね？」',
    '画面がモノクロになりました。味方から ? ピンが飛んでいます。',
    'マルファイト「岩は止められないぞ（文字通り）」',
    'ADCの宿命：反応したつもりでも画面が灰色。',
    '「今押したんだけど！ラグい！」',
  ];

  const EARLY_JOKES = [
    'マルファイトはまだRを撃っていません！笑顔でこちらを見ています。',
    'フラッシュを虚空に切りました。300秒のクールダウンに入ります。',
    '味方ジャングラー「……え、今なんでフラッシュ切ったの？」',
    'フェイントに引っかかりました！マルファイトのRは温存されています。',
  ];

  // State
  let width = window.innerWidth;
  let height = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let bgCanvas = null;

  let difficulty = 'ranked';
  let streak = 0;
  let runBestMs = null;
  let completedRunStreak = 0;
  let completedRunBestMs = null;
  let activeSubmittableStreak = 0;
  let activeSubmittableBestMs = null;
  let activeLbDifficulty = 'all';
  let activeRun = null;
  let completedRun = null;
  let activeSubmittableRun = null;
  let bestMs = null;
  let lastMs = null;
  let muted = false;

  // Game states: 'idle' | 'waiting' | 'r_flying' | 'resolving' | 'ended'
  let gameState = 'idle';
  let stateTimer = 0;
  let ultDelayMs = 0;
  let ultCastTime = 0;
  let roundEndDelay = 0;

  // Mouse tracking for flash direction
  const mouse = { x: width / 2, y: height / 2, active: false };

  // Entities
  const ashe = {
    x: 0,
    y: 0,
    z: 0, // knockup height
    vz: 0,
    rot: 0,
    hp: 1340,
    maxHp: 1340,
    flashUsed: false,
    alive: true,
    breathePhase: 0,
  };

  const malphite = {
    x: 0,
    y: 0,
    startX: 0,
    startY: 0,
    targetX: 0,
    targetY: 0,
    angle: 0,
    progress: 0,
    durationMs: 300,
    ulting: false,
    impacted: false,
    radius: 34,
    impactRadius: 72,
    scale: 1,
    breathePhase: 0,
  };

  // Visual effects
  let particles = [];
  let rings = [];
  let craters = [];
  let pings = [];
  let flashBeams = [];
  let shakeTime = 0;
  let shakeIntensity = 0;
  let grayOverlayAlpha = 0;

  // AudioContext (Web Audio API)
  let audioCtx = null;

  function ensureAudio() {
    if (muted) return null;
    if (!audioCtx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) {
        audioCtx = new AudioContext();
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playSound(type) {
    const ctxAudio = ensureAudio();
    if (!ctxAudio || muted) return;

    const now = ctxAudio.currentTime;

    if (type === 'flash') {
      // Crisp golden teleport whoosh + chime
      const osc = ctxAudio.createOscillator();
      const gain = ctxAudio.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(620, now);
      osc.frequency.exponentialRampToValueAtTime(1650, now + 0.08);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.22);

      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

      osc.connect(gain);
      gain.connect(ctxAudio.destination);
      osc.start(now);
      osc.stop(now + 0.25);

      // Sparkle overtone
      const osc2 = ctxAudio.createOscillator();
      const gain2 = ctxAudio.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(1320, now);
      osc2.frequency.exponentialRampToValueAtTime(2200, now + 0.14);
      gain2.gain.setValueAtTime(0.16, now);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc2.connect(gain2);
      gain2.connect(ctxAudio.destination);
      osc2.start(now);
      osc2.stop(now + 0.19);
    } else if (type === 'malphite_r') {
      // Heavy rock dash roar
      const osc = ctxAudio.createOscillator();
      const gain = ctxAudio.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.28);

      const filter = ctxAudio.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(850, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.28);

      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.3);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctxAudio.destination);
      osc.start(now);
      osc.stop(now + 0.31);
    } else if (type === 'impact') {
      // Ground slam noise + sub thud
      const osc = ctxAudio.createOscillator();
      const gain = ctxAudio.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(110, now);
      osc.frequency.exponentialRampToValueAtTime(28, now + 0.32);
      gain.gain.setValueAtTime(0.42, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      osc.connect(gain);
      gain.connect(ctxAudio.destination);
      osc.start(now);
      osc.stop(now + 0.35);

      // Noise burst
      const bufferSize = ctxAudio.sampleRate * 0.22;
      const buffer = ctxAudio.createBuffer(1, bufferSize, ctxAudio.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.35));
      }
      const noise = ctxAudio.createBufferSource();
      noise.buffer = buffer;
      const nFilter = ctxAudio.createBiquadFilter();
      nFilter.type = 'lowpass';
      nFilter.frequency.setValueAtTime(520, now);
      const nGain = ctxAudio.createGain();
      nGain.gain.setValueAtTime(0.3, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      noise.connect(nFilter);
      nFilter.connect(nGain);
      nGain.connect(ctxAudio.destination);
      noise.start(now);
    } else if (type === 'ping') {
      // LoL "?" Missing Ping style chime
      const osc = ctxAudio.createOscillator();
      const gain = ctxAudio.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(920, now);
      osc.frequency.setValueAtTime(1180, now + 0.07);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(gain);
      gain.connect(ctxAudio.destination);
      osc.start(now);
      osc.stop(now + 0.27);
    } else if (type === 'slain') {
      const osc = ctxAudio.createOscillator();
      const gain = ctxAudio.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.45);
      gain.gain.setValueAtTime(0.24, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
      osc.connect(gain);
      gain.connect(ctxAudio.destination);
      osc.start(now);
      osc.stop(now + 0.48);
    }
  }

  // Resize & Background Rendering
  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    buildSummonersRiftBackground();

    if (gameState === 'idle') {
      ashe.x = width / 2;
      ashe.y = height / 2 - 20;
      spawnMalphite();
    }
  }

  function buildSummonersRiftBackground() {
    bgCanvas = document.createElement('canvas');
    bgCanvas.width = Math.floor(width * dpr);
    bgCanvas.height = Math.floor(height * dpr);
    const bctx = bgCanvas.getContext('2d');
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Base dark forest / jungle floor
    const baseGrad = bctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      80,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.75
    );
    baseGrad.addColorStop(0, '#223326');
    baseGrad.addColorStop(0.6, '#17231b');
    baseGrad.addColorStop(1, '#0c1310');
    bctx.fillStyle = baseGrad;
    bctx.fillRect(0, 0, width, height);

    // Subtle grass & earth patches
    for (let i = 0; i < 65; i++) {
      const rx = ((i * 197) % 100) / 100 * width;
      const ry = ((i * 313) % 100) / 100 * height;
      const rad = 35 + ((i * 47) % 60);
      bctx.fillStyle = i % 2 === 0 ? 'rgba(38, 61, 42, 0.25)' : 'rgba(18, 28, 20, 0.32)';
      bctx.beginPath();
      bctx.arc(rx, ry, rad, 0, Math.PI * 2);
      bctx.fill();
    }

    // Diagonal MID Lane (Bottom-Left to Top-Right)
    bctx.save();
    bctx.beginPath();
    const laneHalf = Math.min(width, height) * 0.21;
    // Perpendicular vector to (width, -height)
    const len = Math.hypot(width, height);
    const nx = height / len;
    const ny = width / len;

    bctx.moveTo(-100 + nx * laneHalf, height + 100 + ny * laneHalf);
    bctx.lineTo(width + 100 + nx * laneHalf, -100 + ny * laneHalf);
    bctx.lineTo(width + 100 - nx * laneHalf, -100 - ny * laneHalf);
    bctx.lineTo(-100 - nx * laneHalf, height + 100 - ny * laneHalf);
    bctx.closePath();

    const laneGrad = bctx.createLinearGradient(0, height, width, 0);
    laneGrad.addColorStop(0, '#3a3931');
    laneGrad.addColorStop(0.5, '#46453c');
    laneGrad.addColorStop(1, '#383730');
    bctx.fillStyle = laneGrad;
    bctx.fill();

    // Lane stone borders
    bctx.lineWidth = 6;
    bctx.strokeStyle = 'rgba(24, 28, 24, 0.75)';
    bctx.stroke();

    // Stone tiles pattern inside MID lane
    bctx.clip();
    bctx.strokeStyle = 'rgba(20, 22, 18, 0.28)';
    bctx.lineWidth = 2;
    const step = 64;
    for (let t = -width; t < width * 2; t += step) {
      bctx.beginPath();
      bctx.moveTo(t, 0);
      bctx.lineTo(t + height, height);
      bctx.stroke();

      bctx.beginPath();
      bctx.moveTo(t, height);
      bctx.lineTo(t + height, 0);
      bctx.stroke();
    }

    // Center MID lane circle / crest
    const cx = width / 2;
    const cy = height / 2 - 20;
    bctx.strokeStyle = 'rgba(200, 170, 110, 0.14)';
    bctx.lineWidth = 3;
    bctx.beginPath();
    bctx.arc(cx, cy, 95, 0, Math.PI * 2);
    bctx.stroke();
    bctx.beginPath();
    bctx.arc(cx, cy, 62, 0, Math.PI * 2);
    bctx.stroke();
    bctx.restore();

    // Jungle Cliffs / Walls on top-left and bottom-right corners
    drawCliffCluster(bctx, width * 0.14, height * 0.18, 125);
    drawCliffCluster(bctx, width * 0.86, height * 0.82, 130);

    // Side Bushes (MID lane bushes)
    drawBush(bctx, width * 0.31, height * 0.28, 52, 28, -0.5);
    drawBush(bctx, width * 0.69, height * 0.68, 54, 28, -0.5);

    // Blue Side MID Outer Tower (bottom-left of Ashe)
    drawOuterTower(bctx, width * 0.26, height * 0.69, 'blue');
  }

  function drawCliffCluster(bctx, cx, cy, size) {
    bctx.save();
    bctx.fillStyle = '#141e18';
    bctx.strokeStyle = '#2d3d31';
    bctx.lineWidth = 4;
    bctx.beginPath();
    bctx.ellipse(cx, cy, size, size * 0.68, -0.4, 0, Math.PI * 2);
    bctx.fill();
    bctx.stroke();

    bctx.fillStyle = '#1d2b22';
    bctx.beginPath();
    bctx.ellipse(cx - 12, cy - 10, size * 0.72, size * 0.45, -0.4, 0, Math.PI * 2);
    bctx.fill();
    bctx.restore();
  }

  function drawBush(bctx, cx, cy, rx, ry, angle) {
    bctx.save();
    bctx.translate(cx, cy);
    bctx.rotate(angle);
    bctx.fillStyle = 'rgba(20, 48, 22, 0.88)';
    bctx.strokeStyle = '#3c7a3e';
    bctx.lineWidth = 2;
    bctx.beginPath();
    bctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    bctx.fill();
    bctx.stroke();

    // Grass tufts
    bctx.fillStyle = '#4e9a4f';
    for (let i = -3; i <= 3; i++) {
      bctx.beginPath();
      bctx.arc(i * 11, (i % 2) * 5 - 3, 7, 0, Math.PI * 2);
      bctx.fill();
    }
    bctx.restore();
  }

  function drawOuterTower(bctx, tx, ty, side) {
    bctx.save();

    // Tower attack range subtle indicator
    bctx.strokeStyle = side === 'blue' ? 'rgba(65, 165, 245, 0.16)' : 'rgba(235, 80, 80, 0.16)';
    bctx.lineWidth = 2;
    bctx.setLineDash([8, 8]);
    bctx.beginPath();
    bctx.arc(tx, ty, 195, 0, Math.PI * 2);
    bctx.stroke();
    bctx.setLineDash([]);

    // Tower base shadow
    bctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    bctx.beginPath();
    bctx.ellipse(tx + 6, ty + 14, 42, 26, 0, 0, Math.PI * 2);
    bctx.fill();

    // Pedestal
    bctx.fillStyle = '#454a54';
    bctx.strokeStyle = '#252930';
    bctx.lineWidth = 3;
    bctx.beginPath();
    bctx.ellipse(tx, ty + 6, 36, 22, 0, 0, Math.PI * 2);
    bctx.fill();
    bctx.stroke();

    // Tower pillar
    const pillarGrad = bctx.createLinearGradient(tx - 24, ty - 55, tx + 24, ty);
    pillarGrad.addColorStop(0, '#6a7382');
    pillarGrad.addColorStop(1, '#323741');
    bctx.fillStyle = pillarGrad;
    bctx.beginPath();
    bctx.moveTo(tx - 22, ty + 4);
    bctx.lineTo(tx - 16, ty - 48);
    bctx.lineTo(tx + 16, ty - 48);
    bctx.lineTo(tx + 22, ty + 4);
    bctx.closePath();
    bctx.fill();
    bctx.stroke();

    // Glowing crystal
    const crystalColor = side === 'blue' ? '#4cc9f0' : '#ff4d6d';
    const glow = bctx.createRadialGradient(tx, ty - 56, 3, tx, ty - 56, 30);
    glow.addColorStop(0, 'rgba(130, 230, 255, 0.95)');
    glow.addColorStop(0.5, 'rgba(76, 201, 240, 0.35)');
    glow.addColorStop(1, 'rgba(76, 201, 240, 0)');
    bctx.fillStyle = glow;
    bctx.beginPath();
    bctx.arc(tx, ty - 56, 30, 0, Math.PI * 2);
    bctx.fill();

    bctx.fillStyle = crystalColor;
    bctx.beginPath();
    bctx.moveTo(tx, ty - 74);
    bctx.lineTo(tx + 10, ty - 56);
    bctx.lineTo(tx, ty - 42);
    bctx.lineTo(tx - 10, ty - 56);
    bctx.closePath();
    bctx.fill();

    // Tower HP bar
    bctx.fillStyle = 'rgba(0,0,0,0.75)';
    bctx.fillRect(tx - 34, ty - 88, 68, 8);
    bctx.fillStyle = '#3b9eff';
    bctx.fillRect(tx - 33, ty - 87, 66, 6);

    bctx.restore();
  }

  // Spawn Malphite at a random safe distance around Ashe
  function spawnMalphite() {
    const isMobile = width <= 640;
    const minDist = Math.min(width, height) * (isMobile ? 0.25 : 0.28);
    const maxDist = Math.min(width, height) * (isMobile ? 0.42 : 0.43);
    const marginX = isMobile ? 42 : 70;
    const marginTop = isMobile ? 105 : 75;
    const marginBottom = isMobile ? 115 : 145; // Avoid bottom HUD

    let mx = ashe.x + Math.min(220, width * 0.35);
    let my = ashe.y - Math.min(160, height * 0.22);

    for (let attempt = 0; attempt < 30; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = minDist + Math.random() * (maxDist - minDist);
      const cx = ashe.x + Math.cos(angle) * dist;
      const cy = ashe.y + Math.sin(angle) * dist;

      if (
        cx >= marginX &&
        cx <= width - marginX &&
        cy >= marginTop &&
        cy <= height - marginBottom
      ) {
        mx = cx;
        my = cy;
        break;
      }
    }

    const actualDist = Math.hypot(mx - ashe.x, my - ashe.y);
    const denom = Math.max(1, maxDist - minDist);
    malphite.distRatio = Math.max(0, Math.min(1, (actualDist - minDist) / denom));

    malphite.x = mx;
    malphite.y = my;
    malphite.startX = mx;
    malphite.startY = my;
    malphite.targetX = ashe.x;
    malphite.targetY = ashe.y;
    malphite.angle = Math.atan2(ashe.y - my, ashe.x - mx);
    malphite.progress = 0;
    malphite.ulting = false;
    malphite.impacted = false;
    malphite.scale = 1;
  }

  function resetRound() {
    ashe.x = width / 2;
    ashe.y = height / 2 - 20;
    ashe.z = 0;
    ashe.vz = 0;
    ashe.rot = 0;
    ashe.hp = ashe.maxHp;
    ashe.flashUsed = false;
    ashe.alive = true;

    updateFlashHud(false);
    updateHpHud(ashe.hp, ashe.maxHp);

    particles = [];
    rings = [];
    craters = [];
    pings = [];
    flashBeams = [];
    shakeTime = 0;
    grayOverlayAlpha = 0;

    spawnMalphite();
  }

  function startRound() {
    ensureAudio();
    resetRound();

    if (streak === 0 || !activeRun || activeRun.difficulty !== difficulty) {
      beginServerRun(difficulty);
    }

    overlay.classList.remove('visible');
    statusBanner.classList.remove('hidden');
    statusText.textContent = 'マルファイトがこちらを睨んでいる… (F / D / 画面タップで待機)';

    // Random timing within 5 seconds (0.9s to 4.9s)
    ultDelayMs = 900 + Math.random() * 4000;
    stateTimer = 0;
    roundEndDelay = 0;
    gameState = 'waiting';
  }

  function updateFlashHud(used) {
    if (used) {
      btnFlashD.classList.add('used');
      btnFlashF.classList.add('used');
      cdDEl.textContent = '300';
      cdFEl.textContent = '300';
    } else {
      btnFlashD.classList.remove('used');
      btnFlashF.classList.remove('used');
      cdDEl.textContent = '';
      cdFEl.textContent = '';
    }
  }

  function updateHpHud(hp, maxHp) {
    const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    hudHpFill.style.width = `${pct}%`;
    hudHpText.textContent = `${Math.max(0, Math.round(hp))} / ${maxHp}`;
  }

  // Trigger Flash
  function triggerFlash() {
    if (ashe.flashUsed) return;
    if (gameState !== 'waiting' && gameState !== 'r_flying') return;

    ashe.flashUsed = true;
    updateFlashHud(true);
    playSound('flash');

    const oldX = ashe.x;
    const oldY = ashe.y;

    // Determine flash direction:
    // If mouse moved recently, flash toward mouse; otherwise flash perpendicular/away from Malphite
    let dirAngle;
    const mdx = mouse.x - oldX;
    const mdy = mouse.y - oldY;
    if (mouse.active && Math.hypot(mdx, mdy) > 18) {
      dirAngle = Math.atan2(mdy, mdx);
    } else {
      // Auto safe direction: perpendicular to Malphite's charge
      const perp = malphite.angle + (Math.random() < 0.5 ? Math.PI / 2 : -Math.PI / 2);
      dirAngle = perp;
    }

    const flashDist = Math.min(170, Math.max(115, Math.min(width, height) * 0.34));
    let newX = oldX + Math.cos(dirAngle) * flashDist;
    let newY = oldY + Math.sin(dirAngle) * flashDist;

    // Clamp inside playable viewport
    const clampMarginX = width <= 640 ? 32 : 45;
    const clampTop = width <= 640 ? 96 : 55;
    const clampBottom = width <= 640 ? 105 : 135;
    newX = Math.max(clampMarginX, Math.min(width - clampMarginX, newX));
    newY = Math.max(clampTop, Math.min(height - clampBottom, newY));

    ashe.x = newX;
    ashe.y = newY;

    // Spawn LoL-authentic Golden Flash VFX at origin & destination
    spawnFlashEffects(oldX, oldY, newX, newY);

    if (gameState === 'waiting') {
      // Early Flash! (Failing by wasting Flash before Malphite casts R)
      statusText.textContent = 'あっ！！まだRを撃っていません！';
      completedRunStreak = streak;
      completedRunBestMs = runBestMs;
      completedRun = activeRun;
      activeRun = null;
      streak = 0;
      runBestMs = null;
      statStreakEl.textContent = streak;

      setTimeout(() => {
        spawnMissingPing(oldX, oldY - 45);
        playSound('ping');
      }, 220);
      setTimeout(() => {
        spawnMissingPing(newX + 20, newY - 55);
        playSound('ping');
      }, 420);

      gameState = 'resolving';
      roundEndDelay = 0.85;
      pendingOutcome = { type: 'early' };
    } else if (gameState === 'r_flying') {
      // Record reaction time!
      const reaction = Math.round(performance.now() - ultCastTime);
      lastMs = reaction;
      statLastEl.textContent = `${reaction} ms`;
    }
  }

  let pendingOutcome = null;

  function spawnFlashEffects(ox, oy, nx, ny) {
    // Origin golden pillar & afterimage
    flashBeams.push({ x: ox, y: oy, life: 0.35, maxLife: 0.35, type: 'origin' });
    flashBeams.push({ x: nx, y: ny, life: 0.4, maxLife: 0.4, type: 'dest' });

    // Expanding golden rings
    rings.push({ x: ox, y: oy, r: 8, maxR: 65, color: '#ffe169', life: 0.32, maxLife: 0.32, lineWidth: 4 });
    rings.push({ x: nx, y: ny, r: 10, maxR: 78, color: '#fff3b0', life: 0.38, maxLife: 0.38, lineWidth: 5 });

    // Golden sparkles at origin
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 40 + Math.random() * 140;
      particles.push({
        x: ox,
        y: oy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 30,
        size: 2.5 + Math.random() * 3.5,
        color: i % 2 === 0 ? '#ffe169' : '#fff8d6',
        life: 0.3 + Math.random() * 0.2,
        maxLife: 0.5,
      });
    }

    // Golden burst at destination
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 180;
      particles.push({
        x: nx,
        y: ny,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        size: 3 + Math.random() * 4,
        color: i % 3 === 0 ? '#ffffff' : '#ffd166',
        life: 0.35 + Math.random() * 0.25,
        maxLife: 0.6,
      });
    }
  }

  function spawnMissingPing(x, y) {
    pings.push({ x, y, life: 1.4, maxLife: 1.4 });
  }

  function startMalphiteUlt() {
    gameState = 'r_flying';
    malphite.ulting = true;
    malphite.startX = malphite.x;
    malphite.startY = malphite.y;
    malphite.targetX = ashe.x;
    malphite.targetY = ashe.y;
    malphite.angle = Math.atan2(malphite.targetY - malphite.startY, malphite.targetX - malphite.startX);

    const diffCfg = DIFFICULTIES[difficulty] || DIFFICULTIES.ranked;
    const ratio = typeof malphite.distRatio === 'number' ? malphite.distRatio : 0.5;
    malphite.durationMs = Math.round(
      diffCfg.minTravelMs + ratio * (diffCfg.maxTravelMs - diffCfg.minTravelMs)
    );
    malphite.progress = 0;

    ultCastTime = performance.now();
    statusText.textContent = 'UNSTOPPABLE FORCE!! 今だ！';
    playSound('malphite_r');
  }

  function handleMalphiteImpact() {
    malphite.ulting = false;
    malphite.impacted = true;
    malphite.x = malphite.targetX;
    malphite.y = malphite.targetY;
    malphite.scale = 1;

    playSound('impact');
    shakeTime = 0.32;
    shakeIntensity = 12;

    // Ground crater & shockwave
    craters.push({ x: malphite.targetX, y: malphite.targetY, r: malphite.impactRadius, life: 2.5, maxLife: 2.5 });
    rings.push({
      x: malphite.targetX,
      y: malphite.targetY,
      r: 15,
      maxR: malphite.impactRadius * 1.45,
      color: '#ff6b35',
      life: 0.38,
      maxLife: 0.38,
      lineWidth: 6,
    });

    // Rock & dust debris particles
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 80 + Math.random() * 240;
      particles.push({
        x: malphite.targetX,
        y: malphite.targetY,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        size: 3 + Math.random() * 5,
        color: i % 3 === 0 ? '#ff9f1c' : i % 2 === 0 ? '#8d7b68' : '#5c5346',
        life: 0.4 + Math.random() * 0.35,
        maxLife: 0.75,
      });
    }

    // Check if Ashe is hit
    const distToAshe = Math.hypot(ashe.x - malphite.targetX, ashe.y - malphite.targetY);
    const hit = distToAshe < malphite.impactRadius;

    gameState = 'resolving';

    if (hit) {
      // Ashe is knocked up and slain
      ashe.alive = false;
      ashe.vz = 390; // launch upward
      ashe.hp = 0;
      updateHpHud(0, ashe.maxHp);
      playSound('slain');

      completedRunStreak = streak;
      completedRunBestMs = runBestMs;
      completedRun = activeRun;
      activeRun = null;
      streak = 0;
      runBestMs = null;
      statStreakEl.textContent = streak;
      statusText.textContent = '直撃！ノックアップされて倒された…';

      roundEndDelay = 1.05;
      pendingOutcome = { type: 'lose' };
    } else {
      // Ashe dodged!
      streak += 1;
      statStreakEl.textContent = streak;

      if (lastMs !== null && (runBestMs === null || lastMs < runBestMs)) {
        runBestMs = lastMs;
      }
      if (lastMs !== null && (bestMs === null || lastMs < bestMs)) {
        bestMs = lastMs;
        statBestEl.textContent = `${bestMs} ms`;
      }

      reportRoundClearToServer(lastMs);

      statusText.textContent = `DODGED! (${lastMs ?? '--'} ms)`;
      setTimeout(() => {
        spawnMissingPing(malphite.x, malphite.y - 55);
        playSound('ping');
      }, 150);

      roundEndDelay = 0.85;
      pendingOutcome = { type: 'win', reaction: lastMs };
    }
  }

  function showResultOverlay(outcome) {
    gameState = 'ended';
    statusBanner.classList.add('hidden');
    overlay.classList.add('visible');

    overlayBadge.className = 'overlay-badge';
    reactionDisplay.classList.add('hidden');
    jokeQuoteEl.classList.remove('hidden');

    if (outcome.type === 'win') {
      overlayBadge.classList.add('win');
      overlayBadge.textContent = `OUTPLAYED! • STREAK ${streak}`;
      overlayTitle.innerHTML = 'DODGED!';
      overlayDesc.innerHTML =
        'マルファイトのRを見事にフラッシュで回避しました！';

      if (outcome.reaction != null) {
        reactionDisplay.classList.remove('hidden');
        reactionMsEl.textContent = `${outcome.reaction} ms`;
      }
      jokeQuoteEl.textContent = WIN_JOKES[Math.floor(Math.random() * WIN_JOKES.length)];
      startBtn.innerHTML = 'NEXT ROUND <span class="btn-hint">[SPACE]</span>';
    } else if (outcome.type === 'lose') {
      overlayBadge.classList.add('lose');
      overlayBadge.textContent = 'YOU HAVE BEEN SLAIN';
      overlayTitle.innerHTML = 'KNOCKED UP!';
      overlayDesc.innerHTML =
        'マルファイトのRが直撃しました。次は着弾前に <kbd>F</kbd> または <kbd>D</kbd> を押そう！';
      jokeQuoteEl.textContent = LOSE_JOKES[Math.floor(Math.random() * LOSE_JOKES.length)];
      startBtn.innerHTML = 'RETRY <span class="btn-hint">[SPACE]</span>';
    } else if (outcome.type === 'early') {
      overlayBadge.classList.add('lose');
      overlayBadge.textContent = 'WASTED FLASH';
      overlayTitle.innerHTML = 'EARLY FLASH!';
      overlayDesc.innerHTML =
        'マルファイトがRを撃つ前にフラッシュを使ってしまいました！';
      jokeQuoteEl.textContent = EARLY_JOKES[Math.floor(Math.random() * EARLY_JOKES.length)];
      startBtn.innerHTML = 'RETRY <span class="btn-hint">[SPACE]</span>';
    }

    // Show score submission form when the player achieved at least 1 dodge
    activeSubmittableStreak = outcome.type === 'win' ? streak : completedRunStreak;
    activeSubmittableBestMs = outcome.type === 'win' ? runBestMs : completedRunBestMs;
    activeSubmittableRun = outcome.type === 'win' ? activeRun : completedRun;

    submitFeedbackEl.classList.add('hidden');
    submitFeedbackEl.classList.remove('error');
    submitScoreBtn.disabled = false;

    if (activeSubmittableStreak >= 1) {
      submitStreakCountEl.textContent = activeSubmittableStreak;
      const savedName = (localStorage.getItem(STORAGE_NAME_KEY) || '').trim();
      if (savedName && !playerNameInput.value) {
        playerNameInput.value = savedName;
      }
      submitScoreBox.classList.remove('hidden');

      const isFail = outcome.type === 'lose' || outcome.type === 'early';
      const autoSubmitEnabled = localStorage.getItem(STORAGE_AUTO_SUBMIT_KEY) === '1';
      if (isFail && autoSubmitEnabled && playerNameInput.value.trim()) {
        submitCurrentScore({ isAuto: true });
      }
    } else {
      submitScoreBox.classList.add('hidden');
    }
  }

  // Update loop
  let lastTime = performance.now();

  function update(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    ashe.breathePhase += dt * 3;
    malphite.breathePhase += dt * 2.2;

    if (shakeTime > 0) {
      shakeTime = Math.max(0, shakeTime - dt);
    }

    if (!ashe.alive) {
      grayOverlayAlpha = Math.min(0.48, grayOverlayAlpha + dt * 0.9);
      if (ashe.z > 0 || ashe.vz !== 0) {
        ashe.z += ashe.vz * dt;
        ashe.vz -= 980 * dt;
        ashe.rot += dt * 8;
        if (ashe.z <= 0) {
          ashe.z = 0;
          ashe.vz = 0;
        }
      }
    }

    if (gameState === 'waiting') {
      stateTimer += dt * 1000;
      if (stateTimer >= ultDelayMs) {
        startMalphiteUlt();
      }
    } else if (gameState === 'r_flying') {
      malphite.progress += (dt * 1000) / malphite.durationMs;
      const p = Math.min(1, malphite.progress);

      // Ease-out / aggressive lunge curve
      malphite.x = malphite.startX + (malphite.targetX - malphite.startX) * p;
      malphite.y = malphite.startY + (malphite.targetY - malphite.startY) * p;
      malphite.scale = 1 + Math.sin(p * Math.PI) * 0.35;

      // Trail particles behind Malphite
      for (let i = 0; i < 2; i++) {
        particles.push({
          x: malphite.x - Math.cos(malphite.angle) * 20 + (Math.random() - 0.5) * 22,
          y: malphite.y - Math.sin(malphite.angle) * 20 + (Math.random() - 0.5) * 22,
          vx: -Math.cos(malphite.angle) * 60 + (Math.random() - 0.5) * 40,
          vy: -Math.sin(malphite.angle) * 60 + (Math.random() - 0.5) * 40,
          size: 4 + Math.random() * 5,
          color: Math.random() < 0.4 ? '#ff7b00' : '#7f6e5d',
          life: 0.25,
          maxLife: 0.25,
        });
      }

      if (p >= 1) {
        handleMalphiteImpact();
      }
    } else if (gameState === 'resolving') {
      roundEndDelay -= dt;
      if (roundEndDelay <= 0 && pendingOutcome) {
        const out = pendingOutcome;
        pendingOutcome = null;
        showResultOverlay(out);
      }
    }

    // Update particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.life -= dt;
      if (pt.life <= 0) particles.splice(i, 1);
    }

    // Update rings
    for (let i = rings.length - 1; i >= 0; i--) {
      const rg = rings[i];
      rg.life -= dt;
      const t = 1 - rg.life / rg.maxLife;
      rg.r = rg.maxR * t;
      if (rg.life <= 0) rings.splice(i, 1);
    }

    // Update flash beams
    for (let i = flashBeams.length - 1; i >= 0; i--) {
      flashBeams[i].life -= dt;
      if (flashBeams[i].life <= 0) flashBeams.splice(i, 1);
    }

    // Update craters
    for (let i = craters.length - 1; i >= 0; i--) {
      craters[i].life -= dt;
      if (craters[i].life <= 0) craters.splice(i, 1);
    }

    // Update pings
    for (let i = pings.length - 1; i >= 0; i--) {
      pings[i].life -= dt;
      if (pings[i].life <= 0) pings.splice(i, 1);
    }

    draw();
    requestAnimationFrame(update);
  }

  function draw() {
    ctx.save();

    // Screen shake
    if (shakeTime > 0) {
      const mag = shakeIntensity * (shakeTime / 0.32);
      ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
    }

    // Cached Summoner's Rift background
    if (bgCanvas) {
      ctx.drawImage(bgCanvas, 0, 0, width, height);
    }

    // Ground craters
    for (const cr of craters) {
      const alpha = Math.min(1, cr.life / 1.0) * 0.75;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(20, 15, 10, 0.7)';
      ctx.beginPath();
      ctx.ellipse(cr.x, cr.y, cr.r * 0.85, cr.r * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#ff6b35';
      ctx.lineWidth = 2;
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2 + 0.3;
        ctx.beginPath();
        ctx.moveTo(cr.x, cr.y);
        ctx.lineTo(cr.x + Math.cos(a) * cr.r * 0.9, cr.y + Math.sin(a) * cr.r * 0.65);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Malphite R AoE indicator on target ground
    if (malphite.ulting) {
      ctx.save();
      ctx.fillStyle = 'rgba(230, 57, 70, 0.22)';
      ctx.strokeStyle = 'rgba(255, 90, 95, 0.9)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(malphite.targetX, malphite.targetY, malphite.impactRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Line indicator from Malphite to target
      ctx.strokeStyle = 'rgba(255, 110, 60, 0.45)';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(malphite.x, malphite.y);
      ctx.lineTo(malphite.targetX, malphite.targetY);
      ctx.stroke();
      ctx.restore();
    }

    // Flash beams
    for (const fb of flashBeams) {
      const a = fb.life / fb.maxLife;
      ctx.save();
      ctx.globalAlpha = a;
      const grad = ctx.createLinearGradient(fb.x, fb.y - 110, fb.x, fb.y + 10);
      grad.addColorStop(0, 'rgba(255, 243, 176, 0)');
      grad.addColorStop(0.5, 'rgba(255, 225, 105, 0.75)');
      grad.addColorStop(1, 'rgba(255, 200, 60, 0.95)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(fb.x, fb.y - 35, 22 * a + 8, 65, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Expanding rings
    for (const rg of rings) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, rg.life / rg.maxLife);
      ctx.strokeStyle = rg.color;
      ctx.lineWidth = rg.lineWidth;
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Draw Ashe & Malphite sorted by Y for depth
    if (ashe.y <= malphite.y) {
      drawAshe();
      drawMalphite();
    } else {
      drawMalphite();
      drawAshe();
    }

    // Particles
    for (const pt of particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Missing Pings ("?")
    for (const pg of pings) {
      const a = Math.min(1, pg.life / 0.35);
      const bob = Math.sin((1.4 - pg.life) * 8) * 3;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(20, 20, 15, 0.85)';
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(pg.x, pg.y + bob, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffe169';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', pg.x, pg.y + bob + 1);
      ctx.restore();
    }

    // Grayscale/desaturate tint when slain
    if (grayOverlayAlpha > 0) {
      ctx.fillStyle = `rgba(12, 16, 22, ${grayOverlayAlpha})`;
      ctx.fillRect(0, 0, width, height);
    }

    ctx.restore();
  }

  function drawAshe() {
    const x = ashe.x;
    const y = ashe.y - ashe.z;
    const breathe = Math.sin(ashe.breathePhase) * 1.5;

    ctx.save();

    // Ground shadow
    const shadowScale = Math.max(0.4, 1 - ashe.z / 220);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.ellipse(ashe.x, ashe.y + 18, 20 * shadowScale, 10 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Player selection ring
    if (ashe.alive) {
      ctx.strokeStyle = 'rgba(72, 202, 228, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(ashe.x, ashe.y + 16, 24, 12, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.translate(x, y + breathe);
    ctx.rotate(ashe.rot);

    // Blue cape
    ctx.fillStyle = '#1d4e89';
    ctx.strokeStyle = '#0b1d36';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-14, -6);
    ctx.lineTo(14, -6);
    ctx.lineTo(18, 16);
    ctx.lineTo(-18, 16);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Torso / armor
    ctx.fillStyle = '#2b6cb0';
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();

    // Hood & white hair
    ctx.fillStyle = '#1a365d';
    ctx.beginPath();
    ctx.arc(0, -12, 11, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#edf2f7';
    ctx.beginPath();
    ctx.arc(0, -11, 7, 0, Math.PI * 2);
    ctx.fill();

    // Frost Bow
    ctx.strokeStyle = '#90e0ef';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(10, -2, 15, -Math.PI * 0.42, Math.PI * 0.42);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(220, 248, 255, 0.8)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(13, -16);
    ctx.lineTo(13, 12);
    ctx.stroke();

    ctx.restore();

    // Overhead HP Bar (Ally Green)
    drawChampionBar(x, y - 38, 'Ashe', ashe.hp / ashe.maxHp, true);
  }

  function drawMalphite() {
    const x = malphite.x;
    const y = malphite.y;
    const breathe = malphite.ulting ? 0 : Math.sin(malphite.breathePhase) * 1.8;

    ctx.save();

    // Shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.beginPath();
    ctx.ellipse(x, y + 24, 34 * malphite.scale, 16 * malphite.scale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Red enemy ring
    ctx.strokeStyle = malphite.ulting ? '#ff4d6d' : 'rgba(230, 57, 70, 0.75)';
    ctx.lineWidth = malphite.ulting ? 3.5 : 2;
    ctx.beginPath();
    ctx.ellipse(x, y + 22, 36 * malphite.scale, 17 * malphite.scale, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.translate(x, y + breathe);
    ctx.scale(malphite.scale, malphite.scale);

    // Ulting aura glow
    if (malphite.ulting) {
      const aura = ctx.createRadialGradient(0, 0, 10, 0, 0, 52);
      aura.addColorStop(0, 'rgba(255, 120, 40, 0.75)');
      aura.addColorStop(1, 'rgba(255, 60, 20, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, 0, 52, 0, Math.PI * 2);
      ctx.fill();
    }

    // Massive rock shoulders & body
    ctx.fillStyle = '#5c5346';
    ctx.strokeStyle = '#2b2620';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-28, 6);
    ctx.lineTo(-24, -18);
    ctx.lineTo(-8, -28);
    ctx.lineTo(10, -28);
    ctx.lineTo(26, -16);
    ctx.lineTo(28, 8);
    ctx.lineTo(14, 22);
    ctx.lineTo(-14, 22);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Rock highlight facets
    ctx.fillStyle = '#7d705f';
    ctx.beginPath();
    ctx.moveTo(-18, -16);
    ctx.lineTo(0, -24);
    ctx.lineTo(14, -12);
    ctx.lineTo(0, 4);
    ctx.closePath();
    ctx.fill();

    // Glowing magma cracks / eyes
    ctx.fillStyle = malphite.ulting ? '#ffbe0b' : '#ff5400';
    ctx.beginPath();
    ctx.arc(-6, -4, 3.2, 0, Math.PI * 2);
    ctx.arc(7, -4, 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    drawChampionBar(x, y - 48 * malphite.scale, 'Malphite', 1, false);
  }

  function drawChampionBar(x, y, name, hpRatio, isAlly) {
    ctx.save();
    const barW = 74;
    const barH = 9;
    const left = x - barW / 2;

    // Name
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#000';
    ctx.fillText(name, x + 1, y - 5);
    ctx.fillStyle = isAlly ? '#a8e6ff' : '#ffb3b8';
    ctx.fillText(name, x, y - 6);

    // Bar background
    ctx.fillStyle = '#0b0e14';
    ctx.fillRect(left - 1, y - 1, barW + 2, barH + 2);

    // HP Fill
    ctx.fillStyle = isAlly ? '#2ecc71' : '#e63946';
    ctx.fillRect(left, y, barW * Math.max(0, hpRatio), barH);

    // Level badge
    ctx.fillStyle = '#141d2b';
    ctx.strokeStyle = '#c8aa6e';
    ctx.lineWidth = 1;
    ctx.fillRect(left - 16, y - 2, 14, 13);
    ctx.strokeRect(left - 16, y - 2, 14, 13);

    ctx.fillStyle = '#f0e6d2';
    ctx.font = 'bold 9px sans-serif';
    ctx.fillText('11', left - 9, y + 8);
    ctx.restore();
  }

  // Leaderboard API helpers
  function getApiBaseUrl() {
    if (window.location.protocol === 'file:') {
      return null;
    }
    return '';
  }

  function readLocalLeaderboard() {
    try {
      const raw = localStorage.getItem(STORAGE_LOCAL_LB_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeLocalLeaderboard(entries) {
    localStorage.setItem(STORAGE_LOCAL_LB_KEY, JSON.stringify(entries.slice(0, 100)));
  }

  function sortLeaderboardEntries(entries) {
    return [...entries].sort((a, b) => {
      if (b.streak !== a.streak) return b.streak - a.streak;
      const aMs = typeof a.bestReactionMs === 'number' ? a.bestReactionMs : Number.MAX_SAFE_INTEGER;
      const bMs = typeof b.bestReactionMs === 'number' ? b.bestReactionMs : Number.MAX_SAFE_INTEGER;
      return aMs - bMs;
    });
  }

  function renderLeaderboardRows(entries) {
    lbTbody.innerHTML = '';
    if (!entries || entries.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.className = 'lb-empty';
      td.textContent = 'まだ記録がありません。最初の挑戦者になろう！';
      tr.appendChild(td);
      lbTbody.appendChild(tr);
      return;
    }

    entries.forEach((entry, idx) => {
      const tr = document.createElement('tr');
      const rank = idx + 1;

      const tdRank = document.createElement('td');
      tdRank.textContent = rank === 1 ? '🥇 1' : rank === 2 ? '🥈 2' : rank === 3 ? '🥉 3' : String(rank);
      if (rank <= 3) tdRank.className = `lb-rank-${rank}`;

      const tdName = document.createElement('td');
      tdName.textContent = entry.name;

      const tdStreak = document.createElement('td');
      tdStreak.textContent = `${entry.streak} 連続`;
      tdStreak.className = 'lb-streak-val';

      const tdMs = document.createElement('td');
      tdMs.textContent = typeof entry.bestReactionMs === 'number' ? `${entry.bestReactionMs} ms` : '--';

      const tdDiff = document.createElement('td');
      tdDiff.textContent = DIFFICULTIES[entry.difficulty]?.label || entry.difficulty;

      tr.append(tdRank, tdName, tdStreak, tdMs, tdDiff);
      lbTbody.appendChild(tr);
    });
  }

  async function fetchLeaderboard(diff = activeLbDifficulty) {
    const baseUrl = getApiBaseUrl();
    if (baseUrl !== null) {
      try {
        const res = await fetch(`${baseUrl}/api/leaderboard?difficulty=${encodeURIComponent(diff)}&limit=20`);
        if (!res.ok) throw new Error('API Error');
        const data = await res.json();
        backendStatusEl.textContent = '🟢 オンラインランキング接続中（仲間と共有）';
        renderLeaderboardRows(data.entries || []);
        return;
      } catch {
        // Fallback to local
      }
    }

    backendStatusEl.textContent = '🟡 オフラインモード（このブラウザにのみ保存）';
    let local = readLocalLeaderboard();
    if (diff !== 'all') {
      local = local.filter((e) => e.difficulty === diff);
    }
    renderLeaderboardRows(sortLeaderboardEntries(local).slice(0, 20));
  }

  async function hmacSha256Hex(keyString, message) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('Web Crypto API is unavailable');
    }
    const enc = new TextEncoder();
    const key = await window.crypto.subtle.importKey(
      'raw',
      enc.encode(keyString),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sigBuf = await window.crypto.subtle.sign('HMAC', key, enc.encode(message));
    return Array.from(new Uint8Array(sigBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function beginServerRun(diff) {
    const baseUrl = getApiBaseUrl();
    if (baseUrl === null) {
      activeRun = null;
      return;
    }

    const runObj = {
      runId: null,
      sessionKey: null,
      difficulty: diff,
      seq: 0,
      pendingPromise: null,
    };
    activeRun = runObj;

    runObj.pendingPromise = fetch(`${baseUrl}/api/run/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ difficulty: diff }),
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Run start failed'))))
      .then((data) => {
        runObj.runId = data.runId;
        runObj.sessionKey = data.sessionKey;
      })
      .catch(() => {
        // Network offline or server unreachable; fallback will apply on submit
        if (activeRun === runObj) activeRun = null;
      });
  }

  function reportRoundClearToServer(reactionMs) {
    const runObj = activeRun;
    const baseUrl = getApiBaseUrl();
    if (!runObj || baseUrl === null) return;

    const ms = Math.max(40, Math.min(2500, Math.round(reactionMs || 250)));
    const prev = runObj.pendingPromise || Promise.resolve();

    runObj.pendingPromise = prev
      .then(async () => {
        if (!runObj.runId || !runObj.sessionKey) return;
        const nextSeq = runObj.seq + 1;
        const sig = await hmacSha256Hex(
          runObj.sessionKey,
          `${runObj.runId}:clear:${nextSeq}:${ms}`
        );
        const res = await fetch(`${baseUrl}/api/run/clear`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            runId: runObj.runId,
            seq: nextSeq,
            reactionMs: ms,
            sig,
          }),
        });
        if (res.ok) {
          runObj.seq = nextSeq;
        }
      })
      .catch(() => {});
  }

  async function submitCurrentScore(options = {}) {
    const isAuto = Boolean(options && options.isAuto);
    const name = playerNameInput.value.trim();
    if (!name) {
      submitFeedbackEl.textContent = 'サモナー名を入力してください。';
      submitFeedbackEl.className = 'submit-feedback error';
      return;
    }
    if (activeSubmittableStreak < 1) return;

    localStorage.setItem(STORAGE_NAME_KEY, name);
    localStorage.setItem(STORAGE_AUTO_SUBMIT_KEY, '1');
    submitScoreBtn.disabled = true;
    submitFeedbackEl.className = 'submit-feedback';
    submitFeedbackEl.textContent = isAuto
      ? `🔄 「${name}」の記録（${activeSubmittableStreak}連続）を自動登録中…`
      : '登録中…';

    const payload = {
      name,
      streak: activeSubmittableStreak,
      bestReactionMs: activeSubmittableBestMs,
      difficulty,
    };

    const baseUrl = getApiBaseUrl();
    const runObj = activeSubmittableRun;
    if (baseUrl !== null) {
      try {
        if (runObj && runObj.pendingPromise) {
          await runObj.pendingPromise;
        }
        if (!runObj || !runObj.runId || !runObj.sessionKey) {
          throw new Error('サーバーの検証セッションが見つかりません（ページを再読み込みしてください）。');
        }

        const sig = await hmacSha256Hex(runObj.sessionKey, `${runObj.runId}:submit:${name}`);
        const res = await fetch(`${baseUrl}/api/leaderboard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            runId: runObj.runId,
            name,
            sig,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '登録に失敗しました');

        // Keep activeRun & streak intact if the player is still in an ongoing winning streak
        if (activeRun !== runObj) {
          activeSubmittableRun = null;
        }

        const diffLabel = DIFFICULTIES[data.entry?.difficulty || difficulty]?.label || difficulty;
        const rankText = `${diffLabel} 現在の順位: ${data.rank ?? '-'}位`;

        if (data.isNewRecord) {
          submitFeedbackEl.textContent = isAuto
            ? `✅ 自動登録完了！（${rankText}）`
            : `✅ 登録完了！（${rankText}）`;
        } else {
          submitFeedbackEl.textContent = `✅ 過去の最高記録（${data.entry.streak}連続 / ${rankText}）を維持しました！`;
        }
        return;
      } catch (err) {
        if (err.message && err.message !== 'Failed to fetch') {
          submitFeedbackEl.textContent = err.message;
          submitFeedbackEl.className = 'submit-feedback error';
          submitScoreBtn.disabled = false;
          return;
        }
      }
    }

    // Fallback to localStorage
    const local = readLocalLeaderboard();
    const idx = local.findIndex(
      (e) => e.name.toLowerCase() === name.toLowerCase() && e.difficulty === difficulty
    );
    const now = new Date().toISOString();
    let localNewRecord = true;
    if (idx !== -1) {
      const prev = local[idx];
      const prevMs = typeof prev.bestReactionMs === 'number' ? prev.bestReactionMs : Number.MAX_SAFE_INTEGER;
      const newMs = typeof payload.bestReactionMs === 'number' ? payload.bestReactionMs : Number.MAX_SAFE_INTEGER;
      if (payload.streak > prev.streak || (payload.streak === prev.streak && newMs < prevMs)) {
        local[idx] = { ...payload, updatedAt: now };
      } else {
        localNewRecord = false;
      }
    } else {
      local.push({ ...payload, updatedAt: now });
    }
    const sortedLocal = sortLeaderboardEntries(local);
    writeLocalLeaderboard(sortedLocal);
    const localDiffEntries = sortedLocal.filter((e) => e.difficulty === difficulty);
    const localRank =
      localDiffEntries.findIndex((e) => e.name.toLowerCase() === name.toLowerCase()) + 1;
    const localDiffLabel = DIFFICULTIES[difficulty]?.label || difficulty;
    const localRankText = `${localDiffLabel} 現在の順位: ${localRank > 0 ? localRank : '-'}位`;

    submitFeedbackEl.textContent = localNewRecord
      ? isAuto
        ? `💾 ローカルランキングに自動保存しました（${localRankText}）`
        : `💾 ローカルランキングに保存しました（${localRankText}）`
      : `💾 ローカルの最高記録（${local[idx].streak}連続 / ${localRankText}）を維持しました`;
  }

  function openLeaderboard(initialDiff) {
    if (typeof initialDiff === 'string') {
      activeLbDifficulty = initialDiff;
      lbTabs.forEach((t) => {
        t.classList.toggle('active', t.dataset.lbDiff === activeLbDifficulty);
      });
    }
    leaderboardModal.classList.add('visible');
    fetchLeaderboard(activeLbDifficulty);
  }

  function closeLeaderboard() {
    leaderboardModal.classList.remove('visible');
  }

  // Input listeners
  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
      return;
    }
    if (leaderboardModal.classList.contains('visible')) {
      if (e.key === 'Escape') closeLeaderboard();
      return;
    }
    const key = e.key.toLowerCase();
    if (key === 'f' || key === 'd') {
      e.preventDefault();
      triggerFlash();
    } else if (key === ' ' || key === 'enter') {
      if (gameState === 'idle' || gameState === 'ended') {
        e.preventDefault();
        startRound();
      }
    }
  });

  window.addEventListener('mousemove', (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.active = true;
  });

  // Touch / Pen tap anywhere on canvas to Flash toward tap position
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      e.preventDefault();
      if (leaderboardModal.classList.contains('visible')) return;
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.active = true;
      triggerFlash();
    }
  });

  // Mouse side buttons (Mouse4 / Mouse5: button 3 / 4)
  window.addEventListener('mousedown', (e) => {
    if (e.button === 3 || e.button === 4) {
      e.preventDefault();
      if (!leaderboardModal.classList.contains('visible')) {
        triggerFlash();
      }
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 3 || e.button === 4) {
      e.preventDefault();
    }
  });

  window.addEventListener('auxclick', (e) => {
    if (e.button === 3 || e.button === 4) {
      e.preventDefault();
    }
  });

  btnFlashD.addEventListener('click', triggerFlash);
  btnFlashF.addEventListener('click', triggerFlash);
  startBtn.addEventListener('click', startRound);
  submitScoreBtn.addEventListener('click', () => submitCurrentScore({ isAuto: false }));
  rankingBtn.addEventListener('click', () => openLeaderboard(difficulty));
  overlayRankingBtn.addEventListener('click', () => openLeaderboard(difficulty));
  refreshLeaderboardBtn.addEventListener('click', () => fetchLeaderboard(activeLbDifficulty));
  closeLeaderboardBtn.addEventListener('click', closeLeaderboard);
  leaderboardModal.addEventListener('click', (e) => {
    if (e.target === leaderboardModal) closeLeaderboard();
  });

  lbTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      lbTabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      activeLbDifficulty = tab.dataset.lbDiff;
      fetchLeaderboard(activeLbDifficulty);
    });
  });

  diffBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      diffBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      difficulty = btn.dataset.diff;
    });
  });

  muteBtn.addEventListener('click', () => {
    muted = !muted;
    muteBtn.textContent = muted ? '🔇' : '🔊';
  });

  window.addEventListener('resize', resize);

  // Init
  resize();
  resetRound();
  requestAnimationFrame(update);
})();
