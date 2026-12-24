(() => {
"use strict";
const $ = id => document.getElementById(id);
const C = window.CONFIG;
if (!window.supabase || C.SUPABASE_URL.includes("YOUR-PROJECT")) {
  document.body.textContent = window.supabase
    ? "Setup baqi hai: config.js mein apna Supabase URL aur key likhein."
    : "Internet check karein aur dobara kholein.";
  return;
}
const db = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY);
const PAGE = 100, MAX_MB = 25;
let me, peer, channel, replyTo = null, menuMsg = null, peerOnline = false, typingUntil = 0, hasOlder = false;
const messages = new Map();
const urls = new Map();

function toast(t) {
  $("toast").textContent = t; $("toast").hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => $("toast").hidden = true, 3500);
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const time = d => new Date(d).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function dayName(t) {
  const d = new Date(t), y = new Date(); y.setDate(y.getDate() - 1);
  if (d.toDateString() === new Date().toDateString()) return "Aaj";
  if (d.toDateString() === y.toDateString()) return "Kal";
  return d.toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
}
const preview = m => !m ? "Purana message" : m.deleted ? "Deleted message"
  : m.kind === "text" ? m.body : ({ image: "📷 Photo", video: "🎥 Video", audio: "🎤 Voice note", file: "📄 " + m.file_name })[m.kind];

/* ---------- Dark / light ---------- */
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem("theme", t); } catch {}
}
let saved; try { saved = localStorage.getItem("theme"); } catch {}
setTheme(saved || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
$("theme").onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");

/* ---------- Login / Sign up ---------- */
let signup = false, tab = "chats", people = new Map();
$("swap").onclick = () => {
  signup = !signup;
  for (const i of ["name", "username"]) { $(i).hidden = !signup; $(i).required = signup; }
  $("go").textContent = signup ? "Sign up" : "Login";
  $("swap").textContent = signup ? "Pehle se account hai? Login" : "Naya account banayein";
};
$("login").onsubmit = async e => {
  e.preventDefault();
  const email = $("email").value.trim(), password = $("password").value;
  const { data, error } = signup
    ? await db.auth.signUp({ email, password, options: { data: { name: $("name").value.trim(), username: $("username").value.trim().toLowerCase() } } })
    : await db.auth.signInWithPassword({ email, password });
  if (error) $("loginError").textContent = (signup ? "Sign up nahi hua (username shayad le liya gaya hai): " : "Login nahi hua: ") + error.message;
  else if (!data.session) $("loginError").textContent = "Supabase mein Confirm email band karein.";
  else start();
};
$("logout").onclick = async () => { if (confirm("Logout karna hai?")) { await db.auth.signOut(); location.reload(); } };

async function start() {
  if (channel) return;
  const { data: { session } } = await db.auth.getSession();
  if (!session) { $("login").hidden = false; return; }
  const { data, error } = await db.from("profiles").select("*").eq("id", session.user.id).single();
  if (error) { $("login").hidden = false; $("loginError").textContent = "Database error: " + error.message; return; }
  me = data; $("login").hidden = true; $("home").hidden = false;
  $("myName").textContent = me.name + " (@" + me.username + ")";
  channel = db.channel("live-" + me.id)
    .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, p => {
      const m = p.new;
      if (!m?.id) return;
      if (peer && [m.sender, m.receiver].includes(peer.id)) {
        const isNew = !messages.has(m.id);
        messages.set(m.id, m); render(isNew);
        if (isNew && m.sender === peer.id) { typingUntil = 0; status(); mark(); }
      } else if (tab === "chats") show();
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "signals", filter: "to_id=eq." + me.id }, p => {
      const s = { ...p.new.data, from: p.new.from_id };
      if (s.type !== "typing") return onSignal(s);
      if (s.from === peer?.id) { typingUntil = Date.now() + 2500; status(); setTimeout(status, 2600); }
    })
    .subscribe();
  beat(); show();
}

/* ---------- Chats / Status / Calls ---------- */
const isOnline = p => Date.now() - new Date(p.last_seen) < 70000;
function row(title, sub, onclick) {
  const b = el("button", "row"), t = el("span");
  t.append(el("b", "", title), el("small", "", sub));
  b.append(el("i", "", title[0]?.toUpperCase()), t); b.onclick = onclick;
  return b;
}
let drawing = 0;
async function show() {
  const turn = ++drawing, now = tab;
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("on", b.dataset.tab === now));
  const [p, c, m] = await Promise.all([
    db.from("profiles").select("*"), db.from("contacts").select("contact"),
    now === "chats" ? db.from("messages").select("*").order("created_at", { ascending: false }).limit(500)
      : db.from(now === "status" ? "statuses" : "calls").select("*").order("created_at", { ascending: false }).limit(50)
  ]);
  if (turn !== drawing) return;
  if (p.error || c.error || m.error) return toast("Load nahi hua, internet check karein");
  people = new Map(p.data.map(x => [x.id, x]));
  const out = [], name = id => people.get(id)?.name || "User";
  const when = t => dayName(t) + ", " + time(t);
  if (now === "chats") {
    const last = new Map();
    for (const x of m.data) { const o = x.sender === me.id ? x.receiver : x.sender; if (!last.has(o)) last.set(o, x); }
    for (const id of new Set([...last.keys(), ...c.data.map(x => x.contact)])) {
      const x = last.get(id);
      out.push(row(name(id), x ? preview(x) : "Chat shuru karein", () => openChat(id)));
    }
  } else if (now === "status") {
    out.push(row("Mera status", "Text ya photo lagayein", addStatus));
    for (const s of m.data) out.push(row(s.owner === me.id ? "Aap" : name(s.owner), (s.body || "📷 Photo") + " • " + when(s.created_at), async () => {
      if (s.file_path) location.href = await fileUrl(s.file_path); else alert(s.body);
    }));
  } else {
    for (const k of m.data) {
      const mine = k.caller === me.id, o = mine ? k.callee : k.caller;
      out.push(row(name(o), (mine ? "↗ " : k.answered ? "↙ " : "Missed ") + (k.video ? "Video" : "Voice") + " • " + when(k.created_at), () => openChat(o)));
    }
  }
  if (!out.length) out.push(el("p", "empty", now === "chats" ? "+ daba kar contact add karein" : "Abhi koi call nahi"));
  $("rows").replaceChildren(...out);
  $("add").hidden = now !== "chats";
}
document.querySelectorAll("nav button").forEach(b => b.onclick = () => { tab = b.dataset.tab; show(); });
$("add").onclick = async () => {
  const u = prompt("Dost ka username likhein");
  if (!u) return;
  const { data, error } = await db.rpc("add_contact", { p_username: u });
  if (error) return toast(error.message);
  await show(); openChat(data);
};
async function postStatus(fields) {
  const { error } = await db.from("statuses").insert(fields);
  toast(error ? error.message : "Status lag gaya"); show();
}
function addStatus() {
  const body = prompt("Status likhein (photo ke liye khali chhor kar OK dabayein)");
  if (body === null) return;
  if (body.trim()) postStatus({ body: body.trim() }); else $("statusFile").click();
}
$("statusFile").onchange = async () => {
  let f = $("statusFile").files[0]; $("statusFile").value = "";
  if (!f) return;
  f = await shrink(f);
  if (f.size > MAX_MB * 1048576) return toast("Photo bohat badi hai");
  const path = `${me.id}/${crypto.randomUUID()}.jpg`;
  const { error } = await db.storage.from("media").upload(path, f, { contentType: f.type });
  if (error) return toast(error.message);
  postStatus({ file_path: path });
};
async function openChat(id) {
  peer = people.get(id);
  if (!peer) return;
  messages.clear(); nodes.clear(); $("list").replaceChildren(); setReply(null); hasOlder = false; typingUntil = 0;
  $("home").hidden = true; $("chat").hidden = false;
  $("peerName").textContent = peer.name; $("avatar").textContent = peer.name[0];
  status(); await load(); $("list").scrollTop = $("list").scrollHeight;
}
$("back").onclick = () => { peer = null; $("chat").hidden = true; $("home").hidden = false; show(); };
function status() {
  if (!peer) return;
  $("chat").classList.toggle("online", isOnline(peer));
  $("status").textContent = Date.now() < typingUntil ? "typing..." : isOnline(peer) ? "online"
    : "last seen " + dayName(peer.last_seen) + ", " + time(peer.last_seen);
}
const thread = () => db.from("messages").select("*")
  .or(`and(sender.eq.${me.id},receiver.eq.${peer.id}),and(sender.eq.${peer.id},receiver.eq.${me.id})`)
  .order("created_at", { ascending: false }).limit(PAGE);
async function fetchInto(query, bottom) {
  const id = peer.id, { data, error } = await query;
  if (peer?.id !== id) return;
  if (error) return toast(error.message);
  if (!messages.size || !bottom) hasOlder = data.length === PAGE;
  data.forEach(m => messages.set(m.id, m));
  render(bottom);
}
async function load() { await fetchInto(thread(), true); mark(); }
const loadOlder = () => fetchInto(thread().lt("created_at", sorted()[0].created_at), false);
function mark() {
  if (me && peer) db.rpc("mark_messages", { p_peer: peer.id, p_read: !document.hidden }).then(() => {});
}
async function beat() {
  if (document.hidden) return;
  await db.from("profiles").update({ last_seen: new Date().toISOString() }).eq("id", me.id);
  if (!peer) return;
  const { data } = await db.from("profiles").select("*").eq("id", peer.id).single();
  if (data && peer?.id === data.id) { peer = data; status(); }
}
setInterval(() => me && beat(), 30000);
document.addEventListener("visibilitychange", () => { if (me && !document.hidden) { beat(); peer ? load() : show(); } });

/* ---------- Drawing messages ---------- */
const sorted = () => [...messages.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));

async function fileUrl(path) {
  const c = urls.get(path);
  if (c && c.until > Date.now()) return c.url;
  const { data, error } = await db.storage.from("media").createSignedUrl(path, 3600);
  if (error) return "";
  urls.set(path, { url: data.signedUrl, until: Date.now() + 3000000 });
  return data.signedUrl;
}

const nodes = new Map(); // message id -> {key, node}; taake audio/video beech mein na ruke
function bubble(m) {
  const mine = m.sender === me.id;
  const emojis = Object.values(m.reactions || {}).join("");
  const d = el("div", "msg" + (mine ? " me" : "") + (emojis ? " reacted" : ""));
  if (m.reply_to) d.append(el("div", "quote", preview(messages.get(m.reply_to))));
  if (m.deleted) d.append(el("div", "deleted", "🚫 Message delete ho gaya"));
  else if (m.kind === "text") d.append(el("div", "body", m.body));
  else {
    const tag = { image: "img", video: "video", audio: "audio", file: "a" }[m.kind];
    const f = el(tag);
    if (tag === "video" || tag === "audio") { f.controls = true; f.preload = "metadata"; }
    if (tag === "video") f.playsInline = true;
    if (tag === "a") { f.textContent = "📄 " + m.file_name; f.target = "_blank"; f.rel = "noopener"; }
    if (tag === "img") { f.alt = "Photo"; f.onclick = () => window.open(f.src, "_blank"); }
    fileUrl(m.file_path).then(u => { if (tag === "a") f.href = u; else f.src = u; });
    d.append(f);
  }
  const meta = el("div", "meta");
  meta.append(el("span", "", time(m.created_at)));
  if (mine && !m.deleted) meta.append(el("span", m.read_at ? "read" : "", m.pending ? "🕓" : m.delivered_at ? "✓✓" : "✓"));
  if (!m.deleted && !m.pending) {
    const more = el("button", "", "⋮");
    more.setAttribute("aria-label", "Message options");
    more.onclick = () => openMenu(m.id);
    meta.append(more);
    d.oncontextmenu = e => { e.preventDefault(); openMenu(m.id); };
  }
  d.append(meta);
  if (emojis) d.append(el("span", "react", emojis));
  return d;
}

function render(toBottom) {
  const list = $("list");
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
  const top = list.scrollTop;
  const out = [];
  if (hasOlder) {
    const b = el("button", "", "Purane messages"); b.id = "older"; b.onclick = loadOlder; out.push(b);
  }
  let day = "";
  for (const m of sorted()) {
    const d = new Date(m.created_at).toDateString();
    if (d !== day) { day = d; out.push(el("div", "day", dayName(m.created_at))); }
    const key = JSON.stringify([m, m.reply_to && messages.get(m.reply_to)?.deleted, !!messages.get(m.reply_to)]);
    let n = nodes.get(m.id);
    if (!n || n.key !== key) { n = { key, node: bubble(m) }; nodes.set(m.id, n); }
    out.push(n.node);
  }
  // Sirf badle hue nodes hilayein
  out.forEach((n, i) => { if (list.children[i] !== n) list.insertBefore(n, list.children[i] || null); });
  while (list.children.length > out.length) list.lastChild.remove();
  list.scrollTop = toBottom && atBottom ? list.scrollHeight : top;
}

/* ---------- Sending ---------- */
async function send(fields) {
  const row = { id: crypto.randomUUID(), reply_to: replyTo, receiver: peer.id, ...fields };
  setReply(null);
  messages.set(row.id, { ...row, sender: me.id, created_at: new Date().toISOString(), reactions: {}, pending: true });
  render(true); $("list").scrollTop = $("list").scrollHeight;
  const { data, error } = await db.from("messages").insert(row).select().single();
  if (error) {
    messages.delete(row.id); render(false);
    if (row.kind === "text") { $("text").value = row.body; toggleButtons(); }
    return toast("Send nahi hua: " + error.message);
  }
  if (peer?.id === data.receiver) { messages.set(data.id, data); render(true); }
}
function sendText() {
  const body = $("text").value.trim();
  if (!body) return;
  $("text").value = ""; $("text").style.height = "auto"; toggleButtons();
  send({ kind: "text", body });
}
function toggleButtons() {
  const has = !!$("text").value.trim();
  $("send").hidden = !has; $("mic").hidden = has;
}
let lastTyping = 0;
$("text").oninput = () => {
  toggleButtons();
  $("text").style.height = "auto"; $("text").style.height = $("text").scrollHeight + "px";
  if (Date.now() - lastTyping > 1500 && channel) { lastTyping = Date.now(); sendSignal(peer.id, { type: "typing" }); }
};
$("text").onkeydown = e => {
  if (e.key === "Enter" && !e.shiftKey && matchMedia("(pointer:fine)").matches) { e.preventDefault(); sendText(); }
};
$("send").onclick = sendText;

// Photo chhoti karein taake free 1 GB jaldi na bhare
async function shrink(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = el("canvas"); c.width = img.width * k; c.height = img.height * k;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.8));
    return blob && blob.size < file.size ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : file;
  } catch { return file; }
}
async function upload(file, kind) {
  if (file.size > MAX_MB * 1048576) return toast(`File ${MAX_MB} MB se badi hai`);
  const to = peer.id;
  toast("Upload ho raha hai...");
  const ext = (file.name.split(".").pop() || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 8);
  const path = `${me.id}/${crypto.randomUUID()}.${ext}`;
  const { error } = await db.storage.from("media").upload(path, file, { contentType: file.type || undefined });
  if (error) return toast("Upload fail: " + error.message);
  $("toast").hidden = true;
  if (peer?.id !== to) return toast("Chat badal gayi, dobara bhejein");
  send({ kind, file_path: path, file_name: file.name });
}
$("attach").onclick = () => $("file").click();
$("file").onchange = async () => {
  let f = $("file").files[0]; $("file").value = "";
  if (!f) return;
  const kind = /^image\/(jpeg|png|webp|gif)$/.test(f.type) ? "image" : f.type.startsWith("video/") ? "video" : f.type.startsWith("audio/") ? "audio" : "file";
  if (kind === "image") f = await shrink(f);
  upload(f, kind);
};

/* ---------- Voice notes: dabayein = start, dobara = send ---------- */
let recorder = null;
const micIcon = $("mic").innerHTML;
$("mic").onclick = async () => {
  if (recorder) return recorder.stop();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = e => chunks.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      const type = recorder.mimeType.split(";")[0] || "audio/webm";
      recorder = null; $("mic").classList.remove("rec"); $("mic").innerHTML = micIcon;
      upload(new File(chunks, "voice." + (type.includes("mp4") ? "m4a" : "webm"), { type }), "audio");
    };
    recorder.start(); $("mic").classList.add("rec"); $("mic").textContent = "■";
    toast("Recording... bhejne ke liye dobara dabayein");
  } catch { recorder = null; toast("Microphone ki permission dein"); }
};

/* ---------- Reply / react / delete ---------- */
function setReply(id) {
  replyTo = id; $("replyBar").hidden = !id;
  if (id) { $("replyText").textContent = preview(messages.get(id)); $("text").focus(); }
}
$("replyCancel").onclick = () => setReply(null);
function openMenu(id) {
  menuMsg = messages.get(id);
  $("menu").querySelector('[data-a="delete"]').hidden = menuMsg.sender !== me.id;
  $("menu").querySelector('[data-a="copy"]').hidden = menuMsg.kind !== "text";
  $("menu").hidden = false;
}
for (const e of ["❤️", "😂", "😮", "😢", "👍", "😘"]) {
  const b = el("button", "", e);
  b.onclick = async () => {
    $("menu").hidden = true;
    const { error } = await db.rpc("react", { p_id: menuMsg.id, p_emoji: e });
    if (error) toast(error.message);
  };
  $("emojis").append(b);
}
$("menu").onclick = async e => {
  const a = e.target.dataset.a;
  if (e.target === $("menu") || a) $("menu").hidden = true;
  if (a === "reply") setReply(menuMsg.id);
  if (a === "copy") navigator.clipboard.writeText(menuMsg.body);
  if (a === "delete") {
    const path = menuMsg.file_path;
    const { error } = await db.rpc("delete_message", { p_id: menuMsg.id });
    if (error) return toast(error.message);
    if (path) await db.storage.from("media").remove([path]);
  }
};

/* ---------- Voice / video calls (WebRTC) ---------- */
let pc = null, local = null, callId = null, offer = null, withVideo = false, ice = [], ringTimer = null;
let callPeer = null, queue = Promise.resolve();
const sendSignal = (to, data) => queue = queue.then(() => db.from("signals").insert({ to_id: to, data })).catch(() => {});
const signal = data => sendSignal(callPeer.id, { id: callId, ...data });

function showCall(text, incoming) {
  $("call").hidden = false; $("callStatus").textContent = text;
  $("accept").hidden = !incoming; $("mute").hidden = incoming; $("local").hidden = !withVideo;
}
async function setupPeer() {
  local = await navigator.mediaDevices.getUserMedia({ audio: true, video: withVideo ? { facingMode: "user" } : false });
  pc = new RTCPeerConnection({ iceServers: C.ICE_SERVERS });
  local.getTracks().forEach(t => pc.addTrack(t, local));
  $("local").srcObject = local;
  pc.onicecandidate = e => e.candidate && signal({ type: "ice", candidate: e.candidate.toJSON() });
  pc.ontrack = e => $("remote").srcObject = e.streams[0];
  pc.onconnectionstatechange = () => {
    if (pc?.connectionState === "connected") { clearTimeout(ringTimer); $("callStatus").textContent = callPeer.name + " • connected"; }
    if (pc?.connectionState === "failed") { endCall(true); toast("Call connect nahi hui (network). Guide mein TURN dekhein."); }
  };
}
async function startCall(video) {
  if (callId || !peer) return;
  callPeer = peer;
  if (!isOnline(callPeer)) toast(callPeer.name + " shayad online nahi");
  callId = crypto.randomUUID(); withVideo = video; ice = [];
  showCall("Calling " + callPeer.name + "...", false);
  const id = callId;
  await db.from("calls").insert({ id, callee: callPeer.id, video });
  try {
    await setupPeer();
    if (id !== callId) return cleanup();
    await pc.setLocalDescription(await pc.createOffer());
    signal({ type: "offer", sdp: pc.localDescription.sdp, video });
    ringTimer = setTimeout(() => { endCall(true); toast("Jawab nahi mila"); }, 40000);
  } catch { endCall(true); toast("Camera/mic ki permission dein"); }
}
async function onSignal(s) {
  if (s.type === "offer") {
    if (callId) return sendSignal(s.from, { id: s.id, type: "end" });
    callPeer = { id: s.from, name: "User" }; callId = s.id; offer = s.sdp; withVideo = s.video; ice = [];
    const { data } = await db.from("profiles").select("*").eq("id", s.from).single();
    if (callId !== s.id) return;
    if (data) callPeer = data;
    showCall(callPeer.name + (s.video ? " video" : " voice") + " call kar rahe hain...", true);
    navigator.vibrate?.([500, 300, 500, 300, 500]);
    ringTimer = setTimeout(() => endCall(false), 45000);
    return;
  }
  if (s.id !== callId || s.from !== callPeer.id) return;
  if (s.type === "answer" && pc) { await pc.setRemoteDescription({ type: "answer", sdp: s.sdp }); await flushIce(); }
  if (s.type === "ice") { ice.push(s.candidate); await flushIce(); }
  if (s.type === "end") endCall(false);
}
async function flushIce() {
  while (pc?.remoteDescription && ice.length) await pc.addIceCandidate(ice.shift()).catch(() => {});
}
$("accept").onclick = async () => {
  clearTimeout(ringTimer);
  const id = callId;
  showCall("Connecting...", false);
  db.from("calls").update({ answered: true }).eq("id", id).then(() => {});
  try {
    await setupPeer();
    if (id !== callId) return cleanup();
    await pc.setRemoteDescription({ type: "offer", sdp: offer });
    await pc.setLocalDescription(await pc.createAnswer());
    signal({ type: "answer", sdp: pc.localDescription.sdp });
    await flushIce();
  } catch { endCall(true); toast("Call shuru nahi hui. Permission check karein."); }
};
$("mute").onclick = () => {
  const t = local?.getAudioTracks()[0];
  if (t) { t.enabled = !t.enabled; $("mute").textContent = t.enabled ? "Mute" : "Unmute"; }
};
function cleanup() {
  pc?.close(); pc = null;
  local?.getTracks().forEach(t => t.stop()); local = null;
}
function endCall(tell) {
  if (tell && callId) signal({ type: "end" });
  clearTimeout(ringTimer); cleanup(); callId = null;
  $("remote").srcObject = null; $("local").srcObject = null;
  $("call").hidden = true; $("mute").textContent = "Mute";
}
$("hangup").onclick = () => endCall(true);
$("voiceCall").onclick = () => startCall(false);
$("videoCall").onclick = () => startCall(true);

document.addEventListener("click", () => {
  if (window.Notification?.permission === "default") Notification.requestPermission();
}, { once: true });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
start();
})();
