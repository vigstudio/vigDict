const $ = selector => document.querySelector(selector);

const bookTabs = [...document.querySelectorAll(".book-tab")];
const studyTabs = [...document.querySelectorAll(".study-tab")];
const bookProgress = $("#book-progress");
const unitListTitle = $("#unit-list-title");
const unitListEl = $("#unit-list");
const lptdStatus = $("#lptd-status");
const studio = $("#studio");
const unitBadge = $("#unit-badge");
const unitTitleEl = $("#unit-title");
const mp3Bar = $("#mp3-bar");
const mp3Player = $("#mp3-player");
const mp3Speed = $("#mp3-speed");
const aiVoiceBlocks = $("#ai-voice-blocks");
const dictationPane = $("#dictation-pane");
const readingPane = $("#reading-pane");
const readingBody = $("#reading-body");
const readAllBtn = $("#read-all-btn");
const readSpeed = $("#read-speed");
const prevSentBtn = $("#prev-sent");
const nextSentBtn = $("#next-sent");
const sentCounter = $("#sent-counter");
const playSentBtn = $("#play-sent");
const loopSentCheck = $("#loop-sent");
const aiSpeed = $("#ai-speed");
const sentDots = $("#sent-dots");
const dictInput = $("#dictation-input");
const checkBtn = $("#check-btn");
const hintBtn = $("#hint-btn");
const revealBtn = $("#reveal-btn");
const clearBtn = $("#clear-btn");
const audioHint = $("#audio-hint");
const diffBox = $("#diff-box");
const materialsPanel = $("#materials-panel");
const dlMp3 = $("#dl-mp3");
const dlTranscriptPdf = $("#dl-transcript-pdf");
const dlAnswerPdf = $("#dl-answer-pdf");
const wsPreview = $("#ws-preview");
const printSheet = $("#print-sheet");
const wsIncludeKey = $("#ws-include-key");
const wsTypeBtns = [...document.querySelectorAll(".ws-type")];
const wordPop = $("#word-pop");

const ACCENTS = [
    { code: "us", name: "Mỹ" },
    { code: "uk", name: "Anh" },
    { code: "in", name: "Ấn Độ" },
    { code: "au", name: "Úc" },
];
const POS_VI = {
    noun: "Danh từ", verb: "Động từ", adj: "Tính từ", adv: "Trạng từ",
    name: "Tên riêng", phrase: "Cụm từ", prep: "Giới từ", pron: "Đại từ",
    conj: "Liên từ", det: "Từ hạn định", intj: "Thán từ", num: "Số từ",
};
const UK_TAGS = new Set(["UK", "Received-Pronunciation", "England", "British"]);
const US_TAGS = new Set(["US", "General-American", "California", "American"]);
const POP_RATES = [1, 0.75, 0.5];
const PROGRESS_KEY = "vigdict:lptd-progress";
const SAVED_KEY = "vigdict:saved";
const VOICE_KEY = "vigdict:lptd-voice";
const POP_RATE_KEY = "vigdict:lptd-pop-rate";
const MODE_KEY = "vigdict:lptd-mode";

const unitPicker = document.querySelector("#unit-picker");
const mobileUnits = window.matchMedia("(max-width: 800px)");
unitPicker.open = !mobileUnits.matches;
mobileUnits.addEventListener("change", event => { unitPicker.open = !event.matches; });
let unitRequest;
let allUnits = [];
let activeBook = [1, 2, 3, 4].includes(Number(new URLSearchParams(location.search).get("book")))
    ? Number(new URLSearchParams(location.search).get("book"))
    : 1;
let activeUnit = null;
let sentences = [];
let activeSentIdx = 0;
let neuralTtsReady = false;
let voicePref = readVoice();
let popRate = readPopRate();
let currentMode = localStorage.getItem(MODE_KEY) === "reading" ? "reading" : "dictation";
let readingAll = false;
let readAllUsesMp3 = false;
let popToken = 0;
let popAnchor = null;

const ttsStatusReady = fetch("/api/tts/status")
    .then(r => (r.ok ? r.json() : { available: false }))
    .then(d => { neuralTtsReady = Boolean(d.available); })
    .catch(() => { neuralTtsReady = false; });

function add(parent, tag, text, style) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (style) el.className = style;
    parent.append(el);
    return el;
}

function readVoice() {
    try {
        const raw = JSON.parse(localStorage.getItem(VOICE_KEY) || "{}");
        const accent = ACCENTS.some(a => a.code === raw.accent) ? raw.accent : "us";
        const gender = raw.gender === "m" ? "m" : "f";
        return { accent, gender };
    } catch {
        return { accent: "us", gender: "f" };
    }
}
function saveVoice() {
    try { localStorage.setItem(VOICE_KEY, JSON.stringify(voicePref)); } catch {}
}
function readPopRate() {
    const value = Number(localStorage.getItem(POP_RATE_KEY));
    return POP_RATES.includes(value) ? value : 1;
}

function readProgress() {
    try {
        const raw = JSON.parse(localStorage.getItem(PROGRESS_KEY) || "{}");
        return raw && typeof raw === "object" ? raw : {};
    } catch {
        return {};
    }
}
function saveSentScore(unitId, sentIdx, score) {
    const prog = readProgress();
    const key = String(unitId);
    prog[key] = prog[key] || {};
    prog[key][sentIdx] = Math.max(prog[key][sentIdx] || 0, score);
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(prog)); } catch {}
}
function unitCompletion(unitId, totalSentences) {
    const scores = Object.values(readProgress()[String(unitId)] || {});
    const passed = scores.filter(s => s >= 85).length;
    const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;
    return { passed, total: totalSentences, avg, done: totalSentences > 0 && passed >= totalSentences };
}

function readSavedWords() {
    try {
        const parsed = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
        return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
}
function isWordSaved(word) {
    return readSavedWords().some(w => w.toLowerCase() === word.toLowerCase());
}
function toggleSavedWord(word) {
    const list = readSavedWords();
    const next = list.some(w => w.toLowerCase() === word.toLowerCase())
        ? list.filter(w => w.toLowerCase() !== word.toLowerCase())
        : [word, ...list].slice(0, 200);
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(next)); } catch {}
    return next.some(w => w.toLowerCase() === word.toLowerCase());
}

function makeFlagSvg(code) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 16");
    svg.setAttribute("class", "flag-svg");
    svg.setAttribute("aria-hidden", "true");
    const el = (tag, attrs) => {
        const node = document.createElementNS(ns, tag);
        for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
        svg.append(node);
    };
    if (code === "us") {
        el("rect", { width: "24", height: "16", fill: "#fff" });
        for (let y = 0; y < 16; y += 2.46) el("rect", { y: String(y), width: "24", height: "1.23", fill: "#b22234" });
        el("rect", { width: "10.5", height: "8.6", fill: "#3c3b6e" });
        for (let r = 0; r < 3; r++) {
            for (let c = 0; c < 4; c++) {
                el("circle", { cx: String(1.6 + c * 2.4), cy: String(1.8 + r * 2.5), r: "0.55", fill: "#fff" });
            }
        }
    } else if (code === "uk") {
        el("rect", { width: "24", height: "16", fill: "#012169" });
        el("path", { d: "M0,0 L24,16 M24,0 L0,16", stroke: "#fff", "stroke-width": "3.2" });
        el("path", { d: "M0,0 L24,16 M24,0 L0,16", stroke: "#c8102e", "stroke-width": "1.6" });
        el("path", { d: "M12,0 V16 M0,8 H24", stroke: "#fff", "stroke-width": "4.6" });
        el("path", { d: "M12,0 V16 M0,8 H24", stroke: "#c8102e", "stroke-width": "2.6" });
    } else if (code === "in") {
        el("rect", { width: "24", height: "5.33", fill: "#ff9933" });
        el("rect", { y: "5.33", width: "24", height: "5.34", fill: "#fff" });
        el("rect", { y: "10.67", width: "24", height: "5.33", fill: "#138808" });
        el("circle", { cx: "12", cy: "8", r: "2", fill: "none", stroke: "#000080", "stroke-width": "0.8" });
        el("circle", { cx: "12", cy: "8", r: "0.5", fill: "#000080" });
    } else if (code === "au") {
        el("rect", { width: "24", height: "16", fill: "#00008b" });
        el("path", { d: "M0,0 L12,8 M12,0 L0,8", stroke: "#fff", "stroke-width": "1.4" });
        el("path", { d: "M6,0 V8 M0,4 H12", stroke: "#fff", "stroke-width": "2.2" });
        el("path", { d: "M6,0 V8 M0,4 H12", stroke: "#c8102e", "stroke-width": "1.2" });
        for (const [cx, cy, r] of [[6, 12, 1.3], [18, 4.5, 0.9], [20.5, 7.5, 0.9], [17.5, 11.5, 1.0], [15, 7.5, 0.8]]) {
            el("circle", { cx: String(cx), cy: String(cy), r: String(r), fill: "#fff" });
        }
    } else {
        el("rect", { width: "24", height: "16", fill: "#dfe7f2" });
        el("circle", { cx: "12", cy: "8", r: "4.5", fill: "none", stroke: "#3b5978", "stroke-width": "1.4" });
    }
    return svg;
}

/* ---------- Audio engine: normalized clips, time-stretched slow playback ---------- */

let audioCtx;
const player = new Audio();
let segmentStopTimer = null;
let playToken = 0;
let pendingResolve = null;
const playableCache = new Map();

function setPreservePitch(el) {
    el.preservesPitch = true;
    el.mozPreservesPitch = true;
    el.webkitPreservesPitch = true;
}

function getAudioCtx() {
    if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        audioCtx = new Ctx();
    }
    return audioCtx;
}

function normalizeBufferInPlace(audioBuffer) {
    let acPeak = 0;
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
        const data = audioBuffer.getChannelData(ch);
        if (!data.length) continue;
        let mean = 0;
        for (let i = 0; i < data.length; i++) mean += data[i];
        mean /= data.length;
        for (let i = 0; i < data.length; i++) {
            const v = data[i] - mean;
            data[i] = v;
            const abs = Math.abs(v);
            if (abs > acPeak) acPeak = abs;
        }
    }
    if (acPeak < 1e-5) return 1.0;
    const gate = Math.max(acPeak * 0.12, 0.004);
    let sumSq = 0;
    let voicedCount = 0;
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
        const data = audioBuffer.getChannelData(ch);
        for (let i = 0; i < data.length; i++) {
            if (Math.abs(data[i]) > gate) {
                sumSq += data[i] * data[i];
                voicedCount++;
            }
        }
    }
    const rms = voicedCount ? Math.sqrt(sumSq / voicedCount) : acPeak * 0.35;
    const gain = Math.min(0.24 / Math.max(rms, 1e-4), 20.0);
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
        const data = audioBuffer.getChannelData(ch);
        for (let i = 0; i < data.length; i++) {
            const scaled = data[i] * gain;
            const abs = Math.abs(scaled);
            data[i] = abs <= 0.75 ? scaled : Math.sign(scaled) * (0.75 + 0.22 * Math.tanh((abs - 0.75) / 0.22));
        }
    }
    return gain;
}

function encodeWav(buffer) {
    const channels = buffer.numberOfChannels;
    const length = buffer.length;
    const rate = buffer.sampleRate;
    const view = new DataView(new ArrayBuffer(44 + length * 2));
    const writeStr = (offset, text) => {
        for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + length * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, length * 2, true);
    const data = [];
    for (let c = 0; c < channels; c++) data.push(buffer.getChannelData(c));
    for (let i = 0; i < length; i++) {
        let s = 0;
        for (let c = 0; c < channels; c++) s += data[c][i];
        s = Math.max(-1, Math.min(1, s / channels));
        view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([view], { type: "audio/wav" });
}

function getPlayable(url) {
    if (playableCache.has(url)) return playableCache.get(url);
    const promise = (async () => {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error("audio fetch failed");
        const raw = await resp.arrayBuffer();
        const buffer = await getAudioCtx().decodeAudioData(raw);
        const gain = normalizeBufferInPlace(buffer);
        return { objectUrl: URL.createObjectURL(encodeWav(buffer)), duration: buffer.duration, gain };
    })();
    promise.catch(() => playableCache.delete(url));
    playableCache.set(url, promise);
    if (playableCache.size > 80) {
        const oldestKey = playableCache.keys().next().value;
        const oldest = playableCache.get(oldestKey);
        playableCache.delete(oldestKey);
        oldest.then(v => URL.revokeObjectURL(v.objectUrl)).catch(() => {});
    }
    return promise;
}

function haltPlayback() {
    playToken++;
    clearTimeout(segmentStopTimer);
    player.onended = null;
    player.pause();
    mp3Player.pause();
    if (pendingResolve) {
        const resolve = pendingResolve;
        pendingResolve = null;
        resolve();
    }
    playSentBtn.removeAttribute("aria-busy");
    for (const btn of document.querySelectorAll("[data-playing='true']")) btn.dataset.playing = "false";
    for (const btn of document.querySelectorAll(".pop-play[aria-busy='true']")) btn.removeAttribute("aria-busy");
}

function updateReadAllBtn() {
    readAllBtn.textContent = readingAll ? "■ Dừng đọc" : "▶ Đọc từ câu đang chọn";
}

function stopAudio() {
    haltPlayback();
    if (readingAll) {
        readingAll = false;
        updateReadAllBtn();
    }
}

async function playUrl(url, rate, button) {
    haltPlayback();
    const token = playToken;
    if (button) button.setAttribute("aria-busy", "true");
    try {
        const playable = await getPlayable(url);
        if (token !== playToken) return false;
        player.defaultPlaybackRate = rate;
        player.src = playable.objectUrl;
        setPreservePitch(player);
        player.playbackRate = rate;
        window.__lastLptdPlay = { url, duration: playable.duration, rate, gain: playable.gain };
        if (button) {
            button.removeAttribute("aria-busy");
            button.dataset.playing = "true";
        }
        await new Promise((resolve, reject) => {
            pendingResolve = resolve;
            player.onended = () => {
                pendingResolve = null;
                resolve();
            };
            player.play().catch(reject);
        });
        if (button) button.dataset.playing = "false";
        return token === playToken;
    } catch {
        if (button) {
            button.removeAttribute("aria-busy");
            button.dataset.playing = "false";
        }
        return false;
    }
}

async function playMp3Segment(sent, rate) {
    haltPlayback();
    const token = playToken;
    mp3Player.defaultPlaybackRate = rate;
    mp3Player.playbackRate = rate;
    setPreservePitch(mp3Player);
    mp3Player.currentTime = sent.start;
    try {
        await mp3Player.play();
    } catch {
        return false;
    }
    window.__lastLptdPlay = { url: mp3Player.currentSrc, duration: sent.end - sent.start, rate, gain: 1 };
    await new Promise(resolve => {
        pendingResolve = resolve;
        segmentStopTimer = setTimeout(() => {
            pendingResolve = null;
            mp3Player.pause();
            resolve();
        }, Math.max(200, ((sent.end - sent.start) / rate) * 1000));
    });
    return token === playToken;
}

function stripSpeakerPrefix(text) {
    return text.replace(/^(?:[WMBG][12]?)\s*:\s*/, "");
}

function ttsUrlFor(text, accent = voicePref.accent, gender = voicePref.gender) {
    return "/api/tts?" + new URLSearchParams({ q: stripSpeakerPrefix(text), accent, gender });
}

function unitHasCues() {
    return Boolean(activeUnit?.audio_path) && sentences.length > 0 && sentences[0].start !== null;
}

function prefetchSentence(idx) {
    const next = sentences[idx];
    if (!next || unitHasCues() || !neuralTtsReady) return;
    getPlayable(ttsUrlFor(next.text)).catch(() => {});
}

async function playSentence(idx, rate, button) {
    const sent = sentences[idx];
    if (!sent) return false;
    if (unitHasCues()) {
        return playMp3Segment(sent, rate);
    }
    if (!neuralTtsReady) {
        audioHint.textContent = "Chưa cài giọng đọc Kokoro offline.";
        return false;
    }
    const url = ttsUrlFor(sent.text);
    if (!playableCache.has(url)) {
        audioHint.textContent = "Đang tạo âm thanh câu này (lần sau phát ngay)…";
    }
    const playable = getPlayable(url);
    playable.finally(() => { audioHint.textContent = ""; }).catch(() => {});
    playable.then(() => prefetchSentence(idx + 1)).catch(() => {});
    const ok = await playUrl(url, rate, button);
    return ok;
}

function currentRate() {
    return Number((currentMode === "reading" ? readSpeed : aiSpeed).value) || 1;
}

async function playCurrentSentence() {
    stopAudio();
    let ok;
    do {
        if (currentMode === "reading") highlightReadingSentence(activeSentIdx, true);
        ok = await playSentence(activeSentIdx, currentRate(), currentMode === "dictation" ? playSentBtn : null);
    } while (ok && loopSentCheck.checked && currentMode === "dictation");
}

async function toggleReadAll() {
    if (readingAll) {
        stopAudio();
        return;
    }
    haltPlayback();
    readingAll = true;
    updateReadAllBtn();
    const rate = Number(readSpeed.value) || 1;

    if (activeUnit?.audio_path) {
        readAllUsesMp3 = true;
        mp3Player.defaultPlaybackRate = rate;
        mp3Player.playbackRate = rate;
        setPreservePitch(mp3Player);
        if (unitHasCues()) mp3Player.currentTime = sentences[activeSentIdx].start;
        try {
            await mp3Player.play();
        } catch {
            readingAll = false;
            updateReadAllBtn();
        }
        return;
    }

    readAllUsesMp3 = false;
    for (let idx = activeSentIdx; idx < sentences.length && readingAll; idx++) {
        setCurrentSentence(idx, false);
        highlightReadingSentence(idx, true);
        const ok = await playSentence(idx, rate, null);
        if (!ok) break;
    }
    readingAll = false;
    updateReadAllBtn();
}

mp3Player.addEventListener("timeupdate", () => {
    if (!readingAll || !readAllUsesMp3 || !unitHasCues()) return;
    const t = mp3Player.currentTime;
    const idx = sentences.findIndex(s => t >= s.start && t < s.end);
    if (idx >= 0 && idx !== activeSentIdx) {
        setCurrentSentence(idx, false);
        highlightReadingSentence(idx, true);
    }
});
mp3Player.addEventListener("pause", () => {
    if (readingAll && readAllUsesMp3) {
        readingAll = false;
        updateReadAllBtn();
    }
});

/* ---------- Text helpers ---------- */

function splitIntoSentences(unit) {
    if (Array.isArray(unit.cues) && unit.cues.length) {
        return unit.cues.map(c => ({ text: c.text, start: c.start, end: c.end }));
    }
    const raw = (unit.transcript || "").replace(/\r\n/g, "\n").trim();
    const parts = raw
        .split(/(?<=[.!?])\s+|\n+/)
        .map(s => s.trim())
        .filter(Boolean);
    return (parts.length ? parts : [raw]).map(text => ({ text, start: null, end: null }));
}

function normalizeWord(w) {
    return w.replace(/[\u2018\u2019`]/g, "'").toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/gi, "");
}

function tokenizeWords(text) {
    return text.trim().split(/\s+/).filter(Boolean);
}

function computeDiff(targetText, typedText) {
    const refRaw = tokenizeWords(stripSpeakerPrefix(targetText));
    const hypRaw = tokenizeWords(typedText);
    const ref = refRaw.map(normalizeWord);
    const hyp = hypRaw.map(normalizeWord);
    const n = ref.length;
    const m = hyp.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            dp[i][j] = ref[i] === hyp[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
    }
    const tokens = [];
    let i = 0;
    let j = 0;
    let matched = 0;
    while (i < n || j < m) {
        if (i < n && j < m && ref[i] === hyp[j]) {
            tokens.push({ kind: "ok", text: refRaw[i] });
            matched++;
            i++;
            j++;
        } else if (i < n && (j === m || dp[i + 1][j] >= dp[i][j + 1])) {
            tokens.push({ kind: "miss", text: refRaw[i] });
            i++;
        } else {
            tokens.push({ kind: "wrong", text: hypRaw[j] });
            j++;
        }
    }
    const score = n ? Math.round((matched / n) * 100) : 100;
    return { tokens, matched, total: n, score };
}

function renderClickableText(parent, text, sentIdx) {
    for (const part of text.split(/(\s+)/)) {
        if (!part) continue;
        if (/^\s+$/.test(part)) {
            parent.append(document.createTextNode(part));
            continue;
        }
        const clean = normalizeWord(part);
        if (!clean) {
            parent.append(document.createTextNode(part));
            continue;
        }
        const btn = add(parent, "button", part, "word-btn");
        btn.type = "button";
        btn.dataset.word = clean;
        btn.title = "Bấm để nghe và xem nghĩa: " + clean;
        btn.onclick = event => {
            event.stopPropagation();
            onWordClick(clean, btn, sentIdx);
        };
    }
}

/* ---------- Reading mode ---------- */

function renderReading() {
    readingBody.replaceChildren();
    sentences.forEach((sent, idx) => {
        if (idx > 0 && /^(?:[WMBG][12]?)\s*:/.test(sent.text)) {
            readingBody.append(document.createElement("br"));
        }
        const span = add(readingBody, "span", "", "r-sent");
        span.dataset.idx = String(idx);
        renderClickableText(span, sent.text, idx);
        readingBody.append(document.createTextNode(" "));
    });
}

function highlightReadingSentence(idx, scroll) {
    for (const el of readingBody.querySelectorAll(".r-sent.active")) el.classList.remove("active");
    const el = readingBody.querySelector(`.r-sent[data-idx="${idx}"]`);
    if (!el) return;
    el.classList.add("active");
    if (scroll && !readingPane.hidden) {
        const target = el.offsetTop - readingBody.clientHeight / 2 + el.offsetHeight / 2;
        readingBody.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
        const rect = readingBody.getBoundingClientRect();
        if (rect.top < 60 || rect.bottom > window.innerHeight) {
            readingBody.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
    }
}

function markActiveWord(el) {
    for (const node of document.querySelectorAll(".w-active")) node.classList.remove("w-active");
    if (el) el.classList.add("w-active");
}

function seekMp3ToSentence(idx) {
    if (unitHasCues() && !readingAll) {
        mp3Player.currentTime = sentences[idx].start;
    }
}

function jumpToSentence(idx, word) {
    closePopup();
    setMode("reading");
    setCurrentSentence(idx, false);
    highlightReadingSentence(idx, true);
    seekMp3ToSentence(idx);
    const sentEl = readingBody.querySelector(`.r-sent[data-idx="${idx}"]`);
    const wordEl = word ? sentEl?.querySelector(`.word-btn[data-word="${CSS.escape(word)}"]`) : null;
    markActiveWord(wordEl);
}

function onWordClick(word, btn, sentIdx) {
    markActiveWord(btn);
    if (sentIdx !== null && sentIdx !== undefined && btn.closest("#reading-body")) {
        setCurrentSentence(sentIdx, false);
        highlightReadingSentence(sentIdx, true);
        seekMp3ToSentence(sentIdx);
    }
    openWordPopup(word, btn, sentIdx);
}

function setMode(mode) {
    currentMode = mode === "reading" ? "reading" : "dictation";
    try { localStorage.setItem(MODE_KEY, currentMode); } catch {}
    for (const tab of studyTabs) {
        tab.setAttribute("aria-selected", String(tab.dataset.mode === currentMode));
    }
    dictationPane.hidden = currentMode !== "dictation";
    readingPane.hidden = currentMode !== "reading";
    if (currentMode === "reading") {
        highlightReadingSentence(activeSentIdx, true);
    }
}

/* ---------- Word popup ---------- */

function closePopup() {
    popToken++;
    wordPop.hidden = true;
    wordPop.replaceChildren();
    popAnchor = null;
}

function positionPopup() {
    if (wordPop.hidden || !popAnchor) return;
    if (window.matchMedia("(max-width: 600px)").matches) {
        wordPop.style.left = "";
        wordPop.style.top = "";
        return;
    }
    const r = popAnchor.getBoundingClientRect();
    const w = wordPop.offsetWidth || 330;
    const h = wordPop.offsetHeight || 220;
    const viewW = document.documentElement.clientWidth;
    let left = r.left + window.scrollX + r.width / 2 - w / 2;
    left = Math.max(window.scrollX + 8, Math.min(left, window.scrollX + viewW - w - 8));
    let top = r.bottom + window.scrollY + 8;
    if (r.bottom + h + 16 > window.innerHeight && r.top - h - 8 > 56) {
        top = r.top + window.scrollY - h - 8;
    }
    top = Math.max(window.scrollY + 56, top);
    wordPop.style.left = `${left}px`;
    wordPop.style.top = `${top}px`;
}

function makePopPlay(parent, flagCode, label, url, title) {
    const btn = add(parent, "button", "", label ? "pop-play" : "pop-play icon-only");
    btn.type = "button";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    if (flagCode) btn.append(makeFlagSvg(flagCode));
    if (label) add(btn, "span", label);
    btn.onclick = () => playUrl(url, popRate, btn);
    return btn;
}

async function openWordPopup(word, anchor, sentIdx) {
    const token = ++popToken;
    popAnchor = anchor;
    wordPop.hidden = false;
    wordPop.replaceChildren();
    add(wordPop, "p", `Đang tra “${word}”…`, "muted-note");
    positionPopup();
    let entries = [];
    try {
        const resp = await fetch("/api/lookup?" + new URLSearchParams({ q: word }));
        if (resp.ok) entries = await resp.json();
    } catch {}
    await ttsStatusReady;
    if (token !== popToken) return;
    const entry = entries.find(e => (e.senses || []).length) || entries[0] || null;
    renderPopup(word, entry, sentIdx);
    positionPopup();
}

function renderPopup(word, entry, sentIdx) {
    wordPop.replaceChildren();
    const displayWord = entry?.word || word;

    const head = add(wordPop, "div", "", "pop-head");
    add(head, "h4", displayWord, "pop-word");
    if (entry?.pos) add(head, "span", POS_VI[entry.pos] || entry.pos, "pop-pos");
    const closeBtn = add(head, "button", "×", "pop-close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Đóng");
    closeBtn.onclick = closePopup;

    const sounds = entry?.sounds || [];
    const ukIpa = sounds.find(s => s.ipa && (s.tags || []).some(t => UK_TAGS.has(t)))?.ipa;
    const usIpa = sounds.find(s => s.ipa && (s.tags || []).some(t => US_TAGS.has(t)))?.ipa;
    const anyIpa = !ukIpa && !usIpa ? sounds.find(s => s.ipa)?.ipa : null;
    if (ukIpa || usIpa || anyIpa) {
        const ipa = add(wordPop, "div", "", "pop-ipa");
        if (ukIpa) add(ipa, "span", `Anh ${ukIpa}`);
        if (usIpa) add(ipa, "span", `Mỹ ${usIpa}`);
        if (anyIpa) add(ipa, "span", anyIpa);
    }

    const audio = add(wordPop, "div", "", "pop-audio");
    const rateRow = add(audio, "div", "", "pop-row");
    add(rateRow, "span", "Tốc độ", "pop-label");
    const seg = add(rateRow, "div", "", "rate-seg");
    for (const rate of POP_RATES) {
        const b = add(seg, "button", rate === 1 ? "Thường" : `${rate}×`);
        b.type = "button";
        b.dataset.rate = String(rate);
        b.setAttribute("aria-pressed", String(rate === popRate));
        b.onclick = () => {
            popRate = rate;
            try { localStorage.setItem(POP_RATE_KEY, String(rate)); } catch {}
            for (const other of seg.children) {
                other.setAttribute("aria-pressed", String(Number(other.dataset.rate) === popRate));
            }
        };
    }

    if (neuralTtsReady) {
        const aiRow = add(audio, "div", "", "pop-row");
        add(aiRow, "span", voicePref.gender === "m" ? "AI · Nam" : "AI · Nữ", "pop-label");
        for (const acc of ACCENTS) {
            const btn = makePopPlay(
                aiRow,
                acc.code,
                "",
                ttsUrlFor(displayWord, acc.code, voicePref.gender),
                `Nghe “${displayWord}” giọng ${acc.name}`
            );
            btn.dataset.accent = acc.code;
        }
    }

    const locals = [...new Map(
        sounds
            .filter(s => s.local || s.fetch_local)
            .map(s => [s.local || s.fetch_local, s])
    ).values()].slice(0, 3);
    if (locals.length) {
        const humanRow = add(audio, "div", "", "pop-row");
        add(humanRow, "span", "Bản thu", "pop-label");
        for (const sound of locals) {
            const tags = sound.tags || [];
            const flag = tags.some(t => UK_TAGS.has(t)) ? "uk" : tags.some(t => US_TAGS.has(t)) ? "us" : "other";
            const label = flag === "uk" ? "Anh" : flag === "us" ? "Mỹ" : (tags[0] || "Gốc");
            const playSrc = sound.local
                ? "/media/" + sound.local
                : "/api/wikimedia?" + new URLSearchParams({ word: displayWord, local: sound.fetch_local });
            const btn = makePopPlay(humanRow, flag, label, playSrc, `Bản thu người thật · ${tags.join(", ") || label}`);
            btn.classList.add("pop-human");
        }
    }

    if (sentIdx !== null && sentIdx !== undefined && sentences[sentIdx]) {
        const sentRow = add(audio, "div", "", "pop-row");
        add(sentRow, "span", "Cả câu", "pop-label");
        const playSent = add(sentRow, "button", "▶ Nghe câu chứa từ", "pop-play pop-sentence");
        playSent.type = "button";
        playSent.onclick = () => {
            setCurrentSentence(sentIdx, false);
            if (currentMode === "reading") highlightReadingSentence(sentIdx, false);
            playSentence(sentIdx, popRate, playSent);
        };
        if (!readingPane.hidden && readingBody.contains(popAnchor)) {
            // Already inside the reading; no jump needed.
        } else {
            const jump = add(sentRow, "button", "📍 Tới câu trong bài đọc", "pop-play pop-jump");
            jump.type = "button";
            jump.onclick = () => jumpToSentence(sentIdx, word);
        }
    }

    if (entry) {
        if (entry.vi && entry.vi.length) {
            const vi = [...new Set(entry.vi.map(t => t.word))].slice(0, 5).join(", ");
            add(wordPop, "p", "Tiếng Việt: " + vi, "pop-vi");
        }
        const defs = add(wordPop, "ol", "", "pop-defs");
        for (const sense of (entry.senses || []).slice(0, 3)) {
            add(defs, "li", (sense.glosses || []).join(" — "));
        }
    } else {
        add(wordPop, "p", "Không tìm thấy từ này trong từ điển.", "muted-note");
    }

    const actions = add(wordPop, "div", "", "pop-actions");
    const saved = isWordSaved(displayWord);
    const saveBtn = add(actions, "button", saved ? "★ Đã lưu" : "☆ Lưu từ", "save-btn");
    saveBtn.type = "button";
    saveBtn.setAttribute("aria-pressed", String(saved));
    saveBtn.onclick = () => {
        const now = toggleSavedWord(displayWord);
        saveBtn.textContent = now ? "★ Đã lưu" : "☆ Lưu từ";
        saveBtn.setAttribute("aria-pressed", String(now));
    };
    const full = add(actions, "a", "Mở trong từ điển ↗");
    full.href = "/?" + new URLSearchParams({ q: displayWord });
    full.target = "_blank";
    full.rel = "noopener";
}

/* ---------- Dictation ---------- */

function renderVoiceBlocks() {
    aiVoiceBlocks.replaceChildren();
    if (!neuralTtsReady) {
        aiVoiceBlocks.hidden = true;
        return;
    }
    aiVoiceBlocks.hidden = false;
    for (const [gender, cls, title] of [["m", "male", "♂ Nam"], ["f", "female", "♀ Nữ"]]) {
        const block = add(aiVoiceBlocks, "div", "", "voice-block " + cls);
        add(block, "span", title, "voice-block-title");
        const row = add(block, "div", "", "flag-row");
        for (const acc of ACCENTS) {
            const btn = add(row, "button", "", "flag-btn icon-only");
            btn.type = "button";
            btn.title = `Giọng ${gender === "m" ? "Nam" : "Nữ"} · ${acc.name}`;
            btn.setAttribute("aria-label", btn.title);
            btn.setAttribute("aria-pressed", String(voicePref.accent === acc.code && voicePref.gender === gender));
            btn.dataset.accent = acc.code;
            btn.dataset.gender = gender;
            btn.append(makeFlagSvg(acc.code));
            add(btn, "span", acc.code.toUpperCase());
            btn.onclick = () => {
                voicePref = { accent: acc.code, gender };
                saveVoice();
                renderVoiceBlocks();
                playCurrentSentence();
            };
        }
    }
}

function showCheckResult(revealOnly = false) {
    const sent = sentences[activeSentIdx];
    if (!sent) return;
    diffBox.hidden = false;
    diffBox.replaceChildren();

    if (!revealOnly) {
        const { tokens, matched, total, score } = computeDiff(sent.text, dictInput.value);
        saveSentScore(activeUnit.id, activeSentIdx, score);
        renderSentenceDots();
        renderBookUnits();

        const head = add(diffBox, "div", "", "diff-head");
        const scoreCls = score >= 85 ? "score-good" : score >= 60 ? "score-mid" : "score-low";
        add(head, "span", `Độ chính xác: ${score}% (${matched}/${total} từ)`, scoreCls);
        if (score >= 85 && activeSentIdx + 1 < sentences.length) {
            const nextBtn = add(head, "button", "Qua câu tiếp →", "mini-btn accent");
            nextBtn.type = "button";
            nextBtn.onclick = () => selectSentence(activeSentIdx + 1);
        }

        const wrap = add(diffBox, "div", "", "diff-tokens");
        const sentIdx = activeSentIdx;
        for (const tok of tokens) {
            if (tok.kind === "wrong") {
                add(wrap, "span", tok.text, "tok tok-wrong");
            } else {
                const cls = tok.kind === "ok" ? "tok tok-ok" : "tok tok-miss";
                const btn = add(wrap, "button", tok.text, cls);
                btn.type = "button";
                btn.title = "Bấm để nghe và xem nghĩa";
                btn.onclick = event => {
                    event.stopPropagation();
                    onWordClick(normalizeWord(tok.text), btn, sentIdx);
                };
            }
        }
    }

    const ans = add(diffBox, "div", "", "answer-line");
    add(ans, "span", "Đáp án chuẩn (bấm vào từ để nghe và xem nghĩa):", "answer-label");
    renderClickableText(ans, sent.text, activeSentIdx);
}

function giveHint() {
    const sent = sentences[activeSentIdx];
    if (!sent) return;
    const refWords = tokenizeWords(stripSpeakerPrefix(sent.text));
    const typedWords = tokenizeWords(dictInput.value);
    let idx = 0;
    while (idx < refWords.length && idx < typedWords.length && normalizeWord(refWords[idx]) === normalizeWord(typedWords[idx])) {
        idx++;
    }
    if (idx < refWords.length) {
        dictInput.value = refWords.slice(0, idx + 1).join(" ") + " ";
        dictInput.focus();
    }
}

function renderSentenceDots() {
    sentDots.replaceChildren();
    const unitScores = readProgress()[String(activeUnit?.id)] || {};
    sentences.forEach((_, idx) => {
        const dot = add(sentDots, "button", String(idx + 1), "sent-dot");
        dot.type = "button";
        if (idx === activeSentIdx) dot.setAttribute("aria-current", "true");
        if ((unitScores[idx] || 0) >= 85) dot.classList.add("done");
        dot.title = `Câu ${idx + 1}` + (unitScores[idx] ? ` (${unitScores[idx]}%)` : "");
        dot.onclick = () => selectSentence(idx);
    });
}

function setCurrentSentence(idx, resetInput) {
    if (!sentences.length) return;
    const clamped = Math.max(0, Math.min(idx, sentences.length - 1));
    const changed = clamped !== activeSentIdx;
    activeSentIdx = clamped;
    sentCounter.textContent = `Câu ${activeSentIdx + 1} / ${sentences.length}`;
    prevSentBtn.disabled = activeSentIdx === 0;
    nextSentBtn.disabled = activeSentIdx === sentences.length - 1;
    if (resetInput || changed) {
        dictInput.value = resetInput || changed ? (resetInput ? "" : dictInput.value) : dictInput.value;
    }
    if (resetInput || changed) {
        diffBox.hidden = true;
        diffBox.replaceChildren();
    }
    if (resetInput) {
        dictInput.value = "";
        audioHint.textContent = "";
    }
    renderSentenceDots();
}

function selectSentence(idx) {
    stopAudio();
    setCurrentSentence(idx, true);
    highlightReadingSentence(activeSentIdx, currentMode === "reading");
    if (currentMode === "dictation") dictInput.focus();
}

async function openUnit(id) {
    unitRequest?.abort();
    const controller = new AbortController();
    unitRequest = controller;
    stopAudio();
    closePopup();
    lptdStatus.textContent = "Đang tải bài…";
    try {
        const resp = await fetch(`/api/lptd/units/${id}`, { signal: controller.signal });
        if (!resp.ok) throw new Error();
        const loadedUnit = await resp.json();
        if (controller.signal.aborted) return;
        activeUnit = loadedUnit;
        const currentUrl = new URL(location.href);
        currentUrl.searchParams.set("book", activeUnit.book);
        currentUrl.searchParams.set("unit", activeUnit.id);
        history.replaceState(null, "", currentUrl);
        try {
            localStorage.setItem("vigdict:lptd-last-unit", JSON.stringify({
                id: activeUnit.id, book: activeUnit.book, title: activeUnit.title,
            }));
        } catch {}
        if (window.matchMedia("(max-width: 800px)").matches) unitPicker.open = false;
        lptdStatus.textContent = "";
        studio.hidden = false;
        unitBadge.textContent = `Book ${activeUnit.book} · Unit ${String(activeUnit.unit_no).padStart(2, "0")}`;
        unitTitleEl.textContent = activeUnit.title + (activeUnit.topic ? ` (${activeUnit.topic})` : "");

        if (activeUnit.audio_path) {
            mp3Bar.hidden = false;
            mp3Player.src = "/media/" + activeUnit.audio_path;
        } else {
            mp3Bar.hidden = true;
            mp3Player.removeAttribute("src");
        }

        sentences = splitIntoSentences(activeUnit);
        activeSentIdx = 0;
        renderVoiceBlocks();
        renderReading();
        setCurrentSentence(0, true);
        setMode(currentMode);
        renderBookUnits();
        syncMaterialDownloads();
        if (!materialsPanel.hidden) renderWorksheet();

    } catch {
        if (!controller.signal.aborted) lptdStatus.textContent = "Không tải được bài nghe. Hãy chọn lại bài trong danh sách.";
    }
}

function renderBookUnits() {
    for (const tab of bookTabs) {
        tab.setAttribute("aria-selected", String(Number(tab.dataset.book) === activeBook));
    }
    const units = allUnits.filter(u => u.book === activeBook);
    unitListTitle.textContent = `Book ${activeBook} (${units.length} bài)`;
    unitListEl.replaceChildren();

    let completedCount = 0;
    for (const u of units) {
        const approxSents = u.cue_count > 0 ? u.cue_count : Math.max(1, Math.round(u.chars / 90));
        const comp = unitCompletion(u.id, approxSents);
        if (comp.done) completedCount++;

        const li = add(unitListEl, "li");
        const btn = add(li, "button", "", "side-entry-btn");
        btn.type = "button";
        if (activeUnit && activeUnit.id === u.id) btn.setAttribute("aria-current", "true");
        const left = add(btn, "span", `${String(u.unit_no).padStart(2, "0")}. ${u.title}`);
        if (comp.avg > 0) left.textContent += ` · ${comp.avg}%`;
        add(btn, "span", u.audio_path ? "MP3" : "AI", u.audio_path ? "unit-tag mp3" : "unit-tag");
        btn.onclick = () => openUnit(u.id);
    }
    unitListEl.querySelector("[aria-current='true']")?.scrollIntoView({ block: "nearest" });

    if (!units.length) {
        add(unitListEl, "li", "Chưa có bài học nào trong quyển này.", "muted-note");
    }
    bookProgress.textContent = units.length ? `Hoàn thành ${completedCount}/${units.length} bài trong Book ${activeBook}` : "";
}

async function loadUnits(selectId = null) {
    lptdStatus.textContent = "Đang tải danh sách bài LPTD…";
    try {
        const [resp] = await Promise.all([fetch("/api/lptd/units"), ttsStatusReady]);
        if (!resp.ok) throw new Error();
        allUnits = await resp.json();
        lptdStatus.textContent = "";
        renderBookUnits();
        const params = new URLSearchParams(location.search);
        let requestedId = selectId || Number(params.get("unit"));
        if (!requestedId && !params.has("book")) {
            try {
                const last = JSON.parse(localStorage.getItem("vigdict:lptd-last-unit") || "null");
                if (Number.isInteger(last?.id) && last.id > 0) requestedId = last.id;
            } catch {}
        }
        const target = requestedId
            ? allUnits.find(u => u.id === requestedId) || allUnits.find(u => u.book === activeBook)
            : allUnits.find(u => u.book === activeBook) || allUnits[0];
        if (target) {
            activeBook = target.book;
            renderBookUnits();
            await openUnit(target.id);
        } else {
            studio.hidden = true;
        }
    } catch {
        lptdStatus.textContent = "Chưa tải được danh sách LPTD. Hãy kiểm tra server vigDict.";
    }
}

/* ---------- Event wiring ---------- */

for (const tab of bookTabs) {
    tab.addEventListener("click", () => {
        activeBook = Number(tab.dataset.book);
        renderBookUnits();
        const first = allUnits.find(u => u.book === activeBook);
        if (first) openUnit(first.id);
    });
}

for (const tab of studyTabs) {
    tab.addEventListener("click", () => {
        stopAudio();
        closePopup();
        setMode(tab.dataset.mode);

    });
}

/* ---------- Printable Worksheets & Downloads ---------- */

const STOPWORDS = new Set([
    "this", "that", "these", "those", "with", "from", "have", "they", "were", "what",
    "when", "where", "your", "will", "into", "there", "their", "about", "would", "could",
    "should", "after", "before", "under", "very", "just", "some", "more", "also", "then",
]);
let activeWsType = "cloze";

function syncMaterialDownloads() {
    if (!activeUnit) return;
    const b = activeUnit.book;
    const u = String(activeUnit.unit_no).padStart(2, "0");
    if (activeUnit.audio_path) {
        dlMp3.hidden = false;
        dlMp3.href = "/media/" + activeUnit.audio_path;
        dlMp3.setAttribute("download", `LPTD-Book${b}-Unit${u}.mp3`);
    } else {
        dlMp3.hidden = true;
    }
    dlTranscriptPdf.href = `/media/lptd/docs/book${b}-transcripts.pdf`;
    dlTranscriptPdf.textContent = `📄 PDF Transcript Book ${b}`;
    dlTranscriptPdf.setAttribute("download", `LPTD-Book${b}-Transcripts.pdf`);

    dlAnswerPdf.href = `/media/lptd/docs/book${b}-answer-key.pdf`;
    dlAnswerPdf.textContent = `✅ PDF Đáp án Book ${b}`;
    dlAnswerPdf.setAttribute("download", `LPTD-Book${b}-Answer-Key.pdf`);
}

function buildWorksheetDom(target) {
    target.replaceChildren();
    if (!activeUnit) return;
    const uNo = String(activeUnit.unit_no).padStart(2, "0");

    const head = add(target, "div", "", "ws-sheet-head");
    const left = add(head, "div");
    add(
        left,
        "div",
        `Listening Practice Through Dictation · Book ${activeUnit.book} – Unit ${uNo}`,
        "ws-sheet-meta"
    );
    add(left, "h3", activeUnit.title + (activeUnit.topic ? ` (${activeUnit.topic})` : ""));
    add(head, "div", "Họ tên: ______________________   Ngày: ____/____/______", "ws-sheet-meta");

    if (activeWsType === "cloze") {
        add(
            target,
            "p",
            "Nghe bản thu và điền từ còn thiếu vào chỗ trống:",
            "ws-sheet-meta"
        );
        const answers = [];
        let candidateCounter = 0;
        const body = add(target, "div");
        sentences.forEach((sent, sIdx) => {
            const isDialogue = /^(?:[WMBG][12]?)\s*:/.test(sent.text);
            if (sIdx > 0 && isDialogue) body.append(document.createElement("br"));
            const tokens = sent.text.split(/(\s+)/);
            for (const tok of tokens) {
                if (!tok || /^\s+$/.test(tok)) {
                    body.append(document.createTextNode(tok));
                    continue;
                }
                if (/^(?:[WMBG][12]?):$/.test(tok)) {
                    add(body, "strong", tok);
                    continue;
                }
                const clean = normalizeWord(tok);
                const eligible = clean.length >= 4 && !STOPWORDS.has(clean) && /^[a-z]+$/.test(clean);
                if (eligible) {
                    candidateCounter++;
                    if (candidateCounter % 3 === 2) {
                        answers.push(`${answers.length + 1}. ${clean}`);
                        const lead = tok.match(/^[^A-Za-z0-9']+/)?.[0] || "";
                        const trail = tok.match(/[^A-Za-z0-9']+$/)?.[0] || "";
                        if (lead) body.append(document.createTextNode(lead));
                        add(body, "span", `(${answers.length})`, "ws-blank");
                        if (trail) body.append(document.createTextNode(trail));
                        continue;
                    }
                }
                body.append(document.createTextNode(tok));
            }
            body.append(document.createTextNode(" "));
        });

        if (wsIncludeKey.checked && answers.length) {
            const keyBox = add(target, "div", "", "ws-key-box");
            add(keyBox, "strong", "Đáp án đối chiếu: ");
            keyBox.append(document.createTextNode(answers.join("  ·  ")));
        }
    } else if (activeWsType === "dictation") {
        add(target, "p", "Nghe từng câu và chép lại nguyên văn vào dòng kẻ:", "ws-sheet-meta");
        sentences.forEach((sent, idx) => {
            const item = add(target, "div", "", "ws-line-item");
            const prefixMatch = sent.text.match(/^([WMBG][12]?\s*:)/);
            add(
                item,
                "div",
                `Câu ${idx + 1}${prefixMatch ? " (" + prefixMatch[1] + ")" : ""}:`,
                "ws-sheet-meta"
            );
            add(item, "div", "", "ws-write-line");
            add(item, "div", "", "ws-write-line");
        });
        if (wsIncludeKey.checked) {
            const keyBox = add(target, "div", "", "ws-key-box");
            add(keyBox, "strong", "Transcript đối chiếu: ");
            sentences.forEach((s, i) => {
                add(keyBox, "div", `${i + 1}. ${s.text}`);
            });
        }
    } else {
        add(target, "p", "Bản đọc & bảng ghi chú từ vựng cá nhân:", "ws-sheet-meta");
        const passage = add(target, "div");
        sentences.forEach((sent, idx) => {
            if (idx > 0 && /^(?:[WMBG][12]?)\s*:/.test(sent.text)) {
                passage.append(document.createElement("br"));
            }
            passage.append(document.createTextNode(sent.text + " "));
        });
        const table = add(target, "table", "", "ws-vocab-table");
        const thead = add(table, "thead");
        const hr = add(thead, "tr");
        add(hr, "th", "Từ vựng / Cụm từ");
        add(hr, "th", "Phiên âm");
        add(hr, "th", "Nghĩa tiếng Việt & Ví dụ");
        const tb = add(table, "tbody");
        for (let r = 0; r < 8; r++) {
            const tr = add(tb, "tr");
            add(tr, "td", "");
            add(tr, "td", "");
            add(tr, "td", "");
        }
    }
}

function renderWorksheet() {
    buildWorksheetDom(wsPreview);
    buildWorksheetDom(printSheet);
}

function toggleMaterials(forceOpen = null) {
    const open = forceOpen !== null ? forceOpen : materialsPanel.hidden;
    materialsPanel.hidden = !open;
    if (open) {
        syncMaterialDownloads();
        renderWorksheet();
        materialsPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
}

$("#toggle-materials-btn").onclick = () => toggleMaterials();
$("#open-print-inline").onclick = () => toggleMaterials(true);
$("#close-materials-btn").onclick = () => toggleMaterials(false);

for (const btn of wsTypeBtns) {
    btn.onclick = () => {
        activeWsType = btn.dataset.ws;
        for (const b of wsTypeBtns) b.setAttribute("aria-pressed", String(b === btn));
        renderWorksheet();
    };
}
wsIncludeKey.onchange = renderWorksheet;

$("#print-ws-btn").onclick = () => {
    renderWorksheet();
    window.print();
};

$("#download-ws-btn").onclick = () => {
    if (!activeUnit) return;
    renderWorksheet();
    const uNo = String(activeUnit.unit_no).padStart(2, "0");
    const htmlDoc = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>LPTD Book ${activeUnit.book} Unit ${uNo} - ${activeUnit.title}</title><style>body{max-width:780px;margin:28px auto;padding:0 20px;font:12pt/1.85 'Times New Roman',serif;color:#111}.ws-sheet-head{display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:14px}.ws-sheet-head h3{margin:0;font-size:15pt}.ws-sheet-meta{font:9.5pt/1.4 'Segoe UI',sans-serif;color:#333}.ws-blank{display:inline-block;min-width:92px;border-bottom:1.5px solid #222;font:9pt sans-serif;color:#444;padding:0 3px;margin:0 2px}.ws-line-item{margin-bottom:14px}.ws-write-line{height:26px;border-bottom:1px dashed #666}.ws-vocab-table{width:100%;border-collapse:collapse;margin-top:14px;font:10pt sans-serif}.ws-vocab-table th,.ws-vocab-table td{border:1px solid #555;padding:6px 8px;height:28px;text-align:left}.ws-key-box{margin-top:18px;padding-top:10px;border-top:1px dashed #666;font-size:10pt}</style></head><body>${printSheet.innerHTML}</body></html>`;
    const blob = new Blob([htmlDoc], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `LPTD-Book${activeUnit.book}-Unit${uNo}-${activeWsType}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
};

playSentBtn.onclick = playCurrentSentence;
readAllBtn.onclick = toggleReadAll;
prevSentBtn.onclick = () => selectSentence(activeSentIdx - 1);
nextSentBtn.onclick = () => selectSentence(activeSentIdx + 1);
checkBtn.onclick = () => showCheckResult(false);
hintBtn.onclick = giveHint;
revealBtn.onclick = () => showCheckResult(true);
clearBtn.onclick = () => { dictInput.value = ""; dictInput.focus(); };

$("#mp3-back").onclick = () => { mp3Player.currentTime = Math.max(0, mp3Player.currentTime - 3); };
$("#mp3-fwd").onclick = () => { mp3Player.currentTime = Math.min(mp3Player.duration || 9999, mp3Player.currentTime + 3); };
$("#mp3-play-seg").onclick = () => {
    if (unitHasCues()) {
        playCurrentSentence();
    } else if (mp3Player.paused) {
        setPreservePitch(mp3Player);
        mp3Player.playbackRate = Number(mp3Speed.value) || 1;
        mp3Player.play().catch(() => {});
    } else {
        mp3Player.pause();
    }
};
mp3Speed.onchange = () => {
    setPreservePitch(mp3Player);
    mp3Player.playbackRate = Number(mp3Speed.value) || 1;
};

dictInput.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        showCheckResult(false);
    }
});

document.addEventListener("keydown", event => {
    if (event.ctrlKey && event.code === "Space") {
        event.preventDefault();
        playCurrentSentence();
    } else if (event.key === "Escape" && !wordPop.hidden) {
        closePopup();
    }
});

document.addEventListener("click", event => {
    if (wordPop.hidden) return;
    if (wordPop.contains(event.target)) return;
    if (event.target.closest(".word-btn, .tok")) return;
    closePopup();
});

readingBody.addEventListener("scroll", positionPopup, { passive: true });
window.addEventListener("scroll", positionPopup, { passive: true });
window.addEventListener("resize", positionPopup);

setPreservePitch(player);
setPreservePitch(mp3Player);
setMode(currentMode);
loadUnits();
