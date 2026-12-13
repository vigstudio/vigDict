const form = document.querySelector(".search-form");
const input = document.querySelector("#term");
const suggestionsList = document.querySelector("#suggestions");
const posTabs = document.querySelector("#pos-tabs");
const otherEntriesBox = document.querySelector("#other-entries");
const shelf = document.querySelector("#shelf");
const statusLine = document.querySelector("#status");
const results = document.querySelector("#results");

const POS_VI = {
    noun: "Danh từ", verb: "Động từ", adj: "Tính từ", adv: "Trạng từ",
    name: "Tên riêng", phrase: "Cụm từ", prep: "Giới từ", pron: "Đại từ",
    conj: "Liên từ", det: "Từ hạn định", article: "Mạo từ", intj: "Thán từ",
    num: "Số từ", prep_phrase: "Cụm giới từ", prefix: "Tiền tố", suffix: "Hậu tố",
    proverb: "Tục ngữ", contraction: "Từ viết tắt", symbol: "Ký hiệu", abbrev: "Viết tắt",
};
const TAG_VI = {
    transitive: "ngoại động từ", intransitive: "nội động từ",
    informal: "thân mật", colloquial: "khẩu ngữ", formal: "trang trọng",
    nonstandard: "không chuẩn", slang: "tiếng lóng", vulgar: "thô tục", offensive: "xúc phạm", taboo: "cấm kỵ",
    derogatory: "miệt thị", humorous: "hài hước", figurative: "nghĩa bóng", figuratively: "nghĩa bóng",
    idiomatic: "thành ngữ", countable: "đếm được", uncountable: "không đếm được",
    archaic: "cổ", obsolete: "lỗi thời", dated: "cũ", historical: "lịch sử",
    rare: "hiếm", dialectal: "địa phương", poetic: "thơ ca", literary: "văn chương",
    UK: "Anh", US: "Mỹ", Australia: "Úc", Canada: "Canada", Scotland: "Scotland",
    plural: "số nhiều", comparative: "so sánh hơn", superlative: "so sánh nhất",
};
const WARN_TAGS = new Set(["vulgar", "offensive", "taboo", "derogatory"]);
const ARCHAIC_TAGS = new Set(["obsolete", "archaic", "dated", "historical", "rare"]);
const HIDDEN_TAGS = new Set(["form-of", "alt-of", "non-gloss", "error-unknown-tag", "lowercase", "uppercase", "broadly", "strictly", "usually", "often", "chiefly", "especially", "also", "by-ellipsis", "not-comparable", "comparable"]);

const UK_TAGS = new Set(["UK", "Received-Pronunciation", "England", "British"]);
const US_TAGS = new Set(["US", "General-American", "California", "American"]);
const AU_TAGS = new Set(["Australia", "AU"]);
const CA_TAGS = new Set(["Canada", "CA"]);

const RECENT_KEY = "vigdict:recent";
const SAVED_KEY = "vigdict:saved";
const FORM_OF_RE = /^(.+?\bof\s+)([A-Za-z][A-Za-z0-9'’-]{0,40})(.*)$/;
const INITIAL_SENSES = 5;

let currentLookup;
let currentSuggest;
let suggestTimer;
let activeIndex = -1;
let suggestionItems = [];
let neuralTtsReady = false;
let loadedEntries = [];
let activeEntryIndex = 0;

let audioCtx;
let activeSource = null;
let activeAudioEl = null;
let activeButton = null;
let playbackId = 0;
const bufferCache = new Map();

const ttsStatusReady = fetch("/api/tts/status")
    .then(r => (r.ok ? r.json() : { available: false }))
    .then(data => { neuralTtsReady = Boolean(data.available); })
    .catch(() => { neuralTtsReady = false; });

function readList(key) {
    try {
        const parsed = JSON.parse(localStorage.getItem(key) || "[]");
        return Array.isArray(parsed) ? parsed.filter(v => typeof v === "string" && v.trim()) : [];
    } catch {
        return [];
    }
}
function writeList(key, items) {
    try {
        localStorage.setItem(key, JSON.stringify(items));
    } catch {}
}
function isSaved(word) {
    return readList(SAVED_KEY).some(w => w.toLowerCase() === word.toLowerCase());
}
function toggleSaved(word) {
    const saved = readList(SAVED_KEY);
    const next = saved.some(w => w.toLowerCase() === word.toLowerCase())
        ? saved.filter(w => w.toLowerCase() !== word.toLowerCase())
        : [word, ...saved].slice(0, 200);
    writeList(SAVED_KEY, next);
    renderShelf();
    return next.some(w => w.toLowerCase() === word.toLowerCase());
}
function recordRecent(word) {
    const recent = readList(RECENT_KEY).filter(w => w.toLowerCase() !== word.toLowerCase());
    writeList(RECENT_KEY, [word, ...recent].slice(0, 14));
    renderShelf();
}

function add(parent, tag, text, style) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (style) element.className = style;
    parent.append(element);
    return element;
}

function stopPlayback() {
    playbackId++;
    if (activeSource) {
        try { activeSource.onended = null; activeSource.stop(); } catch {}
        activeSource = null;
    }
    if (activeAudioEl) {
        activeAudioEl.pause();
        activeAudioEl = null;
    }
    if (activeButton) {
        activeButton.dataset.playing = "false";
        activeButton.removeAttribute("aria-busy");
        activeButton = null;
    }
}

function normalizeBufferInPlace(audioBuffer) {
    let sumSq = 0;
    let voicedCount = 0;
    let acPeak = 0;

    // 1. Remove DC offset per channel (fixes Wikimedia clips with heavy DC bias like en-uk-tomato).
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

    // 2. Measure true active speech RMS (above 12% of AC peak) to ignore silence & mic clicks.
    const gate = Math.max(acPeak * 0.12, 0.004);
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
        const data = audioBuffer.getChannelData(ch);
        for (let i = 0; i < data.length; i++) {
            const v = data[i];
            if (Math.abs(v) > gate) {
                sumSq += v * v;
                voicedCount++;
            }
        }
    }
    const rms = voicedCount ? Math.sqrt(sumSq / voicedCount) : acPeak * 0.35;
    const gain = Math.min(0.24 / Math.max(rms, 1e-4), 20.0);

    // 3. Apply gain with smooth soft-limiting (tanh) so loud clicks never crush speech volume.
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
        const data = audioBuffer.getChannelData(ch);
        for (let i = 0; i < data.length; i++) {
            const scaled = data[i] * gain;
            data[i] = Math.abs(scaled) <= 0.75 ? scaled : Math.sign(scaled) * (0.75 + 0.22 * Math.tanh((Math.abs(scaled) - 0.75) / 0.22));
        }
    }
    return gain;
}

async function playUrl(url, button) {
    if (activeButton === button && button.dataset.playing === "true") {
        stopPlayback();
        return;
    }
    stopPlayback();
    const id = playbackId;
    const panel = button.closest(".webtop");
    const error = panel?.querySelector(".audio-error") || statusLine;
    error.textContent = "";
    activeButton = button;
    button.setAttribute("aria-busy", "true");
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) {
            const audio = new Audio(url);
            activeAudioEl = audio;
            audio.onended = () => { if (activeButton === button) stopPlayback(); };
            button.removeAttribute("aria-busy");
            button.dataset.playing = "true";
            await audio.play();
            if (id === playbackId) button.dispatchEvent(new Event("audioready"));
            return;
        }
        if (!audioCtx) audioCtx = new Ctx();
        if (audioCtx.state === "suspended") await audioCtx.resume();
        let entry = bufferCache.get(url);
        if (!entry) {
            const response = await fetch(url);
            if (!response.ok) throw new Error("audio fetch failed");
            const raw = await response.arrayBuffer();
            const buffer = await audioCtx.decodeAudioData(raw);
            const gain = normalizeBufferInPlace(buffer);
            if (bufferCache.size > 60) {
                bufferCache.delete(bufferCache.keys().next().value);
            }
            entry = { buffer, gain };
            bufferCache.set(url, entry);
        }
        if (id !== playbackId) return;
        window.__lastPlayback = { url, duration: entry.buffer.duration, gain: entry.gain };
        const source = audioCtx.createBufferSource();
        source.buffer = entry.buffer;
        source.connect(audioCtx.destination);
        activeSource = source;
        button.removeAttribute("aria-busy");
        button.dataset.playing = "true";
        source.onended = () => {
            if (activeSource === source) stopPlayback();
        };
        source.start();
        button.dispatchEvent(new Event("audioready"));
    } catch {
        if (id === playbackId) {
            stopPlayback();
            error.textContent = "Không phát được âm thanh. Kiểm tra kết nối hoặc thử giọng khác.";
        }
    }
}

function navigateTo(word) {
    const clean = word.trim();
    if (!clean) return;
    closeSuggestions();
    history.pushState(null, "", "?" + new URLSearchParams({ q: clean }));
    search();
    window.scrollTo({ top: 0, behavior: "instant" });
}

function syncShellLayout() {
    const shell = document.querySelector(".shell");
    if (!shell) return;
    shell.classList.toggle("full-width", document.body.dataset.view === "home" || Boolean(otherEntriesBox.hidden && shelf.hidden));
}

function renderShelf() {
    const saved = readList(SAVED_KEY);
    const recent = readList(RECENT_KEY);
    shelf.replaceChildren();
    if (!saved.length && !recent.length) {
        shelf.hidden = true;
        syncShellLayout();
        return;
    }
    shelf.hidden = false;
    syncShellLayout();
    if (saved.length) {
        const group = add(shelf, "div", "", "shelf-group");
        add(group, "h3", "Từ đã lưu", "side-title");
        const chips = add(group, "div", "", "chips");
        for (const word of saved.slice(0, 20)) {
            const link = add(chips, "a", word, "chip chip-saved");
            link.href = "?" + new URLSearchParams({ q: word });
        }
    }
    if (recent.length) {
        const group = add(shelf, "div", "", "shelf-group");
        const head = add(group, "div", "", "shelf-head");
        add(head, "h3", "Tra gần đây", "side-title");
        const clear = add(head, "button", "Xóa", "link-btn");
        clear.type = "button";
        clear.onclick = () => {
            if (!confirm("Xóa lịch sử tra từ trên trình duyệt này?")) return;
            writeList(RECENT_KEY, []);
            renderShelf();
        };
        const chips = add(group, "div", "", "chips");
        for (const word of recent.slice(0, 12)) {
            const link = add(chips, "a", word, "chip");
            link.href = "?" + new URLSearchParams({ q: word });
        }
    }
}

function hasAnyTag(sound, set) {
    return (sound.tags || []).some(t => set.has(t));
}

function flagCodeForSound(sound) {
    if (hasAnyTag(sound, UK_TAGS)) return "uk";
    if (hasAnyTag(sound, US_TAGS)) return "us";
    if (hasAnyTag(sound, AU_TAGS)) return "au";
    if (hasAnyTag(sound, CA_TAGS)) return "ca";
    return "other";
}

function renderSyntheticVoice(webtop, word) {
    const key = "vigdict:dictionary-voice";
    let initial;
    try { initial = JSON.parse(localStorage.getItem(key)); } catch {}
    const picker = add(webtop, "div");
    const setStatus = mountVoices(picker, initial, ({ accent, gender }, button) => {
        try { localStorage.setItem(key, JSON.stringify({ accent, gender })); } catch {}
        if (!button) {
            if (picker.contains(activeButton)) stopPlayback();
            return;
        }
        playUrl("/api/tts?" + new URLSearchParams({ v: "4", q: word, accent, gender }), button);
    });
    let requestId = 0;
    async function refresh() {
        const id = ++requestId;
        try {
            const response = await fetch("/api/tts/status?" + new URLSearchParams({ q: word }), { cache: "no-store" });
            if (!response.ok) throw new Error();
            const data = await response.json();
            if (!picker.isConnected || id !== requestId) return;
            const states = new Map();
            for (const v of data.voices || []) {
                const engine = { "kokoro-82m": "Kokoro", "edge-tts": "Microsoft Neural" }[v.source?.engine];
                const cached = engine ? "Đã tải · " + engine : "Đã tải";
                states.set(v.accent + v.gender, v.cached ? cached : v.offline_fallback ? "Có thể tạo ngoại tuyến" : "Cần mạng để tạo");
            }
            setStatus(states, "Chưa rõ trạng thái");
        } catch {
            if (id === requestId) setStatus(new Map(), "Chưa rõ trạng thái");
        }
    }
    picker.addEventListener("audioready", refresh, true);
    refresh();
}

function renderPhonetics(webtop, entry) {
    const sounds = entry.sounds || [];
    const clips = [...new Map(sounds.filter(s => s.local || s.fetch_local)
        .map(s => [s.local || s.fetch_local, s])).values()];
    const ipa = new Map();
    for (const sound of sounds) {
        const region = flagCodeForSound(sound);
        if (sound.ipa && region !== "other" && !ipa.has(region)) ipa.set(region, sound.ipa);
    }
    if (!ipa.size && sounds.some(s => s.ipa)) ipa.set("other", sounds.find(s => s.ipa).ipa);

    const line = add(webtop, "div", "", "pronunciations");
    line.setAttribute("role", "group");
    line.setAttribute("aria-label", "Phiên âm và bản thu người thật");
    const extra = add(webtop, "details", "", "more-ipa");
    add(extra, "summary", "Phiên âm và nguồn phát âm");
    const labels = { uk: "Anh", us: "Mỹ", ca: "Canada", au: "Úc", other: "IPA" };
    function renderClip(parent, sound, region) {
        const tag = (sound.tags || []).join(", ") || sound.note || "Wikimedia";
        const name = region === "other" ? sound.tags?.[0] || sound.note || "Gốc" : labels[region];
        const button = add(parent, "button", name, "human-btn");
        button.type = "button";
        const url = sound.local ? "/media/" + sound.local
            : "/api/wikimedia?" + new URLSearchParams({ word: entry.word, local: sound.fetch_local });
        const state = sound.local ? "Đã tải" : "Cần mạng để tải";
        button.title = "Nghe bản thu người thật · " + tag + " · " + state;
        button.setAttribute("aria-label", button.title);
        button.onclick = () => playUrl(url, button);
        const credit = add(extra, "div", "", "recording-credit");
        const caption = add(credit, "span", tag + " · " + state);
        if (!sound.local) button.addEventListener("audioready", () => {
            caption.textContent = tag + " · Đã tải";
            button.title = "Nghe bản thu người thật · " + tag + " · Đã tải";
            button.setAttribute("aria-label", button.title);
        }, { once: true });
        if (sound.audio) {
            const link = add(credit, "a", "Wikimedia Commons ↗");
            link.href = "https://commons.wikimedia.org/wiki/File:" + encodeURIComponent(sound.audio);
            link.target = "_blank";
            link.rel = "noopener";
        }
    }
    const regions = new Set([...ipa.keys(), ...clips.map(flagCodeForSound)]);
    for (const region of regions) {
        const group = add(line, "div", "", "pronunciation");
        const regional = clips.filter(s => flagCodeForSound(s) === region);
        if (regional.length) renderClip(group, regional[0], region);
        else add(group, "strong", labels[region]);
        if (ipa.has(region)) add(group, "span", ipa.get(region));
        for (const sound of regional.slice(1)) renderClip(extra, sound, region);
    }
    if (!regions.size) line.remove();
    const used = new Set(ipa.values());
    const variants = new Set(sounds.filter(s => s.ipa && !used.has(s.ipa))
        .map(s => [s.ipa, (s.tags || []).slice(0, 2).join(", ")].filter(Boolean).join(" · ")));
    for (const text of variants) add(extra, "p", text);
    if (neuralTtsReady) {
        renderSyntheticVoice(webtop, entry.word);
        add(extra, "p", "Giọng tổng hợp có thể đọc sai từ đồng hình. Hãy đối chiếu từ loại, phiên âm và bản thu người thật khi có.");
    }
    if (extra.children.length > 1) webtop.append(extra);
    else extra.remove();
    add(webtop, "p", "", "audio-error").setAttribute("role", "alert");
}

function pickConciseExamples(examples) {
    if (!examples || !examples.length) return [];
    // Prefer modern, clean single-line examples (<= 140 chars) over archaic multi-line quotes.
    return [...examples].sort((a, b) => {
        const score = text => {
            let s = 0;
            if (text.includes("\n")) s += 200;
            if (text.length > 150) s += 150;
            if (text.length < 12) s += 40;
            return s + Math.abs(text.length - 65);
        };
        return score(a) - score(b);
    });
}

function appendGloss(container, sense) {
    const glosses = sense.glosses || [];
    // When Wiktionary nests [parent, child], show the more specific child or clean join.
    const text = glosses.length > 1 && glosses[1].length >= 12
        ? `${glosses[0]} — ${glosses[1]}`
        : glosses.join(" › ");
    if ((sense.tags || []).includes("form-of")) {
        const lemma = sense.form_of?.[0]?.word;
        if (lemma) {
            container.append(document.createTextNode(text + " · "));
            const link = add(container, "a", "Tra " + lemma, "lemma-link");
            link.href = "?" + new URLSearchParams({ q: lemma });
            return;
        }
        const match = FORM_OF_RE.exec(text);
        if (match) {
            container.append(document.createTextNode(match[1]));
            const link = add(container, "a", match[2], "lemma-link");
            link.href = "?" + new URLSearchParams({ q: match[2] });
            if (match[3]) container.append(document.createTextNode(match[3]));
            return;
        }
    }
    container.append(document.createTextNode(text));
}

function renderSenseItem(list, sense, number) {
    const li = add(list, "li", "", "sense-item");
    add(li, "span", String(number), "sense-num");
    const body = add(li, "div", "", "sense-body");

    const visibleTags = (sense.tags || [])
        .filter(t => !HIDDEN_TAGS.has(t))
        .slice(0, 3);
    if (visibleTags.length) {
        const tagWrap = add(body, "span", "", "sense-tags");
        for (const t of visibleTags) {
            const cls = WARN_TAGS.has(t) ? "tag-badge warn" : "tag-badge";
            add(tagWrap, "span", TAG_VI[t] || t, cls);
        }
    }

    const defSpan = add(body, "span", "", "def-text");
    appendGloss(defSpan, sense);

    if (sense.vi?.length) add(body, "p", [...new Set(sense.vi.map(t => t.word))].join(", "), "sense-vi");
    const ordered = pickConciseExamples(sense.examples);
    if (ordered.length) {
        renderExample(body, ordered[0], sense);
    }
    if (ordered.length > 1) {
        const details = add(body, "details", "", "extra-ex");
        add(details, "summary", `Thêm ${ordered.length - 1} ví dụ`);
        for (const ex of ordered.slice(1, 5)) {
            renderExample(details, ex, sense);
        }
    }
}

function renderTranslationContexts(card, entry) {
    const mapped = new Set((entry.senses || []).flatMap(s => (s.vi || []).map(t => JSON.stringify(t))));
    const groups = new Map();
    for (const t of entry.vi || []) {
        if (mapped.has(JSON.stringify(t))) continue;
        const label = t.sense || "Chưa có nhãn ngữ cảnh trong nguồn";
        if (!groups.has(label)) groups.set(label, new Set());
        groups.get(label).add(t.word);
    }
    if (!groups.size) return;
    const box = add(card, "details", "", "translation-contexts");
    add(box, "summary", "Bản dịch tiếng Việt theo ngữ cảnh (" + groups.size + ")");
    const list = add(box, "dl");
    for (const [label, words] of groups) {
        add(list, "dt", label);
        add(list, "dd", [...words].join(", "));
    }
}

function renderExample(parent, text, sense) {
    const detail = (sense.example_details || []).find(ex => ex.text === text);
    const box = add(parent, "blockquote", "", "sense-example");
    add(box, "span", text, "example");
    if (detail?.translation) add(box, "span", detail.translation, "example-translation");
    if (detail?.ref) add(box, "cite", detail.ref);
}

function entryTabLabel(entry, entries) {
    const base = POS_VI[entry.pos] || entry.pos || "Mục từ";
    const sameWordPos = entries.filter(e => e.word === entry.word && e.pos === entry.pos);
    const samePos = entries.filter(e => e.pos === entry.pos);
    let label = base;
    if (samePos.length > 1 && entry.word !== entries[0].word) {
        label = `${base} (${entry.word})`;
    } else if (sameWordPos.length > 1) {
        const num = sameWordPos.indexOf(entry) + 1;
        if (num > 1) label = `${base} ${num}`;
    }
    return label;
}

function activateEntry(index) {
    activeEntryIndex = index;
    stopPlayback();
    renderEntrySelectors();
    renderActiveEntry();
    if (currentLookup) showSearchHelp(input.value.trim(), currentLookup.signal, true);
    posTabs.children[index]?.focus({ preventScroll: true });
}

function renderEntrySelectors() {
    posTabs.replaceChildren();
    otherEntriesBox.replaceChildren();
    if (loadedEntries.length <= 1) {
        posTabs.hidden = true;
        otherEntriesBox.hidden = true;
        return;
    }
    posTabs.hidden = false;
    otherEntriesBox.hidden = false;

    add(otherEntriesBox, "h3", "Từ loại & mục khác", "side-title");
    const sideList = add(otherEntriesBox, "ul", "", "side-list");

    loadedEntries.forEach((entry, idx) => {
        const label = entryTabLabel(entry, loadedEntries);
        const count = (entry.senses || []).length;
        const selected = idx === activeEntryIndex;

        const tab = add(posTabs, "button", "", "pos-tab");
        tab.type = "button";
        tab.role = "tab";
        tab.id = "pos-tab-" + idx;
        tab.tabIndex = selected ? 0 : -1;
        tab.setAttribute("aria-controls", "word-panel");
        tab.setAttribute("aria-selected", String(selected));
        add(tab, "span", label);
        if (count) add(tab, "span", `(${count})`, "count");
        tab.onclick = () => {
            activateEntry(idx);
        };

        tab.addEventListener("keydown", event => {
            let next;
            if (event.key === "ArrowRight") next = (idx + 1) % loadedEntries.length;
            else if (event.key === "ArrowLeft") next = (idx - 1 + loadedEntries.length) % loadedEntries.length;
            else if (event.key === "Home") next = 0;
            else if (event.key === "End") next = loadedEntries.length - 1;
            else return;
            event.preventDefault();
            activateEntry(next);
        });

        const li = add(sideList, "li");
        const sideBtn = add(li, "button", "", "side-entry-btn");
        sideBtn.type = "button";
        sideBtn.setAttribute("aria-current", String(selected));
        add(sideBtn, "span", `${entry.word} · ${label}`);
        add(sideBtn, "small", count ? `${count} nghĩa` : "");
        sideBtn.onclick = () => {
            activateEntry(idx);
        };
    });
}

function renderActiveEntry() {
    results.replaceChildren();
    const entry = loadedEntries[activeEntryIndex];
    if (!entry) return;
    updatePageMetadata(entry);

    const card = add(results, "article", "", "entry-card");
    if (loadedEntries.length > 1) {
        card.id = "word-panel";
        card.setAttribute("role", "tabpanel");
        card.setAttribute("aria-labelledby", "pos-tab-" + activeEntryIndex);
    }
    const webtop = add(card, "div", "", "webtop");
    const head = add(webtop, "div", "", "word-head");
    const title = add(head, "div", "", "word-title");
    add(title, "h1", entry.word).lang = "en";
    if (entry.pos) {
        add(title, "span", POS_VI[entry.pos] || entry.pos, "pos-pill");
    }

    const saved = isSaved(entry.word);
    const wordActions = add(head, "div", "", "word-actions");
    const saveBtn = add(wordActions, "button", saved ? "Đã lưu" : "Lưu từ", "save-btn");
    saveBtn.type = "button";
    saveBtn.setAttribute("aria-pressed", String(saved));
    saveBtn.onclick = () => {
        const nowSaved = toggleSaved(entry.word);
        saveBtn.textContent = nowSaved ? "Đã lưu" : "Lưu từ";
        saveBtn.setAttribute("aria-pressed", String(nowSaved));
    };

    const shareStatus = add(webtop, "p", "", "share-status");
    shareStatus.setAttribute("role", "status");
    const share = add(wordActions, "button", "Chia sẻ từ", "share-btn");
    share.type = "button";
    share.title = "Chia sẻ từ";
    share.setAttribute("aria-label", share.title);
    share.onclick = () => shareWord(entry, shareStatus);
    const preview = add(wordActions, "a", "Xem ảnh", "share-preview");
    preview.href = "/og.png?" + new URLSearchParams({ v: "3", q: entry.word });
    preview.title = "Xem ảnh chia sẻ";
    preview.target = "_blank";
    preview.rel = "noopener";
    preview.setAttribute("aria-label", "Xem ảnh chia sẻ của từ " + entry.word);

    renderPhonetics(webtop, entry);

    renderTranslationContexts(card, entry);
    add(card, "h2", "Nghĩa và ví dụ", "senses-heading");

    // Separate modern senses vs archaic/obsolete/rare senses so long verbs/adjs stay clean.
    const allSenses = entry.senses || [];
    const modern = [];
    const archaic = [];
    for (const s of allSenses) {
        const isArchaic = (s.tags || []).some(t => ARCHAIC_TAGS.has(t));
        if (isArchaic) archaic.push(s);
        else modern.push(s);
    }
    const primary = modern.length ? modern : archaic;
    const secondary = modern.length ? archaic : [];

    let expanded = false;
    let filterText = "";

    const sensesWrap = add(card, "div");

    if (primary.length > 8) {
        const tools = add(card, "div", "", "sense-tools");
        add(tools, "span", `Hiển thị ngắn gọn (${primary.length} nghĩa chính)`, "sense-summary");
        const filterInput = add(tools, "input", "", "sense-filter");
        filterInput.type = "search";
        filterInput.name = "sense";
        filterInput.autocomplete = "off";
        filterInput.placeholder = "Lọc nhanh nghĩa…";
        filterInput.setAttribute("aria-label", "Lọc nhanh nghĩa trong mục từ này");
        filterInput.addEventListener("input", () => {
            filterText = filterInput.value.trim().toLowerCase();
            drawSenses();
        });
        card.insertBefore(tools, sensesWrap);
    }

    function drawSenses() {
        sensesWrap.replaceChildren();
        const filtered = filterText
            ? primary.filter(s =>
                (s.glosses || []).some(g => g.toLowerCase().includes(filterText)) ||
                (s.examples || []).some(e => e.toLowerCase().includes(filterText))
            )
            : primary;

        if (!filtered.length) {
            add(sensesWrap, "p", "Không có nghĩa nào khớp bộ lọc.", "sense-summary");
            return;
        }

        const limit = (expanded || filterText) ? filtered.length : Math.min(INITIAL_SENSES, filtered.length);
        const list = add(sensesWrap, "ol", "", "sense-list");
        for (let i = 0; i < limit; i++) {
            renderSenseItem(list, filtered[i], i + 1);
        }

        const remaining = filtered.length - limit;
        if (remaining > 0) {
            const moreBtn = add(sensesWrap, "button", `Xem thêm ${remaining} nghĩa khác`, "expand-btn");
            moreBtn.type = "button";
            moreBtn.onclick = () => {
                expanded = true;
                drawSenses();
            };
        } else if (expanded && !filterText && filtered.length > INITIAL_SENSES) {
            const lessBtn = add(sensesWrap, "button", "Thu gọn lại", "expand-btn");
            lessBtn.type = "button";
            lessBtn.onclick = () => {
                expanded = false;
                drawSenses();
            };
        }
    }

    drawSenses();

    if (secondary.length) {
        const archBox = add(card, "details", "", "archaic-box");
        add(archBox, "summary", `Nghĩa cổ / ít dùng (${secondary.length})`);
        const archList = add(archBox, "ol", "", "sense-list");
        secondary.forEach((s, i) => renderSenseItem(archList, s, i + 1));
    }

    add(card, "p", "Bản dịch được giữ theo ngữ cảnh trong Wiktionary.", "source-note");
    const foot = add(card, "div", "", "entry-footer");
    add(foot, "span", `${allSenses.length} nghĩa trong Wiktionary`);
    const refs = add(foot, "div", "", "ext-refs");
    const slug = encodeURIComponent(entry.word.toLowerCase().replace(/\s+/g, "-"));
    const cambridge = add(refs, "a", "Cambridge ↗");
    cambridge.href = "https://dictionary.cambridge.org/dictionary/english/" + slug;
    cambridge.target = "_blank";
    cambridge.rel = "noopener";
    const oxford = add(refs, "a", "Oxford ↗");
    oxford.href = "https://www.oxfordlearnersdictionaries.com/definition/english/" + slug;
    oxford.target = "_blank";
    oxford.rel = "noopener";
    const source = add(refs, "a", "Wiktionary ↗");
    source.href = "https://en.wiktionary.org/wiki/" + encodeURIComponent(entry.word) + "#English";
    source.target = "_blank";
    source.rel = "noopener";
}

const DAILY_WORDS = [
    { word: "resilient", pos: "Tính từ", ipa: "/rɪˈzɪl.i.ənt/", vi: "kiên cường, mau phục hồi", ex: "Children are often remarkably resilient in new environments." },
    { word: "meticulous", pos: "Tính từ", ipa: "/məˈtɪk.jə.ləs/", vi: "tỉ mỉ, kỹ lưỡng", ex: "She keeps meticulous notes during every listening session." },
    { word: "serendipity", pos: "Danh từ", ipa: "/ˌser.ənˈdɪp.ə.ti/", vi: "cơ duyên may mắn tình cờ", ex: "Finding that rare book in a small shop was pure serendipity." },
    { word: "eloquent", pos: "Tính từ", ipa: "/ˈel.ə.kwənt/", vi: "hùng hồn, giàu sức thuyết phục", ex: "His brief speech was calm, clear, and deeply eloquent." },
    { word: "pragmatic", pos: "Tính từ", ipa: "/præɡˈmæt.ɪk/", vi: "thực tế, thực dụng tích cực", ex: "We need a pragmatic solution that works within our schedule." },
    { word: "perspective", pos: "Danh từ", ipa: "/pəˈspek.tɪv/", vi: "góc nhìn, quan điểm", ex: "Learning another language gives you a fresh perspective on culture." },
    { word: "momentum", pos: "Danh từ", ipa: "/məˈmen.təm/", vi: "đà phát triển, động lực", ex: "Daily ten-minute practice builds steady momentum over time." },
    { word: "articulate", pos: "Tính từ", ipa: "/ɑːˈtɪk.jə.lət/", vi: "diễn đạt rõ ràng, lưu loát", ex: "An articulate speaker chooses simple words with precision." },
    { word: "sustainable", pos: "Tính từ", ipa: "/səˈsteɪ.nə.bəl/", vi: "bền vững, duy trì lâu dài", ex: "Short daily study habits are more sustainable than cramming." },
    { word: "authentic", pos: "Tính từ", ipa: "/ɔːˈθen.tɪk/", vi: "chân thực, nguyên bản", ex: "Listening to authentic dialogues trains your ear for natural rhythm." },
];

const EXPLORE_GROUPS = [
    { label: "Động từ đa nghĩa", words: ["run", "set", "take", "make", "break"] },
    { label: "Đời sống & Giao tiếp", words: ["picnic", "recycle", "schedule", "journey", "opportunity"] },
    { label: "Học thuật & Viết luận", words: ["resilient", "meticulous", "perspective", "sustainable", "phenomenon"] },
];

function readLptdStats() {
    try {
        const prog = JSON.parse(localStorage.getItem("vigdict:lptd-progress") || "{}");
        let practicedUnits = 0;
        let masteredSentences = 0;
        for (const scores of Object.values(prog)) {
            if (scores && typeof scores === "object") {
                const vals = Object.values(scores);
                if (vals.length) practicedUnits++;
                masteredSentences += vals.filter(s => s >= 85).length;
            }
        }
        return { practicedUnits, masteredSentences };
    } catch {
        return { practicedUnits: 0, masteredSentences: 0 };
    }
}

function renderWelcome(signal) {
    posTabs.hidden = true;
    otherEntriesBox.hidden = true;
    syncShellLayout();
    results.replaceChildren(document.querySelector("#home-template").content.cloneNode(true));
    document.querySelector("[data-focus-search]").onclick = () => {
        input.focus({ preventScroll: false });
        input.select();
    };

    const day = new Date();
    const dayIndex = Math.floor(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) / 86400000) % DAILY_WORDS.length;
    const word = DAILY_WORDS[dayIndex];
    const card = document.querySelector("#home-word");
    add(card, "p", "Từ vựng hôm nay", "home-word-label");
    const heading = add(card, "h2");
    const link = add(heading, "a", word.word);
    link.href = "?" + new URLSearchParams({ q: word.word });
    add(card, "p", word.pos + " · " + word.ipa, "home-word-ipa");
    add(card, "p", word.vi, "home-word-meaning");
    add(card, "p", word.ex, "home-word-example").lang = "en";
    const actions = add(card, "div", "", "home-word-actions");
    const listen = add(actions, "button", "Nghe phát âm", "wod-play");
    listen.type = "button";
    listen.dataset.label = "Nghe phát âm";
    listen.onclick = () => playUrl("/api/tts?" + new URLSearchParams({ v: "4", q: word.word, accent: "uk", gender: "f" }), listen);
    const more = add(actions, "a", "Xem mục từ ↗");
    more.href = link.getAttribute("href");
    const groups = document.querySelector("#home-word-groups");
    for (const group of EXPLORE_GROUPS) {
        const column = add(groups, "div", "", "explore-row");
        add(column, "h3", group.label, "explore-label");
        const words = add(column, "div", "", "chips");
        for (const word of group.words) {
            const chip = add(words, "a", word, "chip");
            chip.href = "?" + new URLSearchParams({ q: word });
        }
    }
    renderHomeProgress(signal);
}

function addContinueCard(parent, title, text, href, action) {
    const card = add(parent, "article", "", "continue-card");
    add(card, "h3", title);
    add(card, "p", text);
    const link = add(card, "a", action, "learning-link");
    link.href = href;
}

async function renderHomeProgress(signal) {
    const section = document.querySelector("#home-continue");
    const grid = document.querySelector("#home-progress");
    const saved = readList(SAVED_KEY);
    const recent = readList(RECENT_KEY);
    if (recent.length || saved.length) {
        const word = recent[0] || saved[0];
        addContinueCard(grid, word, saved.length + " từ đã lưu · " + recent.length + " từ tra gần đây",
            "?" + new URLSearchParams({ q: word }), "Ôn lại từ ↗");
    }
    let lastUnit;
    try {
        lastUnit = JSON.parse(localStorage.getItem("vigdict:lptd-last-unit") || "null");
    } catch {}
    const { practicedUnits } = readLptdStats();
    if (lastUnit && Number.isInteger(lastUnit.id) && [1, 2, 3, 4].includes(lastUnit.book) && typeof lastUnit.title === "string") {
        addContinueCard(grid, lastUnit.title, "Book " + lastUnit.book + " · Bài nghe gần nhất",
            "/lptd?" + new URLSearchParams({ book: lastUnit.book, unit: lastUnit.id }), "Tiếp tục luyện nghe ↗");
    } else if (practicedUnits) {
        addContinueCard(grid, "Luyện nghe LPTD", "Bạn đã luyện " + practicedUnits + " bài nghe.",
            "/lptd", "Vào luyện nghe ↗");
    }
    section.hidden = !grid.children.length;
    try {
        const response = await fetch("/grammar-lessons.json?v=20261210g1", { signal });
        if (!response.ok) return;
        const lessons = await response.json();
        const scores = JSON.parse(localStorage.getItem("vigdict:grammar:v1") || "{}");
        if (signal.aborted || !Object.keys(scores || {}).length) return;
        const completed = lessons.filter(lesson => scores?.[lesson.id] === lesson.questions.length).length;
        const next = lessons.find(lesson => scores?.[lesson.id] !== lesson.questions.length) || lessons[0];
        addContinueCard(grid, "Ngữ pháp tiếng Anh", completed + "/" + lessons.length + " bài đạt đủ câu đúng.",
            "/grammar#" + next.id, completed === lessons.length ? "Ôn lại ngữ pháp ↗" : "Học tiếp · " + next.title);
        section.hidden = false;
    } catch {}
}

function updatePageMetadata(entry) {
    const url = new URL("/", location.origin);
    const image = new URL("/og.png?v=3", location.origin);
    let title = "Học tiếng Anh cùng vigDict";
    let description = "Tra từ và phát âm, luyện nghe với 160 bài LPTD, học 16 chủ điểm ngữ pháp có bài tập. Lưu từ và theo dõi tiến độ của bạn.";
    if (entry) {
        url.searchParams.set("q", entry.word);
        image.searchParams.set("q", entry.word);
        title = entry.word + " · Nghĩa và phát âm · vigDict";
        description = entry.senses?.[0]?.vi?.[0]?.word || entry.senses?.[0]?.glosses?.[0] || "Tra nghĩa, phiên âm và cách dùng của từ này trên vigDict.";
    } else {
        image.searchParams.set("page", "home");
    }
    description = description.replace(/\s+/g, " ").slice(0, 230);
    document.title = title;
    let canonical = document.querySelector('link[rel="canonical"]');
    if (!canonical) {
        canonical = document.createElement("link");
        canonical.rel = "canonical";
        document.head.append(canonical);
    }
    canonical.href = url.href;
    for (const [name, content] of Object.entries({
        description,
        "og:title": title,
        "og:description": description,
        "og:url": url.href,
        "og:image": image.href,
        "og:image:secure_url": image.href,
        "og:image:alt": title,
        "twitter:title": title,
        "twitter:description": description,
        "twitter:image": image.href,
    })) {
        const attribute = name.startsWith("og:") ? "property" : "name";
        let meta = document.querySelector('meta[' + attribute + '="' + name + '"]');
        if (!meta) {
            meta = document.createElement("meta");
            meta.setAttribute(attribute, name);
            document.head.append(meta);
        }
        meta.content = content;
    }
}

async function shareWord(entry, status) {
    const url = new URL("/", location.origin);
    url.searchParams.set("q", entry.word);
    if (navigator.share) {
        try {
            await navigator.share({ title: entry.word + " · vigDict", url: url.href });
            return;
        } catch (error) {
            if (error.name === "AbortError") return;
        }
    }
    try {
        await navigator.clipboard.writeText(url.href);
        status.textContent = "Đã sao chép link từ “" + entry.word + "”.";
    } catch {
        status.replaceChildren();
        add(status, "span", "Sao chép link này để chia sẻ ");
        const link = add(status, "input");
        link.value = url.href;
        link.readOnly = true;
        link.setAttribute("aria-label", "Link chia sẻ mục từ");
        link.focus();
        link.select();
    }
}

function closeSuggestions() {
    suggestionItems = [];
    activeIndex = -1;
    suggestionsList.replaceChildren();
    suggestionsList.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
}

function setActiveSuggestion(index) {
    const items = suggestionsList.children;
    if (!items.length) return;
    if (activeIndex >= 0 && items[activeIndex]) {
        items[activeIndex].setAttribute("aria-selected", "false");
    }
    activeIndex = index;
    if (activeIndex >= 0 && items[activeIndex]) {
        items[activeIndex].setAttribute("aria-selected", "true");
        input.setAttribute("aria-activedescendant", items[activeIndex].id);
        items[activeIndex].scrollIntoView({ block: "nearest" });
    } else {
        input.removeAttribute("aria-activedescendant");
    }
}

function renderSuggestions(words) {
    suggestionsList.replaceChildren();
    suggestionItems = words;
    activeIndex = -1;
    if (!words.length) {
        closeSuggestions();
        return;
    }
    words.forEach((word, index) => {
        const li = add(suggestionsList, "li", word);
        li.id = "suggestion-" + index;
        li.role = "option";
        li.setAttribute("aria-selected", "false");
        li.addEventListener("mousedown", event => {
            event.preventDefault();
            navigateTo(word);
        });
    });
    suggestionsList.hidden = false;
    input.setAttribute("aria-expanded", "true");
}

async function fetchSuggestions(query, signal) {
    const response = await fetch("/api/suggest?" + new URLSearchParams({ q: query }), { signal });
    if (!response.ok) return [];
    return response.json();
}

function scheduleSuggest() {
    clearTimeout(suggestTimer);
    currentSuggest?.abort();
    const query = input.value.trim();
    if (!query) {
        closeSuggestions();
        return;
    }
    suggestTimer = setTimeout(async () => {
        const controller = new AbortController();
        currentSuggest = controller;
        try {
            const words = await fetchSuggestions(query, controller.signal);
            if (!controller.signal.aborted && document.activeElement === input) {
                renderSuggestions(words);
            }
        } catch {
            if (!controller.signal.aborted) closeSuggestions();
        }
    }, 120);
}

async function showSearchHelp(word, signal, hasEntries) {
    try {
        const response = await fetch("/api/search-help?" + new URLSearchParams({ q: word }), { signal });
        if (!response.ok) return;
        const help = await response.json();
        if (signal.aborted) return;
        const items = hasEntries ? help.lemmas : help.corrections.map(word => ({ word }));
        if (!items.length) return;
        const box = document.createElement("section");
        box.className = "search-help";
        add(box, "h3", hasEntries ? (items.every(item => item.kind === "spelling") ? "Chính tả gợi ý" : "Tra dạng gốc / cách viết khác") : "Bạn có muốn tra");
        for (const item of items) {
            const row = add(box, "div", "", "search-help-item");
            const link = add(row, "a", item.word, "chip");
            link.href = "?" + new URLSearchParams({ q: item.word });
            if (item.description) add(row, "span", item.description);
        }
        results.querySelector(".search-help")?.remove();
        results.prepend(box);
    } catch {}
}

async function search() {
    currentLookup?.abort();
    stopPlayback();
    closeSuggestions();
    const controller = new AbortController();
    currentLookup = controller;
    const signal = controller.signal;
    const word = new URLSearchParams(location.search).get("q")?.trim() || "";
    document.body.dataset.view = word ? "word" : "home";
    results.setAttribute("aria-busy", "false");
    input.value = word;
    loadedEntries = [];
    activeEntryIndex = 0;
    statusLine.textContent = "";
    if (!word) {
        updatePageMetadata();
        renderWelcome(signal);
        return;
    }
    posTabs.hidden = true;
    otherEntriesBox.hidden = true;
    syncShellLayout();
    results.replaceChildren();
    results.setAttribute("aria-busy", "true");
    statusLine.textContent = "Đang tra từ…";
    try {
        const [response] = await Promise.all([
            fetch("/api/lookup?" + new URLSearchParams({ q: word }), { signal }),
            ttsStatusReady,
        ]);
        if (!response.ok) throw new Error();
        const entries = await response.json();
        if (signal.aborted) return;
        results.setAttribute("aria-busy", "false");
        if (!entries.length) {
            updatePageMetadata({ word });
            statusLine.textContent = "Chưa tìm thấy “" + word + "”. Hãy kiểm tra chính tả hoặc chọn một từ gợi ý.";
            await showSearchHelp(word, signal, false);
            return;
        }
        statusLine.textContent = "";
        loadedEntries = entries;
        // Prefer the first entry that actually has definitions.
        const firstWithSenses = entries.findIndex(e => (e.senses || []).length > 0);
        activeEntryIndex = firstWithSenses >= 0 ? firstWithSenses : 0;
        recordRecent(entries[activeEntryIndex].word);
        renderEntrySelectors();
        syncShellLayout();
        renderActiveEntry();
        await showSearchHelp(word, signal, true);
    } catch {
        if (!signal.aborted) {
            results.setAttribute("aria-busy", "false");
            statusLine.textContent = "Chưa tải được mục từ. ";
            const retry = add(statusLine, "button", "Thử lại", "link-btn");
            retry.type = "button";
            retry.onclick = search;
        }
    }
}

form.addEventListener("submit", event => {
    event.preventDefault();
    if (activeIndex >= 0 && suggestionItems[activeIndex]) {
        navigateTo(suggestionItems[activeIndex]);
        return;
    }
    navigateTo(input.value);
});

input.addEventListener("input", scheduleSuggest);
input.addEventListener("keydown", event => {
    if (suggestionsList.hidden || !suggestionItems.length) return;
    if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveSuggestion((activeIndex + 1) % suggestionItems.length);
    } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveSuggestion(activeIndex <= 0 ? suggestionItems.length - 1 : activeIndex - 1);
    } else if (event.key === "Enter" && activeIndex >= 0 && suggestionItems[activeIndex]) {
        event.preventDefault();
        navigateTo(suggestionItems[activeIndex]);
    } else if (event.key === "Escape") {
        event.preventDefault();
        closeSuggestions();
    }
});

document.addEventListener("click", event => {
    if (!event.target.closest("form")) closeSuggestions();
    const link = event.target.closest("a[href^='?q=']");
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    history.pushState(null, "", link.getAttribute("href"));
    search();
    window.scrollTo({ top: 0, behavior: "instant" });
});

document.addEventListener("keydown", event => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || document.activeElement?.isContentEditable) return;
    event.preventDefault();
    input.focus();
    input.select();
});

window.addEventListener("popstate", search);
renderShelf();
search();
