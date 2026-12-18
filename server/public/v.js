// الرمز يأتي بعد # في العنوان، فلا يصل إلى سجلات الخادم
const $ = (id) => document.getElementById(id);
const code = location.hash.slice(1);
const requestId = crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
    (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
let share;

async function post(path, body) {
  let res;
  try {
    res = await fetch(`/public/prescriptions/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, ...body }),
    });
  } catch {
    throw new Error('لا يوجد اتصال بالإنترنت. لم يُسجَّل شيء.');
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error([data.message].flat().join('، ') || 'حدث خطأ');
  return data;
}

function card(no, title, ...lines) {
  const el = $('card');
  el.className = no ? 'card no' : 'card';
  el.replaceChildren();
  const b = document.createElement('b');
  b.textContent = title;
  el.append(b, ...lines.filter(Boolean).map((t) => Object.assign(document.createElement('p'), { textContent: t })));
  el.hidden = false;
}

async function check() {
  try {
    const r = await post('check');
    $('state').textContent = `${r.number}، ${r.doctor}`;
    if (!r.dispensable) {
      const why = { stopped: 'أوقف الطبيب هذه الوصفة.', finished: 'صُرفت أو انتهت مدتها.', waiting: 'أُخذت الحصة الحالية.' }[r.status];
      return card(true, 'لا تصرف هذه الوصفة', why, r.nextOpens && `الحصة القادمة من ${r.nextOpens}`);
    }
    share = r.current;
    card(false, `الحصة ${share.no} من ${r.totalShares} صالحة`, ...share.items.map((i) => `${i.drug}: ${i.dose}`));
    $('items').replaceChildren(...share.items.filter((i) => i.remaining).map((i) => {
      const label = document.createElement('label');
      const input = Object.assign(document.createElement('input'), { type: 'number', min: 0, max: i.remaining, value: i.remaining, required: true });
      input.dataset.item = i.id;
      label.append(`علب ${i.drug} (الباقي ${i.remaining})`, input);
      return label;
    }));
    $('form').hidden = false;
  } catch (e) {
    $('state').textContent = '';
    card(true, 'لا تصرف هذه الوصفة', e.message);
  }
}

$('send').addEventListener('click', async () => {
  $('send').disabled = true;
  try {
    await post('code');
    $('state').textContent = 'أُرسل الرمز إلى هاتف المريض.';
    setTimeout(() => { $('send').disabled = false; }, 60_000);
  } catch (e) {
    $('state').textContent = e.message;
    $('send').disabled = false;
  }
});

$('form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const items = [...$('items').querySelectorAll('input')].map((i) => ({ itemId: i.dataset.item, quantity: Number(i.value) })).filter((i) => i.quantity > 0);
  if (!items.length) { $('state').textContent = 'اكتب علبة واحدة على الأقل.'; return; }
  $('give').disabled = true;
  try {
    const r = await post('dispense', {
      requestId, shareNo: share.no, items, paperStamped: $('stamped').checked, patientCode: $('code').value.trim(),
      pharmacyName: $('name').value, pharmacyPhone: $('phone').value,
    });
    $('form').hidden = true;
    $('state').textContent = '';
    card(false, 'سُجّل الصرف', r.status === 'open' ? 'بقي جزء من هذه الحصة.' : r.nextOpens && `الحصة القادمة من ${r.nextOpens}`);
  } catch (e) {
    $('state').textContent = e.message;
    scrollTo(0, 0);
  }
  $('give').disabled = false;
});

check();
