// تذكير كل نص ساعة: يرسل إشعار لكل شخص عنده فواتير بانتظار اعتماده
import admin from "firebase-admin";
import webpush from "web-push";

const VAPID_PUBLIC = "BL09KAbHLXx9CbxbzGBvuWCBmx4uu4YOiVI1PgbJe4HwZ9Zb2GkVL4JwtALjSGwSv-dSsdmW6jatrBFOdWhfF5s";
const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT || "";
const vapidPrivate = (process.env.VAPID_PRIVATE_KEY || "").trim();
if (!saRaw || !vapidPrivate) {
  console.log("المفاتيح ناقصة في إعدادات GitHub (FIREBASE_SERVICE_ACCOUNT و VAPID_PRIVATE_KEY)");
  process.exit(1);
}
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(saRaw)) });
const db = admin.firestore();
webpush.setVapidDetails("https://rakanshindi.github.io/GHASSAN1/", VAPID_PUBLIC, vapidPrivate);

const countText = n => n === 1 ? "عندك فاتورة وحدة تحتاج اعتمادك" :
  n === 2 ? "عندك فاتورتين تحتاج اعتمادك" :
  n <= 10 ? `عندك ${n} فواتير تحتاج اعتمادك` : `عندك ${n} فاتورة تحتاج اعتمادك`;

const pending = await db.collection("invoice_attachments").where("status", "==", "pending").get();
const perPid = {};
pending.forEach(d => { const p = d.get("reqPid"); if (p) perPid[p] = (perPid[p] || 0) + 1; });
console.log("فواتير بانتظار الاعتماد:", pending.size, "— أشخاص:", Object.keys(perPid).length);

const subs = await db.collection("push_subs").get();
let sent = 0, removed = 0, failed = 0;
for (const s of subs.docs) {
  const d = s.data();
  const n = perPid[d.pid] || 0;
  if (!n || !d.endpoint || !d.keys) continue;
  const payload = JSON.stringify({ title: "فواتير بانتظار اعتمادك", body: countText(n) + "، اضغط للمراجعة", tag: "pending" });
  try {
    await webpush.sendNotification({ endpoint: d.endpoint, keys: d.keys }, payload, { TTL: 1800, urgency: "high" });
    sent++;
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) { await s.ref.delete(); removed++; }
    else { failed++; console.log("فشل:", e.statusCode, e.body || e.message); }
  }
}
console.log(`تم الإرسال: ${sent} — أجهزة محذوفة: ${removed} — فشل: ${failed}`);
