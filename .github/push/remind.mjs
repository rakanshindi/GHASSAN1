// تذكير كل نص ساعة: يرسل إشعار لكل شخص عنده فواتير بانتظار اعتماده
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
