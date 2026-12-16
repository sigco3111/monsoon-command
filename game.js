// 몬순 사령부 M3 — cloud-lab-ko 엔진 배경 + 3D 빌보드 디펜스 프로토타입
import { createCloudRenderer, scene, orbit } from './engine/index.mjs';

const skyCanvas = document.getElementById('sky');
const gCanvas = document.getElementById('game');
const g = gCanvas.getContext('2d');
const ui = {
  wave: document.getElementById('waveTxt'),
  vapor: document.getElementById('vaporTxt'),
  hearts: document.getElementById('heartTxt'),
  msg: document.getElementById('msg'),
  fire: document.getElementById('fireBtn'),
  start: document.getElementById('start'),
  startBtn: document.getElementById('startBtn'),
};

// ---------- 렌더러 ----------
let renderer = null;
const sky = scene({ cloud: 'supercell', lighting: 'storm', seed: 7, wind: 6 });

// 카메라: 프리셋 프레임 + 느린 궤도 드리프트 (디오라마감)
const FOCUS = [0, 3.4, 0], DIST = 15.5, PITCH = 0.10, FOV = 44;
function camera(t) {
  const yaw = Math.sin(t * 0.05) * 0.10;
  return orbit(FOCUS, DIST, yaw, PITCH + Math.sin(t * 0.033) * 0.01, FOV);
}

// 스캔 모드(검사 패스)에서는 구름 캔버스 해상도를 낮춰 GPU 부하를 줄인다
let skyPixelCap = 1_100_000;
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const w = innerWidth, h = innerHeight;
  // 구름 캔버스: 픽셀 상한
  let sw = Math.round(w * dpr), sh = Math.round(h * dpr);
  const px = sw * sh;
  if (px > skyPixelCap) { const k = Math.sqrt(skyPixelCap / px); sw = Math.round(sw * k); sh = Math.round(sh * k); }
  skyCanvas.width = sw; skyCanvas.height = sh;
  gCanvas.width = Math.round(w * dpr); gCanvas.height = Math.round(h * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resize); resize();

// ---------- 3D 투영 ----------
const rad = Math.PI / 180;
function project(cam, p) {
  const f = [Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw) * Math.cos(cam.pitch)];
  const d = [p[0] - cam.position[0], p[1] - cam.position[1], p[2] - cam.position[2]];
  const z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
  if (z < 0.1) return null;
  let r = [f[2], 0, -f[0]];
  const rl = Math.hypot(r[0], r[2]) || 1; r = [r[0] / rl, 0, r[2] / rl];
  const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
  const x = d[0] * r[0] + d[1] * r[1] + d[2] * r[2];
  const y = d[0] * u[0] + d[1] * u[1] + d[2] * u[2];
  const fl = (innerHeight / 2) / Math.tan((cam.fov * rad) / 2);
  return { x: innerWidth / 2 + (x * fl) / z, y: innerHeight / 2 - (y * fl) / z, z };
}

// ---------- 게임 상태 ----------
const S = {
  playing: false, wave: 1, maxWave: 30, vapor: 120, hearts: 3,
  enemies: [], bolts: [], texts: [], spawnQueue: 0, spawnTimer: 0,
  betweenWaves: 2.5, waveActive: false, t: 0,
};

const ISLAND = [0, -1.2, 2.5];
const LANES = [
  { from: [-13, 3.2, 3.5], ctrl: [-6, 4.2, 4.5], name: 'L' },
  { from: [13, 3.0, 3.5], ctrl: [6, 4.0, 4.5], name: 'R' },
];
function lanePos(lane, t) {
  const [x0, y0, z0] = lane.from, [xc, yc, zc] = lane.ctrl, [x1, y1, z1] = ISLAND;
  const a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
  return [a * x0 + b * xc + c * x1, a * y0 + b * yc + c * y1, a * z0 + b * zc + c * z1];
}
function laneDir(lane, t) {
  const e = 0.01, p1 = lanePos(lane, Math.min(1, t + e)), p0 = lanePos(lane, t);
  return [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
}

const TYPES = {
  scout: { hp: 300, speed: 0.055, scale: 0.8, vapor: 25 },
  ship:  { hp: 800, speed: 0.038, scale: 1.0, vapor: 40 },
  heavy: { hp: 2000, speed: 0.026, scale: 1.25, vapor: 70 },
};
function waveComp(w) {
  const q = [];
  const n = 3 + Math.min(7, Math.floor(w * 0.8));
  for (let i = 0; i < n; i++) {
    let ty = 'ship';
    if (w >= 2 && i % 3 === 0) ty = 'scout';
    if (w >= 3 && i % 4 === 3) ty = 'heavy';
    q.push(ty);
  }
  return q;
}

// ---------- 스프라이트 ----------
const shipImg = new Image();
shipImg.src = 'airship.png';
// pixelfx lightning-strike 스프라이트 시트 (240x264 x 91프레임, 33ms, 11열)
const fxImg = new Image();
fxImg.src = 'fx-strike.png';
const FX = { cols: 11, fw: 240, fh: 264, frames: 91, fps: 33 };
// 8방향 행: S, SE, E, NE, N, NW, W, SW / 2프레임
function spriteRow(vx, vz, camYaw) {
  const ang = Math.atan2(vx, -vz) - camYaw; // 0 = 카메라 쪽으로 접근
  let idx = Math.round(ang / (Math.PI / 4)) % 8;
  if (idx < 0) idx += 8;
  return (8 - idx) % 8; // 시트 회전 방향 보정
}

// ---------- 번개(임시 드로잉, M4에서 pixelfx로 교체) ----------
function spawnBolt(from, to, size) {
  // pixelfx 직격 이펙트: 목표 지점 중심으로 스프라이트 시트 재생
  S.bolts.push({ x: to.x, y: to.y, size: size || 200, life: (FX.frames * FX.fps) / 1000, max: (FX.frames * FX.fps) / 1000 });
}

// ---------- 뷰 탭 (엔진 검사 패스) ----------
document.querySelectorAll('.vtab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.vtab').forEach((t) => t.classList.remove('on'));
    tab.classList.add('on');
    sky.pass = Number(tab.dataset.pass) || 0;
    // 스캔 모드 경량화: 진단 패스는 누적 없이 매 프레임 전체를 다시 그려 무겁다
    const cap = sky.pass ? 420_000 : 1_100_000;
    if (cap !== skyPixelCap) { skyPixelCap = cap; resize(); }
  });
});

// ---------- 입력 ----------
let marked = null;
window.__MS = { S, getMarked: () => marked }; // debug/test handle
gCanvas.addEventListener('pointerdown', (ev) => {
  if (!S.playing) return;
  const mx = ev.clientX, my = ev.clientY;
  let best = null, bd = 1e9;
  for (const e of S.enemies) {
    if (!e.scr) continue;
    const r = Math.max(28, 48 * (e.type.scale || 1) * e.depthScale);
    const d = Math.hypot(mx - e.scr.x, my - e.scr.y);
    if (d < r && d < bd) { bd = d; best = e; }
  }
  if (best) { marked = best; pulseText('마킹됨', best.scr.x, best.scr.y - 60, '#ffd27a'); }
});
ui.fire.addEventListener('click', () => {
  if (!S.playing || !marked || marked.dead) return;
  if (S.vapor < 120) { pulseText('수증기 부족', innerWidth / 2, innerHeight * 0.4, '#ff6b70'); return; }
  S.vapor -= 120;
  const from = { x: innerWidth * 0.62, y: innerHeight * 0.30 };
  const to = { x: marked.scr.x, y: marked.scr.y };
  const boltSize = Math.max(240, 96 * (marked.type.scale || 1) * (marked.depthScale || 1) * 3.6);
  spawnBolt(from, to, boltSize);
  marked.hp -= 800;
  if (marked.hp <= 0 && !marked.dead) kill(marked);
  marked = null;
});
function kill(e) {
  e.dead = true; e.fade = 0.6;
  S.vapor += e.type.vapor;
  pulseText(`+${e.type.vapor}`, e.scr.x, e.scr.y - 50, '#7ad9ff');
}
function pulseText(str, x, y, color) { S.texts.push({ str, x, y, color, life: 1.1 }); }

// ---------- 루프 ----------
function startWave() {
  S.spawnQueue = waveComp(S.wave);
  S.spawnTimer = 0; S.waveActive = true;
  ui.msg.style.display = 'block'; ui.msg.textContent = `WAVE ${S.wave}`;
  setTimeout(() => (ui.msg.style.display = 'none'), 1400);
}
function update(dt) {
  if (!S.playing) return;
  if (S.waveActive && S.spawnQueue.length) {
    S.spawnTimer -= dt;
    if (S.spawnTimer <= 0) {
      const ty = S.spawnQueue.shift();
      const lane = LANES[Math.floor(Math.random() * LANES.length)];
      S.enemies.push({ type: TYPES[ty], lane, t: 0, hp: TYPES[ty].hp, dead: false, fade: 0, scr: null, bob: Math.random() * 6 });
      S.spawnTimer = 1.6 - Math.min(0.9, S.wave * 0.03);
    }
  }
  for (const e of S.enemies) {
    if (e.dead) { e.fade -= dt; continue; }
    e.t += e.type.speed * dt * (1 + S.wave * 0.02);
    if (e.t >= 1) {
      e.dead = true; e.fade = 0;
      S.hearts--;
      pulseText('섬 피격!', innerWidth / 2, innerHeight * 0.55, '#ff6b70');
      if (S.hearts <= 0) return gameOver(false);
    }
  }
  S.enemies = S.enemies.filter((e) => !e.dead || e.fade > 0);
  if (S.waveActive && !S.spawnQueue.length && !S.enemies.some((e) => !e.dead)) {
    S.waveActive = false;
    if (S.wave >= S.maxWave) return gameOver(true);
    S.wave++;
    setTimeout(() => S.playing && startWave(), 2500);
  }
  for (const b of S.bolts) b.life -= dt;
  S.bolts = S.bolts.filter((b) => b.life > 0);
  for (const t of S.texts) { t.life -= dt; t.y -= 30 * dt; }
  S.texts = S.texts.filter((t) => t.life > 0);
  ui.wave.textContent = `WAVE ${S.wave}/${S.maxWave}`;
  ui.vapor.textContent = `◆ ${S.vapor}`;
  ui.hearts.textContent = '♥'.repeat(Math.max(0, S.hearts)) + '♡'.repeat(3 - Math.max(0, S.hearts));
}
function gameOver(win) {
  S.playing = false;
  ui.msg.style.display = 'block';
  ui.msg.textContent = win ? '작전 성공 — 폭풍을 버텨냈습니다' : '하늘섬 함락';
  setTimeout(() => ui.start.classList.remove('hidden'), 2200);
  ui.startBtn.textContent = '다시 시작';
}

function drawIsland(cam) {
  const p = project(cam, ISLAND);
  if (!p) return;
  const s = (14 / p.z) * 3.0;
  g.save();
  g.translate(p.x, p.y);
  const glow = g.createRadialGradient(0, 0, 2, 0, 0, 34 * s);
  glow.addColorStop(0, 'rgba(122,217,255,0.30)');
  glow.addColorStop(1, 'rgba(122,217,255,0)');
  g.fillStyle = glow;
  g.beginPath(); g.arc(0, 0, 34 * s, 0, 7); g.fill();
  g.scale(s, s);
  g.fillStyle = '#1a2230'; g.strokeStyle = '#7ad9ff'; g.lineWidth = 0.35;
  g.beginPath(); g.moveTo(-7, 0); g.lineTo(7, 0); g.lineTo(4.5, 6); g.lineTo(-4.5, 6); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#26334a';
  g.beginPath(); g.ellipse(0, -0.6, 7.4, 1.8, 0, 0, 7); g.fill(); g.stroke();
  g.strokeStyle = '#cfe3f2'; g.lineWidth = 0.3;
  g.beginPath(); g.moveTo(0, -1); g.lineTo(0, -5); g.stroke();
  g.fillStyle = '#ff6b70';
  g.beginPath(); g.moveTo(0, -5); g.lineTo(2.6, -4.3); g.lineTo(0, -3.6); g.closePath(); g.fill();
  g.restore();
}

function draw() {
  const cam = camera(S.t);
  g.clearRect(0, 0, innerWidth, innerHeight);

  // 레인 가이드 (희미하게)
  g.save(); g.globalAlpha = 0.18; g.strokeStyle = '#ff9a9a'; g.setLineDash([3, 9]); g.lineWidth = 2;
  for (const lane of LANES) {
    g.beginPath();
    for (let i = 0; i <= 24; i++) {
      const p = project(cam, lanePos(lane, i / 24));
      if (!p) continue;
      i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y);
    }
    g.stroke();
  }
  g.restore(); g.setLineDash([]);

  drawIsland(cam);

  // 적 (깊이순)
  const camYaw = cam.yaw;
  const list = [...S.enemies].sort((a, b) => (b.scr?.z || 0) - (a.scr?.z || 0));
  for (const e of list) {
    const p3 = lanePos(e.lane, Math.min(1, e.t));
    p3[1] += Math.sin(S.t * 2 + e.bob) * 0.12;
    const scr = project(cam, p3);
    e.scr = scr;
    if (!scr) continue;
    const depthScale = 14 / scr.z;
    e.depthScale = depthScale;
    const v = laneDir(e.lane, Math.min(1, e.t));
    const row = spriteRow(v[0], v[2], camYaw);
    const frameCol = Math.floor(S.t * 6 + e.bob) % 2;
    const size = 96 * e.type.scale * depthScale;
    g.save();
    g.globalAlpha = e.dead ? Math.max(0, e.fade / 0.6) : 1;
    if (shipImg.complete && shipImg.naturalWidth) {
      g.drawImage(shipImg, frameCol * 96, row * 96, 96, 96, scr.x - size / 2, scr.y - size / 2, size, size);
    } else {
      g.fillStyle = '#1a1e28';
      g.beginPath(); g.ellipse(scr.x, scr.y, size * 0.45, size * 0.18, 0, 0, 7); g.fill();
    }
    g.restore();
    if (!e.dead) {
      // HP 바
      const w = 56 * e.type.scale * depthScale;
      g.fillStyle = '#0009'; g.fillRect(scr.x - w / 2, scr.y - size * 0.62, w, 6);
      g.fillStyle = '#ff6b70'; g.fillRect(scr.x - w / 2, scr.y - size * 0.62, w * Math.max(0, e.hp / e.type.hp), 6);
      if (marked === e) {
        g.strokeStyle = '#ffd27a'; g.lineWidth = 3;
        const r = size * 0.62 + Math.sin(S.t * 6) * 3;
        g.beginPath(); g.arc(scr.x, scr.y, r, 0, 7); g.stroke();
        for (let a = 0; a < 4; a++) {
          const an = a * Math.PI / 2 + Math.PI / 4;
          g.beginPath();
          g.moveTo(scr.x + Math.cos(an) * (r + 4), scr.y + Math.sin(an) * (r + 4));
          g.lineTo(scr.x + Math.cos(an) * (r + 14), scr.y + Math.sin(an) * (r + 14));
          g.stroke();
        }
      }
    }
  }

  // 번개 (pixelfx 스프라이트)
  for (const b of S.bolts) {
    const fi = Math.min(FX.frames - 1, Math.floor(((b.max - b.life) * 1000) / FX.fps));
    if (!fxImg.complete || !fxImg.naturalWidth) continue;
    const col = fi % FX.cols, row = Math.floor(fi / FX.cols);
    const w = b.size, h = b.size * (FX.fh / FX.fw);
    g.drawImage(fxImg, col * FX.fw, row * FX.fh, FX.fw, FX.fh, b.x - w / 2, b.y - h * 0.88, w, h);
  }

  // 플로팅 텍스트
  for (const t of S.texts) {
    g.save();
    g.globalAlpha = Math.min(1, t.life);
    g.font = '700 20px Pretendard, sans-serif';
    g.fillStyle = t.color; g.textAlign = 'center';
    g.shadowColor = '#000'; g.shadowBlur = 6;
    g.fillText(t.str, t.x, t.y);
    g.restore();
  }
  return cam;
}

let last = 0, ready = false;
function loop(ms) {
  const t = ms / 1000;
  const dt = Math.min(0.05, t - (last || t));
  last = t;
  S.t = t;
  update(dt);
  const cam = draw();
  if (renderer) {
    try { renderer.draw(sky, cam, t); } catch (e) { window.__err = String(e && e.stack || e); }
  }
  requestAnimationFrame(loop);
}

ui.startBtn.addEventListener('click', async () => {
  ui.start.classList.add('hidden');
  if (!ready) {
    ready = true;
    try { renderer = await createCloudRenderer(skyCanvas); }
    catch (e) { window.__err = String(e && e.stack || e); }
  }
  S.playing = true; S.wave = 1; S.vapor = 120; S.hearts = 3; S.enemies = []; S.bolts = [];
  startWave();
});
requestAnimationFrame(loop);
