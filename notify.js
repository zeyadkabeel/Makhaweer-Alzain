// يبعت إشعار الأوردرات (ميعادها فات / النهارده / بكره / من غير ميعاد) على الموبايلات المفعّلة
const admin = require('firebase-admin');

function cairo() {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: p.year + '-' + p.month + '-' + p.day, hour: Number(p.hour) % 24 };
}
function addDay(d) { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); }

// بيصلّح أسطر الـ private_key لو اتنسخت وفيها فواصل أسطر حقيقية
function fixJson(t) {
  let o = '', inS = false, esc = false;
  for (const ch of t) {
    if (inS) {
      if (esc) { esc = false; o += ch; continue; }
      if (ch === '\\') { esc = true; o += ch; continue; }
      if (ch === '"') { inS = false; o += ch; continue; }
      if (ch === '\n') { o += '\\n'; continue; }
      if (ch === '\r') continue;
      if (ch === '\t') { o += '\\t'; continue; }
      o += ch;
    } else { if (ch === '"') inS = true; o += ch; }
  }
  return o;
}

async function main() {
  const c = cairo(), force = process.env.FORCE === 'true';
  if (c.hour < 1 && !force) { console.log('بدري على الإشعار (الساعة ' + c.hour + ' بتوقيت القاهرة).'); return; }
  const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  console.log('طول المفتاح: ' + raw.length + '، أول حرف: ' + (raw[0] || 'فاضي'));
  if (!raw) throw new Error('المفتاح فاضي: السر FIREBASE_SERVICE_ACCOUNT مش واصل.');
  let key;
  try { key = JSON.parse(fixJson(raw)); } catch (e) { throw new Error('المفتاح مش JSON سليم: ' + e.message); }
  if (!key.private_key || !key.client_email) throw new Error('ده مش ملف مفتاح السيرفر (ناقص private_key). الأنواع الموجودة: ' + Object.keys(key).slice(0, 8).join(', '));
  admin.initializeApp({ credential: admin.credential.cert(key) });
  const db = admin.firestore(), today = c.date, tmr = addDay(today);
  const stRef = db.collection('settings').doc('pushstate');
  if (!force) { const st = await stRef.get(); if (st.exists && st.data().last === c.date) { console.log('الإشعار اتبعت النهاردة قبل كده.'); return; } }
  await stRef.set({ kind: 'pushstate', last: c.date, ts: Date.now() });
  const inv = await db.collection('invoices').get();
  let late = 0, tod = 0, tom = 0, none = 0;
  inv.forEach(doc => {
    const d = doc.data();
    if (d.void || d.status === 'cancelled') return;
    if (!(Number(d.ship) > 0 || String(d.shipco || '').trim() || d.pend)) return;
    const k = d.ost || 'new';
    if (['new', 'ready', 'packed'].indexOf(k) === -1) return;
    if (!d.sdate) none++;
    else if (d.sdate < today) late++;
    else if (d.sdate === today) tod++;
    else if (d.sdate === tmr) tom++;
  });
  const lines = [];
  if (late) lines.push('ميعاد شحنها فات: ' + late);
  if (tod) lines.push('شحنها النهاردة: ' + tod);
  if (tom) lines.push('شحنها بكرة: ' + tom);
  if (none) lines.push('من غير ميعاد شحن: ' + none);
  if (!lines.length) { console.log('مفيش أوردرات محتاجة متابعة.'); return; }
  const set = await db.collection('settings').where('kind', '==', 'push').get();
  const tokens = [], ids = {}, info = {};
  set.forEach(x => { const d = x.data(), t = d.token; if (t) { tokens.push(t); ids[t] = x.id; info[t] = { ua: String(d.ua || '').slice(0, 90), ts: d.ts ? new Date(d.ts).toISOString() : '' }; } });
  if (!tokens.length) { console.log('مفيش موبايل مفعّل.'); return; }
  const res = await admin.messaging().sendEachForMulticast({
    tokens, data: { title: 'أوردرات محتاجة شحن', body: lines.join('\n') },
    webpush: { headers: { Urgency: 'high', TTL: '43200' } }
  });
  console.log('اتبعت لـ ' + res.successCount + '، فشل ' + res.failureCount);
  for (let i = 0; i < res.responses.length; i++) {
    const r = res.responses[i], f = info[tokens[i]] || {};
    console.log('جهاز ' + (i + 1) + ': ' + (r.success ? 'نجح' : 'فشل (' + (r.error && r.error.code) + ')') + ' | اتسجّل ' + f.ts + ' | ' + f.ua);
  }
  for (let i = 0; i < res.responses.length; i++) {
    const r = res.responses[i];
    if (!r.success && r.error && /registration-token-not-registered|invalid-registration-token/.test(r.error.code)) await db.collection('settings').doc(ids[tokens[i]]).delete();
  }
}
main().catch(e => { console.error(e); process.exit(1); });
