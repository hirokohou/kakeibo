// ふたりの家計簿：通知用 Cloudflare Worker
// アプリが記録を保存したあと POST /notify {hid, id} を送ってくる（Authorization: Bearer <FirebaseのIDトークン>）。
// そのトークンでFirestoreを読む＝Firestoreのルールが「家計簿のメンバーか」を確かめる。
// 記録の中身はFirestoreから読み、記録した本人以外のメンバーの端末へWeb Pushを送る。
//
// 環境変数: PROJECT_ID, ALLOWED_ORIGINS(カンマ区切り), VAPID_PUBLIC(base64url), VAPID_PRIVATE_JWK(秘密), VAPID_SUBJECT
// テスト用: FS_BASE（省略時は本物のFirestore）

const DEFAULT_CATS = { food: "食費", eat: "外食", daily: "日用品", trans: "交通", house: "住居", util: "水道光熱", phone: "通信", med: "医療", cloth: "衣服", fun: "趣味", social: "交際", kids: "子ども", other: "その他", salary: "給与", bonus: "賞与", side: "副収入", iother: "その他" };

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
    const cors = {
      "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : (allowed[0] || ""),
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    if (req.method !== "POST" || url.pathname !== "/notify") return new Response("kakeibo push: ok", { headers: cors });
    try {
      return json(await notify(req, env), 200, cors);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, (e && e.status) || 500, cors);
    }
  },
};

const json = (o, status, headers) => new Response(JSON.stringify(o), { status, headers: { ...headers, "Content-Type": "application/json" } });
const fail = (status, msg) => Object.assign(new Error(msg), { status });

async function notify(req, env) {
  const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tok) throw fail(401, "no token");
  let body;
  try { body = await req.json(); } catch { throw fail(400, "bad json"); }
  const { hid, id } = body || {};
  if (!/^[a-z0-9]{8,40}$/.test(hid || "") || !/^[A-Za-z0-9_-]{1,80}$/.test(id || "")) throw fail(400, "bad request");
  const uid = jwtUid(tok);

  const base = `${env.FS_BASE || "https://firestore.googleapis.com/v1"}/projects/${env.PROJECT_ID}/databases/(default)/documents/households/${hid}`;
  const auth = { Authorization: "Bearer " + tok };
  const get = async p => {
    const r = await fetch(base + p, { headers: auth });
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw fail(403, "not a member");
    if (!r.ok) throw fail(502, "firestore " + r.status);
    return r.json();
  };

  const entryDoc = await get(`/entries/${id}`);
  if (!entryDoc) throw fail(404, "entry not found");
  const e = fields(entryDoc);
  if (e.by !== uid) throw fail(403, "not your entry");
  if (e.fx) return { sent: 0, skipped: "fixed" };
  if (!(Date.now() - Number(e.at || 0) < 15 * 60 * 1000)) return { sent: 0, skipped: "old" };

  const [person, catsDoc, subsList] = await Promise.all([get(`/people/${uid}`), get(`/settings/cats`), get(`/push?pageSize=50`)]);
  const name = (person && fields(person).name) || "メンバー";
  let catName = DEFAULT_CATS[e.cat] || "その他";
  if (catsDoc) {
    const c = fields(catsDoc);
    const all = [...(c.out || []), ...(c.in || [])];
    const hit = all.find(x => x && x.k === e.cat);
    if (hit && hit.n) catName = hit.n;
  }
  const amt = "¥" + Number(e.amt || 0).toLocaleString("ja-JP");
  const payload = {
    title: e.type === "in" ? `${name}さんが収入を記録` : `${name}さんが支出を記録`,
    body: `${catName} ${amt}${e.memo ? `（${String(e.memo).slice(0, 40)}）` : ""}`,
    url: "./#calendar",
    tag: "entry-" + id,
  };

  const subs = ((subsList && subsList.documents) || []).map(d => ({ name: d.name, ...fields(d) })).filter(s => s.uid && s.uid !== uid && s.sub);
  let sent = 0, removed = 0;
  await Promise.all(subs.map(async s => {
    let sub;
    try { sub = JSON.parse(s.sub); } catch { return; }
    const r = await sendPush(sub, JSON.stringify(payload), env);
    if (r.status === 404 || r.status === 410) {
      // もう使えない登録は消す
      await fetch(`${env.FS_BASE || "https://firestore.googleapis.com/v1"}/${s.name}`, { method: "DELETE", headers: auth });
      removed++;
    } else if (r.ok) sent++;
  }));
  return { sent, removed, targets: subs.length };
}

// ---------- Firestore REST の値をふつうの値に ----------
function val(v) {
  if (!v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("mapValue" in v) return fieldsOf(v.mapValue.fields || {});
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(val);
  if ("timestampValue" in v) return v.timestampValue;
  return null;
}
const fieldsOf = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, val(v)]));
const fields = doc => fieldsOf(doc.fields || {});

// トークンの中身（uid）だけを読む。正しさはFirestoreが確かめる（改ざんされたトークンではFirestoreを読めない）。
function jwtUid(tok) {
  try {
    const p = JSON.parse(new TextDecoder().decode(b64d(tok.split(".")[1])));
    if (!p.user_id && !p.sub) throw 0;
    return p.user_id || p.sub;
  } catch { throw fail(401, "bad token"); }
}

// ---------- Web Push（RFC 8291 aes128gcm ＋ RFC 8292 VAPID） ----------
const te = new TextEncoder();
const b64e = u8 => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64d = s => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}

export async function encryptPayload(sub, text) {
  const uaPub = b64d(sub.keys.p256dh), authSecret = b64d(sub.keys.auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, cat(te.encode("WebPush: info\0"), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(te.encode(text), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return cat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}

async function vapidAuth(endpoint, env) {
  const aud = new URL(endpoint).origin;
  const head = b64e(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64e(te.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT })));
  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(head + "." + claims));
  return `vapid t=${head}.${claims}.${b64e(sig)}, k=${env.VAPID_PUBLIC}`;
}

async function sendPush(sub, text, env) {
  if (!/^https:\/\//.test(sub.endpoint || "") && !env.FS_BASE) return { status: 400, ok: false };
  const body = await encryptPayload(sub, text);
  return fetch(sub.endpoint, {
    method: "POST",
    headers: {
      "Authorization": await vapidAuth(sub.endpoint, env),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      "TTL": "86400",
      "Urgency": "normal",
    },
    body,
  });
}
