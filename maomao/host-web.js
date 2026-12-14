'use strict';

/* 猫猫 · 桌面伙伴 —— 网页版宿主逻辑
 * 由 Electron 版（main.js + host.js + preload.js）移植：
 *  - 鼠标视线跟随、点击戳猫（900ms 连点合并成「戳它一下 ×N」）
 *  - 拖动搬家，位置记忆；右键菜单；表情动作指令
 *  - 气泡（14 秒 / 72 字截断 / 深色主题，同 pet.json theme.bubble）
 *  - OpenDeskBot 机器人桥（戳一下发对话、回复上气泡），不可用时静默降级
 *
 * 与 Electron 版的差异（浏览器能力限制）：
 *  - 透明置顶、点击穿透窗口 → 改为网页内 400×400 可拖动“猫窗口”
 *  - 会话文件轮询（fs 读 local session）→ 聊天接口的回复直接上气泡
 *  - 「关闭桌宠」→ 「隐藏猫猫」+ 🐾 召唤按钮（浏览器标签页不能自己关掉自己）
 *
 * 机器人联动配置（localStorage）：
 *  - maomao.robotUrl     默认 http://127.0.0.1:5050
 *  - maomao.robotEnabled 默认 1；设 0 彻底关闭机器人联动（纯单机戳猫）
 */

const canvas = document.getElementById('pet-canvas');
const bubble = document.getElementById('bubble');
const wrap = document.getElementById('pet-wrap');
const menuEl = document.getElementById('menu');
const summonBtn = document.getElementById('summon');

if (!window.DaimonPetThree) {
  console.error('DaimonPetThree missing: pet.js failed to load');
}

const handle = window.DaimonPetThree
  ? window.DaimonPetThree.mount(canvas, { preview: false })
  : null;

const WIN_W = 400;
const WIN_H = 400;

/* ------------------------------------------------------------- 机器人配置 ---- */
const robot = {
  get base() {
    return localStorage.getItem('maomao.robotUrl') || 'http://127.0.0.1:5050';
  },
  get enabled() {
    return (localStorage.getItem('maomao.robotEnabled') ?? '1') === '1';
  },
};

/* -------------------------------------------------------------- 位置状态 ---- */
const POS_KEY = 'maomao.pos';

function clampToViewport(x, y) {
  const maxX = Math.max(0, window.innerWidth - WIN_W);
  const maxY = Math.max(0, window.innerHeight - WIN_H);
  return {
    x: Math.min(Math.max(0, x), maxX),
    y: Math.min(Math.max(0, y), maxY),
  };
}

function defaultPosition() {
  // 与原版一致：默认停在屏幕右下角
  return clampToViewport(window.innerWidth - WIN_W, window.innerHeight - WIN_H);
}

function readPosition() {
  try {
    const raw = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
    if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
      return clampToViewport(Math.round(raw.x), Math.round(raw.y));
    }
  } catch { /* ignore */ }
  return defaultPosition();
}

function applyPosition(pos) {
  wrap.style.left = `${pos.x}px`;
  wrap.style.top = `${pos.y}px`;
}

let currentPos = readPosition();
applyPosition(currentPos);

function moveTo(pos, persist = true) {
  currentPos = clampToViewport(pos.x, pos.y);
  applyPosition(currentPos);
  if (persist) localStorage.setItem(POS_KEY, JSON.stringify(currentPos));
}

/* ---------------------------------------------------------------- 气泡 ----- */
const BUBBLE_MS = 14000;
let bubbleTimer = null;

function showBubble(text) {
  if (!bubble || !text) return;
  const clean = String(text).replace(/\s+/g, ' ').trim();
  bubble.textContent = clean.length > 72 ? `${clean.slice(0, 72)}…` : clean;
  bubble.classList.add('show');
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => bubble.classList.remove('show'), BUBBLE_MS);
}

function hideBubble() {
  if (!bubble) return;
  bubble.classList.remove('show');
  clearTimeout(bubbleTimer);
  bubbleTimer = null;
}

function isBubbleVisible() {
  return !!(bubble && bubble.classList.contains('show'));
}

/* ---------------------------------------------------------------- 视线 ----- */
/* 原版由主进程 30Hz 采样全局光标转发进来；网页里直接监听 mousemove。 */
let lastHover = false;

function tick(point) {
  if (!handle) return;
  handle.setCursor(point.x, point.y, true);
  const over = handle.hitTest(point.x, point.y);
  if (over !== lastHover) {
    lastHover = over;
    document.body.style.cursor = pressing ? 'grabbing' : (over ? 'grab' : 'default');
  }
}

window.addEventListener('mousemove', (event) => {
  const rect = canvas.getBoundingClientRect();
  tick({ x: event.clientX - rect.left, y: event.clientY - rect.top });
});

/* ----------------------------------------------------------- 戳猫桥接 ------ */
/* 连点合并：900ms 内的若干次点击算一组，只发一次，
 * 机器人按「戳它一下 ×N」回应。冷却与额度保护逻辑移植自 main.js。 */
const BURST_IDLE_MS = 900;
let burstCount = 0;
let burstTimer = null;

function noteTap() {
  burstCount += 1;
  if (burstTimer) clearTimeout(burstTimer);
  burstTimer = setTimeout(() => {
    burstTimer = null;
    const count = burstCount;
    burstCount = 0;
    flushTaps(count);
  }, BURST_IDLE_MS);
}

function flushTaps(count) {
  if (!count) return;
  pokeMuta(count).then((result) => {
    if (result && result.reason === 'quota') {
      showBubble('今天先戳到这儿吧，额度留给明天～');
    }
  }).catch((error) => console.warn('poke failed', error));
}

/* ---- 机器人对话（移植自 main.js pokeMuta，含冷却 / 攒戳 / 额度保护） ---- */
const POKE_TEXT = '（戳它一下）';
const POKE_COOLDOWN_MS = 3 * 1000;       // 连续戳的冷却（连点已合并成一次）
const POKE_COOLDOWN_LOW_MS = 20 * 1000;  // 额度吃紧时放慢
const QUOTA_RESERVE = 5;                 // 低于它就暂停对话共感

let lastPokeAt = 0;
let quotaBlockedUntil = 0;
let lastRemaining = null;
let pendingTaps = 0;
let deferredTimer = null;

async function pokeMuta(count = 1) {
  const now = Date.now();
  if (!robot.enabled) return { ok: false, reason: 'offline' };

  const lowQuota = typeof lastRemaining === 'number' && lastRemaining <= 15;
  const cooldown = lowQuota ? POKE_COOLDOWN_LOW_MS : POKE_COOLDOWN_MS;
  const wait = lastPokeAt + cooldown - now;

  if (wait > 0 && now >= quotaBlockedUntil) {
    // 冷却期内的连点不丢，攒起来等冷却结束一起发
    pendingTaps = Math.min(99, pendingTaps + Math.max(1, Number(count) || 1));
    if (!deferredTimer) {
      deferredTimer = setTimeout(() => {
        deferredTimer = null;
        const taps = pendingTaps;
        pendingTaps = 0;
        if (taps > 0) pokeMuta(taps);
      }, wait + 60);
    }
    return { ok: false, reason: 'deferred' };
  }
  if (now < quotaBlockedUntil) {
    return { ok: false, reason: 'quota' };
  }
  lastPokeAt = now;

  const taps = Math.max(1, Math.min(99, Number(count) || 1));
  const body = { text: taps > 1 ? `（戳它一下 ×${taps}）` : POKE_TEXT };

  try {
    const res = await fetch(`${robot.base}/api/llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Accept': 'application/json' },
      body: JSON.stringify(body),
    });

    if (res.status === 429) {
      quotaBlockedUntil = now + 30 * 60 * 1000;
      return { ok: false, reason: 'quota' };
    }
    const json = await res.json().catch(() => null);
    if (!json || !json.ok) {
      return { ok: false, reason: 'error' };
    }

    const reply = String(json.reply || '').trim();
    const remaining = json.quota?.remaining;
    if (typeof remaining === 'number') {
      lastRemaining = remaining;
      if (remaining <= QUOTA_RESERVE) {
        quotaBlockedUntil = now + 12 * 60 * 60 * 1000;
      }
    }
    // 网页版没有会话文件可轮询，聊天接口的回复直接上气泡
    if (reply) showBubble(reply);
    return { ok: true, reply, remaining };
  } catch {
    // 机器人不在线/跨域受限：与原版一样静默失败，猫的形象互动不受影响
    return { ok: false, reason: 'offline' };
  }
}

/* ------------------------------------------------------------- 控制台 ------- */
/* 原版调用 PowerShell 脚本显隐 OpenDeskBot 窗口；网页版只能探测并用新标签页打开。 */
async function probeRobot() {
  try {
    await fetch(robot.base + '/home', { mode: 'no-cors', cache: 'no-store' });
    return true;
  } catch {
    return false;
  }
}

async function showConsole() {
  if (!robot.enabled || !(await probeRobot())) {
    showBubble('没找到 OpenDeskBot V2，先把它装好，我才能打开控制台哦');
    return;
  }
  window.open(robot.base + '/home', '_blank');
}

async function hideConsole() {
  if (!robot.enabled || !(await probeRobot())) {
    showBubble('没找到 OpenDeskBot V2，先把它装好，我才能打开控制台哦');
    return;
  }
  // 浏览器无法把别人的窗口藏到后台，这里是尽力而为的提示
  showBubble('控制台页面由浏览器标签页打开，直接关掉那个标签页就好啦');
}

/* ---------------------------------------------------------------- 拖拽 ----- */
let pressing = null;      // { clientX, clientY, time }
let dragged = false;
let lastReleaseAt = 0;

function onPointerDown(event) {
  if (!handle || event.button !== 0) return;
  if (wrap.classList.contains('hidden')) return;
  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  if (!handle.hitTest(x, y)) return;   // 只有点在猫身上才算数，其余区域“穿透”
  if (!(event.buttons & 1)) return;
  if (pressing) return;
  if (performance.now() - lastReleaseAt < 120) return;  // 吞掉重复事件
  pressing = { clientX: event.clientX, clientY: event.clientY, time: performance.now() };
  dragged = false;
  event.preventDefault();
}

function onPointerMove(event) {
  if (!pressing) return;
  // 按键在窗口外松开时收不到 mouseup：buttons === 0 就是收尾信号
  if (event.buttons === 0) { onPointerUp(); return; }
  const dx = event.clientX - pressing.clientX;
  const dy = event.clientY - pressing.clientY;
  if (!dragged && Math.hypot(dx, dy) > 4) {
    // 只有真的拖出几像素才开始搬家：点击时的手抖不算拖拽
    dragged = true;
    document.body.style.cursor = 'grabbing';
    handle.setDragging(true);
  }
  if (dragged) {
    moveTo({ x: currentPos.x + event.movementX, y: currentPos.y + event.movementY }, false);
  }
}

function onPointerUp(event) {
  if (!pressing || !handle) return;
  if (event && typeof event.button === 'number' && event.button !== 0) return;
  const wasDrag = dragged;
  const quick = !wasDrag && performance.now() - pressing.time < 400;
  pressing = null;
  dragged = false;
  lastReleaseAt = performance.now();
  document.body.style.cursor = 'grab';
  if (wasDrag) {
    handle.setDragging(false, true);
    localStorage.setItem(POS_KEY, JSON.stringify(currentPos));
  } else if (quick) {
    // 气泡正显示时，第一下点击先把气泡收起来，不误触「戳」
    if (isBubbleVisible()) {
      hideBubble();
      return;
    }
    handle.noteInteraction();
    noteTap();
  }
}

canvas.addEventListener('mousedown', onPointerDown, true);
window.addEventListener('mousemove', onPointerMove, true);
window.addEventListener('mouseup', onPointerUp, true);

/* ---------------------------------------------------------------- 菜单 ------- */
function openMenu(x, y) {
  menuEl.hidden = false;
  const rect = menuEl.getBoundingClientRect();
  const left = Math.min(x, window.innerWidth - rect.width - 8);
  const top = Math.min(y, window.innerHeight - rect.height - 8);
  menuEl.style.left = `${Math.max(4, left)}px`;
  menuEl.style.top = `${Math.max(4, top)}px`;
}

function closeMenu() {
  menuEl.hidden = true;
}

function petCommand(kind, name) {
  if (!handle) return;
  try {
    if (window.__daimonPetDebug && typeof window.__daimonPetDebug.command === 'function') {
      window.__daimonPetDebug.command(kind, name);
      return;
    }
  } catch (error) {
    console.warn('pet command failed', error);
  }
  if (kind === 'expression' && name === 'happy') handle.noteInteraction();
  if (kind === 'action' && name === 'jump') handle.setState('working');
}

menuEl.addEventListener('click', (event) => {
  const item = event.target.closest('.menu-item');
  if (!item || item.classList.contains('has-sub') || item.classList.contains('disabled')) return;
  const cmd = item.dataset.cmd;
  closeMenu();
  switch (cmd) {
    case 'console-show': showConsole(); break;
    case 'console-hide': hideConsole(); break;
    case 'poke': flushTaps(1); break;
    case 'happy': petCommand('expression', 'happy'); break;
    case 'jump': petCommand('action', 'jump'); break;
    case 'dock': moveTo(defaultPosition()); break;
    case 'hide':
      wrap.classList.add('hidden');
      summonBtn.hidden = false;
      hideBubble();
      break;
  }
});

summonBtn.addEventListener('click', () => {
  wrap.classList.remove('hidden');
  summonBtn.hidden = true;
});

window.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  if (wrap.classList.contains('hidden')) return;
  openMenu(event.clientX, event.clientY);
});

window.addEventListener('mousedown', (event) => {
  if (!menuEl.hidden && !menuEl.contains(event.target)) closeMenu();
}, true);

window.addEventListener('blur', closeMenu);

/* ---------------------------------------------------------------- 启动 ------- */
window.addEventListener('resize', () => {
  // 还没手动拖过位置时，跟随视口变化重新停靠右下角
  if (!localStorage.getItem(POS_KEY)) moveTo(defaultPosition(), false);
  else moveTo(currentPos, false);
  if (handle) handle.resize();
});

if (handle) {
  setTimeout(() => {
    try { petCommand('action', 'boot'); } catch { /* optional */ }
  }, 400);
}

window.addEventListener('error', (event) => {
  console.error('pet-host error', event.message);
});
