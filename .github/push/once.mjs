import admin from "firebase-admin";
import webpush from "web-push";
import crypto from "node:crypto";
const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
admin.initializeApp({ credential: admin.credential.cert(sa) });
const priv = crypto.createHash("sha256").update("ghassan-vapid|" + sa.private_key).digest();
const e = crypto.createECDH("prime256v1"); e.setPrivateKey(priv);
webpush.setVapidDetails("https://rakanshindi.github.io/GHASSAN1/", e.getPublicKey().toString("base64url"), priv.toString("base64url"));
const subs = (await admin.firestore().collection("push_subs").get()).docs;
const people = new Set(subs.map(s => s.get("pid")));
if (people.size > 4) { console.log("NEW-PEOPLE stop", people.size); process.exit(1); }
const got = new Set(); let ok = 0, bad = 0;
for (const s of subs) {
  try {
    await webpush.sendNotification({ endpoint: s.get("endpoint"), keys: s.get("keys") }, JSON.stringify({ title: "🔔 لا تنسى فواتيرك", body: "ادخل وراجع فواتيرك", tag: "remember", f: "mine" }), { urgency: "high", TTL: 21600, timeout: 15000 });
    ok++; got.add(s.get("pid"));
  } catch (x) { bad++; console.log("RESULT fail", x.statusCode || x.code); }
}
console.log("RESULT people", people.size, "reached", got.size, "devices ok", ok, "failed", bad);
