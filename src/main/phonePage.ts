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
  .client select { width:100%; padding:14px 12px; font-size:17px; border-radius:12px; border:1px solid #cfd4dc; background:#fff; color:var(--text); }
</style>
</head>
<body>
<header>
  <h1>Fiş / fatura gönder</h1>
  <p>Fotoğraflar doğrudan bilgisayardaki Aphos'a gider.</p>
</header>
<main>
  <label class="client" id="clientBox" hidden>
    <span>Mükellef</span>
    <select id="client"></select>
  </label>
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
    </ul>
  </div>
</main>
<script>
(function () {
  var UPLOAD = ${scriptJson(uploadPath)};
  var CLIENTS = ${scriptJson(clients)};
  var DEFAULT_CLIENT = ${scriptJson(defaultClientId ?? '')};
  var MAX_SIDE = ${scriptJson(maxSide)};
  var list = document.getElementById('list');
  var clientSel = document.getElementById('client');

  // Mükellef seçimi: telefonda son seçilen hatırlanır; yoksa bilgisayarda seçili olan.
  (function () {
    if (!CLIENTS.length) return;
    document.getElementById('clientBox').hidden = false;
    var none = document.createElement('option');
    none.value = '';
    none.textContent = '— Seçilmedi (sonra atanır) —';
    clientSel.appendChild(none);
    CLIENTS.forEach(function (c) {
      var o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.name;
      clientSel.appendChild(o);
    });
    var saved = '';
    try { saved = localStorage.getItem('aphos.client') || ''; } catch (e) {}
    var ids = CLIENTS.map(function (c) { return c.id; });
    clientSel.value = ids.indexOf(saved) >= 0 ? saved : (ids.indexOf(DEFAULT_CLIENT) >= 0 ? DEFAULT_CLIENT : '');
    clientSel.addEventListener('change', function () {
      try { localStorage.setItem('aphos.client', clientSel.value); } catch (e) {}
    });
  })();
  var summary = document.getElementById('summary');
  var queue = [];
  var busy = false;
  var sent = 0;

  function row(file) {
    var empty = list.querySelector('.empty');
    if (empty) empty.remove();
    var li = document.createElement('li');
    var img = document.createElement('img');
    img.src = URL.createObjectURL(file);
    var name = document.createElement('span');
    name.className = 'name';
    name.textContent = file.name || 'foto.jpg';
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
    toJpeg(item.file).then(function (blob) {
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

  ['cam', 'gal'].forEach(function (id) {
    var input = document.getElementById(id);
    input.addEventListener('change', function () { add(input.files); input.value = ''; });
  });
})();
</script>
</body>
</html>`
}
