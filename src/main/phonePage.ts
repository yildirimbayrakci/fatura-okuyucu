// Telefonda açılan fotoğraf gönderme sayfası (tek dosya, dış kaynak yok).
// Fotoğraflar telefonda JPEG'e çevrilip küçültülür (iPhone HEIC dahil), sonra sırayla gönderilir.

import type { PhoneClient } from '../shared/api'

/** HTML içine güvenle gömülecek JSON ("</script>" kapanışını engeller). */
function scriptJson(v: unknown): string {
  return JSON.stringify(v).replace(/</g, '\\u003c')
}

export function mobilePageHtml(uploadPath: string, clients: PhoneClient[] = [], defaultClientId?: string, maxSide = 2600): string {
  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#111b2b">
<title>Fiş gönder · Aphos</title>
<style>
  :root { --bg:#f4f5f7; --card:#fff; --text:#1c2430; --muted:#6b7482; --primary:#2458d3; --good:#137a3d; --bad:#b42318; }
  * { box-sizing: border-box; }
  [hidden] { display:none !important; }
  body { margin:0; font-family: -apple-system, system-ui, "Segoe UI", Roboto, sans-serif; background:var(--bg); color:var(--text); }
  header { background:#111b2b; color:#fff; padding: calc(16px + env(safe-area-inset-top)) 18px 16px; }
  header h1 { margin:0; font-size:19px; }
  header p { margin:4px 0 0; color:#aab4c3; font-size:13px; }
  main { padding:16px; max-width:560px; margin:0 auto; }
  .btn { display:flex; align-items:center; justify-content:center; gap:10px; width:100%; padding:18px; margin-bottom:12px;
         border-radius:14px; font-size:17px; font-weight:600; border:0; color:#fff; background:var(--primary); cursor:pointer; }
  .btn.secondary { background:#fff; color:var(--primary); border:2px solid var(--primary); }
  .btn svg { width:24px; height:24px; }
  input[type=file] { display:none; }
  .card { background:var(--card); border-radius:14px; padding:14px; margin-top:6px; box-shadow:0 1px 3px rgba(0,0,0,.08); }
  .card h2 { font-size:14px; margin:0 0 8px; color:var(--muted); font-weight:600; }
  ul { list-style:none; margin:0; padding:0; }
  li { display:flex; align-items:center; gap:10px; padding:8px 0; border-bottom:1px solid #eef0f3; font-size:14px; }
  li:last-child { border-bottom:0; }
  li img { width:44px; height:44px; object-fit:cover; border-radius:8px; background:#eee; flex:none; }
  li .name { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  li .st { font-size:13px; color:var(--muted); white-space:nowrap; }
  li .st.ok { color:var(--good); font-weight:600; }
  li .st.err { color:var(--bad); font-weight:600; }
  .empty { color:var(--muted); font-size:14px; }
  .tips { font-size:13px; color:var(--muted); line-height:1.5; }
  .tips li { display:list-item; border:0; padding:2px 0; margin-left:18px; list-style:disc; }
  .summary { font-size:14px; margin:0 0 10px; }
  .client { display:block; margin-bottom:14px; }
  .client span { display:block; font-size:13px; color:var(--muted); font-weight:600; margin-bottom:6px; }
  .client select, .client input { width:100%; padding:14px 12px; font-size:17px; border-radius:12px; border:1px solid #cfd4dc; background:#fff; color:var(--text); }
  .client input { margin-bottom:8px; }
  /* Kırpma ekranı (kameradan sonra) */
  .editor { position:fixed; inset:0; z-index:10; background:#0b0f16; color:#fff; display:flex; flex-direction:column; overscroll-behavior:none; }
  .ed-top { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:calc(8px + env(safe-area-inset-top)) 8px 6px; font-size:13px; color:#c6cfdc; text-align:center; }
  .ed-link { background:none; border:0; color:#fff; font-size:16px; font-weight:600; padding:10px 8px; touch-action:manipulation; }
  .ed-stage { flex:1; position:relative; min-height:0; }
  .ed-stage canvas { position:absolute; inset:0; width:100%; height:100%; touch-action:none; }
  .ed-bar { display:flex; gap:8px; padding:8px 12px calc(12px + env(safe-area-inset-bottom)); }
  .ed-btn { flex:1; display:flex; flex-direction:column; align-items:center; gap:4px; padding:10px 6px; border-radius:12px; border:1px solid rgba(255,255,255,.25);
            background:transparent; color:#fff; font-size:14px; font-weight:600; touch-action:manipulation; }
  .ed-btn svg { width:22px; height:22px; }
  .ed-btn.primary { flex:1.4; background:var(--primary); border-color:var(--primary); }
  /* Galeriden seçilenler: gönderilmeden önce (isteğe bağlı) düzenleme */
  .tray { margin-bottom:12px; }
  .tray-hint { font-size:13px; color:var(--muted); margin:0 0 10px; }
  .tray-grid { display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; margin-bottom:12px; }
  .tray-item { position:relative; aspect-ratio:1; border-radius:10px; overflow:hidden; background:#eee; }
  .tray-item img { width:100%; height:100%; object-fit:cover; display:block; }
  .tray-x { position:absolute; top:4px; right:4px; width:28px; height:28px; border-radius:14px; border:0; background:rgba(0,0,0,.6);
            color:#fff; font-size:18px; line-height:28px; padding:0; touch-action:manipulation; }
  .tray-badge { position:absolute; left:4px; bottom:4px; padding:2px 7px; border-radius:8px; background:var(--good); color:#fff;
                font-size:11px; font-weight:600; }
</style>
</head>
<body>
<header>
  <h1>Fiş / fatura gönder</h1>
  <p>Fotoğraflar doğrudan bilgisayardaki Aphos'a gider.</p>
</header>
<main>
  <div class="client" id="clientBox" hidden>
    <span>Mükellef</span>
    <input id="clientSearch" type="search" placeholder="Ara: mükellef adı" autocomplete="off" hidden>
    <select id="client" aria-label="Mükellef"></select>
  </div>
  <label class="btn" for="cam">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
    Fotoğraf çek
  </label>
  <input id="cam" type="file" accept="image/*" capture="environment">
  <label class="btn secondary" for="gal">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
    Galeriden seç
  </label>
  <input id="gal" type="file" accept="image/*" multiple>

  <div class="card tray" id="tray" hidden>
    <h2>Seçilen fotoğraflar (<span id="trayCount">0</span>)</h2>
    <p class="tray-hint">İsterseniz fotoğrafa dokunup kırpın / döndürün; gerekmiyorsa doğrudan gönderin.</p>
    <div class="tray-grid" id="trayGrid"></div>
    <button type="button" class="btn" id="traySend">Hepsini gönder</button>
    <button type="button" class="btn secondary" id="trayClear">Vazgeç</button>
  </div>

  <div class="card">
    <h2>Gönderilenler</h2>
    <p class="summary" id="summary" hidden></p>
    <ul id="list"><li class="empty">Henüz fotoğraf gönderilmedi.</li></ul>
  </div>

  <div class="card">
    <h2>İyi sonuç için</h2>
    <ul class="tips">
      <li>Fişleri düz, koyu renkli bir zemine yan yana koyun; üst üste binmesin.</li>
      <li>Telefonu fişlere paralel tutun, gölge düşürmeyin, flaş parlamasından kaçının.</li>
      <li>Bir fotoğrafta birden çok fiş olabilir; yazılar okunacak kadar net olmalı.</li>
      <li>Karekodlu fişlerde karekod da görünsün.</li>
      <li>Araç satış sözleşmesinde sayfanın tamamı görünsün (sağ üstteki mavi belge no damgası dahil); her fotoğrafa bir sözleşme.</li>
    </ul>
  </div>
</main>
<div class="editor" id="editor" hidden>
  <div class="ed-top">
    <button type="button" class="ed-link" id="edCancel">Vazgeç</button>
    <span>Köşeleri sürükleyip fişi çerçeveleyin</span>
    <button type="button" class="ed-link" id="edReset">Tamamı</button>
  </div>
  <div class="ed-stage"><canvas id="edCanvas"></canvas></div>
  <div class="ed-bar">
    <button type="button" class="ed-btn" id="edRotate">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>
      Döndür
    </button>
    <button type="button" class="ed-btn" id="edRetake">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
      Yeniden çek
    </button>
    <button type="button" class="ed-btn primary" id="edSend">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/></svg>
      <span id="edSendLabel">Gönder</span>
    </button>
  </div>
</div>
<script>
(function () {
  var UPLOAD = ${scriptJson(uploadPath)};
  var CLIENTS = ${scriptJson(clients)};
  var DEFAULT_CLIENT = ${scriptJson(defaultClientId ?? '')};
  var MAX_SIDE = ${scriptJson(maxSide)};
  var list = document.getElementById('list');
  var clientSel = document.getElementById('client');

  // Mükellef seçimi: telefonda son seçilen hatırlanır; yoksa bilgisayarda seçili olan.
  // Çok mükellef varsa arama kutusu listeyi daraltır (listede en çok MAX_OPTIONS ad; tek sonuç kalırsa o seçilir).
  (function () {
    if (!CLIENTS.length) return;
    document.getElementById('clientBox').hidden = false;
    var MAX_OPTIONS = 200;
    var FOLD = { 'ı': 'i', 'ğ': 'g', 'ü': 'u', 'ş': 's', 'ö': 'o', 'ç': 'c', 'â': 'a', 'î': 'i', 'û': 'u' };
    function fold(s) {
      return String(s).toLocaleLowerCase('tr-TR').replace(/[ığüşöçâîû]/g, function (ch) { return FOLD[ch]; })
        .replace(/[^a-z0-9]+/g, ' ').trim();
    }
    CLIENTS.forEach(function (c) { c.f = fold(c.name); });
    var saved = '';
    try { saved = localStorage.getItem('aphos.client') || ''; } catch (e) {}
    var ids = CLIENTS.map(function (c) { return c.id; });
    var selected = ids.indexOf(saved) >= 0 ? saved : (ids.indexOf(DEFAULT_CLIENT) >= 0 ? DEFAULT_CLIENT : '');
    function option(value, text, disabled) {
      var o = document.createElement('option');
      o.value = value;
      o.textContent = text;
      o.disabled = !!disabled;
      clientSel.appendChild(o);
    }
    function fill(q) {
      var words = fold(q).split(' ').filter(Boolean);
      var matches = CLIENTS.filter(function (c) {
        return words.every(function (w) { return c.f.indexOf(w) >= 0; });
      });
      if (words.length && matches.length === 1) selected = matches[0].id;
      clientSel.innerHTML = '';
      option('', '— Seçilmedi (sonra atanır) —');
      var cur = CLIENTS.filter(function (c) { return c.id === selected; })[0];
      if (cur && matches.indexOf(cur) < 0) option(cur.id, cur.name);
      matches.slice(0, MAX_OPTIONS).forEach(function (c) { option(c.id, c.name); });
      if (matches.length > MAX_OPTIONS) option('-', '… ' + (matches.length - MAX_OPTIONS) + ' mükellef daha: aramayı daraltın', true);
      if (words.length && !matches.length) option('-', 'Eşleşen mükellef yok', true);
      clientSel.value = selected;
    }
    function save() {
      try { localStorage.setItem('aphos.client', selected); } catch (e) {}
    }
    var search = document.getElementById('clientSearch');
    if (CLIENTS.length > 15) {
      search.hidden = false;
      search.addEventListener('input', function () { fill(search.value); save(); });
    }
    fill('');
    clientSel.addEventListener('change', function () {
      selected = clientSel.value;
      save();
    });
  })();
  var summary = document.getElementById('summary');
  var queue = [];
  var busy = false;
  var sent = 0;

  function row(file, label) {
    var empty = list.querySelector('.empty');
    if (empty) empty.remove();
    var li = document.createElement('li');
    var img = document.createElement('img');
    img.src = URL.createObjectURL(file);
    var name = document.createElement('span');
    name.className = 'name';
    name.textContent = label || file.name || 'foto.jpg';
    var st = document.createElement('span');
    st.className = 'st';
    st.textContent = 'Sırada';
    li.appendChild(img); li.appendChild(name); li.appendChild(st);
    list.insertBefore(li, list.firstChild);
    return st;
  }

  function toJpeg(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        var k = Math.min(1, MAX_SIDE / Math.max(w, h));
        var c = document.createElement('canvas');
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { resolve(b || file); }, 'image/jpeg', 0.9);
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }

  function upload(blob, name, st, clientId) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', UPLOAD);
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(name.replace(/\\.[^.]+$/, '') + '.jpg'));
      if (clientId) xhr.setRequestHeader('X-Client-Id', encodeURIComponent(clientId));
      xhr.upload.onprogress = function (e) { if (e.lengthComputable) st.textContent = 'Gönderiliyor %' + Math.round(e.loaded / e.total * 100); };
      xhr.onload = function () { xhr.status === 200 ? resolve() : reject(new Error(xhr.responseText || ('Hata ' + xhr.status))); };
      xhr.onerror = function () { reject(new Error('Bağlantı yok')); };
      xhr.send(blob);
    });
  }

  function next() {
    if (busy || !queue.length) return;
    busy = true;
    var item = queue.shift();
    item.st.textContent = 'Hazırlanıyor';
    // Kırpılan fotoğraf zaten JPEG ve boyutlandırılmış
    (item.blob ? Promise.resolve(item.blob) : toJpeg(item.file)).then(function (blob) {
      return upload(blob, item.file.name || 'foto', item.st, item.clientId);
    }).then(function () {
      item.st.textContent = 'Gönderildi';
      item.st.className = 'st ok';
      sent++;
      summary.hidden = false;
      summary.textContent = sent + ' fotoğraf gönderildi. Bilgisayarda otomatik okunuyor.';
    }).catch(function (err) {
      item.st.textContent = err.message;
      item.st.className = 'st err';
    }).then(function () { busy = false; next(); });
  }

  function add(files) {
    // Mükellef, fotoğraf seçildiği andaki seçimdir (sırada beklerken değiştirilse de etkilenmez).
    for (var i = 0; i < files.length; i++) queue.push({ file: files[i], st: row(files[i]), clientId: clientSel.value });
    next();
  }

  // Kameradan gelen fotoğraf önce kırpma ekranında açılır; galeriden seçilenler doğrudan gönderilir.
  // Kırpma fotoğrafın tam çözünürlüğünden yapılır: fiş, küçültülmeden önce karenin daha büyük bir kısmını kaplar (OCR için daha çok ayrıntı).
  var editor = document.getElementById('editor');
  var edCanvas = document.getElementById('edCanvas');
  var ed = null;
  var drag = null;
  var drawPending = false;
  var cam = document.getElementById('cam');
  var gal = document.getElementById('gal');

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  // opts.mode: 'camera' (Gönder: hemen gönderilir) ya da 'tray' (Tamam: seçilenler listesine döner, kırpma saklanır)
  // opts.state: önceki kırpma/döndürme (listedeki fotoğraf yeniden açılınca); opts.onDone(blob, state)
  function openEditor(file, opts) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      var w = img.naturalWidth, h = img.naturalHeight;
      // Ekranda çizim için küçük kopya (sürüklerken akıcı olsun)
      var k = Math.min(1, 1600 / Math.max(w, h));
      var preview = document.createElement('canvas');
      preview.width = Math.round(w * k); preview.height = Math.round(h * k);
      preview.getContext('2d').drawImage(img, 0, 0, preview.width, preview.height);
      var st = opts.state;
      ed = {
        file: file, img: img, preview: preview, mode: opts.mode, onDone: opts.onDone,
        rot: st ? st.rot : 0,
        crop: st ? { x: st.crop.x, y: st.crop.y, w: st.crop.w, h: st.crop.h } : { x: 0, y: 0, w: 1, h: 1 }
      };
      document.getElementById('edRetake').hidden = opts.mode === 'tray';
      document.getElementById('edSendLabel').textContent = opts.mode === 'tray' ? 'Tamam' : 'Gönder';
      editor.hidden = false;
      document.body.style.overflow = 'hidden';
      draw();
    };
    // Tarayıcı açamadıysa (ör. HEIC): kameradan geldiyse olduğu gibi gönderilir; listede düzenlenmeden kalır
    img.onerror = function () {
      URL.revokeObjectURL(url);
      if (opts.mode === 'camera') add([file]);
      else alert('Bu fotoğraf burada düzenlenemiyor; olduğu gibi gönderilecek.');
    };
    img.src = url;
  }

  function closeEditor() {
    editor.hidden = true;
    document.body.style.overflow = '';
    ed = null;
    drag = null;
  }

  /** Görüntünün ekrandaki yeri; kırpma alanı döndürülmüş görüntüde 0..1 oranlarıyla tutulur. */
  function layout() {
    var dpr = window.devicePixelRatio || 1;
    var cw = edCanvas.clientWidth, ch = edCanvas.clientHeight;
    edCanvas.width = Math.round(cw * dpr); edCanvas.height = Math.round(ch * dpr);
    var w = ed.img.naturalWidth, h = ed.img.naturalHeight;
    var rw = ed.rot % 2 ? h : w, rh = ed.rot % 2 ? w : h;
    var pad = 22;
    var s = Math.min((cw - 2 * pad) / rw, (ch - 2 * pad) / rh);
    ed.view = { dpr: dpr, x: (cw - rw * s) / 2, y: (ch - rh * s) / 2, w: rw * s, h: rh * s };
  }

  function box() {
    var v = ed.view, k = ed.crop;
    return { x: v.x + k.x * v.w, y: v.y + k.y * v.h, w: k.w * v.w, h: k.h * v.h };
  }

  function corners(r) {
    return [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]];
  }

  function draw() {
    layout();
    var v = ed.view, c = edCanvas.getContext('2d');
    c.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    c.clearRect(0, 0, edCanvas.width, edCanvas.height);
    c.save();
    c.translate(v.x + v.w / 2, v.y + v.h / 2);
    c.rotate(ed.rot * Math.PI / 2);
    var pw = ed.rot % 2 ? v.h : v.w, ph = ed.rot % 2 ? v.w : v.h;
    c.drawImage(ed.preview, -pw / 2, -ph / 2, pw, ph);
    c.restore();
    var r = box();
    c.fillStyle = 'rgba(0,0,0,0.6)';
    c.beginPath();
    c.rect(v.x, v.y, v.w, v.h);
    c.rect(r.x, r.y, r.w, r.h);
    c.fill('evenodd');
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.lineWidth = 1;
    c.beginPath();
    for (var i = 1; i < 3; i++) {
      c.moveTo(r.x + r.w * i / 3, r.y); c.lineTo(r.x + r.w * i / 3, r.y + r.h);
      c.moveTo(r.x, r.y + r.h * i / 3); c.lineTo(r.x + r.w, r.y + r.h * i / 3);
    }
    c.stroke();
    c.strokeStyle = '#fff';
    c.lineWidth = 2;
    c.strokeRect(r.x, r.y, r.w, r.h);
    c.fillStyle = '#fff';
    corners(r).forEach(function (p) { c.beginPath(); c.arc(p[0], p[1], 10, 0, 2 * Math.PI); c.fill(); });
  }

  function requestDraw() {
    if (drawPending) return;
    drawPending = true;
    requestAnimationFrame(function () { drawPending = false; if (ed) draw(); });
  }

  function point(e) {
    var b = edCanvas.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }

  edCanvas.addEventListener('pointerdown', function (e) {
    if (!ed) return;
    var p = point(e), r = box(), best = -1, bestD = 40;
    // Parmakla tutmak kolay olsun diye köşelerin çevresi geniş tutulur
    corners(r).forEach(function (q, i) {
      var d = Math.hypot(q[0] - p.x, q[1] - p.y);
      if (d < bestD) { bestD = d; best = i; }
    });
    var inside = p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
    if (best < 0 && !inside) return;
    drag = { mode: best >= 0 ? best : 'move', px: p.x, py: p.y, crop: ed.crop };
    edCanvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  edCanvas.addEventListener('pointermove', function (e) {
    if (!drag || !ed) return;
    var p = point(e), v = ed.view, k = drag.crop, MIN = 0.08;
    var dx = (p.x - drag.px) / v.w, dy = (p.y - drag.py) / v.h;
    if (drag.mode === 'move') {
      ed.crop = { x: clamp(k.x + dx, 0, 1 - k.w), y: clamp(k.y + dy, 0, 1 - k.h), w: k.w, h: k.h };
    } else {
      var x0 = k.x, y0 = k.y, x1 = k.x + k.w, y1 = k.y + k.h;
      if (drag.mode === 0 || drag.mode === 2) x0 = clamp(x0 + dx, 0, x1 - MIN); else x1 = clamp(x1 + dx, x0 + MIN, 1);
      if (drag.mode === 0 || drag.mode === 1) y0 = clamp(y0 + dy, 0, y1 - MIN); else y1 = clamp(y1 + dy, y0 + MIN, 1);
      ed.crop = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    requestDraw();
  });
  edCanvas.addEventListener('pointerup', function () { drag = null; });
  edCanvas.addEventListener('pointercancel', function () { drag = null; });
  window.addEventListener('resize', function () { if (ed) requestDraw(); });

  document.getElementById('edRotate').addEventListener('click', function () {
    if (!ed) return;
    // Saat yönünde 90°: kırpma alanı da görüntüyle birlikte döner
    var k = ed.crop;
    ed.crop = { x: 1 - k.y - k.h, y: k.x, w: k.h, h: k.w };
    ed.rot = (ed.rot + 1) % 4;
    draw();
  });
  document.getElementById('edReset').addEventListener('click', function () {
    if (!ed) return;
    ed.crop = { x: 0, y: 0, w: 1, h: 1 };
    draw();
  });
  document.getElementById('edCancel').addEventListener('click', closeEditor);
  document.getElementById('edRetake').addEventListener('click', function () {
    closeEditor();
    cam.click();
  });
  document.getElementById('edSend').addEventListener('click', function () {
    if (!ed) return;
    var e = ed, img = e.img, w = img.naturalWidth, h = img.naturalHeight;
    var rw = e.rot % 2 ? h : w, rh = e.rot % 2 ? w : h;
    var cx = e.crop.x * rw, cy = e.crop.y * rh, cw = e.crop.w * rw, ch = e.crop.h * rh;
    var s = Math.min(1, MAX_SIDE / Math.max(cw, ch));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(cw * s)); c.height = Math.max(1, Math.round(ch * s));
    var g = c.getContext('2d');
    g.scale(s, s);
    g.translate(-cx, -cy);
    g.translate(rw / 2, rh / 2);
    g.rotate(e.rot * Math.PI / 2);
    g.drawImage(img, -w / 2, -h / 2, w, h);
    closeEditor();
    c.toBlob(function (blob) { e.onDone(blob, { rot: e.rot, crop: e.crop }); }, 'image/jpeg', 0.9);
  });

  cam.addEventListener('change', function () {
    var f = cam.files && cam.files[0];
    cam.value = '';
    if (!f) return;
    var clientId = clientSel.value;
    openEditor(f, {
      mode: 'camera',
      onDone: function (blob) {
        if (!blob) { add([f]); return; }
        queue.push({ file: f, blob: blob, st: row(blob, f.name || 'foto.jpg'), clientId: clientId });
        next();
      }
    });
  });

  // Galeriden seçilenler önce listede toplanır: istenen fotoğraf düzenlenir, "Hepsini gönder" ile gönderilir
  var tray = [];
  var trayEl = document.getElementById('tray');
  var trayGrid = document.getElementById('trayGrid');

  function renderTray() {
    trayEl.hidden = !tray.length;
    document.getElementById('trayCount').textContent = String(tray.length);
    trayGrid.innerHTML = '';
    tray.forEach(function (item, i) {
      var cell = document.createElement('div');
      cell.className = 'tray-item';
      var img = document.createElement('img');
      img.src = item.url;
      img.alt = item.file.name || 'fotoğraf';
      img.addEventListener('click', function () {
        openEditor(item.file, {
          mode: 'tray',
          state: item.state,
          onDone: function (blob, state) {
            if (!blob) return;
            URL.revokeObjectURL(item.url);
            item.blob = blob;
            item.state = state;
            item.url = URL.createObjectURL(blob);
            renderTray();
          }
        });
      });
      cell.appendChild(img);
      if (item.blob) {
        var badge = document.createElement('span');
        badge.className = 'tray-badge';
        badge.textContent = 'Kırpıldı';
        cell.appendChild(badge);
      }
      var x = document.createElement('button');
      x.type = 'button';
      x.className = 'tray-x';
      x.setAttribute('aria-label', 'Listeden çıkar');
      x.textContent = '×';
      x.addEventListener('click', function () {
        URL.revokeObjectURL(tray[i].url);
        tray.splice(i, 1);
        renderTray();
      });
      cell.appendChild(x);
      trayGrid.appendChild(cell);
    });
  }

  gal.addEventListener('change', function () {
    var files = gal.files ? Array.prototype.slice.call(gal.files) : [];
    gal.value = '';
    if (!files.length) return;
    files.forEach(function (f) { tray.push({ file: f, url: URL.createObjectURL(f) }); });
    renderTray();
    trayEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  document.getElementById('traySend').addEventListener('click', function () {
    // Mükellef, gönderme anındaki seçimdir
    var clientId = clientSel.value;
    tray.forEach(function (item) {
      queue.push({ file: item.file, blob: item.blob, st: row(item.blob || item.file, item.file.name || 'foto.jpg'), clientId: clientId });
    });
    tray = [];
    renderTray();
    next();
  });
  document.getElementById('trayClear').addEventListener('click', function () {
    tray.forEach(function (item) { URL.revokeObjectURL(item.url); });
    tray = [];
    renderTray();
  });
})();
</script>
</body>
</html>`
}
