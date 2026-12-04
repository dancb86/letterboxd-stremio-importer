const byId = (id) => document.getElementById(id);
const counts = new Intl.NumberFormat("en-US");
const dates = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const requestHeader = { "X-Stremio-Import": "1" };
const idle = { phase: "idle", message: "" };

let state = { items: [], diary: idle, account: idle, application: idle };
let correctionIndex = null;
let pendingAction = null;
let refreshRequest = null;
let lastReview = "";
let lastFailures = "";
const actionMessages = {};

function countText(value, singular, plural) {
  return `${counts.format(value)} ${value === 1 ? singular : plural}`;
}

function withYear(title, year) {
  return year ? `${title} (${year})` : title;
}

function setStatus(id, text, tone = "") {
  const element = byId(id);
  if (element.textContent !== text) element.textContent = text;
  element.classList.toggle("error", tone === "error");
  element.classList.toggle("success", tone === "success");
  element.hidden = !text;
}

function setProgress(id, entry) {
  const element = byId(id);
  element.hidden = entry.phase !== "working";
  if (entry.total > 0) {
    element.max = entry.total;
    element.value = entry.done || 0;
  } else {
    element.removeAttribute("value");
  }
}

function validStremioLink(link) {
  try {
    const url = new URL(link);
    const official = url.hostname === "stremio.com" || url.hostname.endsWith(".stremio.com");
    if (official && url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    // The form stays in its waiting state until the server supplies a valid link.
  }
  return "";
}

function addDetail(element, content, extraClass = "") {
  if (!content) return;
  const detail = document.createElement("span");
  detail.className = `film-detail ${extraClass}`.trim();
  detail.append(...(Array.isArray(content) ? content : [content]));
  element.append(detail);
}

function newTabLink(href, label) {
  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = label;
  return link;
}

function imdbLink(id, label = id) {
  return newTabLink(`https://www.imdb.com/title/${id}/`, label);
}

function addReviewCell(row, mobileLabel) {
  const cell = row.insertCell();
  cell.setAttribute("role", "cell");
  if (mobileLabel) {
    const label = document.createElement("span");
    label.className = "mobile-cell-label";
    label.setAttribute("aria-hidden", "true");
    label.textContent = mobileLabel;
    cell.append(label);
  }
  return cell;
}

function renderReview() {
  const filter = byId("review-filter").value;
  const review = JSON.stringify([filter, state.items]);
  if (review === lastReview) return;
  lastReview = review;
  const list = byId("movies");
  const rows = document.createDocumentFragment();
  for (const film of state.items) {
    if ((filter === "resolved" && !film.meta) || (filter === "unresolved" && film.meta)) continue;
    const row = document.createElement("tr");
    row.setAttribute("role", "row");
    const source = addReviewCell(row, "In the diary");
    source.append(withYear(film.title, film.year));
    if (film.watchedDate && /^\d{4}-\d{2}-\d{2}$/.test(film.watchedDate)) {
      addDetail(source, dates.format(new Date(`${film.watchedDate}T00:00:00Z`)));
    }

    const match = addReviewCell(row, "In Stremio");
    if (film.meta && /^tt\d+$/.test(film.meta.id)) {
      match.append(imdbLink(film.meta.id, withYear(film.meta.name, film.meta.releaseInfo)));
      addDetail(match, film.meta.id);
    } else {
      match.append("Needs review");
      const reason = film.reason || "Enter the movie’s IMDb ID.";
      const details = reason.split(/(\btt\d{7,}\b)/u).map((part, index) => (
        index % 2 === 0 ? part : imdbLink(part)
      ));
      addDetail(match, details, "pending");
      if (film.reasonCode === "not_found") {
        const search = new URL("https://www.google.com/search");
        search.searchParams.set("q", `${film.title} imdb`);
        addDetail(match, newTabLink(search.href, "Search Google"));
      }
    }

    const correction = document.createElement("button");
    correction.type = "button";
    correction.className = "secondary";
    correction.dataset.index = String(film.index);
    correction.textContent = film.meta ? "Correct IMDb ID" : "Enter IMDb ID";
    correction.setAttribute("aria-label", `${correction.textContent} for ${film.title}`);
    addReviewCell(row).append(correction);
    rows.append(row);
  }
  if (!rows.childElementCount) {
    const row = document.createElement("tr");
    row.setAttribute("role", "row");
    const empty = addReviewCell(row);
    empty.colSpan = 3;
    empty.textContent = "No movies in this view.";
    rows.append(row);
  }
  list.replaceChildren(rows);
}

function renderFailures(failures = []) {
  const serialized = JSON.stringify(failures);
  if (serialized === lastFailures) return;
  lastFailures = serialized;
  const list = byId("apply-failures");
  list.replaceChildren(...failures.map((film) => {
    const item = document.createElement("li");
    item.textContent = `${film.name} (${film.id}) · ${film.message}`;
    return item;
  }));
  list.hidden = failures.length === 0;
}

function setActionStatus(id, action, text, tone = "") {
  const failure = actionMessages[action];
  setStatus(id, failure || text, failure ? "error" : tone);
}

function render() {
  const { diary, account, application, items } = state;
  const canReview = diary.phase === "ready";
  const canApply = canReview && account.phase === "ready";
  const applying = application.phase === "working";
  const resolving = diary.phase === "working";
  const busy = Boolean(pendingAction) || applying || resolving;
  const link = validStremioLink(account.link);
  const uniqueMatches = new Set(items.flatMap((film) => film.meta ? [film.meta.id] : [])).size;
  const unresolved = items.filter((film) => !film.meta).length;

  byId("diary-file").disabled = busy;
  byId("diary-button").disabled = busy;
  setProgress("diary-progress", diary);
  let diaryText = diary.message;
  if (canReview) {
    diaryText = `${countText(diary.rowCount, "diary entry", "diary entries")} · ${countText(items.length, "movie", "movies")}`;
    if (diary.message) diaryText += `. ${diary.message}`;
  } else if (resolving && diary.total > 0) {
    diaryText = `Finding matches. ${counts.format(diary.done)} of ${counts.format(diary.total)} movies checked.`;
  }
  const diaryTone = diary.phase === "error" || (canReview && diary.message) ? "error" : "";
  setActionStatus("diary-status", "diary", diaryText, diaryTone);

  const accountLink = byId("account-link");
  accountLink.hidden = account.phase !== "working" || !link;
  if (link) accountLink.href = link;
  else accountLink.removeAttribute("href");
  const linkButton = byId("link-button");
  linkButton.hidden = account.phase === "ready" || !accountLink.hidden;
  linkButton.disabled = account.phase === "working" || applying || Boolean(pendingAction);
  linkButton.textContent = account.phase === "error" ? "Generate a new Stremio link" : "Generate Stremio link";
  let accountText = account.message;
  if (account.phase === "ready") {
    const who = [account.name, account.email].filter(Boolean).join(" · ");
    accountText = who ? `Account linked to ${who}.` : "Account linked.";
  } else if (account.phase === "working") {
    accountText = account.message || "Waiting for you to confirm the connection in Stremio.";
  }
  setActionStatus("account-status", "account", accountText, account.phase === "error" ? "error" : account.phase === "ready" ? "success" : "");

  byId("review").hidden = !canReview;
  byId("review-summary").textContent = `${countText(uniqueMatches, "match", "matches")} · ${counts.format(unresolved)} to review`;
  if (canReview) {
    renderReview();
    for (const button of byId("movies").querySelectorAll("button")) button.disabled = busy || correctionIndex !== null;
  }
  byId("correction-form").hidden = !canReview || correctionIndex === null;
  byId("correction-button").disabled = busy;
  byId("correction-cancel").disabled = busy;
  byId("imdb-id").disabled = busy;
  setActionStatus("correction-status", "correction", "");

  let applyDescription = "Load your diary and link your Stremio account to continue.";
  if (canReview && !canApply) {
    applyDescription = "Link your Stremio account to mark the matched movies as watched.";
  } else if (canApply && uniqueMatches > 0) {
    applyDescription = "Each matched movie is sent to Stremio once. Movies already marked as watched are skipped.";
    if (unresolved) applyDescription += " Resolve any pending matches to include those movies.";
  } else if (canApply) {
    applyDescription = "Enter IMDb IDs in the review to include movies in the import.";
  }
  byId("apply-description").textContent = applyDescription;
  byId("apply-button").disabled = busy || !canApply || uniqueMatches === 0 || correctionIndex !== null;
  byId("apply-button").textContent = uniqueMatches
    ? `Mark ${countText(uniqueMatches, "movie", "movies")}`
    : "Mark movies";
  setProgress("apply-progress", application);
  let applyText = application.message;
  let applyTone = application.phase === "error" ? "error" : "";
  if (application.phase === "ready") {
    const marked = countText(application.marked, "movie marked", "movies marked");
    const existing = `${counts.format(application.alreadyWatched)} already watched`;
    applyText = `${marked} · ${existing}`;
    if (application.failures?.length) {
      applyText += ` · ${countText(application.failures.length, "failure", "failures")}`;
      applyTone = "error";
    } else {
      applyText += ". Refresh Stremio to see the watched badge.";
      applyTone = "success";
    }
  } else if (applying && application.total > 0) {
    applyText = `${counts.format(application.done)} of ${counts.format(application.total)} movies checked.`;
  }
  setActionStatus("apply-status", "apply", applyText, applyTone);
  renderFailures(application.failures);
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { ...requestHeader, ...options.headers },
    cache: "no-store",
  });
  const body = await response.json();
  if (!response.ok || body.error) throw new Error(body.error || "The local server returned an error.");
  return body;
}

function refresh() {
  if (refreshRequest) return refreshRequest;
  refreshRequest = (async () => {
    try {
      state = await request("/state");
      setStatus("connection-error", "");
      render();
    } catch {
      setStatus("connection-error", "The local importer is not responding. Check that the window you used to start it is still open.", "error");
    } finally {
      refreshRequest = null;
    }
  })();
  return refreshRequest;
}

async function poll() {
  await refresh();
  const isWorking = [state.diary, state.account, state.application].some((entry) => entry.phase === "working");
  setTimeout(poll, isWorking ? 1000 : 4000);
}

async function post(action, path, body = {}, contentType = "application/json") {
  if (pendingAction) return false;
  pendingAction = action;
  delete actionMessages[action];
  render();
  let ok = false;
  try {
    await request(path, {
      method: "POST",
      headers: { "Content-Type": contentType },
      body: contentType === "application/json" ? JSON.stringify(body) : body,
    });
    ok = true;
  } catch (error) {
    actionMessages[action] = error.message || "The operation could not be completed.";
  } finally {
    pendingAction = null;
    if (refreshRequest) await refreshRequest;
    await refresh();
  }
  return ok;
}

function closeCorrection() {
  const index = correctionIndex;
  if (index === null) return;
  correctionIndex = null;
  delete actionMessages.correction;
  render();
  byId("movies").querySelector(`button[data-index="${index}"]`)?.focus();
}

byId("diary-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = byId("diary-file").files[0];
  if (!file) return;
  closeCorrection();
  try {
    await post("diary", "/diary", await file.text(), "text/csv; charset=utf-8");
  } catch {
    actionMessages.diary = "The selected file could not be read.";
    render();
  }
});

byId("link-button").addEventListener("click", () => void post("account", "/link"));
byId("apply-button").addEventListener("click", () => void post("apply", "/apply"));
byId("review-filter").addEventListener("change", render);

byId("movies").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-index]");
  if (!button) return;
  const film = state.items.find((item) => String(item.index) === button.dataset.index);
  if (!film) return;
  correctionIndex = film.index;
  delete actionMessages.correction;
  byId("correction-heading").textContent = withYear(film.title, film.year);
  byId("imdb-id").value = film.meta?.id || "";
  render();
  byId("imdb-id").focus();
});

byId("correction-cancel").addEventListener("click", closeCorrection);
byId("correction-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const imdbId = byId("imdb-id").value.trim();
  if (await post("correction", "/correct", { index: correctionIndex, imdbId })) closeCorrection();
});

void poll();
