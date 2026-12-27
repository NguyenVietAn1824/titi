// Đọc file Excel .xlsx (file zip chứa XML) và kiểm tra danh sách khuyến mãi.
// Không dùng thư viện ngoài: giải nén bằng DecompressionStream có sẵn trong Chrome.

async function unzip(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('không phải file .xlsx');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = {}, decoder = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('file bị hỏng');
    const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    files[name] = { method, size, local };
    at += 46 + nameLength + extra + comment;
  }
  return async name => {
    const f = files[name];
    if (!f) return null;
    const start = f.local + 30 + view.getUint16(f.local + 26, true) + view.getUint16(f.local + 28, true);
    const data = bytes.subarray(start, start + f.size);
    if (f.method === 0) return decoder.decode(data);
    if (f.method !== 8) throw new Error('kiểu nén lạ');
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).text();
  };
}

function parseXML(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('file bị hỏng');
  return doc;
}
const kids = (node, name) => [...node.getElementsByTagNameNS('*', name)];
const textOf = node => {
  // Chữ thường hoặc chữ có định dạng (nhiều đoạn <r><t>), bỏ phần phiên âm <rPh>.
  let s = '';
  for (const t of kids(node, 't')) if (t.parentNode.localName !== 'rPh') s += t.textContent;
  return s.replaceAll('_x000D_', '');
};
const columnIndex = ref => {
  let n = 0;
  for (const c of ref) { if (c < 'A' || c > 'Z') break; n = n * 26 + c.charCodeAt(0) - 64; }
  return n - 1;
};

// readSheets trả về các sheet, mỗi sheet là danh sách { number, cells: Map(cột -> {text, number}) }.
async function readSheets(buffer) {
  const read = await unzip(buffer);
  const book = parseXML(await read('xl/workbook.xml') ?? '');
  const relsText = await read('xl/_rels/workbook.xml.rels');
  if (!relsText) throw new Error('thiếu xl/_rels/workbook.xml.rels');
  const targets = {};
  for (const r of kids(parseXML(relsText), 'Relationship')) {
    const t = r.getAttribute('Target');
    targets[r.getAttribute('Id')] = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
  }
  const date1904 = kids(book, 'workbookPr').some(p => ['1', 'true'].includes(p.getAttribute('date1904')));
  const sharedText = await read('xl/sharedStrings.xml');
  const shared = sharedText ? kids(parseXML(sharedText), 'si').map(textOf) : [];

  const sheets = [];
  for (const s of kids(book, 'sheet')) {
    let target = '';
    for (const a of s.attributes) if (a.localName === 'id') target = targets[a.value] ?? '';
    if (!target.includes('worksheets/')) continue; // sheet biểu đồ
    const xml = await read(target);
    if (xml == null) throw new Error('thiếu ' + target);
    const rows = [];
    let previous = 0;
    for (const r of kids(parseXML(xml), 'row')) {
      const number = Number(r.getAttribute('r')) || previous + 1;
      previous = number;
      const cells = new Map();
      let column = -1;
      for (const c of kids(r, 'c')) {
        column = c.getAttribute('r') ? columnIndex(c.getAttribute('r')) : column + 1;
        const type = c.getAttribute('t'), v = kids(c, 'v')[0]?.textContent ?? '';
        let text = v, num = null;
        if (type === 's') {
          const i = Number(v);
          if (!Number.isInteger(i) || i < 0 || i >= shared.length) throw new Error('file bị hỏng');
          text = shared[i];
        } else if (type === 'inlineStr') {
          text = kids(c, 'is')[0] ? textOf(kids(c, 'is')[0]) : '';
        } else if (type === 'e') {
          text = ''; // ô công thức bị lỗi như #N/A: coi như trống để bị báo thiếu
        } else if (type !== 'str' && type !== 'b' && v.trim() !== '' && Number.isFinite(Number(v))) {
          num = Number(v);
        }
        cells.set(column, { text: text.trim(), number: num });
      }
      rows.push({ number, cells });
    }
    sheets.push({ rows, date1904 });
  }
  return sheets;
}

/* ---------- Nhận ra cột ---------- */
const ACCENTS = (() => {
  const m = { 'đ': 'd' };
  for (const [base, letters] of Object.entries({
    a: 'àáảãạăằắẳẵặâầấẩẫậ', e: 'èéẻẽẹêềếểễệ', i: 'ìíỉĩị',
    o: 'òóỏõọôồốổỗộơờớởỡợ', u: 'ùúủũụưừứửữự', y: 'ỳýỷỹỵ',
  })) for (const ch of letters) m[ch] = base;
  return m;
})();
function plain(s) {
  const out = [...s.normalize('NFC').toLowerCase()].map(ch => ACCENTS[ch] ?? ch).join('')
    .normalize('NFD').replace(/\p{Mn}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return ` ${out} `;
}
function headerKind(header) {
  const p = plain(header), has = (...words) => words.some(w => p.includes(` ${w} `));
  // "Mẫu (pattern)" phải xét trước "Khuyến mãi mẫu" vì cả hai cùng có chữ "mẫu".
  if (has('pattern', 'tim kiem', 'tim', 'tu khoa', 'keyword', 'search', 'chua', 'khop')) return 'pattern';
  if (has('mau', 'sao chep', 'template', 'copy', 'id mau', 'nguon')) return 'template';
  if (has('profile', 'tai khoan', 'gmail', 'email', 'mail', 'shop', 'brand', 'thuong hieu', 'nhan hang', 'account')) return 'profile';
  if (has('gio', 'hour') && has('bat dau', 'start', 'begin')) return 'startTime';
  if (has('gio', 'hour') && has('ket thuc', 'end', 'finish')) return 'endTime';
  if (has('bat dau', 'start', 'begin', 'tu')) return 'start';
  if (has('ket thuc', 'end', 'finish', 'den')) return 'end';
  if (has('ten', 'name', 'khuyen mai', 'promotion', 'chuong trinh')) return 'name';
  return '';
}
function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const columns = {};
    let double = false;
    for (const [column, cell] of rows[i].cells) {
      const kind = cell.text && cell.text.length <= 60 ? headerKind(cell.text) : '';
      if (!kind) continue;
      if (kind in columns) double = true;
      columns[kind] = column;
    }
    if ('name' in columns && 'start' in columns && 'end' in columns) {
      if (double) throw new Error('Có 2 cột cùng loại (ví dụ 2 cột Bắt đầu) nên tool không biết dùng cột nào. Hãy xóa bớt hoặc đổi tên cột.');
      return { index: i, columns };
    }
  }
  return null;
}

/* ---------- Ngày giờ (giờ Việt Nam, GMT+7, đúng như form TikTok) ---------- */
const pad = n => String(n).padStart(2, '0');
// Mốc thời gian được lưu như "giờ đồng hồ" ở dạng UTC để so sánh và in ra cho dễ.
const wall = (y, mo, d, h = 0, mi = 0) => {
  const t = Date.UTC(y, mo - 1, d, h, mi);
  const x = new Date(t);
  return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d && h < 24 && mi < 60 ? t : NaN;
};
const fromSerial = (serial, date1904) => Math.round(((date1904 ? 1462 : 0) + serial) * 1440) * 60000 + Date.UTC(1899, 11, 30);
const showDate = t => { const d = new Date(t); return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`; };
const showTime = t => { const d = new Date(t); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const showWall = t => `${showDate(t)} ${showTime(t)}`;
const nowWall = () => Date.now() + 7 * 3600000; // giờ Việt Nam hiện tại

// parseTime đọc giờ như "21:00", "21h", "21h30", "9:05 PM". Trả về số phút trong ngày.
function parseTime(s) {
  const m = s.trim().toLowerCase().match(/^(\d{1,2})\s*(?:[:h]\s*(\d{1,2})?)?\s*(?::\s*(\d{1,2}))?\s*(am|pm|sa|ch)?$/);
  if (!m) return NaN;
  let h = Number(m[1]);
  const mi = Number(m[2] ?? 0);
  if (!m[2] && !s.includes(':') && !s.toLowerCase().includes('h')) return NaN; // chỉ có số trơn
  if (m[4] === 'pm' || m[4] === 'ch') { if (h < 12) h += 12; } else if ((m[4] === 'am' || m[4] === 'sa') && h === 12) h = 0;
  return h < 24 && mi < 60 ? h * 60 + mi : NaN;
}
// parseDateText đọc "17/12/2029 21:00", "17-12-2029", "2029-12-17 21:00:00". Trả về {t, hasTime}.
function parseDateText(s) {
  s = s.trim().replace(/\s+/g, ' ');
  let m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?:[ ,T]+(.+))?$/);
  let y, mo, d, rest;
  if (m) { [, d, mo, y, rest] = m; } else {
    m = s.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})(?:[ ,T]+(.+))?$/);
    if (!m) {
      // Giờ đứng trước ngày: "21:00 17/12/2029"
      const r = s.match(/^(\S+(?: ?(?:am|pm|AM|PM))?)[ ,]+(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4})$/);
      if (r && !Number.isNaN(parseTime(r[1]))) { const x = parseDateText(r[2]); return x ? { t: x.t + parseTime(r[1]) * 60000, hasTime: true } : null; }
      return null;
    }
    [, y, mo, d, rest] = m;
  }
  const day = wall(Number(y), Number(mo), Number(d));
  if (Number.isNaN(day)) return null;
  if (!rest) return { t: day, hasTime: false };
  const minutes = parseTime(rest.replace(/\.\d+$/, ''));
  return Number.isNaN(minutes) ? null : { t: day + minutes * 60000, hasTime: true };
}
// readMoment ghép ô ngày (và ô giờ nếu có) thành một mốc thời gian.
function readMoment(dateCell, timeCell, date1904) {
  if (!dateCell || (!dateCell.text && dateCell.number == null)) return { missing: true };
  let t, hasTime;
  if (dateCell.number != null) {
    if (dateCell.number < 1 || dateCell.number > 2958465) return { bad: true };
    t = fromSerial(dateCell.number, date1904);
    hasTime = dateCell.number % 1 !== 0;
  } else {
    const x = parseDateText(dateCell.text);
    if (!x) return { bad: true };
    ({ t, hasTime } = x);
  }
  if (timeCell && (timeCell.text || timeCell.number != null)) {
    let minutes;
    if (timeCell.number != null) minutes = Math.round((timeCell.number % 1) * 1440) % 1440;
    else minutes = parseTime(timeCell.text);
    if (Number.isNaN(minutes)) return { badTime: true };
    const d = new Date(t);
    t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + minutes * 60000;
    hasTime = true;
  }
  return hasTime ? { t } : { noTime: true, t };
}

/* ---------- Khuyến mãi mẫu ---------- */
// templateOf nhận ID số hoặc link TikTok có ID khuyến mãi.
function templateOf(text) {
  text = (text ?? '').trim();
  if (!text) return null;
  let origin = null;
  try { const u = new URL(text); if (/(^|\.)tiktok\.com$/.test(u.hostname) && u.protocol === 'https:') origin = u.origin; } catch {}
  const id = text.match(/(?:duplicateId|duplicate|promotion_id|promotionId|id)=(\d{15,22})/i)?.[1]
    ?? text.match(/(?:^|\D)(\d{15,22})(?:\D|$)/)?.[1];
  return id ? { id, origin } : { name: text.replace(/\s+/g, ' ') };
}

// matchPattern cho biết tên khuyến mãi có khớp "mẫu tìm" không: chứa đoạn chữ đó, không phân biệt
// hoa thường, có dấu hay không dấu, dấu câu. Dấu * thay cho đoạn chữ bất kỳ ("Live*21h").
function matchPattern(name, pattern) {
  const hay = plain(name).trim();
  let at = 0;
  for (const part of pattern.split('*').map(x => plain(x).trim()).filter(Boolean)) {
    const i = hay.indexOf(part, at);
    if (i < 0) return false;
    at = i + part.length;
  }
  return true;
}

/* ---------- Đọc danh sách ---------- */
const MIN_MINUTES = 10, MAX_DAYS = 365;

async function loadPromotions(buffer) {
  let sheets;
  try { sheets = await readSheets(buffer); } catch (e) {
    throw new Error(`Không đọc được file Excel (${e.message}). File phải là .xlsx và không đặt mật khẩu.`);
  }
  for (const { rows, date1904 } of sheets) {
    const header = findHeader(rows);
    if (!header) continue;
    const { index, columns } = header;
    const list = [];
    for (const r of rows.slice(index + 1)) {
      const cell = kind => kind in columns ? r.cells.get(columns[kind]) : undefined;
      const text = kind => cell(kind)?.text ?? '';
      if (!['name', 'start', 'end', 'startTime', 'endTime', 'template', 'pattern', 'profile'].some(k => text(k) || cell(k)?.number != null)) continue;
      list.push({
        n: r.number,
        profile: text('profile'),
        name: text('name').replace(/\s+/g, ' '),
        start: readMoment(cell('start'), cell('startTime'), date1904),
        end: readMoment(cell('end'), cell('endTime'), date1904),
        // ID 19 chữ số mà Excel lưu dạng số thì đã bị làm tròn, không dùng được.
        pattern: (text('pattern') || (cell('pattern')?.number != null ? String(cell('pattern').number) : '')).replace(/\s+/g, ' '),
        template: cell('template')?.number != null ? (Number.isSafeInteger(cell('template').number) ? String(cell('template').number) : '!rounded') : text('template'),
      });
    }
    if (!list.length) throw new Error('File Excel chưa có dòng khuyến mãi nào.');
    return { list, hasProfile: 'profile' in columns };
  }
  throw new Error('Không tìm thấy đủ 3 cột: Tên khuyến mãi, Bắt đầu, Kết thúc. Hãy đặt tên các cột này ở dòng đầu file Excel (tải file mẫu để xem).');
}

// checkRow trả về lỗi của một dòng (rỗng nếu hợp lệ). options: { testYear, shopOf, now }
function checkRow(row, options) {
  const momentProblem = (m, what) =>
    m.missing ? `Thiếu thời gian ${what}` :
    m.bad ? `Thời gian ${what} không đọc được (ghi như 17/12/2029 21:00)` :
    m.badTime ? `Giờ ${what} không đọc được (ghi như 21:00)` :
    m.noTime ? `Thời gian ${what} thiếu giờ (ghi như 17/12/2029 21:00)` : '';
  if (!row.name) return 'Thiếu tên khuyến mãi';
  if ([...row.name].length > 100) return 'Tên khuyến mãi dài quá 100 ký tự';
  const p = momentProblem(row.start, 'bắt đầu') || momentProblem(row.end, 'kết thúc');
  if (p) return p;
  const minutes = (row.end.t - row.start.t) / 60000;
  if (minutes <= 0) return 'Thời gian kết thúc phải sau thời gian bắt đầu';
  if (minutes < MIN_MINUTES) return 'Khuyến mãi phải dài ít nhất 10 phút';
  if (minutes > MAX_DAYS * 1440) return 'Khuyến mãi không được dài quá 365 ngày';
  if (row.start.t <= (options.now ?? nowWall())) return 'Thời gian bắt đầu đã qua';
  if (options.testYear && (new Date(row.start.t).getUTCFullYear() !== options.testYear || new Date(row.end.t).getUTCFullYear() !== options.testYear)) {
    return `Đang bật chế độ thử: chỉ chạy khuyến mãi năm ${options.testYear}`;
  }
  if (row.template === '!rounded') return 'ID mẫu bị Excel làm tròn vì là số quá dài. Định dạng cột đó là Text (Văn bản) rồi dán lại ID';
  const shop = options.shopOf(row);
  if (shop.problem) return shop.problem;
  return '';
}

if (typeof module !== 'undefined') module.exports = { readSheets, loadPromotions, matchPattern, checkRow, templateOf, parseDateText, parseTime, headerKind, showWall, showDate, showTime, wall };
