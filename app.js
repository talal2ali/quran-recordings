"use strict";
/* Recording page. Everything is written to this phone first (IndexedDB), then uploaded; nothing is overwritten on the server.
   One attempt = folder <token>/<task id>/<attempt>/ with start.json, 00000.pcm, 00001.pcm … (16-bit mono), end.json. */
const $ = i => document.getElementById(i), R = window.REC;
const ar = n => String(n).replace(/\d/g, d => "٠١٢٣٤٥٦٧٨٩"[d]);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const token = location.hash.slice(1); const CHUNK_S = 10, VERSION = 1;
const q = s => `<span class="q">${esc(s)}</span>`, say = s => `<span class="q say">${esc(s)}</span>`;
const at = e => e.before ? `بعد ${q(e.before)}` : "من أول الآية";
const last = e => e.last ? " (آخر كلمة في الآية)" : "";
const T = {
  skip_word: ["تخطَّ كلمة", e => `${at(e)}<br>لا تقرأ ${say(e.target)}${last(e)}، وواصل`],
  sub_word: ["بدّل كلمة", e => `${at(e)}<br>بدل ${q(e.target)}${last(e)}<br>قل ${say(e.say)} وواصل`],
  extra_word: ["زد كلمة", e => `${at(e)}<br>أضف ${say(e.say)}<br>ثم أكمل من ${q(e.target)}`],
  fix: ["أخطئ ثم صحّح", e => `${at(e)}<br>قل خطأً ${say(e.say)}<br>ثم أعدها صحيحة ${q(e.target)}${last(e)} وواصل`],
  wrong_twice: ["أخطئ مرتين", e => `${at(e)}، بدل ${q(e.target)}${last(e)}<br>قل ${say(e.say)} ثم كررها ${say(e.say)}<br>وواصل دون تصحيح`],
  mutashabih: ["انتقل إلى المتشابه", e => `${at(e)}<br>أكمل من ${esc(e.to_name)} (${ar(e.to_ref.split(":")[1])}):<br>${say(e.say)}<br>ثم عد إلى الآية التالية هنا`],
  skip_ayah: ["تخطَّ هذه الآية كلها", () => "لا تقرأها"],
  pause6: ["اسكت ٦ ثوانٍ", e => `${e.before ? at(e) : "قبل أن تبدأ الآية"} اسكت ٦ ثوانٍ<br>ثم أكمل من ${q(e.target)}`],
  pause3: ["اسكت ٣ ثوانٍ", e => `${e.before ? at(e) : "قبل أن تبدأ الآية"} اسكت ٣ ثوانٍ<br>ثم أكمل من ${q(e.target)}`],
  sajda_pause: ["آية سجدة", () => "بعد قراءتها اسكت ١٠ ثوانٍ، أو اسجد، ثم أكمل"],
};
const KIND = { correct: ["قراءة صحيحة", "اقرأ قراءة عادية، بلا أي خطأ مقصود."], errors: ["أخطاء متعمّدة", "تظهر لك تعليمات مثل «تخطَّ هذه الكلمة»، فتنفّذها وأنت تقرأ."], session: ["تلاوة متصلة", "تلاوة عادية فيها تعليمات قليلة."] };

/* ---------- storage on the phone ---------- */
let db;
const open = () => new Promise((ok, no) => { const r = indexedDB.open("rec", 1); r.onupgradeneeded = () => { for (const n of ["kv", "out", "bad"]) r.result.createObjectStore(n); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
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
const todo = () => tasks.filter(t => !st.done[t.id] && (!t.spare || st.spare));
async function home() {
  const n = todo(), a = tasks.filter(t => !t.spare).length, d = a - tasks.filter(t => !t.spare && !st.done[t.id]).length; task = n[0];
  $("progress").innerHTML = `<b>${ar(d)}</b> من ${ar(a)} ${a > 10 ? "تسجيلاً" : "تسجيلات"}<div class="bar"><i id="pb"></i></div>`; $("pb").style.width = 100 * d / a + "%";
  if (!task) { $("task").innerHTML = "<h2>أكملت كل التسجيلات. جزاك الله خيراً</h2>"; $("go").hidden = true; }
  else $("task").innerHTML = `<p class="muted">التسجيل التالي</p><h2>${KIND[task.kind][0]}</h2><p>${KIND[task.kind][1]}</p><p>${place(task)}. ${(m => m < 2 ? "نحو دقيقة" : m === 2 ? "نحو دقيقتين" : `نحو ${ar(m)} دقائق`)(Math.round(task.words / 85))}.</p>`;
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
function mark(e, a, words) {                                  // colours the words of an instruction without touching a character
  e.replaceChildren(); let n = -1; const set = new Set(words);
  for (const p of a.text.split(/(\s+)/)) { if (p && p.trim() && p !== "\u06de") n++; e.append(set.has(n) && p.trim() && p !== "\u06de" ? span("mark", p) : p); }
  e.append(a.end);
}

/* ---------- microphone ---------- */
let ctx, stream, node, wake, live = false, level = 0;
async function mic() {
  if (stream?.active) return;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const build = async o => { ctx = new AudioContext(o); await ctx.audioWorklet.addModule("pcm.js"); node = new AudioWorkletNode(ctx, "pcm"); ctx.createMediaStreamSource(stream).connect(node); };
  try { await build({ sampleRate: 16000 }); } catch { ctx?.close(); await build(); }       // some browsers cannot resample the microphone
  node.connect(ctx.destination); node.port.onmessage = e => block(e.data); await ctx.resume();
  const t = stream.getAudioTracks()[0]; t.onended = t.onmute = () => finish("mic_ended"); ctx.onstatechange = () => { if (ctx && ctx.state !== "running") ctx.resume().catch(() => { }); };
}
let lastBlock = 0; setInterval(() => { if (live && performance.now() - lastBlock > 2000) finish("no_audio"); }, 500);      // the microphone stopped without telling us
function micOff() { stream?.getTracks().forEach(t => t.stop()); ctx?.close(); stream = ctx = node = null; wake?.release?.().catch(() => { }); wake = null; }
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
const keep = () => put("active", { task: A.task, att: A.att, dir: A.dir, rate: A.rate, chunks: A.chunks, n: A.n, taps: A.taps, t0: A.t0, t1: A.t1, why: A.why, lost: A.lost || 0, times: A.times, draft: A.draft, peak: A.peak, clip: A.clip, silent: A.silent, peeked: [...A.peeked], cur, settings: A.settings });

/* ---------- recording ---------- */
let cur = 0; const ev = i => task.events.find(e => e.idx === i);
const tap = (type, x = {}) => { A.taps.push({ type, sample: A.n, t: Date.now(), idx: cur, ...x }); keep(); };
function draw() {
  const a = task.ayat[cur], c = ev(cur), n = ev(cur + 1), e = c || n, box = $("text");
  $("now").textContent = `${a.surah.replace(/^\S+\s/, "")} ${ar(a.ayah)}`; $("where").textContent = `${ar(cur + 1)} من ${ar(task.ayat.length)}`;
  for (const x of box.querySelectorAll(".a")) { const i = +x.dataset.i, v = ev(i), on = i === cur || i === cur + 1 && v; x.classList.toggle("now", i === cur); mark(x, task.ayat[i], on && v?.qpc || []); }
  const x = box.querySelector(`[data-i="${cur}"]`), k = x.querySelector(".mark") || x; box.scrollTop = Math.min(x.offsetTop - 10, Math.max(x.offsetTop - 10, k.offsetTop - box.clientHeight / 2));
  box.classList.toggle("off", !!A.hide); $("peek").textContent = A.hide ? "أظهر النص" : "أخفِ النص";
  $("cur").hidden = !e; $("cur").className = c ? "card act" : "card soon"; if (e) $("cur").innerHTML = `<h2>${c ? "الآن" : "في الآية القادمة"}: ${T[e.type][0]}</h2>${T[e.type][1](e)}`;
  const skip = c?.type === "skip_ayah"; $("next").textContent = skip ? "تخطيتها، التالية" : cur === task.ayat.length - 1 ? "أنهيت آخر آية" : "أنهيت الآية";
  $("did").hidden = !task.events.length; $("did").disabled = !c || skip || A.taps.some(t => t.type === "did" && t.event === c.id); $("undo").disabled = !cur; if (!A.hide) A.peeked.add(cur);
}
function next() { if (!live) return; tap(ev(cur)?.type === "skip_ayah" ? "ayah_skipped" : "ayah_end"); if (cur === task.ayat.length - 1) { $("next").disabled = true; setTimeout(() => finish("end"), 1500); } else { cur++; draw(); } }
async function begin() {
  $("start").disabled = true; const no = m => { $("micMsg").innerHTML = `<span class="warn">${m}</span>`; };
  const free = await navigator.storage?.estimate?.().then(e => e.quota - e.usage).catch(() => null); if (free != null && free < 6e7) return no("مساحة الجهاز لا تكفي. أفرغ مساحة ثم أعد فتح الصفحة.");
  const seen = lastBlock; await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 1500))]); for (let i = 0; i < 20 && lastBlock === seen; i++) await new Promise(r => setTimeout(r, 100));
  if (lastBlock === seen) { micOff(); return no("الميكروفون لا يعمل. أغلق أي تطبيق يستخدمه، ثم أعد فتح الصفحة."); }
  const t = stream.getAudioTracks()[0], att = new Date().toISOString().replace(/[-:]|\..*/g, "") + "-" + Math.random().toString(36).slice(2, 7);
  A = { task: task.id, att, dir: `${task.id}/${att}`, rate: ctx.sampleRate, buf: [], bn: 0, n: 0, chunks: 0, taps: [], times: [], peak: 0, clip: 0, silent: 0, t0: Date.now(), peeked: new Set(), w: Promise.resolve(), settings: t.getSettings?.() || {} };
  delete A.settings.deviceId; delete A.settings.groupId; cur = 0; const kept = await navigator.storage?.persist?.().catch(() => false);
  try { wake = await navigator.wakeLock.request("screen"); } catch { wake = null; }
  try { await queue(`${A.dir}/start.json`, JSON.stringify({ v: VERSION, task: task.id, reader: task.reader, split: task.split, rate: A.rate, settings: A.settings, agent: navigator.userAgent, persisted: !!kept, wake: !!wake, t0: A.t0, consent: st.consent }), "application/json"); await keep(); }
  catch (e) { console.error(e); A = null; return no("لا أستطيع الحفظ في هذا الجهاز. أفرغ مساحة ثم أعد فتح الصفحة."); }
  $("next").disabled = false; $("recMsg").textContent = wake ? "" : "اجعل قفل الشاشة التلقائي ٥ دقائق أو أكثر، حتى لا يتوقف التسجيل."; show("rec"); passage($("text"), task.ayat); draw(); lastBlock = performance.now(); live = true;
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
  const bad = secs < 15 ? "التسجيل قصير جداً." : A.q.peak < .02 || A.q.silent > .9 ? "لا يُسمع صوت في هذا التسجيل." : A.q.lost || gap > 3 ? "ضاع جزء من الصوت." : A.q.clipped > .001 ? "الصوت عالٍ ومشوّه في أجزاء. أبعد الجهاز في المرة القادمة." : "";
  $("qual").textContent = (SAY[why] || "") + bad + (early() ? " توقفت قبل المنتصف، فسيُطلب منك تسجيل آخر." : "");
  $("evs").innerHTML = reached.map(e => `<div class="ev" data-id="${e.id}"><b>${T[e.type][0]}</b>، ${esc(task.ayat[e.idx].surah)} (${ar(task.ayat[e.idx].ayah)})<br>${T[e.type][1](e)}<div class="row"><button data-r="done">نفّذتها كما هي</button><button data-r="not_done">نسيتها، قرأت صحيحاً</button><button data-r="different">فعلت شيئاً آخر</button></div><input hidden placeholder="ماذا قلت؟" aria-label="ماذا قلت؟" maxlength="200"></div>`).join("");
  $("uA").innerHTML = task.ayat.slice(0, cur + 1).map((a, i) => `<option value="${i}">${esc(a.surah)} ${ar(a.ayah)}</option>`).join("");
  for (const d of document.querySelectorAll(".ev")) { const o = A.draft?.rv?.find(x => x.id == d.dataset.id); if (!o) continue; d.querySelector(`[data-r="${o.result}"]`)?.classList.add("on"); const t = d.querySelector("input"); t.value = o.text; t.hidden = o.result !== "different"; }
  $("save").disabled = $("discard").disabled = false; list(); check(); show("review");
}
const list = () => $("uList").innerHTML = un.map((u, i) => `<li>${esc(task.ayat[u.idx].surah)} (${ar(task.ayat[u.idx].ayah)})، ${esc(u.label)} <button data-i="${i}">حذف</button></li>`).join("");
const answers = () => [...document.querySelectorAll(".ev")].map(d => ({ id: +d.dataset.id, result: d.querySelector(".on")?.dataset.r || null, text: d.querySelector("input").value.trim() }));
const check = () => { A.draft = { rv: answers(), un }; keep().catch(() => { }); ready(); };      // answers survive a reload
const ready = () => $("save").disabled = [...document.querySelectorAll(".ev")].some(d => { const b = d.querySelector(".on"); return !b || b.dataset.r === "different" && !d.querySelector("input").value.trim(); });
$("evs").onclick = e => { const b = e.target.closest("button"); if (!b) return; for (const x of b.parentNode.children) x.classList.toggle("on", x === b); b.closest(".ev").querySelector("input").hidden = b.dataset.r !== "different"; check(); };
$("evs").oninput = check;
$("uAdd").onclick = () => { un.push({ idx: +$("uA").value, type: $("uT").value, label: $("uT").selectedOptions[0].text }); list(); check(); };
$("uList").onclick = e => { const b = e.target.closest("button"); if (b) { un.splice(+b.dataset.i, 1); list(); check(); } };
async function store(failed) {                                // failed = null, or the technical reason
  $("save").disabled = $("discard").disabled = true; failed ||= early() ? "cut_early" : null;
  const end = JSON.stringify({ v: VERSION, failed, chunks: A.chunks, samples: A.n, rate: A.rate, quality: A.q, taps: A.taps, times: A.times, review: answers(), unplanned: un.map(({ idx, type }) => ({ idx, type })), text_shown: [...A.peeked], last_idx: cur });
  const next = structuredClone(st); settle(next, task, failed ? "failed" : "done");
  try { await new Promise((ok, no) => { const t = db.transaction(["out", "kv"], "readwrite"); t.objectStore("out").put({ body: end, type: "application/json" }, `${A.dir}/end.json`); t.objectStore("kv").put(next, "st"); t.objectStore("kv").put(null, "active"); t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); }); }
  catch (e) { console.error(e); $("qual").textContent = "لا أستطيع الحفظ. أفرغ مساحة في الجهاز ثم اضغط حفظ مرة أخرى. لا تغلق الصفحة."; $("discard").disabled = false; return ready(); }
  st = next; A = null; failing = 0; upload(); await left(); show("done");
}
function settle(s, t, res) {                                   // a failed test session is replaced by the spare one, everything else is offered again
  if (res === "done") s.done[t.id] = "done"; else if (t.split === "test" && t.kind === "session" && !t.spare && tasks.some(x => x.spare && !s.done[x.id])) { s.done[t.id] = "failed"; s.spare = true; }
}

/* ---------- buttons ---------- */
$("agree").onchange = e => $("agreeGo").disabled = !e.target.checked;
$("agreeGo").onclick = async () => { st.consent = new Date().toISOString(); await save(); home(); };
$("go").onclick = async () => {
  $("rTitle").innerHTML = KIND[task.kind][0]; $("rInfo").innerHTML = place(task); passage($("rText"), task.ayat); $("start").disabled = true; $("micMsg").textContent = "اقرأ أول آية بصوتك المعتاد.";
  $("how").innerHTML = `<ul><li>ضع الجهاز أمامك على بعد شبر تقريباً، في مكان هادئ.</li><li>اقرأ من النص الذي أمامك، أو اضغط «أخفِ النص» لتقرأ من حفظك.</li><li>اضغط «أنهيت الآية» بعد كل آية.</li>${task.events.length ? "<li>تظهر التعليمة قبل آيتها، وتُلوَّن كلمتها في النص. عند تنفيذها اضغط «نفّذتها الآن».</li>" : "<li>إن أخطأت دون قصد فصحّح وواصل، وأخبرنا في النهاية.</li>"}<li>إذا بدأت سورة جديدة فاقرأ البسملة (إلا التوبة).</li><li>إذا مررت بآية سجدة فواصل القراءة، إلا إن ظهرت لك تعليمة.</li><li>لا تخرج من الصفحة حتى تنتهي.</li></ul>`;
  show("ready"); try { await mic(); } catch (e) { $("micMsg").innerHTML = `<span class="warn">لا أستطيع استخدام الميكروفون. اسمح به من إعدادات المتصفح ثم أعد فتح الصفحة. إن فتحت الرابط من داخل واتساب فافتحه في Chrome أو Safari.</span>`; }
};
$("back").onclick = () => { micOff(); home(); }; $("start").onclick = begin; $("next").onclick = next; $("again").onclick = home;
$("did").onclick = () => { const e = ev(cur); if (live && e) { tap("did", { event: e.id }); draw(); } };
$("undo").onclick = () => { if (live && cur) { tap("undo"); cur--; draw(); } };
$("peek").onclick = () => { if (live) { A.hide = !A.hide; tap(A.hide ? "text_off" : "text_on"); draw(); } };
$("stop").onclick = () => { if (confirm("هل تريد إنهاء التسجيل الآن؟")) finish("user"); };
$("save").onclick = () => store(null); $("discard").onclick = () => { $("why").hidden = !$("why").hidden; };
$("why").onclick = e => { const b = e.target.closest("[data-w]"); if (b) { $("why").hidden = true; store(b.dataset.w); } };
addEventListener("beforeunload", e => { if (live || !$("review").hidden || !$("done").hidden && uploading) e.preventDefault(); });

/* ---------- start ---------- */
(async () => {
  if (!/^[A-Za-z0-9_-]{20,60}$/.test(token)) return fail("الرابط ناقص. افتح الرابط الذي أُرسل إليك كما هو.");
  if (!navigator.mediaDevices || !window.AudioWorkletNode || !window.indexedDB) return fail("هذا المتصفح لا يدعم التسجيل. افتح الرابط في Chrome أو Safari بإصدار حديث.");
  try {
    const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
    const r = await fetch(`tasks/${h}.json`, { cache: "no-cache" }); if (r.status === 404) return fail("هذا الرابط غير معروف. اطلب رابطاً جديداً ممن أرسله لك."); if (!r.ok) throw 0; tasks = await r.json(); db = await open();
  } catch { return fail("تأكد من اتصال الإنترنت ثم أعد فتح الصفحة. إن كنت في وضع التصفح الخاص فافتح الرابط في نافذة عادية."); }
  if (navigator.locks && !await new Promise(ok => navigator.locks.request("rec", { ifAvailable: true }, l => { ok(!!l); return l && new Promise(() => { }); }))) return fail("هذه الصفحة مفتوحة في نافذة أخرى. أغلق إحداهما ثم أعد التحميل.");
  st = await get("st") || { done: {} };
  for (const k of await tx("bad", "readonly", s => s.getAllKeys())) { const o = await tx("bad", "readonly", s => s.get(k)); if (o.status !== 409) { await tx("out", "readwrite", s => s.put(o, k)); await tx("bad", "readwrite", s => s.delete(k)); } }
  try { const r = await send(`/state/${token}`, "{}", "application/json", 4000); if (r.ok) { for (const [id, res] of Object.entries((await r.json()).tasks)) { const t = tasks.find(x => x.id === id); if (t && !st.done[id]) settle(st, t, res); } await save(); } } catch { }   // what the receiving computer already has (another phone, or this one after a clean-up)
  const a = await get("active"), pick = a && tasks.find(t => t.id === a.task);
  if (pick) { task = pick; cur = a.cur; A = { ...a, why: a.why || "reload", peeked: new Set(a.peeked) }; return review(); }           // recording interrupted by a closed page
  if (!st.consent) return show("consent"); home();
})();
