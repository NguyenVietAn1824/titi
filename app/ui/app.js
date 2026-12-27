// Giao diện app: đọc Excel, kiểm tra, rồi lần lượt từng shop (profile Chrome) tạo khuyến mãi qua Robot.

const $ = id => document.getElementById(id);
const STEPS = ['Mở bản sao khuyến mãi mẫu', 'Điền tên khuyến mãi', 'Điền giờ bắt đầu', 'Điền giờ kết thúc', 'Bấm "Đồng ý và đăng"', 'TikTok xác nhận đã tạo'];
const ICONS = { info: '▸', step: '✓', ok: '★', warn: '!', fail: '✕' };
const TEST_YEAR = 2029;
const DEFAULT_ORIGIN = 'https://seller-vn.tiktok.com';
const token = new URLSearchParams(location.search).get('t');

const state = { phase: 'idle', file: '', problem: '', rows: [], hasProfile: false, current: -1, step: 0, stopping: false, waiting: null, waitShop: '', startedAt: 0, saved: '', page: 'work', filter: 'all', tip: '', loadId: 0, liveShops: [] };
const settings = { testMode: true, autoContinue: true, dryRun: false, defaultProfile: '' };
// Trên Mac, Chrome mở từ app (dùng bản sao đăng nhập) có thể bị macOS hỏi mật khẩu Keychain
// để mở khoá cookie. Nhắc người dùng chọn "Luôn cho phép" cho tới lần đầu mở shop thành công.
const IS_MAC = /Mac/i.test(navigator.platform || navigator.userAgent);
let keychainPassed = false;
let profiles = [];

const make = (tag, text, name) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (name) e.className = name; return e; };
$('steps').append(...STEPS.map(s => { const li = make('li'); li.append(make('i'), s); return li; }));

async function api(path, body) {
  const init = body === undefined ? { headers: { 'X-Token': token } }
    : { method: 'POST', headers: { 'X-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const r = await fetch(path, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Lỗi ${r.status}`);
  return j;
}

/* ---------- Profile Chrome ---------- */
const label = p => p.emails[0] || `${p.name} (${p.folder})`;
// findProfile nhận Gmail, phần trước @, tên profile hoặc tên thư mục profile.
function findProfile(text) {
  const t = text.trim().toLowerCase();
  if (!t) return { none: true };
  const tries = [
    p => p.emails.includes(t),
    p => p.folder.toLowerCase() === t,
    p => !t.includes('@') && p.emails.some(e => e.split('@')[0] === t),
    p => p.name.trim().toLowerCase() === t,
  ];
  for (const test of tries) {
    const found = profiles.filter(test);
    if (found.length === 1) return { profile: found[0] };
    if (found.length > 1) return { problem: `Có ${found.length} profile Chrome cùng tên "${text}", hãy ghi Gmail của profile` };
  }
  return { problem: `Không thấy profile Chrome "${text}" trên máy này` };
}
function shopOf(row) {
  if (row.profile) return findProfile(row.profile);
  if (state.hasProfile) return { problem: 'Thiếu profile (Gmail hoặc tên profile Chrome của shop)' };
  const p = profiles.find(x => x.folder === settings.defaultProfile);
  return p ? { profile: p } : { problem: 'Chưa chọn profile Chrome của shop (ô bên trái)' };
}
function fillProfiles() {
  const list = $('profileList');
  const first = make('option', '— Chọn profile —'); first.value = '';
  list.replaceChildren(first, ...profiles.map(p => {
    const o = make('option', p.emails[0] ? `${p.name} · ${p.emails[0]}` : `${p.name} (${p.folder})`);
    o.value = p.folder;
    return o;
  }));
  list.value = profiles.some(p => p.folder === settings.defaultProfile) ? settings.defaultProfile : '';
}

/* ---------- Cài đặt ---------- */
async function loadSettings() {
  try { Object.assign(settings, await api('/api/settings')); } catch {}
  await loadProfiles();
}
let profilesError = '';
async function loadProfiles() {
  try { profiles = await api('/api/profiles'); profilesError = ''; } catch (e) { profilesError = e.message; }
  fillProfiles();
  renderShops();
}
const saveSettings = () => api('/api/settings', { data: settings }).catch(() => {});
// Nút chọn kiểu "segmented": data-key là tên cài đặt, data-v là 1 (bật) hoặc 0 (tắt).
for (const seg of document.querySelectorAll('.seg')) for (const b of seg.children) {
  b.onclick = () => { settings[seg.dataset.key] = b.dataset.v === '1'; changed(); };
}
$('profileList').onchange = () => { settings.defaultProfile = $('profileList').value; changed(); };
function changed() { saveSettings(); validate(); render(); }

// validate kiểm tra lại các dòng chưa làm xong theo cài đặt hiện tại.
function validate() {
  const options = { testYear: settings.testMode ? TEST_YEAR : 0, shopOf };
  const seen = new Map();
  for (const r of state.rows) {
    const shop = shopOf(r);
    r.shop = shop.profile ?? null;
    const key = rowKey(r);
    if (r.status === 'done' || r.status === 'unsure') { seen.set(key, r.n); continue; }
    if (r.status === 'filled' && settings.dryRun) continue;
    let problem = checkRow(r, options);
    if (!problem && seen.has(key)) problem = `Trùng y hệt dòng ${seen.get(key)}`;
    if (!seen.has(key)) seen.set(key, r.n);
    if (problem) { r.status = 'error'; r.text = problem; }
    else if (r.status !== 'failed') { r.status = 'wait'; r.text = settings.dryRun ? 'Chờ điền thử' : 'Chờ tạo'; }
  }
}

const rowKey = r => `${r.shop?.folder}|${r.name}|${r.start.t}|${r.end.t}`;
// Shop của một dòng để gom nhóm: thư mục profile, hoặc chữ ghi trong cột Profile nếu chưa nhận ra.
const shopKey = r => r.shop ? r.shop.folder : '?' + (r.profile || '').trim().toLowerCase();
// sortByShop xếp các dòng cùng shop liền nhau, shop nào xuất hiện trước trong file thì làm trước.
// Trong một shop giữ nguyên thứ tự dòng của file.
function sortByShop() {
  const first = new Map();
  state.rows.forEach((r, i) => { if (!first.has(shopKey(r))) first.set(shopKey(r), i); });
  state.rows = state.rows.map((r, i) => [r, i]).sort((a, b) => first.get(shopKey(a[0])) - first.get(shopKey(b[0])) || a[1] - b[1]).map(x => x[0]);
}

/* ---------- Nạp file ---------- */
async function load(file) {
  if (!file || state.phase === 'running') return;
  state.problem = '';
  try {
    if (!/\.xlsx$/i.test(file.name)) throw new Error('Hãy chọn file Excel .xlsx (nếu là .xls hoặc .csv, mở bằng Excel rồi Lưu thành .xlsx).');
    const { list, hasProfile } = await loadPromotions(await file.arrayBuffer());
    await loadProfiles();
    // Các dòng đã tạo thật ở lượt trước (cùng shop, tên, giờ) giữ nguyên kết quả để không bị tạo trùng.
    const created = new Map(state.rows.filter(r => r.status === 'done' || r.status === 'unsure').map(r => [rowKey(r), r]));
    const again = file.name === state.file;
    state.rows = list.map(r => ({ ...r, status: 'wait', text: '', id: '', tplText: '' }));
    state.hasProfile = hasProfile;
    state.file = file.name;
    state.phase = 'ready';
    state.saved = '';
    state.filter = 'all';
    state.loadId++;
    validate(); // để biết shop của từng dòng
    sortByShop();
    let kept = 0;
    for (const r of state.rows) {
      const old = r.shop && created.get(rowKey(r));
      if (old) { Object.assign(r, { status: old.status, text: old.text, id: old.id, tplText: old.tplText }); kept++; }
    }
    validate();
    const bad = state.rows.filter(r => r.status === 'error').length;
    const shops = new Set(state.rows.filter(r => r.shop).map(r => r.shop.folder)).size;
    addLog('info', `${again ? 'Đã nạp lại' : 'Đã đọc'} file ${file.name}: ${state.rows.length} khuyến mãi của ${shops} shop` + (bad ? `, ${bad} dòng cần sửa` : '')
      + (kept ? `. ${kept} dòng đã tạo ở lượt trước được giữ nguyên, không tạo lại` : ''));
  } catch (e) {
    state.problem = e.message;
    if (!state.rows.length) state.file = file.name;
  }
  render();
}
$('pick').onclick = $('again').onclick = () => $('input').click();
$('input').onchange = e => { load(e.target.files[0]); e.target.value = ''; };
// Tải file mẫu. Chrome của app được đặt "hỏi nơi lưu mỗi lần tải", nên sẽ hiện hộp "Lưu file" của máy.
$('sample').onclick = $('sample2').onclick = () => { const a = make('a'); a.href = 'mau.xlsx'; a.download = 'mau-khuyen-mai.xlsx'; a.click(); };
addEventListener('dragover', e => { e.preventDefault(); $('drop').classList.add('over'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
addEventListener('drop', e => { e.preventDefault(); $('drop').classList.remove('over'); load(e.dataTransfer.files[0]); });
addEventListener('beforeunload', e => { if (state.phase === 'running') e.preventDefault(); });
// Báo app là cửa sổ đã đóng (trên Mac, đóng cửa sổ không làm Chrome tắt hẳn).
addEventListener('pagehide', () => {
  fetch('/api/bye', { method: 'POST', keepalive: true, headers: { 'X-Token': token, 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
});

/* ---------- Nhật ký ---------- */
const logs = [];
const clock = () => new Date().toLocaleTimeString('vi-VN', { hour12: false });
function addLog(kind, text, ms = 0) {
  logs.push({ time: clock(), kind, text, ms });
  const box = $('log'), stick = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  const div = make('div', null, kind);
  const took = ms >= 1000 ? (ms / 1000).toFixed(1).replace('.', ',') + ' giây' : ms > 0 ? ms + ' ms' : '';
  const span = make('span');
  const m = kind === 'step' && text.match(/^(Bước \d+)(.*)$/s);
  if (m) span.append(make('b', m[1]), m[2]); else span.textContent = text;
  div.append(make('time', logs.at(-1).time), make('b', ICONS[kind]), span, make('em', took));
  box.append(div);
  if (stick) box.scrollTop = box.scrollHeight;
  $('lastLog').className = kind; $('lastLog').textContent = text; $('lastLog').hidden = false;
  if (kind === 'fail' && state.page !== 'log') unread++;
  renderNav();
}
let unread = 0;

/* ---------- File kết quả (tự lưu sau mỗi dòng) ---------- */
let resultName = '';
async function saveResults() {
  const q = v => /[",\n;]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v);
  const result = { done: 'Đã tạo', filled: 'Đã điền thử', failed: 'Lỗi', unsure: 'Chưa rõ, cần kiểm tra', error: 'Cần sửa file', wait: 'Chưa làm', doing: 'Đang làm' };
  const lines = [['Dòng', 'Shop (profile)', 'Tên khuyến mãi', 'Bắt đầu', 'Kết thúc', 'Khuyến mãi mẫu', 'Kết quả', 'ID khuyến mãi mới', 'Ghi chú']];
  for (const r of state.rows) {
    lines.push([r.n, r.shop ? label(r.shop) : r.profile, r.name, r.start.t ? showWall(r.start.t) : '', r.end.t ? showWall(r.end.t) : '',
      r.tplText || r.template || (r.pattern ? `khớp "${r.pattern}"` : ''), result[r.status] ?? r.status, r.id, r.text]);
  }
  const csv = '\ufeff' + lines.map(l => l.map(q).join(',')).join('\r\n') + '\r\n\r\nNhật ký\r\n' + logs.map(l => q(`${l.time} ${ICONS[l.kind]} ${l.text}`)).join('\r\n') + '\r\n';
  try {
    const { path } = await api('/api/save', { name: resultName, content: csv });
    state.saved = path;
  } catch (e) { addLog('warn', e.message); }
}
$('save').onclick = () => api('/api/folder', {}).catch(e => addLog('warn', e.message));

/* ---------- Chạy ---------- */
function regionOf(origin) { return (new URL(origin).hostname.match(/^seller-([a-z]{2})\./)?.[1] ?? 'vn').toUpperCase(); }
const isRetry = e => e instanceof Retry;

// chooseTemplate chọn khuyến mãi mẫu cho một dòng. book.list là các khuyến mãi "Giảm giá sản phẩm" của shop,
// mới nhất trước; book.more() đọc thêm trang sau của danh sách (trả về false nếu hết).
// Thứ tự ưu tiên: cột Khuyến mãi mẫu (tên hoặc ID) > cột Mẫu (pattern) > mới nhất.
async function chooseTemplate(r, book) {
  const t = r.template ? templateOf(r.template) : null;
  if (t?.id) return { id: t.id, origin: t.origin, text: book.list.find(x => x.id === t.id)?.name || t.id };
  if (t?.name || r.pattern) {
    const test = t ? x => x.name.trim().toLowerCase() === t.name.toLowerCase() : x => matchPattern(x.name, r.pattern);
    for (;;) {
      const found = book.list.find(test);
      if (found) return { id: found.id, origin: null, text: t ? found.name : `${found.name} (khớp "${r.pattern}")` };
      if (!(await book.more())) break;
    }
    throw new Error(t ? `Không thấy khuyến mãi mẫu "${t.name}" trong shop này`
      : `Không thấy khuyến mãi nào có tên khớp mẫu "${r.pattern}" trong ${book.read} khuyến mãi gần nhất của shop`);
  }
  if (!book.list.length) throw new Error('Shop chưa có khuyến mãi "Giảm giá sản phẩm" nào để sao chép. Hãy tạo tay 1 cái trước');
  return { id: book.list[0].id, origin: null, text: `${book.list[0].name} (mới nhất)` };
}
const MAX_LIST_PAGES = 6; // tìm theo mẫu trong tối đa 300 khuyến mãi gần nhất

async function runShop(folder, rows) {
  const shop = rows[0].shop;
  const name = label(shop);
  state.waitShop = name;
  addLog('info', `━━ Shop ${name}: ${rows.length} khuyến mãi`);
  let cdp = null;
  try {
    const began = Date.now();
    const reuse = state.liveShops.includes(folder);
    if (IS_MAC && !keychainPassed && !reuse) { state.tip = 'keychain'; render(); }
    const o = await api('/api/open', { folder });
    if (!state.liveShops.includes(folder)) state.liveShops.push(folder);
    cdp = await new CDP(o.page).open();
    const robot = new Robot({
      cdp, log: addLog, shouldStop: () => state.stopping,
      onWait: kind => { state.waiting = kind; if (kind) show('work'); document.title = kind ? '⚠ Cần bạn xử lý' : 'Tạo khuyến mãi TikTok'; render(); },
    });
    await robot.attach();
    addLog('step', `Đã mở Chrome của shop. ${o.note}`, Date.now() - began);

    const origin = DEFAULT_ORIGIN;
    const readPage = async page => {
      for (let attempt = 0; ; attempt++) {
        try { return await robot.listTemplates(origin, regionOf(origin), page); }
        catch (e) { if (!isRetry(e) || attempt >= 2) throw e; }
      }
    };
    const usable = list => list.filter(t => /Giảm giá sản phẩm|Product discount/i.test(t.type));
    const first = await readPage(1);
    if (state.tip) { keychainPassed = true; state.tip = ''; render(); } // đã đọc được trang của shop: cookie mở khoá được
    // Danh sách khuyến mãi của shop, đọc thêm trang sau khi cần tìm theo mẫu.
    const seen = new Set(first.map(x => x.id));
    const book = {
      list: usable(first), read: first.length, pages: 1, full: first.length < 50,
      async more() {
        if (this.full || this.pages >= MAX_LIST_PAGES || state.stopping) return false;
        const next = await readPage(++this.pages);
        const fresh = next.filter(x => !seen.has(x.id));
        fresh.forEach(x => seen.add(x.id));
        if (fresh.length < 50) this.full = true; // trang cuối (hoặc TikTok trả lại trang cũ)
        this.list.push(...usable(fresh)); this.read += fresh.length;
        addLog('step', `Đã đọc thêm trang ${this.pages} của danh sách khuyến mãi (${this.read} cái)`);
        return fresh.length > 0;
      },
    };
    addLog('step', `Đã đọc danh sách khuyến mãi của shop (${book.list.length} cái loại Giảm giá sản phẩm)`);

    for (const [k, r] of rows.entries()) {
      if (state.stopping) break;
      state.current = state.rows.indexOf(r); state.step = 0;
      r.status = 'doing'; r.text = 'Đang làm…';
      render();
      const rowBegan = Date.now();
      try {
        const tpl = await chooseTemplate(r, book);
        r.tplText = tpl.text;
        const o2 = tpl.origin || origin;
        const job = {
          name: r.name, templateId: tpl.id, origin: o2, region: regionOf(o2),
          startDate: showDate(r.start.t), startTime: showTime(r.start.t), endDate: showDate(r.end.t), endTime: showTime(r.end.t),
        };
        addLog('info', `Dòng ${r.n}: "${r.name}" · ${job.startTime} ${job.startDate} → ${job.endTime} ${job.endDate} · mẫu: ${tpl.text}`);
        let result;
        for (let attempt = 0; ; attempt++) {
          try {
            result = await robot.create(job, (i, text, ms) => {
              state.step = i + 1; r.text = text;
              addLog('step', `Bước ${i + 1} ${text}`, ms);
              render();
            }, { dryRun: settings.dryRun, autoContinue: settings.autoContinue });
            break;
          } catch (e) {
            if (!isRetry(e) || robot.published || attempt >= 2) throw e;
            addLog('info', `Làm lại dòng ${r.n} từ đầu`);
          }
        }
        if (result.filled) {
          r.status = 'filled'; r.text = 'Đã điền đúng hết, chưa đăng (chế độ chỉ điền)';
          addLog('ok', `Dòng ${r.n} điền xong, không bấm đăng`, Date.now() - rowBegan);
        } else {
          r.status = 'done'; r.id = result.id;
          r.text = result.id ? `Đã tạo · ID ${result.id}${result.status ? ' · ' + result.status : ''}` : 'Đã tạo (TikTok đã xác nhận)';
          addLog('ok', `Dòng ${r.n} đã tạo xong` + (result.id ? ` · ID ${result.id}` : ''), Date.now() - rowBegan);
          if (!result.id) addLog('warn', 'Chưa thấy khuyến mãi này trong trang danh sách, hãy kiểm tra lại trên TikTok.');
        }
      } catch (e) {
        if (e instanceof Stopped) {
          r.status = 'wait'; r.text = 'Chưa làm (đã dừng trước khi đăng)';
          addLog('warn', `Dừng ở dòng ${r.n}, chưa đăng dòng này`);
          throw e;
        }
        if (robot.published && (e instanceof Fatal || e.unsure || isRetry(e))) {
          r.status = 'unsure'; r.text = 'Đã bấm đăng nhưng chưa rõ kết quả: ' + e.message + ' Hãy xem trên TikTok, đừng chạy lại dòng này kẻo bị trùng.';
        } else {
          r.status = 'failed'; r.text = 'Lỗi: ' + (e.message || e);
        }
        addLog('fail', `Dòng ${r.n}: ${e.message || e}`, Date.now() - rowBegan);
        if (e instanceof Fatal) throw e;
      } finally {
        state.step = 0;
        render();
        await saveResults();
      }
      if (k < rows.length - 1 && !state.stopping) await new Promise(res => setTimeout(res, 2000));
    }
  } catch (e) {
    if (e instanceof Stopped) throw e;
    const message = e.message || String(e);
    addLog('fail', `Shop ${name}: ${message}`);
    for (const r of rows) if (r.status === 'wait' || r.status === 'doing') { r.status = 'failed'; r.text = 'Lỗi: ' + message; }
  } finally {
    cdp?.close(); // Chrome của shop được giữ lại để lần chạy sau dùng tiếp
    state.waiting = null;
    state.tip = '';
  }
}

async function start() {
  if (state.phase === 'running') return;
  validate();
  const todo = state.rows.filter(r => r.status === 'wait' || r.status === 'failed');
  if (!todo.length) return;
  if (!settings.testMode && !settings.dryRun &&
      !confirm(`Chế độ thử đang TẮT.\nApp sẽ đăng ${todo.length} khuyến mãi THẬT lên TikTok Shop.\n\nTiếp tục?`)) return;

  const groups = new Map();
  for (const r of todo) { if (!groups.has(r.shop.folder)) groups.set(r.shop.folder, []); groups.get(r.shop.folder).push(r); }
  state.phase = 'running'; state.stopping = false; state.problem = ''; state.startedAt = Date.now();
  resultName = `ket-qua-khuyen-mai-${new Date().toLocaleString('sv-SE').slice(0, 16).replace(/[-: ]/g, '').replace(/^(\d{8})/, '$1-')}.csv`;
  await refreshLive();
  render();
  const what = settings.dryRun ? 'điền thử' : 'tạo';
  addLog('info', `Bắt đầu ${what} ${todo.length} khuyến mãi của ${groups.size} shop` + (settings.testMode ? ` (chế độ thử, năm ${TEST_YEAR})` : ''));
  try {
    for (const [folder, rows] of groups) {
      if (state.stopping) break;
      await runShop(folder, rows);
    }
  } catch (e) {
    if (!(e instanceof Stopped)) { state.problem = e.message || String(e); addLog('fail', state.problem); }
  } finally {
    for (const r of state.rows) if (r.status === 'doing') { r.status = 'wait'; r.text = 'Chưa làm'; }
    state.phase = 'done'; state.current = -1; state.stopping = false; state.waiting = null;
    document.title = 'Tạo khuyến mãi TikTok';
    validate();
    const count = s => state.rows.filter(r => r.status === s).length;
    const bad = count('failed') + count('unsure');
    addLog(bad ? 'warn' : 'ok', `Xong lượt chạy: ${count('done')} đã tạo, ${count('filled')} đã điền thử, ${count('failed')} lỗi, ${count('unsure')} chưa rõ, ${count('wait')} chưa làm`, Date.now() - state.startedAt);
    await saveResults();
    if (state.saved) addLog('info', `Đã lưu kết quả: ${state.saved}`);
    await refreshLive();
    if (state.liveShops.length) addLog('info', `Chrome của ${state.liveShops.length} shop vẫn mở để lần chạy sau dùng lại (đóng ở trang Shop, hoặc tự tắt khi tắt app)`);
    render();
  }
}
$('start').onclick = start;
$('stop').onclick = () => { state.stopping = true; addLog('warn', 'Đang dừng… (không dừng giữa lúc TikTok đang đăng)'); render(); };

/* ---------- Chuyển trang ---------- */
function show(page) {
  state.page = page;
  for (const b of document.querySelectorAll('nav button')) b.classList.toggle('on', b.dataset.page === page);
  for (const sec of document.querySelectorAll('.page')) sec.hidden = sec.id !== 'page-' + page;
  if (page === 'log') { unread = 0; $('log').scrollTop = $('log').scrollHeight; }
  if (page === 'shops') { renderShops(); refreshLive().then(renderShops); }
  renderNav();
}
for (const b of document.querySelectorAll('[data-page]')) b.onclick = () => show(b.dataset.page);
for (const b of document.querySelectorAll('[data-go]')) b.onclick = () => show(b.dataset.go);
for (const b of $('filters').children) b.onclick = () => { state.filter = b.dataset.f; render(); };
$('reload').onclick = async () => { await loadProfiles(); await refreshLive(); validate(); render(); };
// refreshLive hỏi app xem Chrome của shop nào đang mở.
async function refreshLive() { try { state.liveShops = await api('/api/running'); } catch {} }
$('closeShops').onclick = async () => {
  $('closeShops').disabled = true;
  await api('/api/closeAll', {}).catch(e => addLog('warn', e.message));
  await refreshLive();
  addLog('info', 'Đã đóng Chrome của các shop');
  $('closeShops').disabled = false;
  render();
};

function renderNav() {
  $('navBad').hidden = !unread; $('navBad').textContent = unread;
  $('navLive').hidden = state.phase !== 'running';
}

// groupOf xếp trạng thái của một dòng vào các nút lọc phía trên danh sách.
const groupOf = st => st === 'wait' ? 'wait' : st === 'doing' ? 'doing' : st === 'done' || st === 'filled' ? 'done' : 'bad';
const COLORS = ['#009995', '#2f6fec', '#e5384f', '#d97706', '#7c3aed', '#0f766e', '#db2777', '#4b5563'];

function renderShops() {
  const grid = $('shopGrid');
  $('closeShops').hidden = !state.liveShops.length;
  $('closeShops').disabled = state.phase === 'running';
  if (profilesError) { grid.replaceChildren(make('div', profilesError, 'alert')); return; }
  if (!profiles.length) { grid.replaceChildren(make('div', 'Không thấy profile Chrome nào trên máy này.', 'muted')); return; }
  const used = new Map();
  for (const r of state.rows) if (r.shop) used.set(r.shop.folder, (used.get(r.shop.folder) || 0) + 1);
  grid.replaceChildren(...profiles.map((p, i) => {
    const card = make('div', null, 'card shop');
    const av = make('div', (p.name.trim()[0] || '?').toUpperCase(), 'av');
    av.style.background = COLORS[i % COLORS.length];
    const info = make('div', null, 'grow');
    const meta = make('div', null, 'meta');
    meta.append(make('span', p.folder));
    const n = used.get(p.folder) || 0;
    if (state.rows.length) meta.append(make('em', n ? `${n} khuyến mãi trong file` : 'Không có trong file', n ? '' : 'none'));
    if (state.liveShops.includes(p.folder)) meta.append(make('em', 'Chrome đang mở', 'live'));
    info.append(make('b', p.name), make('span', p.emails[0] || 'Chưa gắn Gmail'), meta);
    card.append(av, info);
    card.title = [p.name, ...p.emails, p.folder].join('\n');
    return card;
  }));
}

/* ---------- Vẽ ---------- */
let shownLoad = -1, rowEls = [], heads = [];
function render() {
  const s = state, open = s.rows.length > 0, running = s.phase === 'running';
  const count = name => s.rows.filter(r => r.status === name).length;
  const good = count('done') + count('filled'), left = count('wait') + count('failed');
  const bad = count('error') + count('failed') + count('unsure');

  // Khung file Excel
  $('drop').hidden = open; $('fileBox').hidden = !open;
  $('file').textContent = $('file').title = s.file;
  const shops = new Set(s.rows.filter(r => r.shop).map(r => r.shop.folder)).size;
  $('fileInfo').textContent = `${s.rows.length} khuyến mãi · ${shops} shop` + (count('error') ? ` · ${count('error')} dòng cần sửa` : '');
  $('again').disabled = running;
  $('dropAlert').hidden = open || !s.problem; $('dropAlert').textContent = s.problem;
  $('alert').hidden = !open || !s.problem; $('alert').textContent = s.problem;
  $('captcha').hidden = !s.waiting;
  $('tip').hidden = s.tip !== 'keychain' || !!s.waiting;
  $('captcha').textContent = s.waiting === 'login'
    ? `Shop ${s.waitShop} chưa đăng nhập. Hãy đăng nhập TikTok Shop trong cửa sổ Chrome vừa mở (chỉ cần 1 lần, app sẽ nhớ). Đăng nhập xong app tự chạy tiếp.`
      + (IS_MAC ? ' Nếu shop này đã đăng nhập sẵn trong Chrome mà lúc nãy bạn bấm "Từ chối" ở hộp hỏi mật khẩu của Mac, hãy bấm Dừng, chạy lại và chọn "Luôn cho phép".' : '')
    : 'TikTok đang hiện captcha. Hãy tự giải trong cửa sổ Chrome của shop. Giải xong app tự chạy tiếp.';

  // Tiến độ
  $('progress').hidden = !(running || s.phase === 'done');
  $('done').textContent = good;
  $('total').textContent = `/ ${s.rows.length} khuyến mãi ${settings.dryRun && !count('done') ? 'đã điền' : 'đã tạo'}`;
  $('bar').style.width = s.rows.length ? `${good / s.rows.length * 100}%` : '0';
  $('steps').hidden = !running;
  [...$('steps').children].forEach((li, i) => {
    const done = s.current >= 0 && i < s.step, now = running && s.current >= 0 && i === s.step;
    li.className = done ? 'done' : now ? 'now' : '';
    li.firstChild.textContent = done ? '✓' : now ? '' : i + 1;
  });

  // Tuỳ chọn
  $('settings').disabled = running;
  $('profileCard').hidden = !open || s.hasProfile;
  for (const seg of document.querySelectorAll('.seg'))
    for (const b of seg.children) b.classList.toggle('on', settings[seg.dataset.key] === (b.dataset.v === '1'));
  document.querySelector('.seg[data-key="testMode"]').classList.toggle('real', !settings.testMode);
  $('modeNote').textContent = settings.testMode ? `Chỉ chạy khuyến mãi năm ${TEST_YEAR}, không lo tạo nhầm khuyến mãi thật.` : 'Khuyến mãi sẽ được đăng THẬT lên TikTok Shop.';
  $('modeNote').className = settings.testMode ? '' : 'warn';
  $('hint').textContent = running ? 'App đang điều khiển cửa sổ Chrome của shop. Đừng đóng hay che kín cửa sổ đó.'
    : count('error') ? `${count('error')} dòng cần sửa (xem cột Trạng thái), các dòng khác vẫn chạy được.`
    : s.phase === 'ready' ? 'Xem lại danh sách rồi bấm nút ở góc trên bên phải.' : '';

  // Tiêu đề và nút
  $('summary').textContent = open
    ? `${s.rows.length} khuyến mãi · ${good} xong · ${count('doing')} đang làm · ${bad} lỗi`
    : 'Chưa có file Excel';
  const verb = settings.dryRun ? 'Điền thử' : 'Tạo';
  $('start').hidden = running;
  $('start').disabled = !left;
  $('start').classList.toggle('real', !settings.testMode && !settings.dryRun);
  $('startText').textContent = left ? `${verb} ${left} khuyến mãi` + (count('failed') && !count('wait') ? ' bị lỗi' : '')
    : !open ? 'Bắt đầu tạo' : count('error') ? 'Sửa các dòng lỗi trong file' : 'Đã làm xong';
  $('stop').hidden = !running;
  $('stop').disabled = s.stopping; $('stop').textContent = s.stopping ? 'Đang dừng…' : 'Dừng';
  $('save').hidden = !s.saved || running;

  // Trạng thái ở thanh bên
  $('stShop').textContent = profilesError ? 'Không đọc được Chrome' : `${profiles.length} profile Chrome`;
  $('stShopDot').className = 'dot' + (profilesError ? ' bad' : profiles.length ? '' : ' warn');
  $('stMode').textContent = settings.testMode ? `Chế độ thử · năm ${TEST_YEAR}` : 'Chế độ thật';
  $('stModeDot').className = 'dot ' + (settings.testMode ? 'warn' : 'bad');
  $('stRun').textContent = running ? (s.waiting ? 'Đang chờ bạn xử lý' : `Đang chạy · ${good}/${s.rows.length}`)
    : s.phase === 'done' ? `Xong lượt chạy · ${good}/${s.rows.length}` : open ? 'Sẵn sàng chạy' : 'Chưa có file';
  $('stRunDot').className = 'dot ' + (running ? (s.waiting ? 'warn' : 'run') : s.phase === 'done' ? (count('failed') + count('unsure') ? 'warn' : '') : 'idle');
  renderNav();
  if (s.page === 'shops') renderShops();

  // Bộ lọc
  const groups = { all: s.rows.length, wait: 0, doing: 0, done: 0, bad: 0 };
  for (const r of s.rows) groups[groupOf(r.status)]++;
  for (const b of $('filters').children) {
    b.classList.toggle('on', b.dataset.f === s.filter);
    b.lastElementChild.textContent = open ? groups[b.dataset.f] : '';
  }
  const shown = r => s.filter === 'all' || groupOf(r.status) === s.filter;
  const visible = s.rows.filter(shown).length;
  $('tableWrap').hidden = !visible; $('empty').hidden = !!visible;
  $('emptyTitle').textContent = open ? 'Không có dòng nào ở mục này' : 'Chưa có khuyến mãi nào';
  $('emptyText').textContent = open ? 'Chọn "Tất cả" để xem toàn bộ danh sách.'
    : 'Chọn file Excel ở khung bên trái. Mỗi dòng trong file là một khuyến mãi, app sẽ kiểm tra trước khi chạy.';

  // Danh sách
  // Dựng lại bảng mỗi lần nạp file (kể cả nạp lại file cùng tên). Có cột Profile thì chia nhóm theo shop.
  const body = $('rows');
  if (shownLoad !== s.loadId) {
    rowEls = []; heads = [];
    const out = [];
    s.rows.forEach((r, i) => {
      if (s.hasProfile && (i === 0 || shopKey(r) !== shopKey(s.rows[i - 1]))) {
        const tr = make('tr', null, 'group'), td = make('td');
        td.colSpan = 5; tr.append(td); out.push(tr);
        heads.push({ tr, from: i, rows: [] });
      }
      heads.at(-1)?.rows.push(r);
      const tr = make('tr'); for (let k = 0; k < 5; k++) tr.append(make('td'));
      out.push(tr); rowEls.push(tr);
    });
    body.replaceChildren(...out);
    shownLoad = s.loadId;
  }
  for (const h of heads) {
    const r = h.rows[0], done = h.rows.filter(x => x.status === 'done' || x.status === 'filled').length;
    h.tr.hidden = !h.rows.some(shown);
    h.tr.firstChild.replaceChildren(make('b', r.shop ? label(r.shop) : r.profile || '(chưa ghi profile)'),
      make('span', `${h.rows.length} khuyến mãi` + (done ? ` · ${done} xong` : '') + (s.liveShops.includes(r.shop?.folder) ? ' · Chrome đang mở' : '')));
  }
  s.rows.forEach((r, i) => {
    const tr = rowEls[i];
    tr.hidden = !shown(r);
    const shopText = r.shop ? label(r.shop) : r.profile || '—';
    const tplText = r.tplText || (r.template === '!rounded' ? '(ID bị làm tròn)' : r.template || (r.pattern ? `khớp "${r.pattern}"` : '(mới nhất)'));
    const key = JSON.stringify([r.status, r.text, tplText, shopText]);
    if (tr.dataset.key === key) return;
    tr.dataset.key = key;
    tr.className = r.status;
    const td = tr.children;
    const when = m => m.t == null || Number.isNaN(m.t) ? '—' : m.noTime ? showDate(m.t) + ' ?' : showWall(m.t);
    td[0].textContent = r.n;
    td[1].replaceChildren(make('b', r.name || '—'), make('span', shopText));
    td[1].title = `${r.name}\n${shopText}`;
    const sameDay = r.start.t && r.end.t && showDate(r.start.t) === showDate(r.end.t) && !r.end.noTime;
    td[2].replaceChildren(when(r.start), make('br'), make('small', '→ ' + (sameDay ? showTime(r.end.t) : when(r.end))));
    td[3].textContent = td[3].title = tplText;
    td[4].replaceChildren(make('span', r.text, 'tag')); td[4].title = r.text;
    if (r.status === 'doing' && !tr.hidden) tr.scrollIntoView({ block: 'nearest' });
  });
}
setInterval(() => {
  if (state.phase !== 'running') return;
  const t = Math.floor((Date.now() - state.startedAt) / 1000);
  $('clock').textContent = `Đã chạy ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}. Kết quả được lưu ra file CSV sau mỗi dòng.`;
}, 500);

/* ---------- Khởi động ---------- */
async function boot() {
  const began = Date.now();
  const say = (text, pct) => { $('splashText').textContent = text; $('splashBar').style.width = pct + '%'; };
  try {
    say('Đang khởi động…', 12);
    await sleep(350);
    say('Đang tìm các profile Chrome trên máy…', 42);
    await loadSettings();
    if (profilesError) state.problem = profilesError;
    say(profilesError ? 'Không đọc được Chrome, vẫn mở app' : `Đã thấy ${profiles.length} profile Chrome`, 78);
    render();
    await sleep(Math.max(350, 1500 - (Date.now() - began)));
    say('Sẵn sàng', 100);
    await sleep(380);
  } catch (e) {
    state.problem = 'Lỗi khi khởi động: ' + (e.message || e);
    try { render(); } catch {}
  } finally {
    $('splash').classList.add('gone'); // dù có lỗi cũng không để kẹt ở màn hình khởi động
    setTimeout(() => $('splash').remove(), 600);
  }
}
boot();
