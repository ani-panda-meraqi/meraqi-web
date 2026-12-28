// home.js - the home page's moving parts, loaded by index.html only:
//   <script src="assets/home.js" defer></script>
// Each studio's card and list of samples come from the site's own /api/media/<studio>, fetched once and shared by
// the hero carousel and the studio cards; a studio whose answer fails or takes longer than 4 s shows its line
// drawing, on its tile and on its card.
// The hero carousel: seven tiles (the five open studios, Image and Design twice) on a curve seen from inside, four in
// view at a time while the other three wait out of sight. Picture tiles fade through their samples one every 5 s; a
// tile with clips plays one clip at a time from the moment it comes into view until it leaves, each clip to its end
// and then the next, and carries on next visit from where it left off. A tile sets a sample's address only when that
// sample is shown or next. Clicking a tile opens the viewer.
// The studio cards: the headline, the facts, the samples shown and the parts of the frame that belong to a sample
// (the Layers panel, the toolbar, the shape switch and timecode, the song title and waveform) are all built here from
// the studio's answer, written with textContent; the page's HTML holds only the layout.
// Below the hero: the name statement lights line by line, and each section fades in as it scrolls into view.
// Hover, keyboard focus, the pause button and reduced motion stop the arc; reduced motion also keeps clips still and
// shows every section at once. A click on a card's sample, or the Music card's button, opens it in the viewer.
// The viewer shows a sample with its title and description, and for a member's piece the credit they
// chose and a "Report this" link. Such a piece has an address of its own, /#submission-<id>, that opens it here; it is
// looked up only among the samples the five answers list, and one that is not there says so.

(function(){
  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  // Samples load from media.meraqi.ai; each studio's answer comes from the site's own /api/media.
  var MEDIA = 'https://media.meraqi.ai';
  var LIST_TIMEOUT = 4000;
  var STUDIOS = [
    { key: 'image-studio', name: 'Image Studio', col: '#f6a085',
      draw: 'M20 26h80v68H20z M20 80l26-24 18 16 14-12 22 20 M78 44a7 7 0 1 0 0.1 0' },
    { key: 'reels-studio', name: 'Reels Studio', col: '#7aa7ff',
      draw: 'M34 18h52v84H34z M52 48l20 12-20 12z M34 30h52 M34 90h52' },
    { key: 'design-studio', name: 'Print Studio', col: '#f7b9c8', card: true,
      draw: 'M28 22h44v60H28z M48 38h44v60H48z M56 50h28 M56 58h28 M56 66h18 M34 30h10' },
    { key: 'animation-studio', name: 'Animation Studio', col: '#c3a6ff',
      draw: 'M16 96h88 M20 34c10 6 18 26 22 62c6-34 14-48 22-48s14 16 18 48c2-14 5-22 9-27 M98 60m-11 0a11 11 0 1 0 22 0a11 11 0 1 0-22 0' },
    { key: 'music-studio', name: 'Music Studio', col: '#6fdcc4',
      draw: 'M14 60h8l6-22 8 44 8-34 8 24 8-40 8 52 8-30 8 18 8-10h12 M44 98V84 M76 98V84' }
  ];
  // Seven places on the carousel, four in view; Image and Design, which have the most samples, take two places each,
  // apart.
  var ORDER = [0, 1, 2, 3, 0, 4, 2];
  var N = ORDER.length, STEP = 24, SLIDE = 5000, TURN = 4200, SHOW = 2, FADE = 0.5;
  var W = 360, R = 900;
  var SVG = 'http://www.w3.org/2000/svg';

  var arc = document.getElementById('arc');
  // With reduced motion the arc rests half a step along, so four different studios are in view.
  var tiles = [], t = reduce ? 3.5 : 0, paused = reduce, hover = false, kbd = false, viewing = null;
  var scrollFx = null;

  function el(tag, cls, text){
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function svgNode(name, attrs){
    var n = document.createElementNS(SVG, name);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }

  // One studio's answer, or null when it fails or takes longer than the timeout; a late answer is ignored.
  function load(s){
    return new Promise(function(resolve){
      var done = false, ctl = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function(){
        if (done) return;
        done = true;
        if (ctl) ctl.abort();
        resolve(null);
      }, LIST_TIMEOUT);
      fetch('/api/media/' + s.key, ctl ? { signal: ctl.signal } : undefined)
        .then(function(r){ return r.ok ? r.json() : null; })
        .catch(function(){ return null; })
        .then(function(m){
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(m && Array.isArray(m.items) ? m : null);
        });
    });
  }

  // The address of a file in a studio's folder; a file name may hold a character an address must escape.
  function addr(s, file){ return MEDIA + '/' + s.key + '/' + encodeURIComponent(file); }

  function text(v){ return typeof v === 'string' ? v : ''; }

  // A member's piece is named submission-<id>, and that name without its extension is its address on this page.
  var PIECE = /^submission-[0-9a-f]{64}$/;
  function pieceId(file){
    var stem = String(file).replace(/\.[^.]+$/, '');
    return PIECE.test(stem) ? stem : '';
  }

  function tileItems(s, m){
    return ((m && m.items) || []).map(function(it){
      return { file: it.file, src: addr(s, it.web || it.file), full: addr(s, it.file), video: it.type === 'video', alt: it.alt || '',
        title: text(it.title), credit: text(it.credit), poster: it.poster ? addr(s, it.poster) : '', id: pieceId(it.file) };
    });
  }

  // ---- the studio cards ----

  // What each card shows from its studio's card file: the kind of sample, how many, and the frame that holds them.
  var FRAMES = {
    'image-studio': { type: 'image', count: 1, build: frameImage },
    'design-studio': { type: 'image', count: 2, build: frameDesign, opens: true },
    'reels-studio': { type: 'video', count: 1, build: frameReels },
    'animation-studio': { type: 'video', count: 1, build: frameAnimation },
    'music-studio': { type: 'video', count: 1, build: frameMusic }
  };
  var WAVE = [30, 52, 74, 46, 88, 64, 40, 70, 92, 58, 36, 66, 84, 50, 28, 62, 90, 72, 44, 56, 80, 38,
    60, 86, 48, 34, 70, 54, 42, 76, 58, 32, 64, 46, 82, 50];

  function renderCard(s, m){
    var card = document.querySelector('article[data-studio="' + s.key + '"]');
    if (!card) return;
    var frame = card.querySelector('[data-part="media"]');
    var head = card.querySelector('[data-part="headline"]');
    var facts = card.querySelector('[data-part="facts"]');
    var data = m && m.card && typeof m.card === 'object' ? m.card : null;
    var shown = [];
    if (data) {
      if (typeof data.headline === 'string' && data.headline) { head.textContent = data.headline; head.hidden = false; }
      (Array.isArray(data.facts) ? data.facts : []).forEach(function(f){
        if (typeof f === 'string' && f) facts.appendChild(el('li', '', f));
      });
      facts.hidden = !facts.children.length;
      shown = pick(s, m, data);
    }
    frame.textContent = '';
    if (shown.length) {
      FRAMES[s.key].build(frame, shown, s, data);
      opener(frame, s, shown[shown.length - 1], !!FRAMES[s.key].opens);
    } else frame.appendChild(drawing(s));
  }

  // A click or Enter anywhere on a card's sample opens that sample in the viewer, as a tile does. The preview's own
  // controls are decoration under this button and stay out of reach of assistive technology. Where each picture is its
  // own control (the Design card), this one only catches a click on the toolbar or a blank part, and is not a tab stop.
  function opener(frame, s, it, own){
    var b = el('button', 'sc-open');
    b.type = 'button';
    b.setAttribute('data-part', 'open');
    b.setAttribute('aria-label', 'Open the ' + s.name + ' sample');
    if (own) { b.tabIndex = -1; b.setAttribute('aria-hidden', 'true'); }
    // Closing the viewer returns focus to a control a person can reach: the front picture's own button when this one
    // is the hidden catch-all.
    b.addEventListener('click', function(){ openSample(s, it.file, own && frame._front ? frame._front : b); });
    frame.appendChild(b);
  }

  // The viewer on one sample of a studio, opened from a card; closing it returns focus to the control that opened it.
  function openSample(s, file, trigger){
    var j = -1;
    (s.items || []).forEach(function(q, i){ if (q.file === file) j = i; });
    if (j < 0 || !dlg || dlg.open) return;
    viewing = { T: { s: s, btn: trigger }, j: j };
    syncClips();
    showSample();
    openDialog();
  }

  // A card that cannot be built shows its studio's line drawing alone, with its headline and facts hidden.
  function resetCard(s){
    var card = document.querySelector('article[data-studio="' + s.key + '"]');
    if (!card) return;
    var head = card.querySelector('[data-part="headline"]');
    var facts = card.querySelector('[data-part="facts"]');
    var frame = card.querySelector('[data-part="media"]');
    head.textContent = ''; head.hidden = true;
    facts.textContent = ''; facts.hidden = true;
    frame.textContent = '';
    frame.appendChild(drawing(s));
  }

  // The samples a card shows: those its card file lists, in order, of the kind its frame holds, up to its count.
  function pick(s, m, data){
    var rule = FRAMES[s.key], byFile = {}, out = [];
    m.items.forEach(function(it){ if (it && typeof it.file === 'string') byFile[it.file] = it; });
    (Array.isArray(data.show) ? data.show : []).forEach(function(f){
      var it = byFile[f];
      if (it && it.type === rule.type && out.length < rule.count) out.push(it);
    });
    return out;
  }

  function drawing(s){
    var d = el('div', 'sc-draw');
    var svg = svgNode('svg', { 'aria-hidden': 'true', width: '150', height: '150', viewBox: '0 0 120 120', fill: 'none',
      'stroke-width': '1.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    svg.appendChild(svgNode('path', { d: s.draw }));
    d.appendChild(svg);
    return d;
  }

  function pic(it, s, cls){
    var img = el('img', cls);
    img.src = addr(s, it.web || it.file);
    img.alt = it.alt || '';
    img.loading = 'lazy'; img.decoding = 'async';
    return img;
  }

  function clip(it, s){
    var v = el('video', 'sc-pic');
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'metadata';
    v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    if (it.alt) v.setAttribute('aria-label', it.alt);
    if (it.poster) v.poster = addr(s, it.poster);
    v.src = addr(s, it.file);
    return v;
  }

  // A card clip plays muted while at least a quarter of it is on screen and the viewer is closed, and not at all
  // under reduced motion.
  var clipWatch = null, cardClips = [];
  function play(v){ var p = v.play(); if (p && p.catch) p.catch(function(){}); }
  function syncClips(){
    cardClips.forEach(function(v){ if (v._vis && !viewing) play(v); else v.pause(); });
  }
  function watch(v){
    v.muted = true;
    if (reduce) { v.removeAttribute('autoplay'); v.pause(); return; }
    cardClips.push(v);
    if (!('IntersectionObserver' in window)) { v._vis = true; syncClips(); return; }
    if (!clipWatch) {
      clipWatch = new IntersectionObserver(function(entries){
        entries.forEach(function(en){ en.target._vis = en.isIntersecting; });
        syncClips();
      }, { threshold: 0.25 });
    }
    clipWatch.observe(v);
  }

  function eye(){
    var s = svgNode('svg', { 'aria-hidden': 'true', width: '14', height: '14', viewBox: '0 0 16 16', fill: 'none',
      stroke: 'currentColor', 'stroke-width': '1.4' });
    s.appendChild(svgNode('path', { d: 'M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z' }));
    s.appendChild(svgNode('circle', { cx: '8', cy: '8', r: '2' }));
    return s;
  }

  // Image Studio: the picture, its title as the text layer, and the Layers panel whose Background is the picture.
  function frameImage(frame, shown, s){
    var it = shown[0], title = typeof it.title === 'string' ? it.title : '';
    frame.appendChild(pic(it, s, 'sc-pic'));
    if (title) {
      var tx = el('div', 'sc-text');
      tx.setAttribute('data-part', 'title');
      tx.appendChild(document.createTextNode(title));
      tx.appendChild(el('i')); tx.appendChild(el('i'));
      frame.appendChild(tx);
    }
    var lay = el('div', 'sc-layers');
    lay.setAttribute('data-part', 'layers');
    lay.setAttribute('aria-hidden', 'true');
    lay.appendChild(el('div', 'sc-layers-h t-label', 'Layers'));
    function row(on, lead, label){
      var r = el('div', 'sc-layer' + (on ? ' on' : ''));
      r.appendChild(eye()); r.appendChild(lead); r.appendChild(el('span', '', label));
      lay.appendChild(r);
    }
    if (title) row(true, el('span', 'sc-layer-t', 'T'), 'Text');
    row(false, el('span', 'sc-layer-sw'), 'Accents');
    var th = pic(it, s, 'sc-layer-th');
    th.alt = ''; th.setAttribute('data-part', 'layers-thumb');
    row(false, th, 'Background');
    frame.appendChild(lay);
  }

  // Print Studio: the toolbar, with the labels its card file gives the front card (or its icons alone), and the cards.
  function frameDesign(frame, shown, s, data){
    var chips = [];
    for (var i = shown.length - 1; i >= 0 && !chips.length; i--) {
      var c = data.chips && data.chips[shown[i].file];
      if (Array.isArray(c)) chips = c.filter(function(x){ return typeof x === 'string' && x; });
    }
    var bar = el('div', 'sc-toolbar');
    bar.setAttribute('data-part', 'toolbar');
    bar.setAttribute('aria-hidden', 'true');
    var dots = el('span', 'sc-chip dots');
    dots.appendChild(el('i')); dots.appendChild(el('i')); dots.appendChild(el('i'));
    bar.appendChild(dots);
    // The last of two or more labels is the size, set at the right and dropped on a phone.
    chips.forEach(function(label, k){
      var chip = el('span', 'sc-chip' + (chips.length > 1 && k === chips.length - 1 ? ' size t-label' : ''), label);
      chip.setAttribute('data-part', 'chip');
      bar.appendChild(chip);
    });
    frame.appendChild(bar);
    if (shown.length > 1) frame.appendChild(cardPic(shown[0], s, 'sc-card-a'));
    var front = cardPic(shown[shown.length - 1], s, 'sc-card-b');
    frame.appendChild(front);
    frame._front = front;
  }

  // One of the Design card's pictures, as its own control that opens that picture in the viewer.
  function cardPic(it, s, cls){
    var b = el('button', cls);
    b.type = 'button';
    b.setAttribute('data-part', 'open');
    b.setAttribute('aria-label', it.alt ? 'Open ' + it.alt : 'Open the ' + s.name + ' sample');
    b.appendChild(pic(it, s));
    b.addEventListener('click', function(){ openSample(s, it.file, b); });
    return b;
  }

  function clock(sec){
    var n = Math.floor(sec);
    return Math.floor(n / 60) + ':' + ('0' + (n % 60)).slice(-2);
  }

  // Reels Studio: the clip, a shape switch and a player bar whose timecode are read from the playing clip.
  function frameReels(frame, shown, s){
    var v = clip(shown[0], s);
    frame.appendChild(v);
    var shape = el('div', 'sc-shape t-label');
    shape.setAttribute('data-part', 'shape');
    shape.setAttribute('aria-hidden', 'true');
    var opts = ['9:16', '16:9', '1:1'].map(function(label){
      var sp = el('span', '', label);
      shape.appendChild(sp);
      return sp;
    });
    frame.appendChild(shape);
    var bar = el('div', 'sc-bar'), fill = el('i'), time = el('span', 'sc-time t-label'), track = el('div', 'sc-track');
    bar.setAttribute('aria-hidden', 'true');
    var tri = svgNode('svg', { 'aria-hidden': 'true', width: '16', height: '16', viewBox: '0 0 14 14', fill: 'currentColor' });
    tri.appendChild(svgNode('path', { d: 'M4 2l8 5-8 5z' }));
    time.setAttribute('data-part', 'timecode');
    time.hidden = true;
    track.appendChild(fill);
    bar.appendChild(tri); bar.appendChild(track); bar.appendChild(time);
    frame.appendChild(bar);
    function sync(){
      var d = v.duration;
      if (!isFinite(d) || d <= 0) return;
      time.textContent = clock(v.currentTime) + ' / ' + clock(d);
      time.hidden = false;
      fill.style.width = Math.min(100, v.currentTime / d * 100).toFixed(1) + '%';
      if (v.videoWidth && v.videoHeight) {
        var r = v.videoWidth / v.videoHeight, on = r < 0.8 ? 0 : r > 1.25 ? 1 : 2;
        opts.forEach(function(sp, j){
          sp.className = j === on ? 'on' : '';
          if (j === on) sp.setAttribute('aria-current', 'true'); else sp.removeAttribute('aria-current');
        });
      }
    }
    ['loadedmetadata', 'durationchange', 'timeupdate', 'seeked'].forEach(function(ev){ v.addEventListener(ev, sync); });
    sync();
    watch(v);
  }

  function frameAnimation(frame, shown, s){
    var v = clip(shown[0], s);
    frame.appendChild(v);
    watch(v);
  }

  // Music Studio: the clip with the song's title and a waveform over it.
  function frameMusic(frame, shown, s){
    var it = shown[0], v = clip(it, s);
    frame.appendChild(v);
    var over = el('div', 'sc-over');
    if (typeof it.title === 'string' && it.title) {
      var song = el('span', 'sc-song', it.title);
      song.setAttribute('data-part', 'title');
      over.appendChild(song);
    }
    var wave = el('div', 'sc-wave');
    wave.setAttribute('data-part', 'wave'); wave.setAttribute('aria-hidden', 'true');
    WAVE.forEach(function(h, k){
      var bar = el('i', k < 22 ? '' : 'rest');
      bar.style.height = h + '%';
      wave.appendChild(bar);
    });
    over.appendChild(wave);
    frame.appendChild(over);
    // The button opens the song in the viewer, playing with sound and controls.
    var hear = el('button', 'sc-hear', 'Hear this song');
    hear.type = 'button';
    hear.setAttribute('data-part', 'hear');
    hear.addEventListener('click', function(e){ e.stopPropagation(); openSample(s, it.file, hear); });
    frame.appendChild(hear);
    watch(v);
  }

  // ---- the hero carousel ----

  // A tile stacks its samples and fades from one to the next, so a change never shows half of two pictures. A
  // sample's address is set only when it is shown or next (need), and once set is never cleared.
  function build(k){
    var s = STUDIOS[ORDER[k]], items = s.items, n = items.length;
    var twin = ORDER.indexOf(ORDER[k]) !== k;
    var T = { k: k, s: s, n: n, twin: twin, vids: [], media: [], slots: [], idx: 0, shown: -1, shownAt: performance.now(),
      hidden: null, failed: [] };
    T.clips = n > 0 && items.some(function(q){ return q.video; });
    if (twin) T.idx = Math.floor(n / 2);
    var tile = el('article', 'tile' + (s.card ? ' card' : '') + (!n || s.card ? ' on-colour' : ''));
    tile.setAttribute('data-studio', s.key);
    tile.style.background = s.col;
    tile.style.boxShadow = '0 26px 70px -12px ' + s.col + '66, 0 18px 40px rgba(0,0,0,0.35)';
    items.forEach(function(q, j){
      var slot = el('div', 'slot');
      if (q.video) {
        var v = el('video');
        v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.loop = n < 2;
        v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
        v.setAttribute('aria-label', q.alt);
        v.addEventListener('ended', function(){ if (j === T.idx) advance(T); });
        v.addEventListener('error', function(){ T.failed[j] = true; if (j === T.idx) advance(T); });
        T.vids[j] = v;
        T.media[j] = v;
        slot.appendChild(v);
      } else {
        var img = el('img');
        img.alt = q.alt; img.loading = 'lazy'; img.decoding = 'async';
        T.media[j] = img;
        slot.appendChild(img);
      }
      T.slots.push(slot);
      tile.appendChild(slot);
    });
    if (!n) {
      var d = el('div', 'tile-draw'), svg = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path');
      svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('width', '132'); svg.setAttribute('height', '132');
      svg.setAttribute('viewBox', '0 0 120 120'); svg.setAttribute('fill', 'none'); svg.style.stroke = 'var(--on-accent)';
      svg.setAttribute('stroke-width', '1.4'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('d', s.draw);
      svg.appendChild(path); d.appendChild(svg); tile.appendChild(d);
    }
    var label = el('div', 'tile-label'), name = el('span', 'tile-name');
    name.textContent = s.name; label.appendChild(name);
    tile.appendChild(label);
    if (n) {
      var b = el('button', 'tile-open');
      b.type = 'button'; b.setAttribute('aria-label', 'Open the ' + s.name + ' samples');
      b.addEventListener('click', function(){ openViewer(T); });
      tile.appendChild(b); T.btn = b;
    }
    T.el = tile;
    show(T, current(T));
    arc.appendChild(tile);
    return T;
  }

  function need(T, j){
    var m = T.media[j], q = T.s.items[j];
    if (!m || m.hasAttribute('src')) return;
    if (q.poster) m.poster = q.poster;
    m.src = q.src;
  }

  function show(T, j){
    if (T.shown === j || !T.n) return;
    need(T, j);
    need(T, (j + 1) % T.n);
    if (T.shown >= 0) T.slots[T.shown].classList.remove('on');
    T.slots[j].classList.add('on');
    T.shown = j;
  }

  // A clip tile moves to its next sample: the next clip when one ends, or a picture after 5 s. A clip that failed to
  // load is passed over; if every sample has failed, the tile stays where it is.
  function advance(T){
    for (var i = 0; i < T.n; i++) {
      T.idx = (T.idx + 1) % T.n;
      if (!T.failed[T.idx]) break;
    }
    T.shownAt = performance.now();
    var v = T.vids[T.idx];
    if (v) { try { v.currentTime = 0; } catch (e) {} }
    show(T, T.idx);
  }

  function current(T){
    if (T.clips || T.n < 2) return T.idx;
    return (Math.floor(t * TURN / SLIDE + T.k * 0.37) + T.idx) % T.n;
  }

  var last = performance.now();
  // A tile's place and depth follow t, the radius (layout sets it from the window size) and the set of tiles. A frame
  // in which none of them changed skips the tile style writes.
  var drawnT = NaN, drawnR = NaN, drawnN = -1;
  function frame(now){
    var dt = Math.min(now - last, 64);
    last = now;
    if (!paused && !hover && !kbd && !viewing) t += dt / TURN;
    var moved = t !== drawnT || R !== drawnR || tiles.length !== drawnN;
    drawnT = t; drawnR = R; drawnN = tiles.length;
    tiles.forEach(function(T){
      var rel = ((T.k - t) % N + N) % N;
      if (rel >= N / 2) rel -= N;
      var a = Math.abs(rel), th = rel * STEP * Math.PI / 180, hide = a >= SHOW + FADE;
      if (moved) {
        T.el.style.transform = 'translateX(' + (R * Math.sin(th)).toFixed(2) + 'px) translateZ(' + (R * (1 - Math.cos(th))).toFixed(2) + 'px) rotateY(' + (-rel * STEP).toFixed(3) + 'deg)';
        T.el.style.opacity = a <= SHOW ? 1 : hide ? 0 : ((SHOW + FADE - a) / FADE).toFixed(3);
        T.el.style.zIndex = Math.round(10 + a * 10);
      }
      // A tile out of view is hidden from assistive technology and keeps out of the tab order, unless it holds focus.
      var away = hide && !(T.btn && document.activeElement === T.btn);
      if (T.hidden !== away) {
        T.hidden = away;
        T.el.setAttribute('aria-hidden', away ? 'true' : 'false');
        if (T.btn) T.btn.tabIndex = away ? -1 : 0;
      }
      // A clip tile plays from the moment it comes into view until it leaves, one clip at a time inside the tile;
      // out of view it holds, and its next visit carries on with the clip it left in.
      if (!T.clips) { if (T.n > 1) show(T, current(T)); return; }
      var on = !reduce && !paused && !viewing && !hide;
      if (on && !T.vids[T.idx] && T.n > 1 && now - T.shownAt > SLIDE) advance(T);
      T.vids.forEach(function(v, j){
        if (!v) return;
        var playing = on && j === T.idx;
        if (playing && v.paused) { var p = v.play(); if (p && p.catch) p.catch(function(){}); }
        else if (!playing && !v.paused) v.pause();
      });
    });
    requestAnimationFrame(frame);
  }

  // The viewer: a picture large and still, a clip with sound and controls, previous and next.
  var dlg = document.getElementById('viewer');
  var vName = document.getElementById('viewer-name'), vCount = document.getElementById('viewer-count');
  var vMedia = document.getElementById('viewer-media'), vAlt = document.getElementById('viewer-alt');
  var vSteps = document.getElementById('viewer-steps'), vTitle = document.getElementById('viewer-title');
  var vBy = document.getElementById('viewer-by'), vCredit = document.getElementById('viewer-credit');
  var vReport = document.getElementById('viewer-report');

  // The words under a sample: its title, its description, and for a member's piece the credit and Report this.
  function words(title, body, credit, id){
    vTitle.textContent = title;
    vTitle.hidden = !title;
    vAlt.textContent = body;
    vAlt.hidden = !body;
    vCredit.textContent = credit ? 'Made by ' + credit : '';
    vCredit.hidden = !credit;
    // Focus on a link about to go moves to Close, so the arrow keys keep working.
    if (!id && document.activeElement === vReport) document.getElementById('viewer-close').focus();
    vReport.hidden = !id;
    if (id) {
      vReport.href = 'mailto:security@meraqi.ai?subject=' + encodeURIComponent('Report a piece on meraqi.ai')
        + '&body=' + encodeURIComponent('The piece: ' + location.origin + '/#' + id + '\n\nWhat is wrong with it:\n');
    } else vReport.removeAttribute('href');
    vBy.hidden = !credit && !id;
    fit();
  }

  // The sample gives up the height the words under it take, however many lines they run to, so the buttons stay on the
  // screen. 48 is the space the viewer keeps clear above and below it.
  function fit(){
    if (dlg.open) dlg.style.setProperty('--viewer-rest', Math.max(240, 48 + vMedia.parentNode.offsetHeight - vMedia.offsetHeight) + 'px');
  }
  function openDialog(){
    if (!dlg.open) dlg.showModal();
    fit();
  }

  function showSample(){
    var s = viewing.T.s, q = s.items[viewing.j];
    vName.textContent = s.name;
    vCount.textContent = (viewing.j + 1) + ' of ' + s.items.length;
    words(q.title, q.alt, q.credit, q.id);
    vSteps.hidden = s.items.length < 2;
    vMedia.textContent = '';
    if (q.video) {
      var v = el('video');
      if (q.poster) v.poster = q.poster;
      v.src = q.full; v.controls = true; v.playsInline = true; v.setAttribute('aria-label', q.alt);
      vMedia.appendChild(v);
      var p = v.play();
      if (p && p.catch) p.catch(function(){ v.muted = true; var p2 = v.play(); if (p2 && p2.catch) p2.catch(function(){}); });
    } else {
      var img = el('img');
      img.src = q.full; img.alt = q.alt;
      vMedia.appendChild(img);
    }
  }
  function step(d){
    if (!viewing) return;
    var n = viewing.T.s.items.length;
    if (n < 2) return;
    viewing.j = ((viewing.j + d) % n + n) % n;
    leaveAddress();
    showSample();
  }

  // The address of a member's piece in the location bar, or '' when it holds none.
  function addressed(){
    var id = location.hash.slice(1);
    return PIECE.test(id) ? id : '';
  }
  // Once the viewer shows another sample or closes, the bar no longer names the piece, so the same link works again.
  // Until the answers are in, the piece has not been looked for yet and its address stays.
  function leaveAddress(){
    if (answers && addressed()) history.replaceState(history.state, '', location.pathname + location.search);
  }
  // Opens the piece the location bar names. One that no answer lists says so; when an answer is missing, it may be
  // there, so the words say that instead.
  var answers = null;
  function openAddressed(){
    var id = addressed();
    if (!id || !answers || !dlg) return;
    var found = null;
    STUDIOS.forEach(function(s){
      s.items.forEach(function(q, j){ if (q.id === id) found = { T: { s: s }, j: j }; });
    });
    viewing = found || { T: { s: { items: [] } }, j: 0 };
    syncClips();
    if (found) showSample();
    else {
      vName.textContent = 'Meraqi';
      vCount.textContent = '';
      vMedia.textContent = '';
      vSteps.hidden = true;
      words('', answers.every(Boolean) ? 'This piece isn\u2019t showing right now.'
        : 'We couldn\u2019t check this piece just now. Reload the page to try again.', '', '');
    }
    openDialog();
  }
  function openViewer(T){
    viewing = { T: T, j: current(T) };
    syncClips();
    showSample();
    openDialog();
  }
  if (dlg) {
    document.getElementById('viewer-close').addEventListener('click', function(){ dlg.close(); });
    document.getElementById('viewer-prev').addEventListener('click', function(){ step(-1); });
    document.getElementById('viewer-next').addEventListener('click', function(){ step(1); });
    dlg.addEventListener('click', function(e){ if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('keydown', function(e){
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
    });
    window.addEventListener('resize', fit);
    dlg.addEventListener('close', function(){
      vMedia.textContent = '';
      leaveAddress();
      var T = viewing && viewing.T;
      viewing = null;
      syncClips();
      if (T && T.btn) T.btn.focus();
    });
  }

  if (arc) {
    var pause = document.getElementById('arc-pause');
    pause.hidden = false;
    // The button's words and mark say what a press does next.
    var setPaused = function(p){
      paused = p;
      pause.classList.toggle('is-paused', p);
      pause.lastElementChild.textContent = p ? 'Resume the carousel' : 'Pause the carousel';
    };
    pause.addEventListener('click', function(){ setPaused(!paused); });
    setPaused(paused);
    arc.addEventListener('pointerenter', function(e){ if (e.pointerType === 'mouse') hover = true; });
    arc.addEventListener('pointerleave', function(){ hover = false; });
    // The arc also pauses while keyboard focus is inside it, and resumes when focus leaves.
    arc.addEventListener('focusin', function(e){
      var key = true;
      try { key = e.target.matches(':focus-visible'); } catch (err) {}
      kbd = key;
    });
    arc.addEventListener('focusout', function(e){
      if (!e.relatedTarget || !arc.contains(e.relatedTarget)) kbd = false;
    });
    // Tile size follows the window: four across on a wide screen with the outer two cut by its edges, as in a
    // cylinder seen from inside; fewer and as large as fits on a phone.
    var layout = function(){
      var vw = window.innerWidth || 1440, vh = window.innerHeight || 800;
      var ratio = vw >= 861 ? 1.01 : 1.22;
      W = Math.round(Math.max(200, Math.min(340, vw * 0.23)));
      var H = Math.round(W * ratio);
      // The tiles also size by the window's height, so the caption and the pause button stay inside the first screen:
      // the arc is 1.24 times a tile's height, and what lies above it and below it is measured.
      var a = arc.getBoundingClientRect(), pb = pause.getBoundingClientRect();
      var room = vh - 6 - (a.top + (window.pageYOffset || 0)) - (pb.bottom - a.bottom);
      if (room > 0 && H * 1.24 > room) {
        W = Math.max(160, Math.floor(W * (room / 1.24) / H));
        H = Math.round(W * ratio);
      }
      R = Math.round((W + 18) / (2 * Math.sin(STEP * Math.PI / 360)));
      arc.style.setProperty('--tw', W + 'px');
      arc.style.setProperty('--th', H + 'px');
      arc.style.perspectiveOrigin = '50% ' + Math.round(H * 0.12 + H / 2) + 'px';
    };
    window.addEventListener('resize', layout);
    layout();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
  }

  // Each studio's answer is fetched once. Its card is built as soon as it arrives; the arc is built when every
  // answer has arrived or timed out.
  Promise.all(STUDIOS.map(function(s){
    return load(s).then(function(m){
      s.items = tileItems(s, m);
      // One card that fails to build never stops the arc or the scroll effects.
      try { renderCard(s, m); } catch (e) { try { resetCard(s); } catch (e2) {} }
      try { if (scrollFx) scrollFx(); } catch (e3) {}
      return m;
    });
  })).then(function(all){
    if (arc) {
      for (var k = 0; k < N; k++) tiles.push(build(k));
      requestAnimationFrame(frame);
    }
    answers = all;
    window.addEventListener('hashchange', openAddressed);
    openAddressed();
    if (scrollFx) scrollFx();
  });

  // Scroll: the name statement lights line by line, and each .bi block fades in (200 ms at most, no blur) once its top
  // is above 92% of the window. Without scripts, or under reduced motion, everything shows at once.
  var meaning = document.getElementById('meaning');
  var lines = meaning ? meaning.querySelectorAll('.lit') : [];
  var blocks = document.querySelectorAll('.bi');
  if (reduce) return;
  lines.forEach(function(l){ l.style.transition = 'color 700ms cubic-bezier(0.22, 1, 0.36, 1)'; });
  // A block with keyboard focus inside it shows at once.
  document.addEventListener('focusin', function(e){
    var b = e.target.closest ? e.target.closest('.bi') : null;
    if (b && !b._on) { b._on = true; b.style.opacity = ''; }
  });
  var queued = false;
  function onScroll(){
    queued = false;
    var vh = window.innerHeight || 800;
    if (meaning) {
      var r = meaning.getBoundingClientRect();
      var p = Math.max(0, Math.min(1, (vh * 0.85 - r.top) / (r.height * 0.8 + 1)));
      var lit = Math.min(4, Math.floor(p * 4.999));
      lines.forEach(function(l, i){ l.style.color = i < lit ? '' : '#6f88a6'; });
    }
    blocks.forEach(function(b){
      if (b._on) return;
      if (b.getBoundingClientRect().top < vh * 0.92) { b._on = true; b.style.opacity = ''; }
      else b.style.opacity = '0';
    });
  }
  function queue(){ if (!queued) { queued = true; requestAnimationFrame(onScroll); } }
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  scrollFx = onScroll;
  onScroll();
  blocks.forEach(function(b){ b.style.transition = 'opacity 200ms ease-out'; });
})();
