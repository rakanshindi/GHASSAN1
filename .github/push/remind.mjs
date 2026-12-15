// تذكير كل 5 دقايق: يرسل إشعار لكل شخص عنده فواتير بانتظار اعتماده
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

// المؤقت الأساسي خارجي (workflow_dispatch) ومؤقت GitHub احتياطي: لو انرسل قبل أقل من 4 دقايق ما نكرر
const stateRef = db.collection("push_state").doc("last");
if (process.env.GITHUB_EVENT_NAME === "schedule") {
  const last = (await stateRef.get()).get("at") || 0;
  if (Date.now() - last < 4 * 60000) { console.log("انرسل تذكير قبل شوي، ما نكرر"); process.exit(0); }
}

const countText = n => n === 1 ? "عندك فاتورة وحدة تحتاج اعتمادك" :
  n === 2 ? "عندك فاتورتين تحتاج اعتمادك" :
  n <= 10 ? `عندك ${n} فواتير تحتاج اعتمادك` : `عندك ${n} فاتورة تحتاج اعتمادك`;

const pending = await db.collection("invoice_attachments").where("status", "==", "pending").get();
const perPid = {};
pending.forEach(d => { const p = d.get("reqPid"); if (p) perPid[p] = (perPid[p] || 0) + 1; });
console.log("فواتير بانتظار الاعتماد:", pending.size, "— أشخاص:", Object.keys(perPid).length);

const subs = await db.collection("push_subs").get();
// السجل عام، فنكتب أعداد فقط بدون أسماء
const subPids = new Set(subs.docs.map(d => d.get("pid")).filter(Boolean));
console.log("أجهزة مسجّلة:", subs.size, "— أشخاص مسجّلين:", subPids.size,
  "— عليهم فواتير وما لهم جهاز:", Object.keys(perPid).filter(p => !subPids.has(p)).length);
// فحص كل شخص عليه فواتير وما له جهاز (بدون أسماء): هل هو المدير؟ حسابه موجود؟ فيه جهاز بنفس الاسم برقم ثاني؟
const missing = Object.keys(perPid).filter(p => !subPids.has(p));
if (missing.length) {
  const [emps, ppl] = await Promise.all([db.collection("employees").get(), db.collection("people").get()]);
  const empPids = emps.docs.map(d => d.get("pid")).filter(Boolean);
  const nameOf = {}; ppl.forEach(d => { nameOf[d.id] = (d.get("name") || "").trim(); });
  missing.forEach((p, i) => console.log(`شخص ${i + 1}: فواتير ${perPid[p]} — المدير: ${p === "admin"} — حسابه موجود: ${p === "admin" || empPids.includes(p)}`,
    `— جهاز بنفس الاسم برقم ثاني: ${subs.docs.some(d => nameOf[p] && (d.get("name") || "").trim() === nameOf[p])}`,
    `— حسابات بنفس الاسم: ${emps.docs.filter(d => (d.get("name") || "").trim() === nameOf[p]).length}`));
}
if (!subs.size) {
  // ما فيه ولا جهاز: نتأكد هل قواعد Firestore تسمح بحفظ الأجهزة
  try {
    const rs = await admin.securityRules().getFirestoreRuleset();
    const src = rs.source.map(f => f.content).join("\n").replace(/\/\/.*$/gm, "");
    console.log("القواعد فيها push_subs:", /push_subs/.test(src), "— فيها قاعدة عامة:", /\{\s*\w+\s*=\s*\*\*\s*\}/.test(src));
  } catch (e) { console.log("ما قدرنا نقرأ القواعد:", e.code || e.message); }
}
let sent = 0, removed = 0, failed = 0;
for (const s of subs.docs) {
  const d = s.data();
  const n = perPid[d.pid] || 0;
  if (!n || !d.endpoint || !d.keys) continue;
  const payload = JSON.stringify({ title: "فواتير بانتظار اعتمادك", body: countText(n) + "، اضغط للمراجعة", tag: "pending" });
  try {
    await webpush.sendNotification({ endpoint: d.endpoint, keys: d.keys }, payload, { TTL: 1800, urgency: "high", topic: "pending" });
    sent++;
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) { await s.ref.delete(); removed++; }
    else { failed++; console.log("فشل:", e.statusCode, e.body || e.message); }
  }
}
console.log(`تم الإرسال: ${sent} — أجهزة محذوفة: ${removed} — فشل: ${failed}`);
await stateRef.set({ at: Date.now(), sent, failed });
