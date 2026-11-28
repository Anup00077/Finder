"use strict";

// ---------- Edit your text here ----------
const APP_NAME = "Finder";
const TAGLINE = "Campus Lost and found app";
const FAQS = [
  ["Where should we meet for a handover?",
   "Choose a staffed public campus location and let someone know your plan."],
  ["How can I verify an item belongs to someone?",
   "Ask them to describe a detail that is not visible in the listing, such as a mark, a lock screen or the contents, or to show proof of purchase."],
  ["What should I keep private?",
   "Do not post ID numbers, passwords, bank details or unique marks. Keep one identifying detail back so that you can verify the owner."],
];
const HELP_TEXT = "For a safety concern or suspicious listing, contact campus administrators. Use the Admin review area for reports.";

// ---------- helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const view = $("#view");
let state = { user: null, unread: 0, categories: [] };
let renderId = 0;

const PATHS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 8H4c0-1 2-2 2-8ZM10 21h4"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  home: '<path d="m4 11 8-7 8 7v9H4ZM10 20v-5h4v5"/>',
  shield: '<path d="M12 3 5 6v6c0 5 3 7.500 7 9 4-1.500 7-4 7-9V6ZM12 3v18M5 11h14"/>',
  safe: '<path d="M12 3 5 6v6c0 5 3 7.500 7 9 4-1.500 7-4 7-9V6Zm-3.500 9 2.500 2.500 4.500-5"/>',
  scan: '<rect x="3" y="3" width="7" height="7" rx="1.500"/><rect x="14" y="3" width="7" height="7" rx="1.500"/><rect x="3" y="14" width="7" height="7" rx="1.500"/><path d="M14 15h.1M20 15h.1M17 18h.1M14 21h.1M20 21h.1"/>',
  file: '<path d="M5 3h9l5 5v13H5ZM10 12l-2 2.500 2 2.500M14 12l2 2.500-2 2.500"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  filter: '<path d="M4 5h16l-6 7v6l-4 2v-8Z"/>',
  tag: '<path d="M3 12V4h8l10 10-8 7ZM7.500 8h.1"/>',
  clip: '<path d="M8 5H5v16h14V5h-3M9 3h6v4H9ZM8.500 14l2.500 2.500 4.500-5"/>',
  calendar: '<path d="M4 6h16v15H4ZM4 10h16M8 3v5M16 3v5"/>',
  pin: '<circle cx="12" cy="9" r="6"/><path d="M12 15v7"/>',
  upload: '<path d="M7 18a5 5 0 0 1-.5-10 6 6 0 0 1 11.500 1A4.500 4.500 0 0 1 17 18M12 20v-8m-3 3 3-3 3 3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 4-7 8-7s7 2 8 7"/>',
  image: '<path d="M4 4h16v16H4Zm0 12 5-5 6 6 2-2 3 3"/><circle cx="15" cy="9" r="1.500"/>',
};
const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${PATHS[n]}</svg>`;

async function api(path, method = "GET", body) {
  let res, data;
  try {
    res = await fetch("/api/" + path, {
      method, headers: method === "GET" ? {} : { "Content-Type": "application/json" },
      body: method === "GET" ? undefined : JSON.stringify(body || {}),
    });
    data = await res.json();
  } catch {
    throw Object.assign(new Error("Cannot reach the server. Check your connection."), { status: 0 });
  }
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

function toast(message) {
  const t = $("#toast");
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 3200);
}
const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };
const goBack = () => (history.length > 1 ? history.back() : go("#/browse"));
const niceDate = (d) => new Date(d + "T00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const niceTime = (t) => t ? new Date("2000-01-01T" + t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "";
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

// ---------- frame: header, tabs, menu ----------
function frame(title, { back = false, tabs = true, active = "", home = false } = {}) {
  const header = $("#header");
  header.className = home ? "over" : "";
  const bell = `<a class="icon-btn" href="#/notifications" aria-label="Notifications">${icon("bell")}${state.unread ? `<span class="badge">${state.unread}</span>` : ""}</a>`;
  const avatar = `<a class="icon-btn avatar" href="#/account" aria-label="Account">${state.user ? esc([...state.user.first][0].toUpperCase()) : icon("user")}</a>`;
  header.innerHTML = back
    ? `<div class="bar"><button class="icon-btn round" id="back" aria-label="Back">${icon("back")}</button><span style="flex:1"></span>
       <a class="icon-btn round" href="#/browse" aria-label="Search">${icon("search")}</a></div>`
    : `<div class="bar">${home ? `<a class="brand" href="#/"><img src="/logo.svg" alt="">${APP_NAME}</a>` : `<h1>${esc(title)}</h1>`}
       <a class="icon-btn" href="#/browse" aria-label="Search">${icon("search")}</a>${bell}${avatar}
       <button class="icon-btn" id="menu" aria-label="Menu">${icon("menu")}</button></div>`;
  $("#back")?.addEventListener("click", goBack);
  $("#menu")?.addEventListener("click", openMenu);
  $("#tabs").hidden = !tabs;
  $("#app").classList.toggle("no-tabs", !tabs);
  $("#tabs").innerHTML = [["#/", "home", "Home"], ["#/browse", "search", "Browse"]].map(([h, i, l]) =>
    `<a href="${h}" class="${active === l ? "active" : ""}">${icon(i)}${l}</a>`).join("");
  document.title = title + " - " + APP_NAME;
}

function actions() {
  const list = [["#/scan", "scan", "Scan Found Item"], ["#/new/lost", "file", "Lost Report"],
    ["#/new/found", "check", "Found Report"], ["#/help", "safe", "Help & Safety"], ["#/mine", "file", "My Reports"]];
  if (state.user?.is_admin) list.unshift(["#/admin", "shield", "Admin"]);
  return list;
}

function openMenu() {
  const drawer = $("#drawer");
  drawer.innerHTML = `<nav aria-label="Menu">${[["#/", "home", "Home"], ["#/browse", "search", "Browse"], ...actions()]
    .map(([h, i, l]) => `<a href="${h}">${icon(i)}${l}</a>`).join("")}
    <a href="#/account">${icon("user")}${state.user ? "My Account" : "Sign In"}</a></nav>`;
  drawer.hidden = false;
  $("a", drawer).focus();
}
$("#drawer").addEventListener("click", (e) => { if (e.target.id === "drawer" || e.target.closest("a")) e.currentTarget.hidden = true; });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("#drawer").hidden = true; });

const faqHtml = () => FAQS.map(([q, a], i) =>
  `<details class="faq" ${i === 0 ? "open" : ""}><summary>${esc(q)}${icon("down")}</summary><p>${esc(a)}</p></details>`).join("");
const infoCard = (i, title, text) =>
  `<div class="card"><div class="box">${icon(i)}</div><div class="grow"><strong>${esc(title)}</strong><small>${esc(text)}</small></div></div>`;
const itemRow = (r) => `<a class="item" href="#/item/${r.id}">
  ${r.photos[0] ? `<img class="thumb" src="/uploads/${esc(r.photos[0])}" alt="" loading="lazy">` : `<span class="thumb">${icon("image")}</span>`}
  <div><strong>${esc(r.name)}</strong><span>${esc(r.description || r.location)}</span>
  <span class="meta">${r.kind === "found" ? "Found" : "Lost"} · ${esc(r.category)}${r.status !== "Open" ? " · " + esc(r.status) : ""}${r.hidden ? " · Hidden by admin" : ""}</span></div></a>`;

// ---------- pages ----------
function homePage() {
  frame(APP_NAME, { home: true, active: "Home" });
  view.innerHTML = `<section class="hero"><h2>${APP_NAME}</h2><p>${TAGLINE}</p></section>
    <div class="chips">${actions().map(([h, i, l]) => `<a href="${h}">${icon(i)}${l}</a>`).join("")}</div>
    <div class="pad">${faqHtml()}${infoCard("safe", "Campus help", HELP_TEXT)}</div>`;
}

async function browsePage(id) {
  frame("Browse", { active: "Browse" });
  const { reports } = await api("reports");
  if (id !== renderId) return;
  const section = (kind, label) => `<section data-kind="${kind}"><h3 class="section">${label}</h3>
    <div class="search"><label>${icon("search")}<input type="search" placeholder="Search" aria-label="Search ${label}"></label>
    <button type="button" aria-label="Filter by category" aria-expanded="false">${icon("filter")}</button></div>
    <select class="in" aria-label="Category" hidden><option value="">All categories</option>${state.categories.map((c) => `<option>${esc(c)}</option>`).join("")}</select>
    <div class="results"></div></section>`;
  view.innerHTML = `<div class="pad">
    <div class="two"><a class="btn pill" href="#/new/lost">Lost Report</a><a class="btn pill" href="#/new/found">Found Report</a></div>
    <div class="card"><div class="box">${icon("scan")}</div><div class="grow"><strong>Scan found item</strong><small>Identify an item and start a found report.</small></div>
    <a class="btn small" href="#/scan">${icon("scan")}Scan</a></div>
    ${section("lost", "Lost items")}${section("found", "Found items")}</div>`;
  $$("section[data-kind]").forEach((box) => {
    const input = $("input", box), select = $("select", box), button = $("button", box);
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      const rows = reports.filter((r) => r.kind === box.dataset.kind && (!select.value || r.category === select.value) &&
        [r.name, r.description, r.location, r.category, r.reporter, r.brand, r.colour].join(" ").toLowerCase().includes(q));
      $(".results", box).innerHTML = rows.map(itemRow).join("") || `<p class="empty">No ${box.dataset.kind} items to show.</p>`;
    };
    input.addEventListener("input", draw);
    select.addEventListener("change", () => { button.classList.toggle("on", !!select.value); draw(); });
    button.addEventListener("click", () => { select.hidden = !select.hidden; button.setAttribute("aria-expanded", !select.hidden); });
    draw();
  });
}

// ---------- forms ----------
const star = '<span class="req">*</span>';
function field(label, name, value, { type = "text", required = false, max = 200, area = false } = {}) {
  const attrs = `class="in" id="f-${name}" name="${name}" maxlength="${max}" ${required ? "required" : ""}`;
  const control = area ? `<textarea ${attrs} rows="2">${esc(value)}</textarea>`
    : `<input ${attrs} type="${type}" value="${esc(value)}" ${type === "date" ? `max="${today()}"` : ""}>`;
  return `<div class="field"><label for="f-${name}">${label} ${required ? star : ""}</label>${control}</div>`;
}
const categoryField = (value) => `<div class="field"><label for="f-category">Category ${star}</label>
  <select class="in" id="f-category" name="category" required><option value="">Please Select</option>
  ${state.categories.map((c) => `<option ${c === value ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>`;
const photoField = (label, required, many) => `<div class="field"><label for="f-photo">${label} ${required ? star : ""}</label>
  <label class="drop">${icon("upload")}<strong>Browse Files</strong><span class="sub">Choose ${many ? "up to 3 photos" : "a file"}</span>
  <input id="f-photo" type="file" accept="image/*" ${many ? "multiple" : ""}></label><div class="previews"></div></div>`;
const consent = (checked) => `<fieldset class="field"><legend>Share Contact Details ${star}</legend>
  <label class="check"><input type="checkbox" name="share" required ${checked ? "checked" : ""}>
  <span>I agree to share my email address and phone number with people viewing this listing for recovery contact</span></label></fieldset>`;

// Resizes photos in the browser. This also removes hidden location data from them.
function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file is not a supported photo. Use JPG or PNG.")); };
    img.src = url;
  });
}

function signInNeeded() {
  sessionStorageSet("next", location.hash);
  go("#/account");
}
function sessionStorageSet(k, v) { try { sessionStorage.setItem(k, v); } catch { /* storage blocked */ } }
function sessionStorageTake(k) { try { const v = sessionStorage.getItem(k); sessionStorage.removeItem(k); return v; } catch { return null; } }

async function formPage(id, { kind, source, editId, relatedId }) {
  if (!state.user) return signInNeeded();
  let old = null, related = null;
  if (editId) old = (await api("reports/" + editId)).report;
  if (relatedId) related = (await api("reports/" + relatedId)).report;
  if (id !== renderId) return;
  if (old) { kind = old.kind; source = old.source; }
  const scan = source === "scan", u = state.user;
  const v = old || { first: u.first, last: u.last, email: u.email, name: related?.name, category: related?.category };
  const found = kind === "found";
  const title = old ? "Edit Report" : scan ? "Scan Found Item" : found ? "Found Report" : "Lost Report";
  frame(title, scan ? { active: "Browse" } : { back: true, tabs: false });
  const dateTime = field(scan || found ? "Found Date" : "Report Date", "date", v.date, { type: "date", required: true }) +
    field("Time", "time", v.time, { type: "time", required: !scan });
  const location_ = field(found ? "Found Location" : "Location", "location", v.location, { required: true });
  const body = scan
    ? photoField("Item Photos", true, true) + categoryField(v.category) +
      field("Brand or Model", "brand", v.brand, { max: 100 }) + field("Colour", "colour", v.colour, { max: 60 }) +
      field("Distinctive Marks", "marks", v.marks, { area: true, max: 1000 }) +
      '<p class="hint" style="margin-top:-18px;margin-bottom:26px">Only you and admins can see distinctive marks.</p>' +
      location_ + dateTime + field("Finder Email", "email", v.email, { type: "email", required: true, max: 120 })
    : field("Name", "name", v.name, { required: true, max: 120 }) + categoryField(v.category) +
      field("Description", "description", v.description, { area: true, required: true, max: 2000 }) +
      dateTime + location_ + photoField("Photo", false, false) +
      `<fieldset class="field"><legend>${found ? "Finder Name" : "Your Name"} ${star}</legend><div class="row">
        <label><input class="in" name="first" value="${esc(v.first)}" maxlength="60" required><span class="sub">First Name</span></label>
        <label><input class="in" name="last" value="${esc(v.last)}" maxlength="60" required><span class="sub">Last Name</span></label></div></fieldset>` +
      field("Email", "email", v.email, { type: "email", required: !found, max: 120 }) +
      `<fieldset class="field"><legend>Phone</legend><div class="row phone">
        <label><input class="in" name="area" type="tel" value="${esc(v.area)}" maxlength="8"><span class="sub">Area Code</span></label>
        <label><input class="in" name="phone" type="tel" value="${esc(v.phone)}" maxlength="20"><span class="sub">Phone Number</span></label></div></fieldset>`;
  view.innerHTML = `<form class="pad">${body}${consent(old?.share)}<p class="error" role="alert" hidden></p>
    <button class="btn" type="submit">${old ? "Save Changes" : "Submit"}</button></form>`;

  const form = $("form", view), input = $("#f-photo"), previews = $(".previews"), error = $(".error");
  const max = scan ? 3 : 1;
  let photos = old ? [...old.photos] : [];
  const showError = (message) => { error.textContent = message; error.hidden = !message; if (message) error.scrollIntoView({ block: "center" }); };
  const drawPhotos = () => {
    previews.innerHTML = photos.map((p, i) => `<figure><img src="${p.startsWith("data:") ? p : "/uploads/" + esc(p)}" alt="Selected photo ${i + 1}">
      <button type="button" data-i="${i}" aria-label="Remove photo">×</button></figure>`).join("");
  };
  previews.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { photos.splice(+b.dataset.i, 1); drawPhotos(); } });
  input.addEventListener("change", async () => {
    showError("");
    try {
      const added = await Promise.all([...input.files].slice(0, max).map(shrink));
      photos = max === 1 ? added : photos.concat(added).slice(0, max);
      drawPhotos();
    } catch (e) { showError(e.message); }
    input.value = "";
  });
  drawPhotos();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    showError("");
    if (scan && !photos.length) return showError("Item photos are required.");
    const data = Object.fromEntries(new FormData(form));
    Object.assign(data, { kind, source, photos, share: form.elements.share.checked, related: related?.id });
    const button = $("button[type=submit]", form);
    button.disabled = true;
    try {
      const result = await api(old ? "reports/" + old.id : "reports", old ? "PUT" : "POST", data);
      toast(old ? "Report updated." : "Report submitted.");
      location.replace("#/item/" + result.id);
    } catch (err) {
      button.disabled = false;
      if (err.status === 401) { state.user = null; return signInNeeded(); }
      showError(err.message);
    }
  });
}

// ---------- item detail ----------
async function itemPage(id, reportId) {
  frame("Report", { back: true, tabs: false });
  const { report: r } = await api("reports/" + reportId);
  if (id !== renderId) return;
  const manage = r.mine || state.user?.is_admin;
  const closed = r.kind === "lost" ? "Found" : "Returned";
  const details = [["tag", "Category", r.category], ["clip", "Status", r.status],
    ["calendar", "Reported", niceDate(r.date) + (r.time ? ", " + niceTime(r.time) : "")], ["pin", "Location", r.location],
    ["user", r.kind === "found" ? "Found by" : "Reported by", r.reporter],
    ["tag", "Brand or Model", r.brand], ["tag", "Colour", r.colour], ["safe", "Distinctive Marks (private)", r.marks]]
    .filter((d) => d[2]);
  let contact = "";
  if (!r.mine && !state.user) contact = `<button class="btn alt" data-act="signin">Sign in to see contact details</button>`;
  else if (r.contact) {
    const { email, phone } = r.contact;
    contact = (email ? `<a class="btn alt" href="mailto:${esc(email)}">Email: ${esc(email)}</a>` : "") +
      (phone ? `<a class="btn alt" href="tel:${esc(phone.replace(/[^0-9+]/g, ""))}">Call: ${esc(phone)}</a>` : "") ||
      `<p class="hint">No contact details were given. Ask a campus administrator for help.</p>`;
  }
  let main = "";
  if (manage && r.status === "Open") main = `<button class="btn pill" data-act="status" data-value="${closed}">${r.kind === "lost" ? "Found" : "Mark as Returned"}</button>`;
  else if (manage) main = `<button class="btn pill alt" data-act="status" data-value="Open">Reopen Report</button>`;
  else if (r.kind === "lost" && r.status === "Open") main = `<a class="btn pill" href="#/new/found/${r.id}">Found</a>`;
  view.innerHTML = `<div class="pad"><h2 class="title">${esc(r.name)}</h2><p class="status">Status: ${esc(r.status)}${r.hidden ? " (hidden by admin)" : ""}</p>
    <div class="stack">${manage ? `<a class="btn" href="#/edit/${r.id}">${r.mine ? "Edit My Report" : "Edit Report"}</a>` : ""}</div>
    ${r.description ? `<p class="desc">${esc(r.description)}</p>` : ""}
    ${details.map(([i, t, val]) => infoCard(i, t, val)).join("")}
    <div class="stack">${main}${contact}</div>
    ${r.photos.map((p, i) => `<div class="viewer" tabindex="0" aria-label="Photo ${i + 1}, zoomable"><img src="/uploads/${esc(p)}" alt="${esc(r.name)}" draggable="false"></div>
      <div class="zoom"><button data-z="out" aria-label="Zoom out">−</button><output>100%</output><button data-z="in" aria-label="Zoom in">+</button>
      <button data-z="fit">Fit</button><button data-z="reset">Reset</button></div>
      <p class="hint">Pinch to zoom or drag to move. When zoomed, focus the photo and use arrow keys to move it.</p>`).join("")}
    <div class="stack">${manage ? '<button class="btn danger" data-act="delete">Delete Report</button>' : '<button class="btn danger" data-act="flag">Report this listing</button>'}</div></div>`;
  $$(".viewer").forEach(zoomable);
  view.firstElementChild.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    try {
      if (b.dataset.act === "signin") return signInNeeded();
      if (b.dataset.act === "status") await api(`reports/${r.id}/status`, "POST", { status: b.dataset.value });
      if (b.dataset.act === "delete") {
        if (!confirm("Delete this report permanently?")) return;
        await api("reports/" + r.id, "DELETE");
        toast("Report deleted.");
        return location.replace("#/browse");
      }
      if (b.dataset.act === "flag") {
        if (!state.user) return signInNeeded();
        const reason = prompt("Why should an admin check this listing?");
        if (!reason?.trim()) return;
        await api(`reports/${r.id}/flag`, "POST", { reason });
        return toast("Sent to campus administrators.");
      }
      render();
    } catch (err) { toast(err.message); }
  });
}

function zoomable(box) {
  const img = $("img", box), bar = box.nextElementSibling;
  let scale = 1, x = 0, y = 0, last = 0;
  const pointers = new Map();
  const apply = () => {
    scale = Math.min(5, Math.max(1, scale));
    const mx = Math.max(0, (img.clientWidth * scale - box.clientWidth) / 2);
    const my = Math.max(0, (img.clientHeight * scale - box.clientHeight) / 2);
    x = Math.min(mx, Math.max(-mx, x));
    y = Math.min(my, Math.max(-my, y));
    img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    $("output", bar).textContent = Math.round(scale * 100) + "%";
    $('[data-z="out"]', bar).disabled = scale <= 1;
  };
  bar.addEventListener("click", (e) => {
    const z = e.target.dataset.z;
    if (z === "in") scale *= 1.25;
    if (z === "out") scale /= 1.25;
    if (z === "fit") { scale = box.clientWidth / (img.clientWidth || box.clientWidth); x = y = 0; }
    if (z === "reset") { scale = 1; x = y = 0; }
    apply();
  });
  const spread = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  box.addEventListener("pointerdown", (e) => {
    box.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) last = spread();
  });
  box.addEventListener("pointermove", (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { const d = spread(); if (last) scale *= d / last; last = d; }
    else { x += dx; y += dy; }
    apply();
  });
  const end = (e) => { pointers.delete(e.pointerId); last = 0; };
  box.addEventListener("pointerup", end);
  box.addEventListener("pointercancel", end);
  box.addEventListener("keydown", (e) => {
    const move = { ArrowLeft: [30, 0], ArrowRight: [-30, 0], ArrowUp: [0, 30], ArrowDown: [0, -30] }[e.key];
    if (!move || scale <= 1) return;
    e.preventDefault();
    x += move[0]; y += move[1];
    apply();
  });
  apply();
  img.addEventListener("load", apply);
}

// ---------- other pages ----------
async function minePage(id) {
  if (!state.user) return signInNeeded();
  frame("My Reports");
  const { reports } = await api("my-reports");
  if (id !== renderId) return;
  view.innerHTML = `<div class="pad">${reports.map(itemRow).join("") || '<p class="empty">You have not submitted any reports yet.</p>'}</div>`;
}

async function notificationsPage(id) {
  if (!state.user) return signInNeeded();
  const { notifications: list } = await api("notifications");
  if (id !== renderId) return;
  state.unread = 0;
  frame("Notifications");
  view.innerHTML = `<div class="pad">${list.map((n) => `<a class="card" href="#/item/${n.report_id}"><div class="box">${icon("bell")}</div>
    <div class="grow">${n.seen ? "" : '<span class="tag">New</span>'}<strong>${esc(n.text)}</strong><small>${esc(niceDate(n.created.slice(0, 10)))}</small></div></a>`).join("")
    || '<p class="empty">No notifications yet.</p>'}</div>`;
}

function helpPage() {
  frame("Help & Safety");
  view.innerHTML = `<div class="pad">${faqHtml()}${infoCard("safe", "Campus help", HELP_TEXT)}</div>`;
}

async function adminPage(id) {
  if (!state.user) return signInNeeded();
  frame("Admin");
  const { reports, users } = await api("admin/reports");
  if (id !== renderId) return;
  const flagged = reports.filter((r) => r.flags.length).length;
  view.innerHTML = `<div class="pad"><p>${reports.length} reports · ${flagged} flagged · ${users} accounts</p>
    ${reports.map((r) => `<article class="admin-card">${r.flags.length ? `<span class="tag red">${r.flags.length} flag(s)</span>` : ""}${r.hidden ? '<span class="tag red">Hidden</span>' : ""}<span class="tag">${r.kind}</span><span class="tag">${esc(r.status)}</span>
      <h3 class="title">${esc(r.name)}</h3><div>${esc(r.reporter)} · ${esc(r.email)}</div>
      ${r.flags.map((f) => `<p class="error">"${esc(f.reason)}" (${esc(f.by_email)})</p>`).join("")}
      <div class="actions"><a class="btn small alt" href="#/item/${r.id}">Open</a>
      <button class="btn small alt" data-id="${r.id}" data-a="${r.hidden ? "show" : "hide"}">${r.hidden ? "Show" : "Hide"}</button>
      ${r.flags.length ? `<button class="btn small alt" data-id="${r.id}" data-a="clear">Clear flags</button>` : ""}
      <button class="btn small danger" data-id="${r.id}" data-a="delete">Delete</button></div></article>`).join("") || '<p class="empty">No reports yet.</p>'}</div>`;
  view.firstElementChild.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-a]");
    if (!b) return;
    try {
      if (b.dataset.a === "delete") {
        if (!confirm("Delete this report permanently?")) return;
        await api("reports/" + b.dataset.id, "DELETE");
      } else await api("admin/reports/" + b.dataset.id, "POST", { action: b.dataset.a });
      render();
    } catch (err) { toast(err.message); }
  });
}

function accountPage(mode = "login") {
  frame(state.user ? "My Account" : mode === "login" ? "Sign In" : "Create Account");
  if (state.user) {
    view.innerHTML = `<div class="pad">${infoCard("user", state.user.first + " " + state.user.last, state.user.email + (state.user.is_admin ? " · Admin" : ""))}
      <div class="stack"><a class="btn" href="#/mine">My Reports</a><button class="btn danger" id="logout">Sign Out</button></div></div>`;
    $("#logout").addEventListener("click", async () => {
      try { await api("logout", "POST"); await refresh(); go("#/"); } catch (e) { toast(e.message); }
    });
    return;
  }
  const signup = mode === "signup";
  view.innerHTML = `<form class="pad">
    ${signup ? field("First Name", "first", "", { required: true, max: 60 }) + field("Last Name", "last", "", { max: 60 }) : ""}
    ${field("Email", "email", "", { type: "email", required: true, max: 120 })}
    ${field("Password" + (signup ? " (8 characters or more)" : ""), "password", "", { type: "password", required: true })}
    <p class="error" role="alert" hidden></p>
    <div class="stack"><button class="btn" type="submit">${signup ? "Create Account" : "Sign In"}</button>
    <button class="btn alt" type="button" id="switch">${signup ? "I already have an account" : "Create a new account"}</button></div></form>`;
  $("#switch").addEventListener("click", () => accountPage(signup ? "login" : "signup"));
  $("form", view).addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api(signup ? "register" : "login", "POST", Object.fromEntries(new FormData(e.target)));
      await refresh();
      const next = sessionStorageTake("next");
      if (next) location.replace(next); else go("#/");
    } catch (err) { const p = $(".error", view); p.textContent = err.message; p.hidden = false; }
  });
}

// ---------- router ----------
async function refresh() { state = await api("me"); }

async function render() {
  const id = ++renderId;
  const [page = "", a, b] = location.hash.replace(/^#\/?/, "").split("/");
  $("#drawer").hidden = true;
  view.innerHTML = '<div class="spinner" role="status" aria-label="Loading"></div>';
  window.scrollTo(0, 0);
  try {
    await refresh();
    if (id !== renderId) return;
    if (page === "") homePage();
    else if (page === "browse") await browsePage(id);
    else if (page === "scan") await formPage(id, { kind: "found", source: "scan" });
    else if (page === "new" && (a === "lost" || a === "found")) await formPage(id, { kind: a, source: "form", relatedId: Number(b) || null });
    else if (page === "edit") await formPage(id, { editId: Number(a) });
    else if (page === "item") await itemPage(id, Number(a));
    else if (page === "mine") await minePage(id);
    else if (page === "notifications") await notificationsPage(id);
    else if (page === "help") helpPage();
    else if (page === "admin") await adminPage(id);
    else if (page === "account") accountPage();
    else go("#/");
  } catch (err) {
    if (id !== renderId) return;
    if (err.status === 401) return signInNeeded();
    view.innerHTML = `<div class="pad"><p class="empty">${esc(err.message)}</p><a class="btn" href="#/">Go Home</a></div>`;
  }
}

window.addEventListener("hashchange", render);
render().finally(() => setTimeout(() => $("#splash").classList.add("done"), 900));
