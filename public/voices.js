const ACCENTS = [
    { code: "us", name: "Mỹ" },
    { code: "uk", name: "Anh" },
    { code: "in", name: "Ấn Độ" },
    { code: "au", name: "Úc" },
];

// Oxford's media filenames follow a convention, not a guaranteed API.
// Only try the first recording. Never infer a part of speech from its index.
function oxfordRecording(word, region) {
    const slug = word.trim().toLowerCase();
    if (!/^[a-z]+(?:-[a-z]+)*$/.test(slug)) return null;
    const prefix = slug.padEnd(5, "_");
    const directory = [prefix[0], prefix.slice(0, 3), prefix.slice(0, 5)].join("/");
    const suffix = region === "uk" ? "gb" : "us";
    return "https://www.oxfordlearnersdictionaries.com/media/english/" +
        region + "_pron/" + directory + "/" + slug + "__" + suffix + "_1.mp3";
}

let oxfordPlayback = null;

function stopOxford() {
    if (!oxfordPlayback) return;
    const { audio, button, timer } = oxfordPlayback;
    oxfordPlayback = null;
    clearTimeout(timer);
    audio.onplaying = audio.onended = audio.onerror = null;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    button.removeAttribute("aria-busy");
    button.dataset.playing = "false";
}

function renderOxford(parent, word, stopOtherAudio, rate = () => 1) {
    const row = add(parent, "div", "", "oxford-row");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "Bản thu trực tuyến từ Oxford");
    const link = add(row, "a", "Oxford ↗");
    link.href = "https://www.oxfordlearnersdictionaries.com/search/english/?" + new URLSearchParams({ q: word });
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = "Mở mục từ trên Oxford Learner’s Dictionaries";
    if (!oxfordRecording(word, "uk")) {
        link.textContent = "Tra phát âm trên Oxford ↗";
        return;
    }
    const feedback = document.createElement("span");
    feedback.className = "oxford-feedback";
    feedback.setAttribute("role", "status");
    for (const [region, label] of [["uk", "Anh"], ["us", "Mỹ"]]) {
        const button = add(row, "button", label, "oxford-play");
        button.type = "button";
        button.dataset.region = region;
        button.title = "Nghe “" + word + "” trên Oxford · Giọng " + label + " · Bản đọc đầu tiên";
        button.setAttribute("aria-label", button.title);
        button.onclick = () => {
            if (oxfordPlayback?.button === button) return stopOxford();
            stopOtherAudio();
            feedback.textContent = "";
            // Cross-origin playback only. Do not fetch, decode or cache the MP3 in vigDict.
            const audio = new Audio();
            const fail = () => {
                if (oxfordPlayback?.audio !== audio) return;
                stopOxford();
                feedback.textContent = "Không phát được. Mở Oxford ↗ để kiểm tra.";
            };
            oxfordPlayback = { audio, button, timer: setTimeout(fail, 15000) };
            button.setAttribute("aria-busy", "true");
            audio.onplaying = () => {
                if (oxfordPlayback?.audio !== audio) return;
                clearTimeout(oxfordPlayback.timer);
                button.removeAttribute("aria-busy");
                button.dataset.playing = "true";
            };
            audio.onended = () => {
                if (oxfordPlayback?.audio === audio) stopOxford();
            };
            audio.onerror = fail;
            audio.src = oxfordRecording(word, region);
            audio.defaultPlaybackRate = audio.playbackRate = rate();
            audio.play().catch(fail);
        };
    }
    add(row, "small", "Bản đọc đầu tiên", "oxford-note");
    row.append(feedback);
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
    } else if (code === "ca") {
        el("rect", { width: "24", height: "16", fill: "#fff" });
        el("rect", { width: "6", height: "16", fill: "#d80621" });
        el("rect", { x: "18", width: "6", height: "16", fill: "#d80621" });
        el("path", { d: "M12,3.2 L13.4,6.4 L16,5.8 L14.6,8.8 L16.2,9.8 L12.6,10.2 L12.5,12.8 L11.5,12.8 L11.4,10.2 L7.8,9.8 L9.4,8.8 L8,5.8 L10.6,6.4 Z", fill: "#d80621" });
    } else {
        el("rect", { width: "24", height: "16", fill: "#dfe7f2" });
        el("circle", { cx: "12", cy: "8", r: "4.5", fill: "none", stroke: "#3b5978", "stroke-width": "1.4" });
    }
    return svg;
}

// Both players use the same controls but remember their preferences independently.
function mountVoices(container, initial, onChange) {
    const group = (label, style) => {
        const el = add(container, "div", "", style);
        el.setAttribute("role", "group");
        el.setAttribute("aria-label", label);
        return el;
    };
    const genders = { m: "Nam", f: "Nữ" };
    const pref = {
        gender: initial?.gender === "f" ? "f" : "m",
        accent: ACCENTS.some(a => a.code === initial?.accent) ? initial.accent : "us",
    };
    container.classList.add("voice-picker");
    add(container, "strong", "Giọng tổng hợp", "voice-title");
    const toggle = group("Chọn giọng", "voice-toggle");
    const regions = group("Nghe theo vùng", "voice-regions");
    const status = add(container, "div", "", "voice-status");
    status.setAttribute("role", "status");
    const choices = new Map();
    let availability = new Map();
    let fallback = "Đang kiểm tra…";

    function update() {
        for (const button of toggle.children) {
            button.setAttribute("aria-pressed", String(pref.gender === button.value));
        }
        for (const { code, name } of ACCENTS) {
            const button = choices.get(code);
            const state = availability.get(code + pref.gender) || fallback;
            const label = "Nghe giọng " + genders[pref.gender].toLowerCase() + " · " + name;
            button.dataset.gender = pref.gender;
            button.title = state ? label + " · " + state : label;
            button.setAttribute("aria-label", button.title);
            const current = pref.accent === code;
            button.setAttribute("aria-pressed", String(current));
            if (current) status.textContent = state ? name + " · " + state : "";
        }
    }
    for (const [value, name] of Object.entries(genders)) {
        const btn = add(toggle, "button", name);
        btn.type = "button";
        btn.value = value;
        btn.onclick = () => {
            if (pref.gender === value) return;
            pref.gender = value;
            update();
            onChange({ ...pref }, null);
        };
    }
    for (const { code, name } of ACCENTS) {
        const btn = add(regions, "button", "", "flag-btn");
        btn.type = "button";
        btn.dataset.accent = code;
        btn.append(makeFlagSvg(code));
        add(btn, "span", name);
        choices.set(code, btn);
        btn.onclick = () => {
            pref.accent = code;
            update();
            onChange({ ...pref }, btn);
        };
    }
    update();
    return (states, defaultMessage = "") => {
        fallback = defaultMessage;
        availability = states;
        update();
    };
}
