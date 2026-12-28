// يشتغل فور أي حركة (من الموقع عن طريق برنامج قوقل) وكل 5 دقايق احتياط. كل إشعار مرة وحدة:
// فاتورة أو عهدة جديدة لمن عليه الاعتماد، والرفض لصاحب الفاتورة، والمعادة بعد الرفض لمن عليه الاعتماد
// + تذكير واحد في اليوم الساعة 10 الصبح باللي ما انعتمد
import admin from "firebase-admin";
import webpush from "web-push";
import crypto from "node:crypto";
import fs from "node:fs";

const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT || "";
if (!saRaw) {
  console.log("المفتاح ناقص في إعدادات GitHub: FIREBASE_SERVICE_ACCOUNT");
  process.exit(1);
}
const sa = JSON.parse(saRaw);
admin.initializeApp({ credential: admin.credential.cert(sa) });
// مفتاح الإشعارات يُشتق من مفتاح Firebase نفسه (ما يحتاج مفتاح ثاني)، والجزء العام يُكتب في vapid-public.txt للموقع
const b64u = b => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const privBytes = crypto.createHash("sha256").update("ghassan-vapid|" + sa.private_key).digest();
const ecdh = crypto.createECDH("prime256v1");
ecdh.setPrivateKey(privBytes);
const VAPID_PUBLIC = b64u(ecdh.getPublicKey());
const vapidPrivate = b64u(privBytes);
const pubFile = "vapid-public.txt";
const curPub = fs.existsSync(pubFile) ? fs.readFileSync(pubFile, "utf8").trim() : "";
if (curPub !== VAPID_PUBLIC) { fs.writeFileSync(pubFile, VAPID_PUBLIC + "\n"); console.log("تم تجهيز مفتاح الإشعارات العام"); }
const db = admin.firestore();
webpush.setVapidDetails("https://rakanshindi.github.io/GHASSAN1/", VAPID_PUBLIC, vapidPrivate);

// نسخة احتياطية مرة كل يوم (backups/day_01 إلى day_31): بيانات الفواتير والموظفين والأسماء والمشاريع، بدون الصور
try {
  const day = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const ref = db.collection("backups").doc("day_" + day.slice(8));
  if ((await ref.get()).get("day") !== day) {
    const rows = [], counts = {};
    for (const c of ["invoice_attachments", "employees", "people", "projects", "custody", "custody_meta"]) {
      const q = await db.collection(c).get();
      counts[c] = q.size;
      q.forEach(d => { const { thumb, imageUrl, ...x } = d.data(); rows.push(JSON.stringify([c, d.id, x])); });
    }
    if (!counts.invoice_attachments || !counts.employees) console.log("⚠️ النسخة الاحتياطية: ما فيه بيانات، ما كتبنا فوق القديمة");
    else {
      // كل جزء أقل من حد Firestore (1 ميجا)
      const parts = [[]];
      let size = 0;
      for (const r of rows) {
        const n = Buffer.byteLength(r) + 2;
        if (size + n > 700000) { parts.push([]); size = 0; }
        parts[parts.length - 1].push(r); size += n;
      }
      for (let i = 0; i < parts.length; i++) await ref.collection("parts").doc(String(i)).set({ day, json: "[" + parts[i].join(",") + "]" });
      await ref.set({ day, at: Date.now(), parts: parts.length, counts });
      console.log("نسخة احتياطية:", day, "— فواتير:", counts.invoice_attachments, "— أجزاء:", parts.length);
    }
  }
} catch (e) { console.log("تعذرت النسخة الاحتياطية:", e.code || e.message); }

// المؤقت الأساسي خارجي (workflow_dispatch) ومؤقت GitHub احتياطي: لو انرسل قبل أقل من 4 دقايق ما نكرر
const stateRef = db.collection("push_state").doc("last");
if (process.env.GITHUB_EVENT_NAME === "schedule") {
  const last = (await stateRef.get()).get("at") || 0;
  if (Date.now() - last < 4 * 60000) { console.log("اشتغل قبل شوي، ما نكرر"); process.exit(0); }
}

const countText = n => n === 1 ? "عندك فاتورة وحدة تحتاج اعتمادك" :
  n === 2 ? "عندك فاتورتين تحتاج اعتمادك" :
  n <= 10 ? `عندك ${n} فواتير تحتاج اعتمادك` : `عندك ${n} فاتورة تحتاج اعتمادك`;

const pending = await db.collection("invoice_attachments").where("status", "==", "pending").get();
const perPid = {};
pending.forEach(d => { const p = d.get("reqPid"); if (p) perPid[p] = (perPid[p] || 0) + 1; });
console.log("فواتير بانتظار الاعتماد:", pending.size, "— أشخاص:", Object.keys(perPid).length);

// العهد بانتظار الاعتماد
const cusPending = await db.collection("custody").where("status", "==", "pending").get();
const cusPid = {};
cusPending.forEach(d => { const p = d.get("apv"); if (p) cusPid[p] = (cusPid[p] || 0) + 1; });
console.log("عهد بانتظار الاعتماد:", cusPending.size);

// الأجهزة فقط: سطور سجل التعديلات محفوظة هنا كمان وما فيها endpoint
const subs = await db.collection("push_subs").where("endpoint", ">", "").get();
// السجل عام، فنكتب أعداد فقط بدون أسماء
const subPids = new Set(subs.docs.map(d => d.get("pid")).filter(Boolean));
console.log("أجهزة مسجّلة:", subs.size, "— أشخاص مسجّلين:", subPids.size,
  "— عليهم فواتير وما لهم جهاز:", Object.keys(perPid).filter(p => !subPids.has(p)).length);
if (!subs.size) {
  // ما فيه ولا جهاز: نتأكد هل قواعد Firestore تسمح بحفظ الأجهزة
  try {
    const rs = await admin.securityRules().getFirestoreRuleset();
    const src = rs.source.map(f => f.content).join("\n").replace(/\/\/.*$/gm, "");
    console.log("القواعد فيها push_subs:", /push_subs/.test(src), "— فيها قاعدة عامة:", /\{\s*\w+\s*=\s*\*\*\s*\}/.test(src));
  } catch (e) { console.log("ما قدرنا نقرأ القواعد:", e.code || e.message); }
}
let sent = 0, removed = 0, failed = 0;
const gone = new Set();
// يرسل لجهاز واحد ويرجّع: ok / gone / fail
async function push(s, msg, opts) {
  const d = s.data();
  if (gone.has(s.id) || !d.endpoint || !d.keys) return "gone";
  try {
    await webpush.sendNotification({ endpoint: d.endpoint, keys: d.keys }, JSON.stringify(msg), { urgency: "high", ...opts });
    sent++; return "ok";
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) { await s.ref.delete(); gone.add(s.id); removed++; return "gone"; }
    failed++; console.log("فشل:", e.statusCode || "", e.statusCode ? "" : e.message); return "fail";
  }
}
// الجديدة بانتظار الاعتماد: إشعار مرة وحدة لمن عليه الاعتماد، وإذا وصله أكثر من وحدة تنجمع في إشعار واحد
// done = الرقم ← الشخص ووقت الإرسال، فلو تغير الشخص يوصل الجديد إشعار
async function announce(name, docs, pidField, timeOf, text) {
  const ref = db.collection("push_state").doc(name), snap = await ref.get();
  const before = snap.exists ? (snap.get("done") || {}) : null, done = {}, fresh = {};
  for (const d of docs) {
    const pid = d.get(pidField), key = pid + "|" + timeOf(d);
    if (!pid) continue;
    // أول تشغيل: القديمة نسجلها بدون إشعار
    if (!before || before[d.id] === key) { done[d.id] = key; continue; }
    (fresh[pid] ||= []).push([d, key]);
  }
  for (const [pid, list] of Object.entries(fresh)) {
    const res = [], msg = text(list.map(x => x[0]));
    for (const s of subs.docs) if (s.get("pid") === pid) res.push(await push(s, msg, { TTL: 86400 }));
    // فشل مؤقت في كل الأجهزة: نعيد المحاولة المرة الجاية (لين يوم واحد)
    const retry = res.includes("fail") && !res.includes("ok");
    for (const [d, key] of list) if (!retry || Date.now() - timeOf(d) > 86400000) done[d.id] = key;
  }
  const same = before && Object.keys(before).length === Object.keys(done).length && Object.keys(done).every(k => before[k] === done[k]);
  if (!same) await ref.set({ done });
  console.log(name, "— جديد:", Object.values(fresh).flat().length, before ? "" : "(أول تشغيل: القديمة بدون إشعار)");
}
const sar = n => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " ريال";
// المعادة بعد الرفض لها إشعارها الخاص تحت، إلا إذا تغير الشخص بعدها
await announce("new_invoices", pending.docs.filter(d => !d.get("resentAt") || (d.get("statusAt") || 0) - d.get("resentAt") > 5000), "reqPid", d => d.get("statusAt") || d.get("createdAt") || 0, l => l.length === 1
  ? { title: "🧾 فاتورة جديدة تنتظر اعتمادك", body: `المبلغ: ${sar(l[0].get("amount"))}` + (l[0].get("empName") ? `\nمن: ${l[0].get("empName")}` : "") + "\nاضغط للمراجعة", tag: "new-" + l[0].id, f: "mine" }
  : { title: "🧾 فواتير جديدة تنتظر اعتمادك", body: (l.length === 2 ? "وصلتك فاتورتين" : `وصلتك ${l.length} ${l.length <= 10 ? "فواتير" : "فاتورة"}`) + "، اضغط للمراجعة", tag: "new-" + l[0].id, f: "mine" });
await announce("new_custody", cusPending.docs, "apv", d => d.get("statusAt") || d.get("createdAt") || 0, l => l.length === 1
  ? { title: "💼 عهدة جديدة تنتظر اعتمادك", body: `المبلغ: ${sar(l[0].get("m"))}\nاضغط للمراجعة`, tag: "cus-" + l[0].id, f: "cus" }
  : { title: "💼 عهد جديدة تنتظر اعتمادك", body: (l.length === 2 ? "وصلتك عهدتين" : `وصلتك ${l.length} عهد`) + "، اضغط للمراجعة", tag: "cus-" + l[0].id, f: "cus" });

// التذكير اليومي: مرة وحدة بعد الساعة 10 الصبح بتوقيت السعودية، وما يرسل بعد 10 الليل
const ksa = new Date(Date.now() + 3 * 3600000), today = ksa.toISOString().slice(0, 10), hour = ksa.getUTCHours();
const dayRef = db.collection("push_state").doc("daily");
if (hour >= 10 && hour < 22 && (await dayRef.get()).get("day") !== today) {
  await dayRef.set({ day: today });
  for (const s of subs.docs) {
    const n = perPid[s.get("pid")] || 0, c = cusPid[s.get("pid")] || 0;
    if (n) await push(s, { title: "فواتير بانتظار اعتمادك", body: countText(n) + "، اضغط للمراجعة", tag: "pending", f: "mine" }, { TTL: 36000, topic: "pending" });
    if (c) await push(s, { title: "💼 عهدة بانتظار اعتمادك", body: (c === 1 ? "عندك عهدة وحدة تحتاج اعتمادك" : c === 2 ? "عندك عهدتين تحتاج اعتمادك" : `عندك ${c} عهد تحتاج اعتمادك`) + "، اضغط للمراجعة", tag: "custody", f: "cus" }, { TTL: 36000, topic: "custody" });
  }
  // المرفوضة اللي ما عدلها صاحبها للحين
  const rejOf = {};
  for (const inv of (await db.collection("invoice_attachments").where("status", "==", "rejected").get()).docs) {
    const code = inv.get("empCode") || "admin", pid = code === "admin" ? "admin" : (await db.collection("employees").doc(String(code)).get()).get("pid");
    if (pid) rejOf[pid] = (rejOf[pid] || 0) + 1;
  }
  for (const s of subs.docs) {
    const n = rejOf[s.get("pid")] || 0;
    if (n) await push(s, { title: "❌ فواتير مرفوضة تحتاج تعديل", body: (n === 1 ? "عندك فاتورة مرفوضة" : n === 2 ? "عندك فاتورتين مرفوضة" : `عندك ${n} ${n <= 10 ? "فواتير" : "فاتورة"} مرفوضة`) + "، اضغط للتعديل وإعادة الإرسال", tag: "rejected", f: "rejected" }, { TTL: 36000, topic: "rejected" });
  }
  console.log("التذكير اليومي انرسل");
}

// المرفوضة: إشعار مرة وحدة لكل رفض. done = الفواتير اللي خلصنا منها (رقم الفاتورة ← وقت الرفض)
const rejRef = db.collection("push_state").doc("rejected");
const rejected = await db.collection("invoice_attachments").where("status", "==", "rejected").get();
const rejSnap = await rejRef.get();
const before = rejSnap.exists ? (rejSnap.get("done") || {}) : null;
const done = {};
let news = 0;
for (const inv of rejected.docs) {
  const at = inv.get("statusAt") || 0;
  // أول تشغيل: المرفوضة من قبل نسجلها بدون إشعار
  if (!before || before[inv.id] === at) { done[inv.id] = at; continue; }
  news++;
  const code = inv.get("empCode") || "admin";
  const pid = code === "admin" ? "admin" : (await db.collection("employees").doc(String(code)).get()).get("pid");
  const amount = Number(inv.get("amount")) || 0;
  const note = String(inv.get("statusNote") || "").trim().slice(0, 200);
  const msg = {
    title: "❌ فاتورتك انرفضت",
    body: `المبلغ: ${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} ريال` + (note ? `\nالسبب: ${note}` : "") + "\nاضغط للتعديل وإعادة الإرسال",
    tag: "rej-" + inv.id, f: "rejected"
  };
  const res = [];
  for (const s of subs.docs) if (pid && s.get("pid") === pid) res.push(await push(s, msg, { TTL: 86400 }));
  // فشل مؤقت في كل الأجهزة: نعيد المحاولة المرة الجاية (لين يوم واحد)
  if (res.includes("fail") && !res.includes("ok") && Date.now() - at < 86400000) continue;
  done[inv.id] = at;
}
const same = before && Object.keys(before).length === Object.keys(done).length && Object.keys(done).every(k => before[k] === done[k]);
if (!same) await rejRef.set({ done });
console.log("مرفوضة:", rejected.size, "— رفض جديد:", news, before ? "" : "(أول تشغيل: القديمة بدون إشعار)");

// المعادة بعد الرفض: إشعار مرة وحدة لمن عليه الاعتماد. done = رقم الفاتورة ← وقت إعادة الإرسال
const resRef = db.collection("push_state").doc("resent");
const resSnap = await resRef.get();
const resBefore = resSnap.exists ? (resSnap.get("done") || {}) : null;
const resDone = {};
let resNews = 0;
for (const inv of pending.docs) {
  const at = inv.get("resentAt") || 0;
  if (!at) continue;
  if (!resBefore || resBefore[inv.id] === at) { resDone[inv.id] = at; continue; }
  resNews++;
  const pid = inv.get("reqPid");
  const amount = Number(inv.get("amount")) || 0;
  const who = String(inv.get("empName") || "").trim();
  const msg = {
    title: "🔁 فاتورة انعاد إرسالها بعد التعديل",
    body: `المبلغ: ${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} ريال` + (who ? `\nمن: ${who}` : "") + "\nاضغط للمراجعة والاعتماد",
    tag: "res-" + inv.id, f: "mine"
  };
  const res = [];
  for (const s of subs.docs) if (pid && s.get("pid") === pid) res.push(await push(s, msg, { TTL: 86400 }));
  if (res.includes("fail") && !res.includes("ok") && Date.now() - at < 86400000) continue;
  resDone[inv.id] = at;
}
const resSame = resBefore && Object.keys(resBefore).length === Object.keys(resDone).length && Object.keys(resDone).every(k => resBefore[k] === resDone[k]);
if (!resSame) await resRef.set({ done: resDone });
console.log("معادة بعد الرفض — جديد:", resNews, resBefore ? "" : "(أول تشغيل: القديمة بدون إشعار)");

// تجربة يدوية: نموذج من كل نوع إشعار لأجهزة المدير فقط
if (process.env.TEST_ALL === "true") {
  const mine = subs.docs.filter(s => s.get("pid") === "admin");
  const samples = [
    { title: "🧾 فاتورة جديدة تنتظر اعتمادك", body: "🧪 تجربة\nالمبلغ: 100 ريال\nاضغط للمراجعة", tag: "t-new", f: "mine" },
    { title: "فواتير بانتظار اعتمادك", body: "🧪 تجربة: عندك فاتورة وحدة تحتاج اعتمادك، اضغط للمراجعة", tag: "t-pending", f: "mine" },
    { title: "💼 عهدة بانتظار اعتمادك", body: "🧪 تجربة: عندك عهدة وحدة تحتاج اعتمادك، اضغط للمراجعة", tag: "t-custody", f: "cus" },
    { title: "❌ فاتورتك انرفضت", body: "🧪 تجربة\nالمبلغ: 100 ريال\nالسبب: مثال\nاضغط للتعديل وإعادة الإرسال", tag: "t-rej", f: "rejected" },
    { title: "🔁 فاتورة انعاد إرسالها بعد التعديل", body: "🧪 تجربة\nالمبلغ: 100 ريال\nاضغط للمراجعة والاعتماد", tag: "t-res", f: "mine" }
  ];
  for (const s of mine) for (const m of samples) await push(s, m, { TTL: 3600 });
  console.log("تجربة: أجهزة المدير:", mine.length, "— إشعارات تجربة:", mine.length * samples.length);
}

console.log(`تم الإرسال: ${sent} — أجهزة محذوفة: ${removed} — فشل: ${failed}`);
await stateRef.set({ at: Date.now(), sent, failed });
