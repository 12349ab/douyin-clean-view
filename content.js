/* 抖音净屏 v5 · DouyinCleanView
 *
 * 铁律：绝不搬动 / 缩放 / 改样式 视频元素及其祖先。
 *       （实测：只要动了这些，播放管线被打断 → 画面卡第一帧、声音还停在上一条。）
 *
 * 做法：
 *   1) 打开浏览器全屏（标签栏、地址栏一起收走）；
 *   2) 点一次抖音自带的「清屏」（它不改结构，所以视频照常播，用户实测正常）；
 *   3) 剩下的杂物（右栏、简介、进度条、弹幕框、底栏、页头、侧栏…）用 display:none 隐藏；
 *      隐藏只加不撤，换片时不会闪、不会卡。
 */
(() => {
  'use strict';
  if (window.__dycInstalled) return;
  window.__dycInstalled = true;

  const HOST_ID = 'dyc-root';

  let on = false;
  let host = null, pill = null, pillTxt = null, pillIco = null, toastEl = null;
  let curVideo = null;
  let collapseTimer = 0, cursorTimer = 0, guardTimer = 0;
  let drag = null;
  let fsMine = false;
  let siteCleared = false;

  const hiddenEls = new Set();

  /* ==================== 悬浮按钮 ==================== */

  function hostParent () {
    const fs = document.fullscreenElement;
    if (fs && fs.tagName !== 'VIDEO' && fs !== document.documentElement) return fs;
    return document.body || document.documentElement;
  }

  function mountHost () {
    const p = hostParent();
    if (host && p && host.parentElement !== p) p.appendChild(host);
  }

  function buildUI () {
    const exist = document.getElementById(HOST_ID);
    if (exist) {
      host = exist;
    } else {
      host = document.createElement('div');
      host.id = HOST_ID;
      host.setAttribute('data-dyc', '1');
      host.innerHTML =
        '<div class="dyc-pill" data-dyc="1" role="button" title="净屏·整屏只留视频（Alt+C）">' +
        '<span class="dyc-ico" data-dyc="1">▢</span>' +
        '<span class="dyc-txt" data-dyc="1">净屏</span>' +
        '</div>' +
        '<div class="dyc-toast" data-dyc="1"></div>';
      mountHost();
    }
    pill = host.querySelector('.dyc-pill');
    pillTxt = host.querySelector('.dyc-txt');
    pillIco = host.querySelector('.dyc-ico');
    toastEl = host.querySelector('.dyc-toast');
    pill.addEventListener('pointerdown', onPillDown);
    restorePillPos();
  }


  function restorePillPos () {
    try {
      const raw = localStorage.getItem('dyc-pill-pos');
      if (!raw) return;
      const p = JSON.parse(raw);
      if (!p || typeof p.left !== 'number' || typeof p.top !== 'number') return;
      const w = pill.offsetWidth || 90, h = pill.offsetHeight || 38;
      const left = Math.min(Math.max(p.left, 8), window.innerWidth - w - 8);
      const top = Math.min(Math.max(p.top, 8), window.innerHeight - h - 8);
      pill.style.setProperty('left', left + 'px', 'important');
      pill.style.setProperty('top', top + 'px', 'important');
      pill.style.setProperty('right', 'auto', 'important');
    } catch (e) {}
  }

  function savePillPos () {
    try {
      const r = pill.getBoundingClientRect();
      localStorage.setItem('dyc-pill-pos', JSON.stringify({
        left: Math.round(r.left), top: Math.round(r.top)
      }));
    } catch (e) {}
  }

  function onPillDown (e) {
    if (e.button !== 0) return;
    const r = pill.getBoundingClientRect();
    drag = {
      px: e.clientX, py: e.clientY,
      left: r.left, top: r.top,
      moved: false
    };
    try { pill.setPointerCapture(e.pointerId); } catch (err) {}
    pill.addEventListener('pointermove', onPillMove);
    pill.addEventListener('pointerup', onPillUp);
    pill.addEventListener('pointercancel', onPillUp);
    e.stopPropagation();
    e.preventDefault();
  }

  function onPillMove (e) {
    if (!drag) return;
    const dx = e.clientX - drag.px, dy = e.clientY - drag.py;
    if (!drag.moved && Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
    drag.moved = true;
    const w = pill.offsetWidth || 90, h = pill.offsetHeight || 38;
    let left = drag.left + dx, top = drag.top + dy;
    left = Math.min(Math.max(left, 8), window.innerWidth - w - 8);
    top = Math.min(Math.max(top, 8), window.innerHeight - h - 8);
    // 用 left/top 定位，落到哪里就停在哪里
    pill.style.setProperty('left', left + 'px', 'important');
    pill.style.setProperty('top', top + 'px', 'important');
    pill.style.setProperty('right', 'auto', 'important');
  }

  function onPillUp (e) {
    pill.removeEventListener('pointermove', onPillMove);
    pill.removeEventListener('pointerup', onPillUp);
    pill.removeEventListener('pointercancel', onPillUp);
    try { pill.releasePointerCapture(e.pointerId); } catch (err) {}
    const moved = !!(drag && drag.moved);
    drag = null;
    if (moved) {
      // 记下停靠点，下次照样在这里唤出
      const r = pill.getBoundingClientRect();
      host.dataset.left = Math.round(r.left);
      host.dataset.top = Math.round(r.top);
      savePillPos();
      collapseAfter(900);
    } else {
      toggle();
    }
  }

  function syncPill () {
    if (!pill) return;
    if (on) {
      pillIco.textContent = '✕';
      pillTxt.textContent = '退出净屏';
      pill.title = '退出净屏（Alt+C）';
      host.classList.add('dyc-active');
    } else {
      pillIco.textContent = '▢';
      pillTxt.textContent = '净屏';
      pill.title = '净屏·整屏只留视频（Alt+C）';
      host.classList.remove('dyc-active');
    }
  }

  function toast (text, ms) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.classList.add('dyc-show');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(() => toastEl.classList.remove('dyc-show'), ms || 1700);
  }

  /* ==================== 右上角唤出 / 完全隐藏 ==================== */

  function expand () {
    clearTimeout(collapseTimer);
    host.classList.add('dyc-reveal');
  }

  function collapseAfter (ms) {
    clearTimeout(collapseTimer);
    collapseTimer = setTimeout(() => {
      if (!on) return;
      if (pill && pill.matches(':hover')) { collapseAfter(500); return; }
      host.classList.remove('dyc-reveal');
    }, ms);
  }

  function nearPill (e) {
    if (!pill) return false;
    const r = pill.getBoundingClientRect();
    const pad = 80;
    return e.clientX >= r.left - pad && e.clientX <= r.right + pad &&
           e.clientY >= r.top - pad && e.clientY <= r.bottom + pad;
  }

  function showCursor () {
    document.documentElement.classList.remove('dyc-nocursor');
    clearTimeout(cursorTimer);
    if (!on) return;
    cursorTimer = setTimeout(() => {
      if (on) document.documentElement.classList.add('dyc-nocursor');
    }, 2000);
  }

  /* ==================== 选片 / 找容器（只读，不改） ==================== */

  function visibleArea (v) {
    const r = v.getBoundingClientRect();
    if (r.width < 60 || r.height < 60) return 0;
    const w = Math.min(r.right, window.innerWidth) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
    return w > 0 && h > 0 ? w * h : 0;
  }

  function pickVideo () {
    const list = document.getElementsByTagName('video');
    let best = null, bestScore = 0;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.isConnected) continue;
      const area = visibleArea(v);
      if (!area) continue;
      const score = area * (v.paused ? 1 : 2.4);
      if (score > bestScore) { bestScore = score; best = v; }
    }
    return best;
  }

  function isBigMedia (el) {
    if (!el || el.nodeType !== 1) return false;
    const t = el.tagName;
    if (t !== 'IMG' && t !== 'CANVAS' && t !== 'VIDEO' && t !== 'IFRAME') return false;
    const r = el.getBoundingClientRect();
    return r.width >= window.innerWidth * 0.3 && r.height >= window.innerHeight * 0.3;
  }

  function hasBigMedia (el) {
    if (!el || !el.querySelector) return false;
    if (el.querySelector('video,canvas,iframe')) return true;
    const imgs = el.getElementsByTagName('img');
    for (let i = 0; i < imgs.length && i < 30; i++) if (isBigMedia(imgs[i])) return true;
    return false;
  }

  /* 选锚点（= 1.3.0 原样）：只认 <video>，视口里面积最大的那条，在播的加权。
   * 不做任何 canvas / img / iframe 兜底 —— 那套是给直播和图集用的，这里不要。 */
  function pickAnchor () {
    let best = null, bestScore = 0;
    const list = document.getElementsByTagName('video');
    for (let i = 0; i < list.length && i < 400; i++) {
      const v = list[i];
      if (!v.isConnected) continue;
      const area = visibleArea(v);
      if (!area) continue;
      const score = area * (v.paused ? 1 : 2.4);
      if (score > bestScore) { bestScore = score; best = v; }
    }
    return best;
  }

  function findScreen (v) {
    let best = v.parentElement || v;
    let el = v.parentElement;
    let depth = 0;
    while (el && el !== document.body && el !== document.documentElement && depth++ < 8) {
      const r = el.getBoundingClientRect();
      if (r.width < 200 || r.height < 240) break;
      if (r.height > window.innerHeight * 1.15) break;          // 超过一屏：多半是列表容器，不能当"播放器"
      if (el.getElementsByTagName('video').length > 1) break;    // 里面不止一个视频：是列表
      const cs = getComputedStyle(el);
      if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') break;  // 滚动容器，别动
      if (cs.position === 'fixed') break;
      best = el;
      el = el.parentElement;
    }
    return best;
  }

  /* ==================== 隐藏（只加不撤，且绝不碰视频那条链） ==================== */

  function hideEl (el) {
    if (!el || el.nodeType !== 1) return;
    if (el.hasAttribute('data-dyc') || (el.closest && el.closest('[data-dyc="1"]'))) return;
    if (el.__dycNoHide) return;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'TEMPLATE' ||
        tag === 'META' || tag === 'NOSCRIPT' || tag === 'HEAD' || tag === 'TITLE') return;
    if (el === host || (host && el.contains(host))) return;
    if (el === curVideo || (curVideo && el.contains(curVideo))) return;
    if (el === curAnchor || (curAnchor && el.contains(curAnchor))) return;
    if (el === curScreen || (curScreen && el.contains(curScreen))) return;
    // 带视频/大图/画布的兄弟节点（列表里别的视频页、图集、直播页）不能隐
    if (hasBigMedia(el)) { el.__dycNoHide = true; return; }
    // 用户点名要保留的东西，别把它的外框整块压黑（否则子元素再设可见也没用）
    if (!el.hasAttribute('data-dyc-hide')) {
      el.setAttribute('data-dyc-hide', '1');
      hiddenEls.add(el);
    }
  }

  let curScreen = null;
  let curAnchor = null;

  /* 当前视频所在的那条链必须是可见的。
   * 抖音列表里有些视频位一开始没有 <video>，会被我们当成杂物隐掉；
   * 它后来加载出视频时整块是隐形的 → 只有声音没有画面。所以每次换片先强制恢复这条链。 */
  function unhidePath (v) {
    let n = v;
    let guard = 0;
    while (n && n.nodeType === 1 && guard++ < 40) {
      if (n.hasAttribute('data-dyc-hide')) {
        n.removeAttribute('data-dyc-hide');
        hiddenEls.delete(n);
        n.__dycNoHide = true;
      }
      n = n.parentElement;
    }
  }

  function tooBig (el) {
    const r = el.getBoundingClientRect();
    return r.height >= window.innerHeight * 0.5 && r.width >= window.innerWidth * 0.3;
  }

  /* ---- CSS 结构规则：播放器容器里，除「视频这条链」以外的一切都天生不可见 ----
   * 这样站点换片后重建控制条时，新节点一插进来就已经是隐形的，
   * 不需要等 JS 去抓（JS 永远比绘制慢一帧，那正是你会看到的那一闪）。 */
  const keepSet = new Set();
  const screenSet = new Set();

  function markChainFor (v) {
    const screen = findScreen(v);
    if (!screen || screen === document.body || screen === document.documentElement) return;
    let n = v;
    let guard = 0;
    while (n && n.nodeType === 1 && guard++ < 20) {
      if (!n.classList.contains('dyc-keep')) { n.classList.add('dyc-keep'); keepSet.add(n); }
      if (n === screen) break;
      n = n.parentElement;
    }
    if (!screen.classList.contains('dyc-screen')) { screen.classList.add('dyc-screen'); screenSet.add(screen); }
  }

  /* 把「列表里每一个视频位」都打上规则，而不是只处理当前这条。
   * 这样下一条还在屏幕外时，它的控件就已经命中"天生隐形"的规则，
   * 滑过去的那一刻不可能露出任何东西。 */
  function markAllPlayers () {
    const vs = document.getElementsByTagName('video');
    for (let i = 0; i < vs.length && i < 80; i++) {
      const v = vs[i];
      if (!v.isConnected) continue;
      markChainFor(v);
    }
  }

  /* 新插进来的视频节点也要马上标记（换片时播放器可能整块重建）。 */
  function markMediaNode (node) {
    if (!node || node.nodeType !== 1) return;
    if (node.tagName === 'VIDEO') { markChainFor(node); return; }
    if (!node.querySelectorAll) return;
    const inner = node.querySelectorAll('video');
    for (let i = 0; i < inner.length && i < 12; i++) markChainFor(inner[i]);
  }

  function apply () {
    if (!on) return;
    const a = pickAnchor();
    if (!a) return;
    curVideo = a;
    curAnchor = a;
    curScreen = findScreen(a);
    unhidePath(a);
    markAllPlayers();
    markChainFor(a);

    // 1) 播放器内部：非画面链上的东西全隐（控件、右栏、简介、进度条、弹幕框…）
    //    但接近整屏大小的块不碰：那可能是列表里还没加载出内容的下一条。
    let path = [];
    let n = a;
    while (n && n !== curScreen && n.parentElement) { path.push(n); n = n.parentElement; }
    for (let i = 0; i < path.length; i++) {
      const p = path[i].parentElement;
      if (!p) continue;
      const kids = p.children;
      for (let k = 0; k < kids.length; k++) {
        const s = kids[k];
        if (s === path[i]) continue;
        if (tooBig(s)) { s.__dycNoHide = true; continue; }
        hideEl(s);
      }
    }
    const keep = path.length ? path[path.length - 1] : a;
    const kids = curScreen.children;
    for (let k = 0; k < kids.length; k++) {
      const s = kids[k];
      if (s === keep) continue;
      if (tooBig(s)) { s.__dycNoHide = true; continue; }
      hideEl(s);
    }

    // 2) 播放器之外：只隐「小块」的兄弟（页头、左栏、评论区、推荐栏…）。
    //    跟视口差不多大的兄弟一律不动：那多半是列表里还没加载出视频的下一条。
    let up = curScreen, guard = 0;
    while (up && up !== document.documentElement && guard++ < 30) {
      const p = up.parentElement;
      if (!p) break;
      const sibs = p.children;
      for (let i = 0; i < sibs.length; i++) {
        const s = sibs[i];
        if (s === up) continue;
        if (tooBig(s)) { s.__dycNoHide = true; continue; }
        hideEl(s);
      }
      up = p;
    }

    // 3) 贴在视频上的浮层（只在播放器内部扫，成本低且不会误伤别条视频）
    sweepOverlays(a);

    // 4) 顺手把「别的视频位」里已有的控件也预先压住，免得滑过去时先露一帧
    primeOtherPlayers(a);
  }

  function primeOtherPlayers (skip) {
    const vs = document.getElementsByTagName('video');
    for (let i = 0; i < vs.length && i < 60; i++) {
      const v = vs[i];
      if (!v.isConnected || v === skip) continue;
      const w = v.parentElement;
      if (!w) continue;
      const kids = w.children;
      for (let k = 0; k < kids.length; k++) {
        const s = kids[k];
        if (s === v) continue;
        if (s.hasAttribute('data-dyc-hide')) continue;
        if (s.querySelector && s.querySelector('video')) continue;
        if (tooBig(s)) continue;
        const cs = getComputedStyle(s);
        if (cs.position === 'static') continue;
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        hideEl(s);
      }
    }
  }

  function sweepOverlays (v) {
    if (!curScreen) return;
    const r = v.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const cands = curScreen.querySelectorAll('div,section,span,button,a,aside');
    for (let i = 0; i < cands.length && i < 1500; i++) {
      const el = cands[i];
      if (el.hasAttribute('data-dyc-hide')) continue;
      if (el === curAnchor || el.contains(curAnchor) || (curAnchor && curAnchor.contains(el))) continue;
      if (el.hasAttribute('data-dyc') || el.closest('[data-dyc="1"]')) continue;
      if (hasBigMedia(el)) continue;
      const s = el.getBoundingClientRect();
      if (s.width < 8 || s.height < 8) continue;
      const inside = s.left >= r.left - 2 && s.right <= r.right + 2 &&
                     s.top >= r.top - 2 && s.bottom <= r.bottom + 2;
      if (!inside) continue;
      const cs = getComputedStyle(el);
      if (cs.position === 'static') continue;   // 静态排版块不算浮层
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      hideEl(el);
    }
  }

  /* ==================== 站点自带「清屏」当底座 ==================== */

  function findClearBtn () {
    const all = document.querySelectorAll('button,[role="button"],div,span');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (el.children.length > 2) continue;
      const t = (el.textContent || '').trim();
      if (t !== '清屏') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) continue;
      return el;
    }
    return null;
  }

  function siteClear (want) {
    const btn = findClearBtn();
    if (!btn) return false;
    try { btn.click(); } catch (e) { return false; }
    siteCleared = want !== false;
    return true;
  }

  /* ==================== 全屏 ==================== */

  function requestFs () {
    try {
      if (document.fullscreenElement) return;
      const el = document.documentElement;
      if (!el || !el.requestFullscreen) return;
      const p = el.requestFullscreen();
      fsMine = true;
      if (p && p.catch) p.catch(() => { fsMine = false; });
    } catch (e) { fsMine = false; }
  }

  /* ==================== 监听 ==================== */

  function startWatch () {
    stopWatch();
    document.addEventListener('play', onMedia, true);
    document.addEventListener('loadeddata', onMedia, true);
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('webkitfullscreenchange', onFs);
    window.addEventListener('resize', onFs);
    document.addEventListener('scroll', onScrollEnd, true);
    startObserver();
    guardTimer = setInterval(() => {
      if (!on) return;
      fixAudio(curVideo);
      const a = pickAnchor();
      if (!a) return;
      if (a !== curAnchor || (curVideo && curVideo.closest('[data-dyc-hide]'))) apply();
    }, 600);
  }

  function stopWatch () {
    clearInterval(guardTimer);
    guardTimer = 0;
    stopObserver();
    document.removeEventListener('play', onMedia, true);
    document.removeEventListener('loadeddata', onMedia, true);
    document.removeEventListener('fullscreenchange', onFs);
    document.removeEventListener('webkitfullscreenchange', onFs);
    window.removeEventListener('resize', onFs);
    document.removeEventListener('scroll', onScrollEnd, true);
    clearTimeout(onScrollEnd._t);
  }

  /* 站点会在换片后重建控制条、插入新节点。
   * 关键：新增节点的处理必须是「同步」的——MutationObserver 的回调在绘制之前跑，
   * 在这一刻就给它打上隐藏标记，控件根本不会出现在那一帧里（也就不会闪）。 */
  let mo = null, moTimer = 0, burst = [];

  // 这个新增节点是不是落在某个「播放器区域」里（附近有 <video> 的祖先）
  function playerZoneOf (el) {
    let n = el.parentElement, i = 0;
    while (n && n.nodeType === 1 && i++ < 8) {
      if (n === document.body || n === document.documentElement) return null;  // 出了播放器范围就不算
      if (n.querySelector && n.querySelector('video')) return n;
      n = n.parentElement;
    }
    return null;
  }

  function hideNewNode (el) {
    if (!on || !el || el.nodeType !== 1) return;
    if (el === curVideo || (curVideo && (el.contains(curVideo) || curVideo.contains(el)))) return;
    if (el.hasAttribute && (el.hasAttribute('data-dyc') || el.closest('[data-dyc="1"]'))) return;
    if (host && (el === host || el.contains(host))) return;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'META' ||
        tag === 'TEMPLATE' || tag === 'NOSCRIPT') return;
    if (el.querySelector && el.querySelector('video')) return;   // 里面还有视频，别碰
    if (hasBigMedia(el)) return;                                 // 画布/大图/iframe（直播画面）也别碰
    if (!playerZoneOf(el)) return;                               // 不在播放器里，不管
    if (tooBig(el)) return;                                      // 整屏大小的块可能是待加载的视频位
    hideEl(el);
  }

  function startObserver () {
    if (mo) return;
    mo = new MutationObserver((records) => {
      if (!on) return;
      let needFull = false;
      for (let r = 0; r < records.length; r++) {
        const rec = records[r];
        if (rec.type !== 'childList') continue;
        const added = rec.addedNodes;
        for (let i = 0; i < added.length; i++) {
          const node = added[i];
          if (node.nodeType !== 1) continue;
          // 新出现的视频节点当场把链路标记好
          markMediaNode(node);
          hideNewNode(node);            // 同步隐藏 → 不闪
          if (!curScreen || !curScreen.contains(node)) needFull = true;
        }
      }
      if (needFull && !moTimer) {
        moTimer = setTimeout(() => { moTimer = 0; if (on) apply(); }, 150);
      }
      // 每一轮变更都同步补标（视频已被整块替换时也能当场跟上，不等 150ms）
      markAllPlayers();
    });
    try {
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
  }

  function stopObserver () {
    if (mo) { try { mo.disconnect(); } catch (e) {} mo = null; }
    clearTimeout(moTimer); moTimer = 0;
    burst.forEach(clearTimeout); burst = [];
  }

  /* 换片那几百毫秒内补扫几次：万一还有漏网的浮层，也来不及被看清。
   * 不用逐帧，避免扫太勤影响滑动流畅。 */
  function sweepBurst () {
    burst.forEach(clearTimeout);
    burst = [];
    let n = 0;
    const tick = () => {
      if (!on) return;
      if (curAnchor) sweepOverlays(curAnchor);
      if (++n < 3) burst.push(setTimeout(tick, 160));   // 收尾补扫 3 次（主要靠 CSS 规则，这里只是兜底）
    };
    burst.push(setTimeout(tick, 160));
  }

  function onMedia (e) {
    if (!on) return;
    const t = e.target;
    if (!t || t.tagName !== 'VIDEO') return;
    if (t.paused) return;
    if (t !== curVideo) { apply(); sweepBurst(); }   // 换段：只补隐藏，不动视频
  }

  function onScrollEnd () {
    if (!on) return;
    clearTimeout(onScrollEnd._t);
    onScrollEnd._t = setTimeout(() => {
      if (!on) return;
      const a = pickAnchor();
      if (!a || a !== curAnchor) { apply(); sweepBurst(); }
    }, 120);
  }

  function onFs () {
    if (!on) return;
    mountHost();
    apply();
    sweepBurst();
    if (!document.fullscreenElement && fsMine) {
      toast('已退出浏览器全屏 · Alt+C 关闭净屏', 1800);
    }
  }

  /* ==================== 开关 ==================== */

  function clearAll () {
    hiddenEls.forEach((el) => { try { el.removeAttribute('data-dyc-hide'); } catch (e) {} });
    hiddenEls.clear();
    document.querySelectorAll('[data-dyc-hide]').forEach((el) => el.removeAttribute('data-dyc-hide'));
    document.querySelectorAll('.dyc-keep').forEach((el) => el.classList.remove('dyc-keep'));
    document.querySelectorAll('.dyc-screen').forEach((el) => el.classList.remove('dyc-screen'));
    keepSet.forEach((el) => el.classList.remove('dyc-keep'));
    keepSet.clear();
    screenSet.forEach((el) => el.classList.remove('dyc-screen'));
    screenSet.clear();
    curVideo = null;
    curAnchor = null;
    curScreen = null;
  }

  function setOn (next) {
    const want = !!next;
    if (want === on) return;
    on = want;
    document.documentElement.classList.toggle('dyc-on', on);
    syncPill();

    if (on) {
      if (!host) buildUI();
      mountHost();
      siteClear(true);      // 先用站点自己的清屏打底（它不动结构，视频不受影响）
      apply();
      startWatch();
      requestFs();
      sweepBurst();
      host.classList.remove('dyc-reveal');   // 开完立刻彻底隐藏，移到右上角才出来
      clearTimeout(collapseTimer);
      showCursor();
      toast('净屏已开启 · 右上角唤出按钮 / Alt+C 退出', 1900);
    } else {
      stopWatch();
      if (fsMine && document.fullscreenElement) {
        try { document.exitFullscreen(); } catch (e) {}
      }
      fsMine = false;
      if (siteCleared) { siteClear(false); siteCleared = false; }
      clearAll();
      document.documentElement.classList.remove('dyc-nocursor');
      host.classList.remove('dyc-reveal');
      clearTimeout(collapseTimer);
      toast('已退出净屏', 1200);
    }
  }

  function toggle () { setOn(!on); }

  /* ==================== 声音保持 ====================
   * 站点（或浏览器）会在某些时候把正在播的视频打成静音：切下一条、重挂播放器、
   * 自动播放重试、判定页面失焦…… 表现就是"刷一会儿声音自己没了"。
   * 这里只做一件事：你没主动静音、却被静音了 → 立刻拉回来；
   * 你自己按 M / 点网站静音键（1 秒内有操作）→ 完全听你的。
   */
  let lastUserAudio = 0;
  let wantMute = false;
  let wantVolume = 1;
  let audioBusy = false;

  function bindAudio () {
    window.addEventListener('pointerdown', () => { lastUserAudio = Date.now(); }, true);
    document.addEventListener('volumechange', (e) => {
      const v = e.target;
      if (!v || v.tagName !== 'VIDEO' || audioBusy) return;
      if (Date.now() - lastUserAudio < 1000) {
        wantMute = v.muted;
        if (v.volume > 0.01) wantVolume = v.volume;
        return;
      }
      if (!v.muted && v.volume > 0.01) wantVolume = v.volume;
      fixAudio(v);                       // 不是用户干的 → 当场拉回来
    }, true);
  }

  function fixAudio (v) {
    if (!v || !v.isConnected || audioBusy) return;
    if (v !== curVideo || v.paused || wantMute) return;
    if (v.readyState < 2 || !v.currentTime) return;   // 还没真正播起来，别抢（避免和自动播放策略打架）
    if (v.muted) {
      audioBusy = true; v.muted = false; audioBusy = false;
      return;
    }
    if (v.volume <= 0.01 && wantVolume > 0.01) {
      audioBusy = true; v.volume = wantVolume; audioBusy = false;
    }
  }
  /* ==================== 快捷键 ==================== */

  function keys (e) {
    if (!on) return;
    const v = curVideo;
    if (e.altKey && (e.code === 'KeyF' || e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      if (!v) return;
      v.classList.toggle('dyc-cover-el');
      toast(v.classList.contains('dyc-cover-el') ? '铺满（裁切黑边）' : '完整显示（留黑边）', 1200);
      return;
    }
    if (!v) return;
    const k = e.key;
    const inInput = document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName);
    if ((k === ' ' || k === 'Spacebar') && !inInput) {
      e.preventDefault();
      if (v.paused) v.play().catch(() => {}); else v.pause();
    } else if (k === 'ArrowLeft') { e.preventDefault(); v.currentTime = Math.max(0, v.currentTime - 5); }
    else if (k === 'ArrowRight') { e.preventDefault(); v.currentTime = v.currentTime + 5; }
    else if (k === 'ArrowUp') { e.preventDefault(); v.volume = Math.min(1, v.volume + 0.1); }
    else if (k === 'ArrowDown') { e.preventDefault(); v.volume = Math.max(0, v.volume - 0.1); }
    else if (k === 'm' || k === 'M') { e.preventDefault(); v.muted = !v.muted; wantMute = v.muted; }
  }

  /* ==================== 启动 ==================== */

  function boot () {
    bindAudio();
    buildUI();
    mountHost();

    window.addEventListener('mousemove', (e) => {
      if (!on) return;
      showCursor();
      if (nearPill(e)) expand();
      else if (host.classList.contains('dyc-reveal') && !(pill && pill.matches(':hover'))) collapseAfter(650);
    }, { capture: true, passive: true });

    window.addEventListener('keydown', (e) => {
      if (e.altKey && (e.code === 'KeyC' || e.key === 'c' || e.key === 'C')) {
        e.preventDefault(); e.stopPropagation(); toggle(); return;
      }
      if (e.key === 'Escape' && on && !document.fullscreenElement) { setOn(false); return; }
      keys(e);
    }, true);

    window.addEventListener('mouseleave', () => { if (on) collapseAfter(300); });

    if (on) { syncPill(); apply(); startWatch(); }
  }

  if (window.chrome && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.type === 'dyc-toggle') { if (!host) buildUI(); toggle(); }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();




















