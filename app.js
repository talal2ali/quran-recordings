"use strict";
/* Recording page. Everything is written to this phone first (IndexedDB), then uploaded; nothing is overwritten on the server.
   One attempt = folder <token>/<task id>/<attempt>/ with start.json, 00000.pcm, 00001.pcm … (16-bit mono), end.json. */
const $ = i => document.getElementById(i), R = window.REC;
const ar = n => String(n).replace(/\d/g, d => "٠١٢٣٤٥٦٧٨٩"[d]);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const token = location.hash.slice(1); const CHUNK_S = 10, VERSION = 1;
const q = s => `<span class="q">${esc(s)}</span>`, say = s => `<span class="q say">${esc(s)}</span>`;
/* An instruction shows the phrase exactly as it should come out of the reader's mouth; the changed part is coloured. */
const toks = a => a.text.split(/\s+/).filter(w => w && w !== "\u06de"), rest = (e, n = 2) => { const w = toks(task.ayat[e.idx]), k = e.qpc.at(-1) + 1; return w.slice(k, k + n).join(" "); };
const tail = e => { const r = rest(e); return r ? q(r) + (rest(e, 3) !== r ? " …" : "") : "ثم الآية التالية"; }, head = e => e.before ? "… " + q(e.before) : "(أول الآية)", line = h => `<div class="line">${h}</div>`;
/* The phrase is one place inside the ayah: the ayah itself is always read from its beginning. */
const lead = e => `<span class="lead">${e.before ? "اقرأ الآية من أولها، وعندما تصل إلى هذا الموضع اقرأه هكذا:" : "ابدأ الآية هكذا:"}</span>`;
const T = {
  skip_word: ["اترك كلمة", e => `${lead(e)}${line(`${head(e)} ${tail(e)}`)}<span class="muted">تركت كلمة ${q(e.target)}</span>`],
  sub_word: ["بدّل كلمة", e => `${lead(e)}${line(`${head(e)} ${say(e.say)} ${tail(e)}`)}<span class="muted">بدل ${q(e.target)}</span>`],
  extra_word: ["زد كلمة", e => `${lead(e)}${line(`${head(e)} ${say(e.say)} ${q(e.target)} ${tail(e)}`)}<span class="muted">الكلمة الملوّنة زائدة</span>`],
  fix: ["أخطئ ثم صحّح", e => `${lead(e)}${line(`${head(e)} ${say(e.say)} ${q(e.target)} ${tail(e)}`)}<span class="muted">الملوّنة خطأ، وبعدها الصحيحة مباشرة</span>`],
  wrong_twice: ["أخطئ مرتين", e => `${lead(e)}${line(`${head(e)} ${say(e.say)} ${say(e.say)} ${tail(e)}`)}<span class="muted">الكلمة الخطأ مرتين، بدل ${q(e.target)}</span>`],
  mutashabih: ["ادخل في آية متشابهة", e => `${lead(e)}${line(`${head(e)} ${say(e.say)}`)}<span class="muted">الملوّن من ${esc(e.to_name)}. لا تكمل الآية الأصلية، وانتقل إلى التي بعدها</span>`],
  skip_ayah: ["اترك هذه الآية كلها", () => "لا تقرأها، واضغط «تركتها، التالية»"],
  pause6: ["اسكت ٦ ثوانٍ", e => lead(e) + line(`${head(e)} <b class="say">⏸ ٦ ثوانٍ</b> ${q(e.target)} ${tail(e)}`)],
  pause3: ["اسكت ٣ ثوانٍ", e => lead(e) + line(`${head(e)} <b class="say">⏸ ٣ ثوانٍ</b> ${q(e.target)} ${tail(e)}`)],
  sajda_pause: ["آية سجدة", () => "اقرأها، ثم اسكت ١٠ ثوانٍ أو اسجد، ثم أكمل"],
};
const KIND = { correct: ["قراءة صحيحة", "اقرأ قراءة عادية، بلا أي خطأ مقصود."], errors: ["أخطاء متعمّدة", "تقرأ المقطع كاملاً، وفي مواضع منه يظهر لك خطأ مقصود لتقوله كما هو مكتوب."], session: ["تلاوة متصلة", "تلاوة عادية فيها تعليمات قليلة."] };

/* ---------- storage on the phone ---------- */
let db;
const open = name => new Promise((ok, no) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => { for (const n of ["kv", "out", "bad"]) r.result.createObjectStore(n); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = (s, m, f) => new Promise((ok, no) => { const t = db.transaction(s, m), r = f(t.objectStore(s)); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); });
const get = k => tx("kv", "readonly", s => s.get(k)), put = (k, v) => tx("kv", "readwrite", s => s.put(v, k));
const outKeys = () => tx("out", "readonly", s => s.getAllKeys());
const queue = (path, body, type) => tx("out", "readwrite", s => s.put({ body, type }, path)).then(() => { upload(); });      // saved on the phone = safe; sending goes on in the background

/* ---------- upload: oldest first; what the computer refuses is set aside (kept), so it can never block the rest ---------- */
let uploading = false, retry, failing = 0;
const send = (path, body, type, ms = 60000) => { const c = new AbortController(), t = setTimeout(() => c.abort(), ms); return fetch(R.url + path, { method: "POST", headers: { "Content-Type": type }, body, signal: c.signal }).finally(() => clearTimeout(t)); };
async function upload() {
  if (uploading) return; uploading = true; clearTimeout(retry);
  try {
    for (let ks; (ks = await outKeys()).length;) {
      const k = ks[0], o = await tx("out", "readonly", s => s.get(k)), r = await send(`/rec/${token}/${k}`, new Blob([o.body], { type: o.type }), o.type);
      if ([400, 404, 409, 413].includes(r.status)) await new Promise((ok, no) => { const t = db.transaction(["out", "bad"], "readwrite"); t.objectStore("bad").put({ ...o, status: r.status }, k); t.objectStore("out").delete(k); t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });
      else if (!r.ok) throw new Error(r.status);               // a piece that had arrived earlier is answered with 200
      else await tx("out", "readwrite", s => s.delete(k));
      failing = 0; left();
    }
  } catch (e) { console.warn("upload", e.message); failing ||= Date.now(); retry = setTimeout(upload, 8000); }
  uploading = false; left();
}
let total = 0;
async function left() {
  const n = (await outKeys()).length; total = n ? Math.max(total, n) : 0;
  $("pending").innerHTML = n ? `<p class="warn">في جهازك تسجيلات لم تُرسل كلها بعد. تُرسل وحدها ما دامت الصفحة مفتوحة.</p>` : "";
  $("upBar").style.width = (n ? 100 * (1 - n / total) : 100) + "%";
  $("upMsg").textContent = !n ? "وصل التسجيل كاملاً. تستطيع إغلاق الصفحة." : failing && Date.now() - failing > 20000 ? "التسجيل محفوظ في جهازك، ولا أستطيع إرساله الآن. تستطيع إغلاق الصفحة، ثم افتح الرابط نفسه لاحقاً ليكتمل الإرسال." : "التسجيل محفوظ في جهازك، ويُرسل الآن. انتظر قليلاً.";
}
addEventListener("online", upload);

/* ---------- state ---------- */
let tasks, st, task, A;                                        // st: {consent, done:{taskId:n}, active}
const show = id => { for (const s of document.querySelectorAll("section")) s.hidden = s.id !== id; scrollTo(0, 0); };
const fail = h => { $("msg").innerHTML = `<h1>تعذّر فتح الصفحة</h1><p>${h}</p>`; show("msg"); };
const save = () => put("st", st);
const todo = () => tasks.filter(t => !st.done[t.id] && (!t.spare || st.spares?.[t.id]));
async function home() {
  const n = todo(), a = tasks.filter(t => !t.spare).length, d = a - tasks.filter(t => !t.spare && !st.done[t.id]).length; task = n[0];
  $("progress").innerHTML = `<b>${ar(d)}</b> من ${ar(a)} ${a > 10 ? "تسجيلاً" : "تسجيلات"}<div class="bar"><i id="pb"></i></div>`; $("pb").style.width = 100 * d / a + "%";
  if (!task) { $("task").innerHTML = "<h2>أكملت كل التسجيلات. جزاك الله خيراً</h2>"; $("go").hidden = true; }
  else $("task").innerHTML = `<p class="muted">التسجيل التالي</p><h2>${KIND[task.kind][0]}</h2><p>${KIND[task.kind][1]}</p><p>${place(task)}. ${(m => m < 2 ? "نحو دقيقة" : m === 2 ? "نحو دقيقتين" : `نحو ${ar(m)} دقائق`)(Math.round(task.words / 45))}.</p>`;
  $("hBox").hidden = !task; if (task) passage($("hText"), task.ayat);
  show("home"); left(); upload();
}
const place = t => { const a = t.ayat[0], z = t.ayat.at(-1); return `من ${esc(a.surah)} (${ar(a.ayah)}) إلى ${esc(z.surah)} (${ar(z.ayah)})، الصفحة ${ar(a.page)}`; };

/* ---------- the passage, character for character as in the Complex's file ---------- */
const span = (cls, t) => { const e = document.createElement("span"); e.className = cls; e.textContent = t; return e; };
function passage(box, ayat) {
  box.replaceChildren();
  ayat.forEach((a, i) => {
    if (a.title) { box.append(span("t", a.title)); if (a.basmala) box.append(span("b", a.basmala)); } else if (i) box.append(" ");
    const e = span("a", a.text + a.end); e.dataset.i = i; box.append(e);
  });
}
/* In the passage: pale words are NOT read in this recording; an arrow stands where something is added or a pause is made.
   Only the look changes, never a character (the arrow is drawn by the style sheet). */
function mark(e, a, v) {
  const N = toks(a).length, q0 = v?.qpc?.[0], t = v?.type, pale = !t ? [] : t === "skip_ayah" ? [0, N] : t === "mutashabih" ? [q0, N] : ["skip_word", "sub_word", "wrong_twice"].includes(t) ? [q0, v.qpc.at(-1) + 1] : [], here = ["extra_word", "fix", "pause6", "pause3"].includes(t) ? q0 : -1;
  e.replaceChildren(); let n = -1;
  for (const p of a.text.split(/(\s+)/)) { const w = p.trim() && p !== "\u06de"; if (w) n++; const c = !w ? "" : n >= pale[0] && n < pale[1] ? "pale" : n === here ? "here" : ""; e.append(c ? span(c, p) : p); }
  e.append(a.end);
}

/* ---------- microphone ----------
   The first phone trial lost about 2% of the sound in pieces of 10 ms: an AudioContext runs on the loudspeaker's clock and drops microphone
   buffers when the two disagree. So the samples are taken directly from the microphone track where the browser allows it
   (MediaStreamTrackProcessor: Chrome, Brave, Edge), and brought to 16 kHz here. The AudioContext is only the fallback, at its own rate. */
let ctx, stream, reader, wake, live = false, level = 0, rate = 16000, via = "", drop = 0;
function decimator(r) {                                       // low-pass filter + every r-th sample (48 kHz → 16 kHz)
  const N = 96 * r + 1, h = new Float32Array(N), m = (N - 1) / 2; let sum = 0;
  for (let i = 0; i < N; i++) { const x = (i - m) / r * .94; h[i] = (x ? Math.sin(Math.PI * x) / (Math.PI * x) : 1) * (.42 - .5 * Math.cos(2 * Math.PI * i / (N - 1)) + .08 * Math.cos(4 * Math.PI * i / (N - 1))); sum += h[i]; }
  for (let i = 0; i < N; i++) h[i] /= sum;
  let t = new Float32Array(N - 1), skip = 0;                   // the end of the previous block, so that blocks join without a seam
  return x => {
    const z = new Float32Array(t.length + x.length); z.set(t); z.set(x, t.length); const out = [];
    let i = skip; for (; i + N <= z.length; i += r) { let a = 0; for (let k = 0; k < N; k++) a += h[k] * z[i + k]; out.push(a); }
    skip = i - (z.length - N + 1); t = z.slice(z.length - N + 1); return out;
  };
}
const pcm16 = x => { const b = new Int16Array(x.length); for (let i = 0; i < x.length; i++) b[i] = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))); return b; };
async function mic() {
  if (stream?.active) return;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const t = stream.getAudioTracks()[0]; t.onended = t.onmute = () => finish("mic_ended");
  if (window.MediaStreamTrackProcessor) {
    via = "track"; reader = new MediaStreamTrackProcessor({ track: t, maxBufferSize: 500 }).readable.getReader(); const me = reader; let down, sr = 0, due = null;
    (async () => {
      for (;;) {
        const { value: d, done } = await me.read(); if (done) return;
        if (!sr) { sr = d.sampleRate; down = sr % 16000 ? null : sr === 16000 ? x => x : decimator(sr / 16000); rate = down ? 16000 : sr; }
        if (due != null && d.timestamp - due > 8000 && live) { drop += (d.timestamp - due) / 1e6; A.holes.push([A.n, Math.round((d.timestamp - due) / 1000)]); }   // sound the phone itself lost, with its place
        due = d.timestamp + d.numberOfFrames / sr * 1e6;
        const x = new Float32Array(d.numberOfFrames); d.copyTo(x, { planeIndex: 0, format: "f32-planar" }); d.close(); const y = down ? down(x) : x; if (y.length) block(pcm16(y));
      }
    })().catch(e => { console.error(e); if (reader === me) finish("mic_ended"); });
  } else {
    via = "context"; ctx = new AudioContext({ latencyHint: "playback" }); await ctx.audioWorklet.addModule("pcm.js"); const n = new AudioWorkletNode(ctx, "pcm"); ctx.createMediaStreamSource(stream).connect(n); n.connect(ctx.destination);
    rate = ctx.sampleRate; n.port.onmessage = e => block(e.data); ctx.onstatechange = () => { if (ctx && ctx.state !== "running") ctx.resume().catch(() => { }); }; await ctx.resume();
  }
}
let lastBlock = 0; setInterval(() => { if (live && performance.now() - lastBlock > 2000) finish("no_audio"); }, 500);      // the microphone stopped without telling us
function micOff() { reader?.cancel().catch(() => { }); stream?.getTracks().forEach(t => t.stop()); ctx?.close(); stream = ctx = reader = null; wake?.release?.().catch(() => { }); wake = null; }
function block(b) {
  lastBlock = performance.now();
  let m = 0, c = 0, e = 0; for (const v of b) { const a = Math.abs(v); if (a > m) m = a; if (a > 32700) c++; e += v * v; }
  level = Math.max(m / 32768, level * .85); const w = Math.min(100, level * 130) + "%"; $("lvl0").style.width = w; $("lvl").style.width = w;
  if (!live) { if (level > .03) { $("start").disabled = false; $("micMsg").textContent = c ? "الصوت عالٍ جداً. أبعد الجهاز قليلاً." : "الميكروفون يسمعك."; } return; }
  A.buf.push(b); A.n += b.length; A.bn += b.length; A.peak = Math.max(A.peak, m); A.clip += c; if (Math.sqrt(e / b.length) < 60) A.silent += b.length;
  if (c > 20) { A.loud = Date.now(); $("recMsg").textContent = "الصوت عالٍ جداً. أبعد الجهاز قليلاً."; } else if (A.loud && Date.now() - A.loud > 6000) { A.loud = 0; $("recMsg").textContent = ""; }
  const s = Math.floor(A.n / A.rate); $("clock").textContent = ar(Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"));
  if (A.bn >= A.rate * CHUNK_S) flush();
}
function flush() {                                            // one immutable piece of audio; its number and the taps so far go with it
  if (!A.bn) return; const o = new Int16Array(A.bn); let p = 0; for (const b of A.buf) { o.set(b, p); p += b.length; } A.buf = []; A.bn = 0;
  A.times.push([A.n, Date.now()]); const k = `${A.dir}/${String(A.chunks++).padStart(5, "0")}.pcm`;
  A.w = A.w.then(() => queue(k, o.buffer, "application/octet-stream")).then(keep).catch(e => { A.lost = (A.lost || 0) + 1; console.error(e); finish("full"); });
}
const keep = () => put("active", { task: A.task, att: A.att, dir: A.dir, rate: A.rate, chunks: A.chunks, n: A.n, taps: A.taps, t0: A.t0, t1: A.t1, why: A.why, lost: A.lost || 0, times: A.times, holes: A.holes, via: A.via, hide: A.hide, draft: A.draft, peak: A.peak, clip: A.clip, silent: A.silent, peeked: [...A.peeked], cur, settings: A.settings });

/* ---------- recording ---------- */
let cur = 0; const ev = i => task.events.find(e => e.idx === i);
const tap = (type, x = {}) => { A.taps.push({ type, sample: A.n, t: Date.now(), idx: cur, ...x }); keep(); };
function draw() {
  const a = task.ayat[cur], c = ev(cur), n = ev(cur + 1), e = c || n, box = $("text");
  $("now").textContent = `${a.surah.replace(/^\S+\s/, "")} ${ar(a.ayah)}`; $("where").textContent = `${ar(cur + 1)} من ${ar(task.ayat.length)}`;
  for (const x of box.querySelectorAll(".a")) { const i = +x.dataset.i, v = ev(i), on = i === cur || i === cur + 1 && v; x.classList.toggle("now", i === cur); mark(x, task.ayat[i], on ? v : null); }
  const x = box.querySelector(`[data-i="${cur}"]`), k = x.querySelector(".pale,.here") || x; box.scrollTop = Math.max(x.offsetTop - 26, k.offsetTop - box.clientHeight / 2);
  const off = A.hide && !A.peeked.has(cur); box.classList.toggle("off", !!off); $("peek").hidden = !A.hide; $("peek").disabled = !off;
  $("cur").hidden = !e; $("cur").className = c ? "card act" : "card soon"; if (e) $("cur").innerHTML = `<h2>${c ? "الآن" : "في الآية القادمة"}: ${T[e.type][0]}</h2>${T[e.type][1](e)}`;
  const skip = c?.type === "skip_ayah"; $("next").textContent = skip ? "تركتها، التالية" : cur === task.ayat.length - 1 ? "أنهيت آخر آية" : "أنهيت الآية";
  $("undo").disabled = !cur;
  if (!A.hide) A.peeked.add(cur);
}
function next() { if (!live) return; tap(ev(cur)?.type === "skip_ayah" ? "ayah_skipped" : "ayah_end"); if (cur === task.ayat.length - 1) { $("next").disabled = true; setTimeout(() => finish("end"), 1500); } else { cur++; draw(); } }
async function begin() {
  $("start").disabled = true; const no = m => { $("micMsg").innerHTML = `<span class="warn">${m}</span>`; };
  const free = await navigator.storage?.estimate?.().then(e => e.quota - e.usage).catch(() => null); if (free != null && free < 6e7) return no("مساحة الجهاز لا تكفي. أفرغ مساحة ثم أعد فتح الصفحة.");
  const seen = lastBlock; if (ctx) await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 1500))]); for (let i = 0; i < 20 && lastBlock === seen; i++) await new Promise(r => setTimeout(r, 100));
  if (lastBlock === seen) { micOff(); return no("الميكروفون لا يعمل. أغلق أي تطبيق يستخدمه، ثم أعد فتح الصفحة."); }
  const t = stream.getAudioTracks()[0], att = new Date().toISOString().replace(/[-:]|\..*/g, "") + "-" + Math.random().toString(36).slice(2, 7);
  A = { task: task.id, att, dir: `${task.id}/${att}`, rate, via, holes: [], hide: $("memo").classList.contains("on"), buf: [], bn: 0, n: 0, chunks: 0, taps: [], times: [], peak: 0, clip: 0, silent: 0, t0: Date.now(), peeked: new Set(), w: Promise.resolve(), settings: t.getSettings?.() || {} };
  delete A.settings.deviceId; delete A.settings.groupId; cur = 0; const kept = await navigator.storage?.persist?.().catch(() => false);
  try { wake = await navigator.wakeLock.request("screen"); } catch { wake = null; }
  try { await queue(`${A.dir}/start.json`, JSON.stringify({ v: VERSION, task: task.id, reader: task.reader, split: task.split, rate: A.rate, settings: A.settings, via, from_memory: A.hide, agent: navigator.userAgent, persisted: !!kept, wake: !!wake, t0: A.t0, consent: st.consent }), "application/json"); await keep(); }
  catch (e) { console.error(e); A = null; return no("لا أستطيع الحفظ في هذا الجهاز. أفرغ مساحة ثم أعد فتح الصفحة."); }
  $("next").disabled = false; $("recMsg").textContent = wake ? "" : "اجعل قفل الشاشة التلقائي ٥ دقائق أو أكثر، حتى لا يتوقف التسجيل."; show("rec"); passage($("text"), task.ayat); draw(); lastBlock = performance.now(); drop = 0; A.t0 = Date.now(); live = true;
}
async function finish(why) {
  if (!live) return; live = false; A.why = why; A.t1 = Date.now(); tap("stop", { why }); flush(); micOff(); await A.w; await keep().catch(() => { }); review();
}
document.addEventListener("visibilitychange", () => { if (document.hidden) finish("hidden"); });

/* ---------- review ---------- */
let un = [];
const SAY = { hidden: "توقف التسجيل لأنك خرجت من الصفحة أو أُقفلت الشاشة. ", mic_ended: "انقطع الميكروفون. ", no_audio: "توقف الميكروفون، فأنهينا التسجيل. ", full: "امتلأت ذاكرة الجهاز، فأنهينا التسجيل. أفرغ مساحة. ", reload: "وجدنا تسجيلاً لم يكتمل. " };
const early = () => A.why !== "end" && (cur + 1) * 2 < task.ayat.length;                       // cut before the middle: kept, reported, not counted
function review() {
  const why = A.why;
  const reached = task.events.filter(e => e.idx <= cur), secs = A.n / A.rate, gap = A.t1 ? (A.t1 - A.t0) / 1000 - secs : 0; un = A.draft?.un || [];
  A.q = { seconds: +secs.toFixed(1), peak: +(A.peak / 32768).toFixed(3), clipped: +(A.clip / Math.max(1, A.n)).toFixed(6), silent: +(A.silent / Math.max(1, A.n)).toFixed(3), clock_gap: +gap.toFixed(1), lost: A.lost || 0, why };
  A.tech = secs < 15 ? "too_short" : A.q.peak < .02 || A.q.silent > .9 ? "no_sound" : A.q.lost || gap > 3 ? "sound_lost" : null;      // decided here, not by the reader
  const bad = secs < 15 ? "التسجيل قصير جداً." : A.q.peak < .02 || A.q.silent > .9 ? "لا يُسمع صوت في هذا التسجيل." : A.q.lost || gap > 3 ? "ضاع جزء من الصوت." : A.q.clipped > .001 ? "الصوت عالٍ ومشوّه في أجزاء. أبعد الجهاز في المرة القادمة." : "";
  $("qual").textContent = (SAY[why] || "") + bad + (early() ? " توقفت قبل المنتصف، فسيُطلب منك تسجيل آخر." : A.tech ? " سيُطلب منك تسجيل آخر." : "");
  $("sum").textContent = `مدته ${ar(Math.floor(secs / 60) + ":" + String(Math.floor(secs % 60)).padStart(2, "0"))}، ${ar(cur + 1)} من ${ar(task.ayat.length)} آية.`;
  $("evBox").hidden = !reached.length; $("evs").innerHTML = reached.map((e, i) => `<div class="ev" data-id="${e.id}"><b>${ar(i + 1)}. ${T[e.type][0]}</b> <span class="muted">${esc(task.ayat[e.idx].surah)} ${ar(task.ayat[e.idx].ayah)}</span><br>${T[e.type][1](e)}<div class="row three"><button data-r="done">نعم</button><button data-r="not_done">لم أنفّذها</button><button data-r="different">فعلت غيرها</button></div><input hidden placeholder="ماذا قلت؟" aria-label="ماذا قلت؟" maxlength="200"></div>`).join("");
  passage($("errText"), task.ayat.slice(0, cur + 1)); slip = A.draft?.slip ?? null; $("askH").textContent = reached.length ? "وغير ذلك، هل قرأت كل شيء صحيحاً؟" : "هل قرأت كل شيء صحيحاً؟";
  for (const d of document.querySelectorAll(".ev")) { const o = A.draft?.rv?.find(x => x.id == d.dataset.id); if (!o) continue; d.querySelector(`[data-r="${o.result}"]`)?.classList.add("on"); const t = d.querySelector("input"); t.value = o.text; t.hidden = o.result !== "different"; }
  $("save").disabled = $("discard").disabled = false; list(); check(); show("review");
}
let slip = null, pickAt = null; const KINDS = { word: "كلمة", ayah: "آية كاملة", vowel: "حركة فقط", other: "شيء آخر" };   // slip: null = not answered, false = none, true = there was one
function list() {
  $("allOk").classList.toggle("on", slip === false); $("hasErr").classList.toggle("on", slip === true); $("errBox").hidden = slip !== true; $("kinds").hidden = pickAt == null;
  for (const x of $("errText").querySelectorAll(".a")) x.className = "a" + (un.some(u => u.idx == x.dataset.i) ? " bad" : "") + (x.dataset.i == pickAt ? " pick" : "");
  $("uList").innerHTML = un.map((u, i) => `<li>${esc(task.ayat[u.idx].surah)} ${ar(task.ayat[u.idx].ayah)}: ${KINDS[u.type]} <button data-i="${i}">حذف</button></li>`).join("");
}
$("allOk").onclick = () => { slip = false; un = []; pickAt = null; list(); check(); }; $("hasErr").onclick = () => { slip = true; list(); check(); };
$("errText").onclick = e => { const x = e.target.closest(".a"); if (x) { pickAt = +x.dataset.i; list(); $("kinds").scrollIntoView({ block: "nearest" }); } };
$("kinds").onclick = e => { const b = e.target.closest("[data-k]"); if (b) { un.push({ idx: pickAt, type: b.dataset.k }); pickAt = null; list(); check(); } };
const answers = () => [...document.querySelectorAll(".ev")].map(d => ({ id: +d.dataset.id, result: d.querySelector(".on")?.dataset.r || null, text: d.querySelector("input").value.trim() }));
const check = () => { A.draft = { rv: answers(), un, slip }; keep().catch(() => { }); ready(); };      // answers survive a reload
const ready = () => $("save").disabled = slip === null || slip && !un.length || [...document.querySelectorAll(".ev")].some(d => { const b = d.querySelector(".on"); return !b || b.dataset.r === "different" && !d.querySelector("input").value.trim(); });
$("evs").onclick = e => { const b = e.target.closest("button"); if (!b) return; for (const x of b.parentNode.children) x.classList.toggle("on", x === b); b.closest(".ev").querySelector("input").hidden = b.dataset.r !== "different"; check(); };
$("evs").oninput = check;
$("uList").onclick = e => { const b = e.target.closest("button"); if (b) { un.splice(+b.dataset.i, 1); list(); check(); } };
async function store(failed) {                                // failed = null, or the technical reason
  $("save").disabled = $("discard").disabled = true; failed ||= early() ? "cut_early" : A.tech;
  const end = JSON.stringify({ v: VERSION, failed, chunks: A.chunks, samples: A.n, rate: A.rate, quality: A.q, taps: A.taps, times: A.times, holes: A.holes, via: A.via, from_memory: A.hide, review: answers(), unplanned: un.map(({ idx, type }) => ({ idx, type })), text_shown: [...A.peeked], last_idx: cur });
  const next = structuredClone(st); settle(next, task, failed ? "failed" : "done");
  try { await new Promise((ok, no) => { const t = db.transaction(["out", "kv"], "readwrite"); t.objectStore("out").put({ body: end, type: "application/json" }, `${A.dir}/end.json`); t.objectStore("kv").put(next, "st"); t.objectStore("kv").put(null, "active"); t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); }); }
  catch (e) { console.error(e); $("qual").textContent = "لا أستطيع الحفظ. أفرغ مساحة في الجهاز ثم اضغط حفظ مرة أخرى. لا تغلق الصفحة."; $("discard").disabled = false; return ready(); }
  st = next; A = null; failing = 0; upload(); await left(); show("done");
}
function settle(s, t, res) {                                   // a failed test recording is replaced once by the spare one of its kind; everything else is offered again
  if (res === "done") { s.done[t.id] = "done"; if (t.spare) (s.spares ||= {})[t.id] ||= true; return; }
  const x = t.split === "test" && !t.spare && tasks.find(x => x.spare && x.kind === t.kind && !s.done[x.id] && !s.spares?.[x.id]);
  if (x) { s.done[t.id] = "failed"; (s.spares ||= {})[x.id] = t.id; } else delete s.done[t.id];
}

/* ---------- buttons ---------- */
$("agree").onchange = e => $("agreeGo").disabled = !e.target.checked;
$("agreeGo").onclick = async () => { st.consent = new Date().toISOString(); await save(); home(); };
$("go").onclick = async () => {
  $("rTitle").innerHTML = KIND[task.kind][0]; $("rInfo").innerHTML = place(task); passage($("rText"), task.ayat); $("pick").hidden = false; mode("look");      /* Talal 2026-12-18: the text is shown by default; "من حفظي" hides it */ $("start").disabled = true; $("micMsg").textContent = "اقرأ أول آية بصوتك المعتاد.";
  $("how").innerHTML = `<h2>الأزرار أثناء القراءة</h2><dl><dt>أنهيت الآية</dt><dd>اضغطه بعد كل آية.</dd><dt>الآية السابقة</dt><dd>إن ضغطت «أنهيت الآية» بالخطأ.</dd><dt>إنهاء</dt><dd>إن أردت التوقف قبل آخر المقطع.</dd></dl><h2>تنبيهات</h2><ul><li>مكان هادئ، والجهاز على بعد شبر تقريباً.</li>${task.events.length ? "<li>الإطار البرتقالي يخص موضعاً واحداً من الآية. اقرأ الآية من أولها، وعند هذا الموضع اقرأ كما في الإطار، ثم أكمل الآية.</li><li>إن لم ترغب في قول عبارة فاقرأ الآية صحيحة، واختر في النهاية «لم أنفّذها».</li><li>في النص: الكلمة <b>الباهتة</b> لا تُقرأ، والسهم <b class=say>▾</b> مكان الزيادة أو السكوت.</li>" : "<li>إن أخطأت دون قصد فصحّح وواصل.</li>"}<li>اقرأ البسملة في أول السورة (إلا التوبة).</li><li>عند آية سجدة واصل، إلا إن ظهرت تعليمة.</li><li>لا تخرج من الصفحة حتى تنتهي.</li></ul>`;
  show("ready"); try { await mic(); } catch (e) { $("micMsg").innerHTML = `<span class="warn">لا أستطيع استخدام الميكروفون. اسمح به من إعدادات المتصفح ثم أعد فتح الصفحة. إن فتحت الرابط من داخل واتساب فافتحه في Chrome أو Safari.</span>`; }
};
$("back").onclick = () => { micOff(); home(); }; $("start").onclick = begin; $("next").onclick = next; $("again").onclick = home;
$("undo").onclick = () => { if (live && cur) { tap("undo"); cur--; draw(); } };
$("peek").onclick = () => { if (live) { A.peeked.add(cur); tap("peek"); draw(); } };
const mode = i => { $("look").classList.toggle("on", i === "look"); $("memo").classList.toggle("on", i === "memo"); $("mode").textContent = i === "look" ? "النص أمامك طوال التسجيل." : "النص مخفي أثناء القراءة، لأن التطبيق لمن يراجع حفظه. إن نسيت فاضغط «أظهر الآية»."; };
for (const i of ["look", "memo"]) $(i).onclick = () => mode(i);
let sure = 0; $("stop").onclick = () => { if (Date.now() - sure < 4000) { sure = 0; return finish("user"); } sure = Date.now(); $("stop").textContent = "اضغط مرة ثانية للإنهاء"; setTimeout(() => $("stop").textContent = "إنهاء", 4000); };      // no pop-up: it would stop the recording
$("save").onclick = () => store(null); $("discard").onclick = () => { $("why").hidden = !$("why").hidden; };
$("why").onclick = e => { const b = e.target.closest("[data-w]"); if (b) { $("why").hidden = true; store(b.dataset.w); } };
addEventListener("beforeunload", e => { if (live || !$("review").hidden || !$("done").hidden && uploading) e.preventDefault(); });

/* ---------- start ---------- */
(async () => {
  if (!/^[A-Za-z0-9_-]{20,60}$/.test(token)) return fail("الرابط ناقص. افتح الرابط الذي أُرسل إليك كما هو.");
  if (!navigator.mediaDevices || !window.AudioWorkletNode || !window.indexedDB) return fail("هذا المتصفح لا يدعم التسجيل. افتح الرابط في Chrome أو Safari بإصدار حديث.");
  try {
    const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
    const r = await fetch(`tasks/${h}.json`, { cache: "no-cache" }); if (r.status === 404) return fail("هذا الرابط غير معروف. اطلب رابطاً جديداً ممن أرسله لك."); if (!r.ok) throw 0; tasks = await r.json(); db = await open(tasks[0].pilot ? "rec" : "rec-" + h.slice(0, 12));
  } catch { return fail("تأكد من اتصال الإنترنت ثم أعد فتح الصفحة. إن كنت في وضع التصفح الخاص فافتح الرابط في نافذة عادية."); }
  if (navigator.locks && !await new Promise(ok => navigator.locks.request("rec", { ifAvailable: true }, l => { ok(!!l); return l && new Promise(() => { }); }))) return fail("هذه الصفحة مفتوحة في نافذة أخرى. أغلق إحداهما ثم أعد التحميل.");
  st = await get("st") || { done: {} };
  for (const k of await tx("bad", "readonly", s => s.getAllKeys())) { const o = await tx("bad", "readonly", s => s.get(k)); if (o.status !== 409) { await tx("out", "readwrite", s => s.put(o, k)); await tx("bad", "readwrite", s => s.delete(k)); } }
  const wait = await outKeys();                                // "failed" there beats "done" here (the sound was rejected on the computer), unless a recording is still on its way
  try { const r = await send(`/state/${token}`, "{}", "application/json", 4000); if (r.ok) { for (const [id, res] of Object.entries((await r.json()).tasks).sort((x, y) => (x[1] === "done") - (y[1] === "done") || (x[0] < y[0] ? -1 : 1)))      /* failed first: it opens the spare task */ { const t = tasks.find(x => x.id === id); if (t && (!st.done[id] || st.done[id] === "done" && res === "failed" && !wait.some(k => k.startsWith(id + "/")))) settle(st, t, res); } await save(); } } catch { }   // what the receiving computer already has (another phone, or this one after a clean-up)
  const a = await get("active"), pick = a && tasks.find(t => t.id === a.task);
  if (pick) { task = pick; cur = a.cur; A = { ...a, why: a.why || "reload", peeked: new Set(a.peeked) }; return review(); }           // recording interrupted by a closed page
  if (!st.consent) return show("consent"); home();
})();
