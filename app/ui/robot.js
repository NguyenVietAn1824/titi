// Điều khiển tab TikTok Seller Center qua giao thức DevTools: bấm chuột và gõ phím thật như người dùng.

const sleep = ms => new Promise(r => setTimeout(r, ms));

class Stopped extends Error {}
class Fatal extends Error {} // lỗi làm dừng cả lượt chạy (mất đăng nhập, đóng cửa sổ…)

// probe chạy bên trong trang TikTok (được gửi sang dưới dạng chuỗi), nên chỉ dùng DOM.
function probe(what, arg) {
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const visible = e => {
    if (!e || !e.isConnected) return false;
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    for (let p = e; p && p.nodeType === 1; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05) return false;
    }
    return true;
  };
  const pickers = () => {
    const all = [...document.querySelectorAll('.theme-arco-picker input')].filter(visible);
    const date = all.filter(i => i.closest('.theme-m4b-date-picker'));
    const time = all.filter(i => i.closest('.theme-m4b-time-picker'));
    return { date, time };
  };
  const nameInput = () => document.getElementById('firstRow-promotion_name_input');
  const dialogs = () => [...document.querySelectorAll('[role=dialog], .theme-arco-modal, .p-modal')]
    .filter(d => visible(d) && !d.parentElement.closest('[role=dialog], .theme-arco-modal, .p-modal'));
  const buttons = (root, texts) => [...root.querySelectorAll('button')]
    .filter(b => visible(b) && !b.disabled && !b.className.includes('disabled') && texts.includes(norm(b.innerText)));
  const captcha = () => {
    const boxes = [...document.querySelectorAll('[id*="captcha" i], [class*="captcha" i], [class*="secsdk" i], iframe[src*="captcha" i], iframe[src*="verify" i]')];
    if (boxes.some(e => { const r = e.getBoundingClientRect(); return r.width > 120 && r.height > 80 && visible(e); })) return true;
    const t = norm(document.body?.innerText);
    return /Chọn 2 đối tượng|Kéo thanh trượt|Kéo mảnh ghép|Xác minh bạn là người|Select 2 objects|Drag the slider|Verify to continue/i.test(t);
  };
  const point = e => {
    if (!visible(e)) return null;
    e.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = e.getBoundingClientRect(), x = r.left + Math.min(r.width / 2, 60), y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, covered: !(hit && (hit === e || e.contains(hit) || hit.contains(e))) };
  };
  const PUBLISH = ['Đồng ý và đăng', 'Agree and publish', 'Agree & publish', 'Agree and Publish'];
  const CONTINUE = ['Tiếp tục đăng', 'Continue to publish', 'Continue publishing', 'Publish anyway'];
  const BACK = ['Quay lại', 'Go back', 'Back'];

  switch (what) {
    case 'state': {
      const { date, time } = pickers();
      const count = [...document.querySelectorAll('div, span')].map(e => norm(e.innerText).match(/^(\d+) (?:sản phẩm|products?)$/i)).find(Boolean);
      const errors = [...document.querySelectorAll('.theme-arco-form-item-error .theme-arco-form-message, [class*="form-item-error"] [class*="form-message"]')]
        .filter(visible).map(e => norm(e.innerText)).filter(Boolean);
      const toasts = [...document.querySelectorAll('[class*="message-error" i], [class*="message-warning" i], [class*="notification-error" i], [class*="toast-error" i], [role=alert]')]
        .filter(visible).map(e => norm(e.innerText)).filter(Boolean);
      return {
        url: location.href,
        login: location.pathname.startsWith('/account/login') || location.pathname.startsWith('/account/register'),
        captcha: captcha(),
        form: nameInput() ? { name: nameInput().value, dates: date.map(i => i.value), times: time.map(i => i.value) } : null,
        products: count ? Number(count[1]) : 0,
        errors: [...new Set(errors)],
        toasts: [...new Set(toasts)],
        created: /Khuyến mãi mới đã được tạo|đã được tạo thành công|has been created|created successfully/i.test(norm(document.body?.innerText)),
        dialogs: dialogs().map(d => ({
          text: norm(d.innerText).slice(0, 300),
          recommend: d.className.includes('recommend'),
          continue: buttons(d, CONTINUE).length > 0,
          back: buttons(d, BACK).length > 0,
        })),
        popup: [...document.querySelectorAll('.theme-arco-picker-container, .theme-arco-trigger-popup')].some(visible),
      };
    }
    case 'name': return point(nameInput());
    case 'date': return point(pickers().date[arg]);
    case 'time': return point(pickers().time[arg]);
    case 'publish': return point(buttons(document, PUBLISH)[0]);
    case 'continue': for (const d of dialogs()) { const b = buttons(d, CONTINUE)[0]; if (b) return point(b); } return null;
    case 'back': for (const d of dialogs()) { const b = buttons(d, BACK)[0]; if (b) return point(b); } return null;
    case 'closeRecommend': {
      const x = document.querySelector('.recommend-modal [data-uid*="iconclose" i], .recommend-modal .arco-icon-close');
      if (x && visible(x)) { x.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true; }
      return false;
    }
    case 'neutral': {
      const title = [...document.querySelectorAll('div, span, h1, h2, h3')].find(e => e.children.length === 0 && /^(Thông tin cơ bản|Basic information)$/.test(norm(e.textContent)) && visible(e));
      return point(title);
    }
    case 'list': {
      return [...document.querySelectorAll('tr')].map(tr => {
        const b = tr.querySelector('[data-testid^="promotion-action-"]');
        if (!b) return null;
        const id = b.getAttribute('data-testid').match(/promotion-action-(\d+)/)?.[1];
        const td = [...tr.querySelectorAll('td')].map(c => norm(c.innerText));
        return id ? { id, name: td[0], status: td[1], start: td[2], end: td[3], type: td[4] } : null;
      }).filter(Boolean);
    }
    case 'listReady': return document.querySelectorAll('[data-testid^="promotion-action-"]').length > 0
      || /Không có dữ liệu|No data|Chưa có khuyến mãi/i.test(norm(document.body?.innerText));
  }
  return null;
}

// CDP: nói chuyện với Chrome qua WebSocket (giao thức DevTools).
class CDP {
  constructor(url) { this.url = url; this.id = 0; this.waiting = new Map(); this.listeners = []; this.closed = false; }
  open() {
    return new Promise((resolve, reject) => {
      const ws = this.ws = new WebSocket(this.url);
      ws.onopen = () => resolve(this);
      ws.onerror = () => reject(new Error('Không kết nối được tới Chrome của shop'));
      ws.onclose = () => {
        this.closed = true;
        for (const { reject: r } of this.waiting.values()) r(new Error('closed'));
        this.waiting.clear();
      };
      ws.onmessage = e => {
        const m = JSON.parse(e.data);
        if (m.id != null) {
          const w = this.waiting.get(m.id);
          this.waiting.delete(m.id);
          if (w) m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result);
        } else {
          for (const f of this.listeners) f(m.method, m.params);
        }
      };
    });
  }
  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error('closed'));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(f) { this.listeners.push(f); }
  close() { try { this.ws.close(); } catch {} }
}

class Retry extends Error {} // trang vừa phải đăng nhập lại: làm lại từ đầu bước đang làm

class Robot {
  constructor({ cdp, log, shouldStop, onWait }) {
    this.cdp = cdp;
    this.log = log;
    this.shouldStop = shouldStop;
    this.onWait = onWait; // onWait('captcha' | 'login' | null)
    this.mac = /Mac/.test(navigator.platform);
  }
  get detached() { return this.cdp.closed ? 'Cửa sổ Chrome của shop này đã bị đóng.' : null; }

  async attach() {
    this.cdp.on((method, params) => {
      // "Rời trang này?" khi chuyển sang khuyến mãi tiếp theo: đồng ý. Hộp thoại khác: đóng lại.
      if (method === 'Page.javascriptDialogOpening') this.cmd('Page.handleJavaScriptDialog', { accept: params.type === 'beforeunload' }).catch(() => {});
    });
    await this.cmd('Page.enable');
    await this.cmd('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  }

  async cmd(method, params = {}) {
    if (this.detached) throw new Fatal(this.detached);
    try {
      return await this.cdp.send(method, params);
    } catch (e) {
      if (this.detached) throw new Fatal(this.detached);
      throw e;
    }
  }
  async page(what, arg) {
    const r = await this.cmd('Runtime.evaluate', {
      expression: `(${probe.toString()})(${JSON.stringify(what)}, ${JSON.stringify(arg ?? null)})`,
      returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error('Lỗi đọc trang: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  check() {
    if (this.detached) throw new Fatal(this.detached);
    if (this.shouldStop()) throw new Stopped();
  }

  async go(url) {
    this.check();
    await this.cmd('Page.navigate', { url });
    await sleep(1200);
  }

  // waitHuman chờ người dùng tự làm (giải captcha, đăng nhập) trong cửa sổ Chrome của shop.
  async waitHuman(kind, still, message, doneText) {
    const started = Date.now();
    this.log('warn', message);
    this.onWait(kind);
    await this.cmd('Page.bringToFront').catch(() => {});
    try {
      let s;
      do {
        this.check();
        await sleep(1000);
        s = await this.page('state');
      } while (still(s));
    } finally {
      this.onWait(null);
    }
    this.log('step', doneText, Date.now() - started);
    await sleep(1500);
  }

  // state đọc trạng thái trang; có captcha hoặc mất đăng nhập thì chờ người dùng xử lý.
  async state() {
    let s = await this.page('state');
    if (s?.captcha) {
      await this.waitHuman('captcha', x => x?.captcha,
        'TikTok hiện captcha. Hãy tự giải captcha trong cửa sổ Chrome của shop, tool sẽ chờ rồi chạy tiếp.', 'Captcha đã xong, chạy tiếp');
      s = await this.page('state');
    }
    if (s?.login) {
      await this.waitHuman('login', x => x?.login || /\/account\//.test(x?.url ?? ''),
        'Shop này chưa đăng nhập. Hãy đăng nhập TikTok Shop trong cửa sổ Chrome vừa mở (chỉ cần 1 lần, app sẽ nhớ). Tool đang chờ.', 'Đã đăng nhập, làm lại bước này');
      throw new Retry('Vừa đăng nhập');
    }
    return s;
  }

  async waitFor(test, ms, what) {
    const end = Date.now() + ms;
    for (;;) {
      this.check();
      const s = await this.state();
      const v = test(s);
      if (v) return { s, v };
      if (Date.now() > end) throw new Error(what);
      await sleep(400);
    }
  }

  async mouse(x, y) {
    const base = { x, y, button: 'left', clickCount: 1 };
    await this.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.cmd('Input.dispatchMouseEvent', { ...base, type: 'mousePressed', buttons: 1 });
    await sleep(40);
    await this.cmd('Input.dispatchMouseEvent', { ...base, type: 'mouseReleased', buttons: 0 });
  }
  async click(what, arg, label) {
    for (let attempt = 1; ; attempt++) {
      this.check();
      await this.state(); // có captcha thì chờ người giải xong rồi mới bấm
      const p = await this.page(what, arg);
      if (p && !p.covered) return this.mouse(p.x, p.y);
      if (attempt >= 5) throw new Error(p ? `${label} đang bị thứ khác che, không bấm được` : `Không thấy ${label} trên trang`);
      await sleep(700);
    }
  }
  async key(key, code, vk, extra = {}) {
    await this.cmd('Input.dispatchKeyEvent', { type: extra.text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, ...extra });
    await this.cmd('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers: extra.modifiers ?? 0 });
  }
  async selectAll() {
    await this.key('a', 'KeyA', 65, { modifiers: this.mac ? 4 : 2, commands: ['selectAll'] });
  }
  async typeAscii(text) {
    for (const ch of text) {
      const code = /\d/.test(ch) ? 'Digit' + ch : ch === '/' ? 'Slash' : ch === ':' ? 'Semicolon' : '';
      await this.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, code, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: ch.charCodeAt(0) });
      await this.cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code, windowsVirtualKeyCode: ch.charCodeAt(0) });
      await sleep(25);
    }
  }
  async enter() { await this.key('Enter', 'Enter', 13, { text: '\r' }); }
  async escape() { await this.key('Escape', 'Escape', 27); }

  // fill gõ giá trị mới vào một ô (xóa giá trị cũ trước).
  async fill(what, arg, label, text, picker) {
    await this.click(what, arg, label);
    await sleep(250);
    await this.selectAll();
    if (picker) await this.typeAscii(text); else await this.cmd('Input.insertText', { text });
    await sleep(200);
    if (picker) {
      await this.enter();
      await sleep(350);
      if ((await this.page('state')).popup) { await this.escape(); await sleep(250); }
    }
  }

  async closeRecommend() {
    if (await this.page('closeRecommend')) { this.log('info', 'Đã đóng bảng gợi ý khuyến mãi của TikTok'); await sleep(500); }
  }

  // listTemplates đọc một trang (50 cái, mới nhất trước) của danh sách khuyến mãi để chọn mẫu.
  async listTemplates(origin, region, page = 1) {
    await this.go(`${origin}/promotion/marketing-tools/management?tab=1&page=${page}&page_size=50&shop_region=${region}`);
    await this.waitFor(s => !s.login, 30000, 'Trang khuyến mãi không mở được');
    // Từ trang 2 trở đi có thể không còn khuyến mãi nào: chờ ngắn rồi coi như hết.
    const end = Date.now() + (page > 1 ? 15000 : 40000);
    while (!(await this.page('listReady'))) {
      this.check();
      await this.state();
      if (Date.now() > end) {
        if (page > 1) return [];
        throw new Error('Trang Quản lý khuyến mãi không hiện danh sách');
      }
      await sleep(500);
    }
    await sleep(800);
    await this.closeRecommend();
    return this.page('list');
  }

  // create tạo một khuyến mãi bằng cách sao chép khuyến mãi mẫu. step(i, text) báo bước đã xong.
  async create(job, step, options) {
    this.published = false;
    let t = Date.now();
    const done = (i, text) => { step(i, text, Date.now() - t); t = Date.now(); };

    await this.go(`${job.origin}/promotion/marketing-tools/discount/create?duplicateId=${job.templateId}&back=1&shop_region=${job.region}`);
    const { s: opened } = await this.waitFor(s => s.form && s.products > 0, 45000,
      'Trang sao chép không hiện sản phẩm của khuyến mãi mẫu (kiểm tra lại ID mẫu)');
    await sleep(700);
    done(0, `Đã mở bản sao của khuyến mãi mẫu, có ${opened.products} sản phẩm`);

    await this.fill('name', null, 'ô Tên khuyến mãi', job.name, false);
    let s = await this.state();
    if (s.form?.name !== job.name) throw new Error(`Ô tên không nhận đúng chữ (đang là "${s.form?.name}")`);
    done(1, `Đã điền tên "${job.name}"`);

    const fields = [
      ['date', 0, 'ô Ngày bắt đầu', job.startDate], ['time', 0, 'ô Giờ bắt đầu', job.startTime],
      ['date', 1, 'ô Ngày kết thúc', job.endDate], ['time', 1, 'ô Giờ kết thúc', job.endTime],
    ];
    for (const [i, [what, n, label, text]] of fields.entries()) {
      await this.fill(what, n, label, text, true);
      if (i === 1) {
        s = await this.state();
        if (s.form.dates[0] !== job.startDate || s.form.times[0] !== job.startTime) {
          throw new Error(`TikTok không nhận thời gian bắt đầu (ô đang là ${s.form.dates[0]} ${s.form.times[0]})`);
        }
        done(2, `Đã điền bắt đầu ${job.startTime} ngày ${job.startDate}`);
      }
    }
    const neutral = await this.page('neutral');
    if (neutral && !neutral.covered) await this.mouse(neutral.x, neutral.y);
    await sleep(600);
    s = await this.state();
    const f = s.form;
    if (f.dates[1] !== job.endDate || f.times[1] !== job.endTime) {
      throw new Error(`TikTok không nhận thời gian kết thúc (ô đang là ${f.dates[1]} ${f.times[1]})`);
    }
    if (f.name !== job.name || f.dates[0] !== job.startDate || f.times[0] !== job.startTime) {
      throw new Error('Form bị đổi sau khi điền, tool dừng lại cho an toàn');
    }
    if (s.errors.length) throw new Error('TikTok báo lỗi: ' + s.errors.join('; '));
    done(3, `Đã điền kết thúc ${job.endTime} ngày ${job.endDate}`);

    if (options.dryRun) return { filled: true };
    this.check(); // bấm Dừng thì dừng trước khi đăng

    await this.click('publish', null, 'nút "Đồng ý và đăng"');
    this.published = true;
    done(4, 'Đã bấm "Đồng ý và đăng"');

    const end = Date.now() + 90000;
    let warned = false;
    for (;;) {
      if (this.detached) throw new Fatal(this.detached);
      s = await this.state();
      if (s.created || /\/marketing-tools\/management/.test(s.url)) break;
      const warning = s.dialogs.find(d => d.continue);
      if (warning) {
        if (!options.autoContinue) {
          await this.click('back', null, 'nút "Quay lại"').catch(() => {});
          this.published = false;
          throw new Error('TikTok cảnh báo: ' + warning.text.split(/ ?(?:Tên sản phẩm|Quay lại)/)[0].slice(0, 160) + ' — đã không đăng (bạn đã tắt tự bấm "Tiếp tục đăng")');
        }
        if (!warned) this.log('warn', 'TikTok cảnh báo: ' + warning.text.split(/ ?(?:Tên sản phẩm|Quay lại)/)[0].slice(0, 160) + ' → bấm "Tiếp tục đăng"');
        warned = true;
        await this.click('continue', null, 'nút "Tiếp tục đăng"');
        await sleep(1500);
        continue;
      }
      if (s.errors.length) throw new Error('TikTok báo lỗi: ' + s.errors.join('; '));
      if (s.toasts.length) throw new Error('TikTok báo: ' + s.toasts.join('; '));
      const other = s.dialogs.find(d => !d.recommend);
      if (other && Date.now() > end - 80000) throw new Error('TikTok hiện thông báo: ' + other.text);
      if (Date.now() > end) throw Object.assign(new Error('Không thấy TikTok xác nhận sau 90 giây.'), { unsure: true });
      await sleep(500);
    }
    done(5, 'TikTok báo: Khuyến mãi mới đã được tạo');

    // Tìm khuyến mãi vừa tạo trong danh sách để lấy ID và kiểm tra giờ.
    try {
      const until = Date.now() + 25000;
      for (;;) {
        s = await this.state();
        if (/\/marketing-tools\/management/.test(s.url) && await this.page('listReady')) {
          const rows = await this.page('list');
          const mine = rows.find(r => r.name === job.name && sameMoment(r.start, job.startDate, job.startTime) && sameMoment(r.end, job.endDate, job.endTime));
          if (mine) return { id: mine.id, status: mine.status };
        }
        if (Date.now() > until) return { id: '', status: '' };
        await sleep(700);
      }
    } catch (e) {
      if (e instanceof Fatal) throw e;
      return { id: '', status: '' };
    }
  }
}

// sameMoment so "21:0, 17/12/2029" (cách TikTok ghi trong danh sách) với ngày giờ của form.
function sameMoment(text, date, time) {
  const m = (text || '').match(/(\d{1,2}):(\d{1,2}),?\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return false;
  const [h, mi] = time.split(':').map(Number), [d, mo, y] = date.split('/').map(Number);
  return Number(m[1]) === h && Number(m[2]) === mi && Number(m[3]) === d && Number(m[4]) === mo && Number(m[5]) === y;
}

if (typeof module !== 'undefined') module.exports = { probe, sameMoment, CDP };
