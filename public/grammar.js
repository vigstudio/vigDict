const lessonPane = document.querySelector("#lesson");
const lessonList = document.querySelector("#lesson-list");
const searchInput = document.querySelector("#lesson-search");
const loadStatus = document.querySelector("#load-status");
const progressLine = document.querySelector("#progress");
const STORAGE_KEY = "vigdict:grammar:v1";
const references = {
    a1: ["British Council · Ngữ pháp cơ bản", "https://learnenglish.britishcouncil.org/free-resources/grammar/a1-a2"],
    b1: ["British Council · Ngữ pháp trung cấp", "https://learnenglish.britishcouncil.org/free-resources/grammar/b1-b2"],
    present: ["British Council · Present simple", "https://learnenglish.britishcouncil.org/free-resources/grammar/a1-a2/present-simple"],
    past: ["British Council · Talking about the past", "https://learnenglish.britishcouncil.org/free-resources/grammar/english-grammar-reference/talking-about-past"],
    perfect: ["British Council · Present perfect", "https://learnenglish.britishcouncil.org/free-resources/grammar/b1-b2/present-perfect"],
    nouns: ["British Council · Countable and uncountable nouns", "https://learnenglish.britishcouncil.org/free-resources/grammar/a1-a2/nouns-countable-uncountable"],
    articles: ["British Council · Articles", "https://learnenglish.britishcouncil.org/free-resources/grammar/a1-a2-grammar/articles-a-an-the"],
    conditionals: ["British Council · Conditionals", "https://learnenglish.britishcouncil.org/free-resources/grammar/b1-b2/conditionals-zero-first-second"],
    passive: ["British Council · Passives", "https://learnenglish.britishcouncil.org/free-resources/grammar/b1-b2/passives"],
};
const lessonMenu = document.querySelector("#grammar-menu");
const menuLabel = document.querySelector("#grammar-menu-label");
const mobileLessons = window.matchMedia("(max-width: 800px)");
lessonMenu.open = !mobileLessons.matches;
mobileLessons.addEventListener("change", event => { lessonMenu.open = !event.matches; });
let lessons = [];
let scores = {};
let selected;
let storageAvailable = true;

function add(parent, tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    parent.append(element);
    return element;
}

function readScores() {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
        for (const lesson of lessons) {
            const score = saved?.[lesson.id];
            if (Number.isInteger(score) && score >= 0 && score <= lesson.questions.length) {
                scores[lesson.id] = score;
            }
        }
    } catch {
        scores = {};
    }
}

function updateProgress() {
    const completed = lessons.filter(lesson => scores[lesson.id] === lesson.questions.length).length;
    const meter = document.querySelector("#course-progress");
    meter.max = lessons.length;
    meter.value = completed;
    progressLine.textContent = completed + "/" + lessons.length + " bài hoàn thành · " +
        (storageAvailable ? "Đã lưu trên máy" : "Chưa thể lưu tiến độ");
}

function normalise(text) {
    return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
}

function renderList() {
    lessonList.replaceChildren();
    const query = normalise(searchInput.value.trim());
    const filtered = lessons.filter(lesson =>
        normalise([lesson.title, lesson.group, lesson.summary, ...lesson.rules.map(rule => rule.pattern || "")].join(" ")).includes(query));
    let group;
    for (const lesson of filtered) {
        if (lesson.group !== group) {
            add(lessonList, "h2", lesson.group);
            group = lesson.group;
        }
        const link = add(lessonList, "a", lesson.title, "lesson-link");
        link.href = "#" + lesson.id;
        if (lesson.id === selected?.id) link.setAttribute("aria-current", "page");
        if (scores[lesson.id] === lesson.questions.length) add(link, "small", "Đã hoàn thành");
    }
    if (!filtered.length) add(lessonList, "p", "Chưa tìm thấy bài phù hợp.");
}

function renderQuiz(lesson) {
    const section = add(lessonPane, "section", "", "grammar-quiz");
    add(section, "h3", "Luyện tập");
    add(section, "p", "Chọn một đáp án cho mỗi câu, rồi chấm bài để xem giải thích.");
    const best = add(section, "p");
    if (scores[lesson.id] !== undefined) best.textContent = "Điểm cao nhất đã lưu " + scores[lesson.id] + "/" + lesson.questions.length + ".";
    const form = add(section, "form");
    const questions = lesson.questions.map((question, index) => {
        const fieldset = add(form, "fieldset");
        add(fieldset, "legend", (index + 1) + ". " + question.prompt);
        question.options.forEach((option, optionIndex) => {
            const label = add(fieldset, "label", "", "grammar-option");
            const input = add(label, "input");
            input.type = "radio";
            input.name = "question-" + index;
            input.value = optionIndex;
            add(label, "span", option);
        });
        const feedback = add(fieldset, "p", "", "quiz-feedback");
        feedback.hidden = true;
        return { fieldset, feedback };
    });
    const scoreLine = add(form, "p", "", "quiz-score");
    scoreLine.setAttribute("role", "status");
    const actions = add(form, "div", "", "grammar-actions");
    const submit = add(actions, "button", "Chấm bài");
    submit.type = "submit";
    const reset = add(actions, "button", "Làm lại", "secondary");
    reset.type = "reset";

    form.addEventListener("submit", event => {
        event.preventDefault();
        const answers = new FormData(form);
        const missing = questions.findIndex((question, index) => !answers.has("question-" + index));
        if (missing !== -1) {
            scoreLine.textContent = "Hãy chọn đáp án cho cả " + questions.length + " câu. Câu " + (missing + 1) + " còn trống.";
            questions[missing].fieldset.querySelector("input").focus();
            return;
        }
        let score = 0;
        questions.forEach(({ fieldset, feedback }, index) => {
            const question = lesson.questions[index];
            const correct = Number(answers.get("question-" + index)) === question.correct;
            if (correct) score++;
            feedback.textContent = (correct ? "Đúng. " : "Chưa đúng. Đáp án là “" + question.options[question.correct] + "”. ") + question.explanation;
            feedback.className = "quiz-feedback " + (correct ? "correct" : "incorrect");
            feedback.hidden = false;
            fieldset.disabled = true;
        });
        scores[lesson.id] = Math.max(scores[lesson.id] ?? 0, score);
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(scores));
        } catch {
            storageAvailable = false;
        }
        scoreLine.textContent = "Bạn đúng " + score + "/" + questions.length + " câu. " +
            (score === questions.length ? "Đã hoàn thành bài học." : "Đọc phần giải thích rồi thử lại nhé.");
        best.textContent = "Điểm cao nhất " + scores[lesson.id] + "/" + questions.length + ".";
        submit.disabled = true;
        renderList();
        updateProgress();
    });
    form.addEventListener("reset", () => {
        for (const question of questions) {
            question.fieldset.disabled = false;
            question.feedback.hidden = true;
            question.feedback.textContent = "";
        }
        submit.disabled = false;
        scoreLine.textContent = "";
        questions[0].fieldset.querySelector("input").focus();
    });
}

function showLesson(focus = false) {
    const id = location.hash.slice(1);
    selected = lessons.find(lesson => lesson.id === id) || lessons[0];
    if (id !== selected.id) history.replaceState(null, "", "#" + selected.id);
    lessonPane.replaceChildren();
    add(lessonPane, "div", "Bài " + (lessons.indexOf(selected) + 1) + " / " + lessons.length, "lesson-number");
    const heading = add(lessonPane, "h2", selected.title);
    heading.tabIndex = -1;
    add(lessonPane, "p", selected.summary, "lesson-summary");
    const notation = selected.rules.map(rule => (rule.text || "") + " " + (rule.pattern || "")).join(" ");
    if (/\bV(?:3|-ing)?\b/.test(notation)) {
        const key = add(lessonPane, "div", "", "grammar-key");
        add(key, "strong", "Ký hiệu trong bài");
        add(key, "p", "V là động từ nguyên mẫu. V-ing là dạng thêm -ing. V3 là quá khứ phân từ.");
    }
    add(lessonPane, "h3", "Cách dùng");
    for (const rule of selected.rules) {
        add(lessonPane, "h4", rule.title);
        add(lessonPane, "p", rule.text);
        if (rule.pattern) add(lessonPane, "p", rule.pattern, "grammar-key");
    }
    add(lessonPane, "h3", "Ví dụ");
    for (const [english, vietnamese] of selected.examples) {
        const example = add(lessonPane, "div", "", "grammar-example");
        add(example, "p", english).lang = "en";
        add(example, "p", vietnamese);
    }
    const pitfall = add(lessonPane, "div", "", "grammar-pitfall");
    add(pitfall, "strong", "Dễ nhầm");
    add(pitfall, "p", selected.pitfall);
    renderQuiz(selected);
    const next = lessons[lessons.indexOf(selected) + 1];
    if (next) {
        const link = add(lessonPane, "a", "Bài tiếp theo · " + next.title, "grammar-next");
        link.href = "#" + next.id;
    }
    const source = add(lessonPane, "div", "", "grammar-references");
    add(source, "p", "Bài giải thích, ví dụ và câu hỏi được soạn cho vigDict. Đọc thêm về chủ điểm này tại");
    const [title, url] = references[selected.reference];
    const link = add(source, "a", title);
    link.href = url;
    document.title = selected.title + " · Ngữ pháp vigDict";
    lessonPane.hidden = false;
    menuLabel.textContent = "Bài học · " + selected.title;
    if (focus && window.matchMedia("(max-width: 800px)").matches) lessonMenu.open = false;
    renderList();
    if (focus) heading.focus();
}

searchInput.addEventListener("input", renderList);
window.addEventListener("hashchange", () => {
    if (lessons.length) showLesson(true);
});

async function start() {
    try {
        const response = await fetch("/grammar-lessons.json?v=20261210g1");
        if (!response.ok) throw new Error("Lesson data unavailable");
        lessons = await response.json();
        if (!lessons.length) throw new Error("No lessons");
        readScores();
        updateProgress();
        showLesson();
        loadStatus.textContent = "";
    } catch {
        loadStatus.textContent = "Chưa tải được bài học. ";
        const retry = add(loadStatus, "button", "Thử lại");
        retry.type = "button";
        retry.addEventListener("click", () => {
            loadStatus.textContent = "Đang tải bài học…";
            start();
        });
    }
}
start();
