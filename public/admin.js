const loginCard = document.querySelector("#login-card");
const loginForm = document.querySelector("#login-form");
const loginError = document.querySelector("#login-error");
const passwordInput = document.querySelector("#admin-password");
const logoutBtn = document.querySelector("#logout-btn");
const adminApp = document.querySelector("#admin-app");
const bookTabs = [...document.querySelectorAll(".book-tab")];
const filterInput = document.querySelector("#filter-units");
const editorCard = document.querySelector("#editor-card");
const editorTitle = document.querySelector("#editor-title");
const editorStatus = document.querySelector("#editor-status");
const unitForm = document.querySelector("#unit-form");
const tableHeading = document.querySelector("#table-heading");
const tableCount = document.querySelector("#table-count");
const tbody = document.querySelector("#admin-tbody");

let units = [];
let activeBook = 1;

function add(parent, tag, text, cls) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    parent.append(el);
    return el;
}

async function checkSession() {
    try {
        const r = await fetch("/api/admin/me");
        const data = r.ok ? await r.json() : { authenticated: false };
        if (data.authenticated) {
            showDashboard();
        } else {
            showLogin();
        }
    } catch {
        showLogin();
    }
}

function showLogin() {
    loginCard.hidden = false;
    adminApp.hidden = true;
    logoutBtn.hidden = true;
    if (matchMedia("(pointer: fine)").matches) passwordInput.focus();
}

async function showDashboard() {
    loginCard.hidden = true;
    adminApp.hidden = false;
    logoutBtn.hidden = false;
    await reloadUnits();
}

async function reloadUnits() {
    const r = await fetch("/api/lptd/units");
    units = r.ok ? await r.json() : [];
    renderTable();
}

function renderTable() {
    for (const t of bookTabs) {
        t.setAttribute("aria-pressed", String(Number(t.dataset.book) === activeBook));
    }
    const q = filterInput.value.trim().toLowerCase();
    const list = units.filter(
        u => u.book === activeBook && (!q || u.title.toLowerCase().includes(q) || (u.topic || "").toLowerCase().includes(q))
    );
    tableHeading.textContent = `Book ${activeBook} — Danh sách bài học`;
    tableCount.textContent = `${list.length} bài`;
    tbody.replaceChildren();

    if (!list.length) {
        const empty = add(add(tbody, "tr"), "td", q ? "Không tìm thấy bài phù hợp." : "Chưa có bài trong quyển này.");
        empty.colSpan = 5;
    }
    for (const u of list) {
        const tr = add(tbody, "tr");
        add(tr, "td", `Unit ${String(u.unit_no).padStart(2, "0")}`);
        const tdTitle = add(tr, "td");
        add(tdTitle, "strong", u.title);
        add(tr, "td", u.topic || "—");
        const tdAudio = add(tr, "td");
        add(tdAudio, "span", u.audio_path ? "MP3 gốc" : "AI", u.audio_path ? "unit-tag mp3" : "unit-tag");
        const tdAct = add(tr, "td");
        const acts = add(tdAct, "div", "", "row-actions");

        const editBtn = add(acts, "button", "Sửa", "save-btn");
        editBtn.type = "button";
        editBtn.onclick = () => openEditor(u.id);

        const delBtn = add(acts, "button", "Xóa", "save-btn danger-btn");
        delBtn.type = "button";
        delBtn.onclick = async () => {
            if (!confirm(`Xóa Book ${u.book} · Unit ${u.unit_no} (${u.title})?`)) return;
            const resp = await fetch(`/api/lptd/units/${u.id}`, { method: "DELETE" });
            if (resp.status === 401) return showLogin();
            await reloadUnits();
        };
    }
}

async function openEditor(id = null) {
    editorCard.hidden = false;
    editorStatus.textContent = "";
    unitForm.audio.value = "";
    if (!id) {
        editorTitle.textContent = `Thêm bài mới vào Book ${activeBook}`;
        unitForm.book.value = String(activeBook);
        const maxNo = Math.max(0, ...units.filter(u => u.book === activeBook).map(u => u.unit_no));
        unitForm.unit_no.value = String(Math.min(99, maxNo + 1));
        unitForm.title.value = "";
        unitForm.topic.value = "";
        unitForm.transcript.value = "";
    } else {
        const r = await fetch(`/api/lptd/units/${id}`);
        if (!r.ok) return;
        const full = await r.json();
        editorTitle.textContent = `Sửa Book ${full.book} · Unit ${String(full.unit_no).padStart(2, "0")}`;
        unitForm.book.value = String(full.book);
        unitForm.unit_no.value = String(full.unit_no);
        unitForm.title.value = full.title;
        unitForm.topic.value = full.topic || "";
        unitForm.transcript.value = full.transcript;
    }
    editorCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    loginError.textContent = "";
    const resp = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: passwordInput.value }),
    });
    if (!resp.ok) {
        loginError.textContent = await resp.text();
        return;
    }
    passwordInput.value = "";
    await showDashboard();
});

logoutBtn.onclick = async () => {
    await fetch("/api/admin/logout", { method: "POST" });
    showLogin();
};

for (const tab of bookTabs) {
    tab.onclick = () => {
        activeBook = Number(tab.dataset.book);
        renderTable();
    };
}
filterInput.addEventListener("input", renderTable);
document.querySelector("#new-unit-btn").onclick = () => openEditor(null);
document.querySelector("#close-editor-btn").onclick = () => { editorCard.hidden = true; };

unitForm.addEventListener("submit", async event => {
    event.preventDefault();
    editorStatus.textContent = "Đang lưu…";
    const body = {
        book: Number(unitForm.book.value),
        unit_no: Number(unitForm.unit_no.value),
        title: unitForm.title.value.trim(),
        topic: unitForm.topic.value.trim(),
        transcript: unitForm.transcript.value.trim(),
    };
    const resp = await fetch("/api/lptd/units", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    if (resp.status === 401) return showLogin();
    if (!resp.ok) {
        editorStatus.textContent = "Lỗi: " + (await resp.text());
        return;
    }
    const saved = await resp.json();
    const file = unitForm.audio.files?.[0];
    if (file) {
        editorStatus.textContent = "Đang tải tệp âm thanh…";
        const ext = (file.name.split(".").pop() || "mp3").toLowerCase();
        const up = await fetch(`/api/lptd/units/${saved.id}/audio`, {
            method: "POST",
            headers: { "Content-Type": file.type || "audio/mpeg", "x-audio-ext": ext },
            body: await file.arrayBuffer(),
        });
        if (!up.ok) {
            editorStatus.textContent = "Lỗi tải âm thanh: " + (await up.text());
            return;
        }
    }
    editorCard.hidden = true;
    activeBook = saved.book;
    await reloadUnits();
});

checkSession();
