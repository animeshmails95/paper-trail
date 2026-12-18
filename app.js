/* =========================================================
   Paper Trail — the "brain" of the page (JavaScript)

   How it works, in 4 steps:
   1. You drop in photos + handwriting  -> we shrink them so they upload fast
   2. We ask the AI (Claude) to look at them and describe them as JSON
      (a tidy list: title, captions, notes, sticker ideas, colours)
   3. We take that JSON and place everything on two paper pages
   4. You can drag, tilt, edit and print the result
   ========================================================= */

const MAX_PHOTOS = 6;
const MAX_NOTES = 3;
const KEY_STORAGE = "paperTrailKey"; // where the API key is kept in *this* browser only
const PAGE_W = 520;
const PAGE_H = 700;

// "state" = everything the page currently remembers
const state = {
  photos: [], // each one: { url } (a shrunk picture, stored as text)
  notes: [],
  analysis: null,
  seed: 0,
};

const $ = (id) => document.getElementById(id);

/* ---------------------------------------------------------
   STEP 1 — getting the pictures in
   --------------------------------------------------------- */

// Shrinks a picture so the longest side is at most `max` pixels.
// Smaller pictures = faster upload and cheaper AI.
function shrinkImage(file, max = 1200) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve({ url: canvas.toDataURL("image/jpeg", 0.85), w: canvas.width, h: canvas.height });
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

async function addFiles(files, list, limit, thumbsEl, max) {
  for (const file of files) {
    if (!file.type.startsWith("image/") || list.length >= limit) continue;
    list.push(await shrinkImage(file, max));
  }
  thumbsEl.innerHTML = list.map((p) => `<img src="${p.url}" alt="">`).join("");
}

// Makes a box clickable + accepts files dragged onto it
function setupDrop(boxId, inputId, list, limit, thumbsId, max) {
  const box = $(boxId), input = $(inputId), thumbs = $(thumbsId);
  box.addEventListener("click", () => input.click());
  input.addEventListener("change", () => addFiles(input.files, list, limit, thumbs, max));
  box.addEventListener("dragover", (e) => { e.preventDefault(); box.classList.add("over"); });
  box.addEventListener("dragleave", () => box.classList.remove("over"));
  box.addEventListener("drop", (e) => {
    e.preventDefault();
    box.classList.remove("over");
    addFiles(e.dataTransfer.files, list, limit, thumbs, max);
  });
}

/* ---------------------------------------------------------
   STEP 2 — asking the AI
   --------------------------------------------------------- */

// The exact "shape" of answer we want back. The AI must fill in every field.
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "date_label", "theme_color", "tape_colors", "photos", "notes", "labels", "stickers", "handwriting_transcript"],
  properties: {
    title: { type: "string", description: "1-2 word title for the spread, usually the place or theme, e.g. NORWAY" },
    date_label: { type: "string", description: "Month and year if you can tell, e.g. 'September 2022', else a short phrase like 'Summer days'" },
    theme_color: { type: "string", description: "A muted hex colour that suits the photos, used for the page border, e.g. #4f6b4a" },
    tape_colors: { type: "array", items: { type: "string" }, description: "3 soft pastel hex colours for washi tape" },
    photos: {
      type: "array",
      description: "One entry per photo, in the same order they were given",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["caption", "sticker"],
        properties: {
          caption: { type: "string", description: "2-4 word handwritten-style caption" },
          sticker: { type: "string", description: "One emoji that fits this photo" },
        },
      },
    },
    notes: {
      type: "array",
      items: { type: "string" },
      description: "3-4 short journal notes (1-3 sentences each), first person, warm and specific to what is seen and written",
    },
    labels: { type: "array", items: { type: "string" }, description: "2 one-word labels, like place names or a vibe, e.g. 'Oslo', 'vanlife'" },
    stickers: { type: "array", items: { type: "string" }, description: "5 emoji stickers that match the trip or day" },
    handwriting_transcript: { type: "string", description: "Exact transcription of any handwriting, or empty string" },
  },
};

const SYSTEM_PROMPT = `You are a warm, creative scrapbook-journal maker.
You will see a person's photos and, sometimes, photos of their own handwritten notes.
Look closely: places, landmarks, food, weather, people's mood, signs, season.
If there is handwriting, transcribe it exactly and build the journal notes mostly from what they wrote, keeping their voice and language.
If there is no handwriting, write short notes as if the person wrote them, based only on what the photos show. Don't invent names of people.
Keep everything short: it has to fit on a journal page.`;

async function askClaude(key) {
  const content = [];
  state.photos.forEach((p, i) => {
    content.push({ type: "text", text: `Photo ${i + 1}:` });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: p.url.split(",")[1] } });
  });
  state.notes.forEach((p, i) => {
    content.push({ type: "text", text: `Handwritten note ${i + 1}:` });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: p.url.split(",")[1] } });
  });
  const extra = $("extraText").value.trim();
  content.push({
    type: "text",
    text: `There are ${state.photos.length} photos and ${state.notes.length} handwritten notes.` +
      (extra ? ` The person adds: "${extra}".` : "") +
      " Make the journal spread details.",
  });

  const body = {
    model: "claude-opus-5-5",
    max_tokens: 8000,
    system: SYSTEM_PROMPT,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    messages: [{ role: "user", content }],
  };

  const send = (withFallback) =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2026-10-21",
        // Tells Anthropic "yes, I know this call comes straight from a browser"
        "anthropic-dangerous-direct-browser-access": "true",
        ...(withFallback ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
      },
      body: JSON.stringify(withFallback ? { ...body, fallbacks: "default" } : body),
    });

  let res = await send(true);
  if (res.status === 400) res = await send(false); // try once more without the optional extra
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `The AI said no (error ${res.status})`);
  if (data.stop_reason === "refusal") throw new Error("The AI couldn't work with these pictures. Try different ones.");
  const text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  return JSON.parse(text);
}

// Used when there is no API key: friendly made-up words so the site still works.
function demoAnalysis() {
  const extra = $("extraText").value.trim();
  const words = extra ? extra.split(/[\s,]+/).filter((w) => w.length > 2) : [];
  const title = words[0] || "Wanderings";
  const captions = ["golden hour", "best day", "look at this!", "tiny adventure", "found it", "slow morning"];
  const stickers = ["🌿", "📍", "☕️", "🗺️", "🌻", "🚐", "⛰️", "🌊"];
  return {
    title,
    date_label: new Date().toLocaleString("en", { month: "long", year: "numeric" }),
    theme_color: "#4f6b4a",
    tape_colors: ["#e9d8a6", "#a8c5b8", "#f2b5a7"],
    photos: state.photos.map((_, i) => ({ caption: captions[i % captions.length], sticker: stickers[i % stickers.length] })),
    notes: [
      extra ? `${extra}.` : "A day I want to remember.",
      "We walked until our feet hurt and it was completely worth it.",
      "Note to self: come back here, and bring snacks.",
      "(Demo mode: add your AI key to get real captions from your photos!)",
    ],
    labels: [title, words[1] || "memories"],
    stickers: stickers.slice(0, 5),
    handwriting_transcript: "",
  };
}

/* ---------------------------------------------------------
   STEP 3 — laying out the pages
   Each page has a few hand-picked "layouts". Numbers are pixels:
   x = from the left, y = from the top, w = width, h = height, r = tilt.
   --------------------------------------------------------- */

const LAYOUTS = {
  left: {
    0: { photos: [], notes: [{ x: 40, y: 190, w: 420 }, { x: 60, y: 380, w: 380, boxed: true }], label: { x: 70, y: 540 }, stickers: [{ x: 400, y: 40 }, { x: 380, y: 300 }, { x: 60, y: 600 }] },
    1: { photos: [{ x: 50, y: 165, w: 300, h: 270, r: -3 }], notes: [{ x: 50, y: 480, w: 320, boxed: true }, { x: 365, y: 200, w: 130 }], label: { x: 300, y: 420 }, stickers: [{ x: 410, y: 40 }, { x: 400, y: 330 }, { x: 420, y: 560 }] },
    2: { photos: [{ x: 30, y: 160, w: 245, h: 225, r: -4 }, { x: 250, y: 345, w: 235, h: 205, r: 3 }], notes: [{ x: 300, y: 170, w: 190 }, { x: 30, y: 430, w: 210, boxed: true }], label: { x: 50, y: 360 }, stickers: [{ x: 410, y: 40 }, { x: 225, y: 140 }, { x: 40, y: 590 }] },
    3: { photos: [{ x: 28, y: 160, w: 225, h: 200, r: -3 }, { x: 285, y: 150, w: 205, h: 225, r: 4 }, { x: 40, y: 400, w: 225, h: 195, r: 2 }], notes: [{ x: 290, y: 420, w: 200, boxed: true }], label: { x: 270, y: 375 }, stickers: [{ x: 420, y: 40 }, { x: 225, y: 365 }, { x: 440, y: 590 }] },
  },
  right: {
    0: { photos: [], notes: [{ x: 50, y: 50, w: 420 }, { x: 70, y: 260, w: 380, boxed: true }, { x: 50, y: 460, w: 420 }], label: { x: 300, y: 400 }, stickers: [{ x: 420, y: 160 }, { x: 60, y: 380 }, { x: 410, y: 580 }] },
    1: { photos: [{ x: 170, y: 40, w: 300, h: 260, r: 3 }], notes: [{ x: 30, y: 60, w: 140 }, { x: 40, y: 350, w: 440 }, { x: 60, y: 500, w: 300, boxed: true }], label: { x: 50, y: 270 }, stickers: [{ x: 40, y: 220 }, { x: 420, y: 320 }, { x: 410, y: 560 }] },
    2: { photos: [{ x: 30, y: 40, w: 250, h: 220, r: -3 }, { x: 260, y: 360, w: 230, h: 215, r: 4 }], notes: [{ x: 300, y: 60, w: 190 }, { x: 30, y: 300, w: 220 }, { x: 40, y: 470, w: 200, boxed: true }], label: { x: 300, y: 260 }, stickers: [{ x: 420, y: 230 }, { x: 230, y: 20 }, { x: 40, y: 600 }] },
    3: { photos: [{ x: 30, y: 40, w: 220, h: 195, r: -3 }, { x: 270, y: 50, w: 215, h: 190, r: 3 }, { x: 250, y: 400, w: 235, h: 195, r: -2 }], notes: [{ x: 30, y: 270, w: 440 }, { x: 30, y: 440, w: 200, boxed: true }], label: { x: 60, y: 600 }, stickers: [{ x: 230, y: 230 }, { x: 440, y: 330 }, { x: 200, y: 560 }] },
  },
};

// A tiny "dice" that gives the same random numbers for the same seed, so Shuffle is repeatable.
function makeRandom(seed) {
  let s = seed * 9301 + 49297;
  return () => ((s = (s * 9301 + 49297) % 233280) / 233280);
}

function el(tag, className, html) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function place(page, node, { x, y, w, h, r = 0 }, mirror) {
  const width = w ?? node.offsetWidth;
  node.style.left = (mirror ? PAGE_W - x - (width || 60) : x) + "px";
  node.style.top = y + "px";
  if (w) node.style.width = w + "px";
  if (h) node.style.height = h + "px";
  node.dataset.rot = mirror ? -r : r;
  node.style.transform = `rotate(${node.dataset.rot}deg)`;
  node.classList.add("item");
  page.appendChild(node);
}

function render(a) {
  const rand = makeRandom(state.seed);
  const jitter = (n) => (rand() - 0.5) * n;
  const left = $("pageLeft"), right = $("pageRight");
  left.innerHTML = ""; right.innerHTML = "";
  $("book").style.setProperty("--theme", a.theme_color || "#4f6b4a");

  const tapes = a.tape_colors?.length ? a.tape_colors : ["#e9d8a6", "#a8c5b8", "#f2b5a7"];
  const photos = state.photos.map((p, i) => ({ ...p, ...(a.photos?.[i] || {}) }));
  if (state.seed) photos.sort(() => rand() - 0.5);

  // Split photos between the two pages
  const nLeft = Math.min(3, Math.ceil(photos.length / 2));
  const groups = { left: photos.slice(0, nLeft), right: photos.slice(nLeft, nLeft + 3) };

  // Notes: what the AI wrote. Their own handwriting scraps go on the right page.
  const notes = [...(a.notes || [])];
  const labels = [...(a.labels || [])];
  const stickers = [...(a.stickers || [])];

  for (const side of ["left", "right"]) {
    const page = side === "left" ? left : right;
    const layout = LAYOUTS[side][groups[side].length];
    // Shuffle sometimes flips the right page like a mirror (the left page keeps the title in place)
    const mirror = side === "right" && state.seed > 0 && rand() > 0.5;

    // Title block, top-left of the left page (like "SEPTEMBRE 2022 / NORWAY")
    if (side === "left") {
      const month = el("div", "title-month", escapeHtml(a.date_label || ""));
      place(page, month, { x: 40, y: 28, r: jitter(2) }, false);
      const title = el("div", "title-main", escapeHtml(a.title || "My Journal"));
      place(page, title, { x: 34, y: 66, r: -2 + jitter(3) }, false);
    }

    groups[side].forEach((p, i) => {
      const slot = layout.photos[i];
      const card = el("div", "polaroid" + (rand() > 0.7 ? " square" : ""));
      card.innerHTML = `<img src="${p.url}" alt=""><div class="cap">${escapeHtml(p.caption || "")}</div>`;
      const tape = el("div", "tape" + (rand() > 0.6 ? " corner" : ""));
      tape.style.setProperty("--tape", tapes[(i + (side === "right" ? 1 : 0)) % tapes.length]);
      card.appendChild(tape);
      place(page, card, { ...slot, r: slot.r + jitter(3) }, mirror);
      // A small sticker that belongs to this photo, stuck on its corner
      if (p.sticker) {
        const s = el("div", "sticker", escapeHtml(p.sticker));
        s.style.fontSize = "2.2rem";
        const sx = slot.x + slot.w - 30, sy = slot.y + slot.h - 30;
        place(page, s, { x: sx, y: sy, w: 50, r: jitter(30) }, mirror);
      }
    });

    layout.notes.forEach((slot, i) => {
      const text = notes.shift();
      if (!text) return;
      const n = el("div", "note" + (slot.boxed ? " boxed" : ""), escapeHtml(text));
      n.dataset.editable = "1";
      place(page, n, { ...slot, r: jitter(3) }, mirror);
    });

    const labelText = labels.shift();
    if (labelText) place(page, el("div", "label", escapeHtml(labelText)), { ...layout.label, r: -6 + jitter(10) }, mirror);

    layout.stickers.forEach((slot) => {
      const emoji = stickers.shift();
      if (emoji) place(page, el("div", "sticker", escapeHtml(emoji)), { ...slot, w: 60, r: jitter(30) }, mirror);
    });
  }

  // Leftover notes get tucked in at the bottom of the right page
  if (notes.length) {
    const n = el("div", "note", escapeHtml(notes.join(" ")));
    n.dataset.editable = "1";
    place(right, n, { x: 30, y: 590, w: 300, r: jitter(2) }, false);
  }

  // Their real handwriting, cut out and taped on
  state.notes.forEach((p, i) => {
    const scrap = el("div", "scrap", `<img src="${p.url}" alt="Your handwriting">`);
    const tape = el("div", "tape");
    tape.style.setProperty("--tape", tapes[(i + 2) % tapes.length]);
    scrap.appendChild(tape);
    place(i % 2 ? left : right, scrap, { x: 290 - i * 30, y: 455 + i * 20, w: 170, r: 5 + jitter(6) }, false);
  });

  fitBook();
}

/* ---------------------------------------------------------
   STEP 4 — dragging, tilting, editing
   --------------------------------------------------------- */

let drag = null;
let scale = 1;

document.addEventListener("pointerdown", (e) => {
  const item = e.target.closest(".item");
  if (!item || item.isContentEditable) return;
  drag = { item, startX: e.clientX, startY: e.clientY, left: item.offsetLeft, top: item.offsetTop, moved: false };
  item.setPointerCapture(e.pointerId);
});

document.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = (e.clientX - drag.startX) / scale, dy = (e.clientY - drag.startY) / scale;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true;
  drag.item.classList.add("dragging");
  drag.item.style.left = drag.left + dx + "px";
  drag.item.style.top = drag.top + dy + "px";
});

let topZ = 10;
document.addEventListener("pointerup", () => {
  if (!drag) return;
  const { item, moved } = drag;
  item.classList.remove("dragging");
  item.style.zIndex = ++topZ; // the thing you just touched comes to the front
  // A click without moving on a note = start typing
  if (!moved && item.dataset.editable) {
    item.contentEditable = "true";
    item.focus();
    item.addEventListener("blur", () => (item.contentEditable = "false"), { once: true });
  }
  drag = null;
});

// Double-click a photo/sticker to tilt it a bit more
document.addEventListener("dblclick", (e) => {
  const item = e.target.closest(".item");
  if (!item || item.dataset.editable) return;
  const r = ((Number(item.dataset.rot) + 8 + 20) % 40) - 20; // cycles between -20° and +20°
  item.dataset.rot = r;
  item.style.transform = `rotate(${r}deg)`;
});

// Shrinks the book on small screens so it always fits
function fitBook() {
  const book = $("book");
  const full = PAGE_W * 2 + 14;
  scale = Math.min(1, (window.innerWidth - 32) / full);
  book.style.transform = `scale(${scale})`;
  book.parentElement.style.height = PAGE_H * scale + 80 + "px";
}
window.addEventListener("resize", () => state.analysis && fitBook());

/* ---------------------------------------------------------
   Example pictures, drawn with code (so the demo needs no files)
   --------------------------------------------------------- */
function sampleScene(sky1, sky2, hill, sun, extra = "") {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="500">
    <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky1}"/><stop offset="1" stop-color="${sky2}"/></linearGradient></defs>
    <rect width="600" height="500" fill="url(#s)"/>
    <circle cx="430" cy="140" r="55" fill="${sun}" opacity=".9"/>
    <path d="M0 330 L120 210 L210 300 L330 170 L470 320 L600 240 L600 500 L0 500Z" fill="${hill}" opacity=".7"/>
    <path d="M0 400 Q150 340 300 390 T600 370 L600 500 L0 500Z" fill="${hill}"/>${extra}</svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
const trees = `<g fill="#1f3b2c">${[60, 110, 520, 560].map((x) => `<path d="M${x} 430 l22 -70 l22 70z"/>`).join("")}</g>`;
const SAMPLE = {
  photos: [
    sampleScene("#9cc7e8", "#f6e3c4", "#3e6b55", "#fff3c2", trees),
    sampleScene("#f6b48f", "#fde3c7", "#7b4f6b", "#ffe08a"),
    sampleScene("#7fb3c9", "#d7ecf2", "#2f5d73", "#ffffff", `<rect x="240" y="330" width="120" height="70" fill="#b5482f"/><path d="M230 330 L300 280 L370 330Z" fill="#7a2c1d"/>`),
    sampleScene("#c7d7a8", "#f3efd8", "#5a7a3c", "#fff8d6", trees),
  ],
  analysis: {
    title: "Norway",
    date_label: "September 2022",
    theme_color: "#4f6b4a",
    tape_colors: ["#e9d8a6", "#a8c5b8", "#f2b5a7"],
    photos: [
      { caption: "to go to Oslo!", sticker: "🫎" },
      { caption: "fjord sunset", sticker: "🌅" },
      { caption: "our little cabin", sticker: "🏠" },
      { caption: "lost (happily)", sticker: "🌲" },
    ],
    notes: [
      "We got lost and ended up in a nature reserve. We even spotted elk! Magic.",
      "Visited the folk museum: the old wooden church is unbelievable up close.",
      "Superb road trip in the van. Coffee tastes better with mountains.",
      "Drøbak, a tiny town by the fjord. Ice cream at 10am, no regrets.",
    ],
    labels: ["Oslo", "vanlife"],
    stickers: ["🇳🇴", "🗺️", "🚐", "☕️", "🌿"],
    handwriting_transcript: "",
  },
};

/* ---------------------------------------------------------
   Buttons
   --------------------------------------------------------- */

function updateModeNote() {
  $("modeNote").textContent = localStorage.getItem(KEY_STORAGE)
    ? "✅ AI key saved in this browser. Your photos go only to Claude."
    : "Demo mode: no AI key yet, so captions are made up. Add one with “⚙︎ AI key”.";
}

function showStage() {
  $("maker").hidden = true;
  $("stage").hidden = false;
  render(state.analysis);
}

$("makeBtn").addEventListener("click", async () => {
  if (!state.photos.length && !state.notes.length) {
    alert("Add at least one photo or handwritten note first 🙂");
    return;
  }
  const key = localStorage.getItem(KEY_STORAGE);
  $("loading").hidden = false;
  $("loadingText").textContent = key ? "Claude is reading your photos and handwriting…" : "Arranging your page…";
  try {
    state.analysis = key ? await askClaude(key) : demoAnalysis();
    state.seed = 0;
    showStage();
  } catch (err) {
    alert("Something went wrong: " + err.message);
  } finally {
    $("loading").hidden = true;
  }
});

$("sampleBtn").addEventListener("click", () => {
  // We empty the lists and refill them (instead of replacing them) so the upload boxes stay connected
  state.photos.length = 0;
  state.photos.push(...SAMPLE.photos.map((url) => ({ url })));
  state.notes.length = 0;
  state.analysis = SAMPLE.analysis;
  state.seed = 0;
  showStage();
});

$("backBtn").addEventListener("click", () => {
  $("stage").hidden = true;
  $("maker").hidden = false;
  state.photos.length = 0; state.notes.length = 0;
  $("photoThumbs").innerHTML = ""; $("noteThumbs").innerHTML = "";
});

$("shuffleBtn").addEventListener("click", () => { state.seed++; render(state.analysis); });
$("printBtn").addEventListener("click", () => window.print());

$("settingsBtn").addEventListener("click", () => {
  $("keyInput").value = localStorage.getItem(KEY_STORAGE) || "";
  $("settings").showModal();
});
$("settings").addEventListener("close", () => {
  const choice = $("settings").returnValue;
  if (choice === "save" && $("keyInput").value.trim()) localStorage.setItem(KEY_STORAGE, $("keyInput").value.trim());
  if (choice === "clear") localStorage.removeItem(KEY_STORAGE);
  updateModeNote();
});

setupDrop("dropPhotos", "photoInput", state.photos, MAX_PHOTOS, "photoThumbs", 1200);
setupDrop("dropNotes", "noteInput", state.notes, MAX_NOTES, "noteThumbs", 1500);
updateModeNote();
