// Sends the reminders each user's calendar has planned (users/{uid}/cal/pushPlan).
// Runs every 15 minutes on GitHub Actions. Logs are public, so it only ever logs counts,
// never titles, names or anything from the calendar.
const admin = require("firebase-admin");

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log("No FIREBASE_SERVICE_ACCOUNT secret set yet. Nothing to do."); process.exit(0); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
const db = admin.firestore();

const WINDOW_MS = 2 * 60 * 60 * 1000; // GitHub's scheduler can run late; still send if under 2 hours late

(async () => {
  const now = Date.now();
  let sent = 0, failed = 0, users = 0;
  const userRefs = await db.collection("users").listDocuments();
  for (const u of userRefs) {
    const cal = u.collection("cal");
    const planSnap = await cal.doc("pushPlan").get();
    if (!planSnap.exists) continue;
    users++;
    const plan = planSnap.data();
    const sentRef = cal.doc("pushSent");
    const sentSnap = await sentRef.get();
    const done = new Set((sentSnap.exists && sentSnap.data().ids) || []);
    const due = (plan.items || []).filter(x => !done.has(x.id) && Date.parse(x.at) <= now && now - Date.parse(x.at) < WINDOW_MS);
    if (!due.length) continue;
    const devs = await cal.where("kind", "==", "device").get();
    for (const item of due) {
      for (const d of devs.docs) {
        try {
          await admin.messaging().send({
            token: d.data().token,
            webpush: {
              notification: { title: item.title, body: item.body, icon: "icon-192.png", tag: item.id },
              fcmOptions: { link: plan.link || "https://brendanchis44444.github.io/calendar/" }
            }
          });
          sent++;
        } catch (e) {
          failed++;
          const code = e && e.errorInfo && e.errorInfo.code;
          if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token") await d.ref.delete();
        }
      }
      done.add(item.id);
    }
    await sentRef.set({ kind: "pushSent", ids: [...done].slice(-300), at: new Date().toISOString() });
  }
  console.log(`Checked ${users} calendar(s). Sent ${sent}, failed ${failed}.`);
})().catch(e => { console.error("Reminder run failed:", e && e.code ? e.code : "error"); process.exit(1); });
