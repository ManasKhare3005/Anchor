import "./style.css";
import type { Fingerprint } from "@anchor/matcher";
import {
  PageEventSchema,
  type ContentRequest,
  type FindReply,
  type GuideReply,
  type ShelfReply,
  type ShelfRequest,
  type WhereReply,
} from "../../src/messages.ts";
import { ADAPT_OFF, isIdle, planFor, type AdaptSettings } from "../../src/adapt.ts";
import { readNameField } from "../../src/panel/name-field.ts";
import { WORDS, detailsFor, helpNote, messageFor } from "../../src/panel/words.ts";
import { labelOf, routeHelpNote, type Route, type Step } from "../../src/route.ts";
import { STORE_KEY, buttonsFor, displayName, parseStore, routesFor } from "../../src/store.ts";

/**
 * The My buttons shelf and My tasks. Calm for the person (their buttons and tasks, one message at
 * a time), details for the helper (under "For helpers").
 */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $<HTMLParagraphElement>("status");
const note = $<HTMLDivElement>("note");
const noteText = $<HTMLParagraphElement>("note-text");
const emailNote = $<HTMLAnchorElement>("email-note");
const shelf = $<HTMLUListElement>("shelf");
const manage = $<HTMLUListElement>("manage");
const details = $<HTMLParagraphElement>("details");
const nameForm = $<HTMLFormElement>("name-form");
const nameInput = $<HTMLInputElement>("name");
const rememberButton = $<HTMLButtonElement>("remember");
const recordButton = $<HTMLButtonElement>("record");
const recorder = $<HTMLDivElement>("recorder");
const recordedList = $<HTMLOListElement>("recorded");
const taskForm = $<HTMLFormElement>("task-form");
const taskName = $<HTMLInputElement>("task-name");
const taskList = $<HTMLUListElement>("tasks");
const manageTasks = $<HTMLUListElement>("manage-tasks");
const guideBox = $<HTMLElement>("guide");
const guideTitle = $<HTMLHeadingElement>("guide-title");
const guideProgress = $<HTMLParagraphElement>("guide-progress");
const guideText = $<HTMLParagraphElement>("guide-text");
const guideNext = $<HTMLButtonElement>("guide-next");
const guideRepick = $<HTMLButtonElement>("guide-repick");
const everyday = $<HTMLDivElement>("everyday");
const helperBox = $<HTMLDetailsElement>("helper");
const setupBox = $<HTMLElement>("setup");
const setupAnswers = $<HTMLDivElement>("setup-answers");
const setupTry = $<HTMLDivElement>("setup-try");
const setupToggle = $<HTMLButtonElement>("setup-toggle");
const showChanges = $<HTMLButtonElement>("show-changes");

/** Which tab the shelf is for. `?tab=<id>` pins one (e2e opens the panel as a normal page). */
const pinned = Number(new URLSearchParams(location.search).get("tab"));
let tabId: number | null = null;
let where: WhereReply | null = null;
let buttons: Fingerprint[] = [];
let routes: Route[] = [];
let pending: Fingerprint | null = null;
/** The helper is picking a lost button or task step again (M5). */
let repicking:
  { kind: "button"; id: string } | { kind: "step"; routeId: string; index: number } | null = null;

/** A task being recorded: steps so far, all on one site. Lives here because pages reload. */
let recording: { site: string; steps: Step[] } | null = null;
/** A recorded task waiting for its name. */
let unnamed: { site: string; steps: Step[] } | null = null;

/** The task being guided and the step the person is on. Lives here because pages reload. */
let guiding: { route: Route; index: number } | null = null;
/** After a step is done: wait briefly for the page to start loading before showing the next. */
let advance: ReturnType<typeof setTimeout> | undefined;
/** The last thing said should survive the page load that follows it ("All done"). */
let keepMessage: string | null = null;

/** Where "Email it to my helper" sends the note (empty: the person picks in their email). */
let helperEmail = "";
/** The saved setup answers (null: not answered yet). */
let savedAdapt: AdaptSettings | null = null;
/** The store could be read (never start setup over data that couldn't be read). */
let storeOk = false;
/** First-run setup in progress: which question, the answers so far, before or after view. */
let setup: { step: number; answers: AdaptSettings; before: boolean } | null = null;
/** "Not now": don't ask again until the panel is opened again. */
let setupLater = false;

function say(message: string): void {
  status.textContent = message;
}

function showNote(text: string | null): void {
  note.hidden = text === null;
  noteText.textContent = text ?? "";
  emailNote.href = mailtoFor(text ?? "");
}

/**
 * The help note as an email the person sends themselves (Hard Rule 6: nothing leaves unless the
 * person sends it). Only the note: site, name or task and step, date.
 */
function mailtoFor(text: string): string {
  const to = encodeURIComponent(helperEmail);
  const subject = encodeURIComponent("Anchor needs a hand");
  return `mailto:${to}?subject=${subject}&body=${encodeURIComponent(text)}`;
}

async function targetTab(): Promise<number | null> {
  if (Number.isInteger(pinned) && pinned > 0) return pinned;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}

async function toPage<T>(message: ContentRequest): Promise<T | null> {
  if (tabId === null) return null;
  try {
    return ((await browser.tabs.sendMessage(tabId, message)) as T | undefined) ?? null;
  } catch {
    return null;
  }
}

async function toStore(message: ShelfRequest): Promise<ShelfReply> {
  try {
    return (await browser.runtime.sendMessage(message)) as ShelfReply;
  } catch {
    return { ok: false, error: "no reply" };
  }
}

function button(label: string, onPress: () => void, className = ""): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (className) b.className = className;
  b.addEventListener("click", onPress);
  return b;
}

function manageItem(
  label: string,
  removeLabel: string,
  onRemove: () => void,
  repick?: { label: string; onPress: () => void },
): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "manage-item";
  const name = document.createElement("span");
  name.textContent = label;
  li.append(name);
  if (repick) {
    const again = button("Pick again", repick.onPress, "remove");
    again.setAttribute("aria-label", repick.label);
    li.append(again);
  }
  const rm = button("Remove", onRemove, "remove");
  rm.setAttribute("aria-label", removeLabel);
  li.append(rm);
  return li;
}

/** Start picking on the page for a re-pick. */
async function startRepick(what: NonNullable<typeof repicking>): Promise<void> {
  showNote(null);
  nameForm.hidden = true;
  repicking = what;
  const ok = await toPage<{ ok: boolean }>({ type: "anchor:pick-start" });
  if (!ok) repicking = null;
  say(ok ? WORDS.pickNow : WORDS.unsupported);
}

/** A re-picked element arrived from the page: save it in place of the lost one. */
async function finishRepick(fp: Fingerprint): Promise<void> {
  const what = repicking;
  repicking = null;
  if (!what) return;
  if (what.kind === "button") {
    const r = await toStore({ type: "anchor:shelf-repick", id: what.id, fingerprint: fp });
    say(r.ok ? WORDS.repicked : WORDS.problem);
    return;
  }
  const r = await toStore({
    type: "anchor:shelf-route-step-repick",
    routeId: what.routeId,
    index: what.index,
    fingerprint: fp,
  });
  if (!r.ok) {
    say(WORDS.problem);
    return;
  }
  await loadButtons();
  const route = routes.find((x) => x.id === what.routeId);
  if (guiding && route && guiding.route.id === route.id) {
    guiding.route = route;
    await sendStep();
    if (guiding?.index === what.index) say(`${WORDS.stepRepicked} ${status.textContent ?? ""}`);
  } else {
    say(WORDS.stepRepicked);
  }
}

function renderShelf(): void {
  shelf.replaceChildren(
    ...buttons.map((fp) => {
      const li = document.createElement("li");
      li.append(button(displayName(fp), () => void find(fp), "shelf-button"));
      return li;
    }),
  );
  manage.replaceChildren(
    ...buttons.map((fp) =>
      manageItem(displayName(fp), `Remove ${displayName(fp)}`, () => void remove(fp), {
        label: `Pick ${displayName(fp)} again`,
        onPress: () => void startRepick({ kind: "button", id: fp.id }),
      }),
    ),
  );
  taskList.replaceChildren(
    ...routes.map((r) => {
      const li = document.createElement("li");
      li.append(button(r.name, () => void startGuide(r), "shelf-button task-button"));
      return li;
    }),
  );
  manageTasks.replaceChildren(
    ...routes.map((r) =>
      manageItem(`${r.name} (${r.steps.length} steps)`, `Remove ${r.name}`, () => {
        void removeTask(r);
      }),
    ),
  );
}

function renderRecorded(): void {
  recordedList.replaceChildren(
    ...(recording?.steps ?? []).map((st) => {
      const li = document.createElement("li");
      li.textContent = st.instruction;
      return li;
    }),
  );
}

async function loadButtons(): Promise<void> {
  const parsed = parseStore((await browser.storage.local.get(STORE_KEY))[STORE_KEY]);
  storeOk = parsed.ok;
  helperEmail = parsed.ok ? parsed.store.helperEmail : "";
  emailNote.href = mailtoFor(noteText.textContent ?? "");
  savedAdapt = parsed.ok ? parsed.store.adapt : null;
  buttons = parsed.ok && where ? buttonsFor(parsed.store, where.site) : [];
  routes = parsed.ok && where ? routesFor(parsed.store, where.site) : [];
  renderShelf();
}

/** Re-read which page the tab shows and its buttons. */
async function refresh(): Promise<void> {
  tabId = await targetTab();
  where = await toPage<WhereReply>({ type: "anchor:where" });
  rememberButton.disabled = where === null;
  recordButton.disabled = where === null || recording !== null;
  await loadButtons();
  showNote(null);
  // A new page is adapted with the saved answers by itself.
  showChanges.hidden = true;
  if (setup) {
    await renderSetup();
    return;
  }
  if (storeOk && savedAdapt === null && !setupLater && !recording && !guiding) {
    await startSetup();
    return;
  }
  if (recording && where) {
    // Each page load starts a fresh content script: ask it to keep writing steps down.
    await toPage({ type: "anchor:record-start", afterInput: typedSoFar() });
    say(WORDS.recording);
    return;
  }
  if (await resumeGuide()) return;
  if (keepMessage) {
    say(keepMessage);
    keepMessage = null;
    return;
  }
  if (!where) say(WORDS.unsupported);
  else if (where.warning) say(where.warning);
  else say(buttons.length || routes.length ? WORDS.ready : WORDS.empty);
}

/**
 * The page's look-alike warning came or went (M6). Shown only when the panel is idle: it never
 * talks over a task, a recording or another message.
 */
async function warningChanged(): Promise<void> {
  const before = status.textContent ?? "";
  const idle = [WORDS.ready, WORDS.empty, where?.warning ?? WORDS.ready].includes(before);
  where = await toPage<WhereReply>({ type: "anchor:where" });
  if (!idle || !where || recording || guiding || setup) return;
  if (where.warning) say(where.warning);
  else say(buttons.length || routes.length ? WORDS.ready : WORDS.empty);
}

async function find(fp: Fingerprint): Promise<void> {
  showNote(null);
  say(WORDS.looking);
  const reply = await toPage<FindReply>({
    type: "anchor:find",
    fingerprint: fp,
    siteButtons: buttons,
  });
  if (!reply) {
    say(WORDS.pageGone);
    return;
  }
  say(messageFor(reply));
  details.textContent = detailsFor(displayName(fp), reply);
  if (reply.tier === "unsure" && reply.state !== "logged-out" && where) {
    showNote(helpNote(where.site, displayName(fp), new Date()));
  }
}

async function remove(fp: Fingerprint): Promise<void> {
  const r = await toStore({ type: "anchor:shelf-remove", id: fp.id });
  say(r.ok ? WORDS.removed : WORDS.problem);
}

rememberButton.addEventListener("click", () => {
  void (async () => {
    showNote(null);
    nameForm.hidden = true;
    const ok = await toPage<{ ok: boolean }>({ type: "anchor:pick-start" });
    say(ok ? WORDS.pickNow : WORDS.unsupported);
  })();
});

nameForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const fp = pending;
  if (!fp) return;
  void (async () => {
    const name = readNameField(nameInput).trim();
    const r = await toStore({
      type: "anchor:shelf-add",
      fingerprint: name ? { ...fp, personalName: name } : fp,
    });
    if (r.ok) {
      pending = null;
      nameForm.hidden = true;
    }
    say(r.ok ? WORDS.saved : WORDS.problem);
  })();
});

$<HTMLButtonElement>("cancel-name").addEventListener("click", () => {
  pending = null;
  nameForm.hidden = true;
  say(WORDS.pickCancelled);
});

// ---- Recording a task ----

function typedSoFar(): boolean {
  return recording?.steps.some((st) => st.kind === "your-turn") ?? false;
}

function stopRecordingUi(): void {
  recording = null;
  recorder.hidden = true;
  recordButton.disabled = where === null;
  renderRecorded();
}

recordButton.addEventListener("click", () => {
  void (async () => {
    if (!where) return;
    await stopGuide(false);
    showNote(null);
    taskForm.hidden = true;
    recording = { site: where.site, steps: [] };
    renderRecorded();
    recorder.hidden = false;
    recordButton.disabled = true;
    const ok = await toPage<{ ok: boolean }>({ type: "anchor:record-start", afterInput: false });
    if (!ok) {
      stopRecordingUi();
      say(WORDS.unsupported);
      return;
    }
    say(WORDS.recording);
  })();
});

$<HTMLButtonElement>("record-undo").addEventListener("click", () => {
  recording?.steps.pop();
  renderRecorded();
});

$<HTMLButtonElement>("record-cancel").addEventListener("click", () => {
  void toPage({ type: "anchor:record-stop" });
  stopRecordingUi();
  say(WORDS.recordCancelled);
});

$<HTMLButtonElement>("record-finish").addEventListener("click", () => {
  if (!recording) return;
  if (recording.steps.length === 0) {
    say(WORDS.recordEmpty);
    return;
  }
  void toPage({ type: "anchor:record-stop" });
  unnamed = recording;
  stopRecordingUi();
  taskForm.reset();
  taskForm.hidden = false;
  taskName.focus();
  say(WORDS.taskName);
});

taskForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const draft = unnamed;
  if (!draft) return;
  void (async () => {
    const name = readNameField(taskName).trim() || "My task";
    const r = await toStore({
      type: "anchor:shelf-route-add",
      route: { id: crypto.randomUUID(), name, site: draft.site, steps: draft.steps },
    });
    if (r.ok) {
      unnamed = null;
      taskForm.hidden = true;
    }
    say(r.ok ? WORDS.taskSaved : WORDS.problem);
  })();
});

$<HTMLButtonElement>("task-cancel").addEventListener("click", () => {
  unnamed = null;
  taskForm.hidden = true;
  say(WORDS.recordCancelled);
});

async function removeTask(r: Route): Promise<void> {
  const reply = await toStore({ type: "anchor:shelf-route-remove", id: r.id });
  say(reply.ok ? WORDS.removed : WORDS.problem);
}

// ---- Guiding a task ----

function guideMessage(step: Step, reply: GuideReply): string {
  if (reply.detour) return reply.detour;
  if (reply.tier === "unsure")
    return reply.state === "logged-out" ? WORDS.signedOut : WORDS.stepLost;
  if (reply.inMenu) return WORDS.inMenu;
  return reply.tier === "fairly" ? `${step.instruction} ${WORDS.fairly}` : step.instruction;
}

function renderGuideReply(reply: GuideReply): void {
  if (!guiding) return;
  const { route, index } = guiding;
  const step = route.steps[index];
  if (!step) return;
  say(guideMessage(step, reply));
  const label = step.fingerprint ? labelOf(step.fingerprint) : step.instruction;
  details.textContent = detailsFor(`Step ${index + 1}, ${label}`, reply);
  const lost = reply.tier === "unsure" && reply.state !== "logged-out" && !reply.detour;
  showNote(lost && where ? routeHelpNote(where.site, route.name, index, step, new Date()) : null);
  // A lost step: once the helper has helped, the person can carry on with Next, or the helper
  // can pick the step again on the page.
  guideNext.hidden = step.kind === "click" && reply.tier !== "unsure";
  guideRepick.hidden = !lost || !step.fingerprint;
}

async function sendStep(): Promise<void> {
  if (!guiding) return;
  const { route, index } = guiding;
  const step = route.steps[index];
  if (!step) {
    finishGuide();
    return;
  }
  guideBox.hidden = false;
  guideTitle.textContent = route.name;
  guideProgress.textContent = `Step ${index + 1} of ${route.steps.length}`;
  guideText.textContent = step.instruction;
  guideNext.hidden = step.kind === "click";
  guideRepick.hidden = true;
  showNote(null);
  say(WORDS.looking);
  const next = route.steps[index + 1];
  const page = step.fingerprint?.pagePattern;
  const pageMates = route.steps.flatMap((st, i) =>
    i !== index && st.fingerprint && st.fingerprint.pagePattern === page ? [st.fingerprint] : [],
  );
  const reply = await toPage<GuideReply>({
    type: "anchor:guide-step",
    index,
    step,
    ...(next ? { next } : {}),
    siteButtons: buttons,
    pageMates,
  });
  // The person may have moved on while this step was being found.
  if (guiding?.index !== index) return;
  if (reply) renderGuideReply(reply);
}

function finishGuide(): void {
  guiding = null;
  guideBox.hidden = true;
  showNote(null);
  keepMessage = WORDS.taskDone;
  say(WORDS.taskDone);
}

async function startGuide(r: Route): Promise<void> {
  if (recording) return;
  if (advance) clearTimeout(advance);
  guiding = { route: r, index: 0 };
  keepMessage = null;
  await sendStep();
}

async function stopGuide(announce: boolean): Promise<void> {
  if (advance) clearTimeout(advance);
  const was = guiding !== null;
  guiding = null;
  guideBox.hidden = true;
  if (was) await toPage({ type: "anchor:guide-stop" });
  if (was && announce) {
    showNote(null);
    say(WORDS.taskStopped);
  }
}

/** After a page load, show the current step again on the new page. */
async function resumeGuide(): Promise<boolean> {
  if (!guiding || !where || where.site !== guiding.route.site) return false;
  if (advance) clearTimeout(advance);
  await sendStep();
  return true;
}

/** The person did a step. Move on; if the page is about to load, the load shows the next step. */
function stepDone(through: number): void {
  if (!guiding || through < guiding.index) return;
  guiding.index = through + 1;
  if (guiding.index >= guiding.route.steps.length) {
    finishGuide();
    return;
  }
  if (advance) clearTimeout(advance);
  advance = setTimeout(() => {
    advance = undefined;
    void sendStep();
  }, 400);
}

guideRepick.addEventListener("click", () => {
  if (!guiding) return;
  void startRepick({ kind: "step", routeId: guiding.route.id, index: guiding.index });
});

guideNext.addEventListener("click", () => {
  if (!guiding) return;
  stepDone(guiding.index);
});

$<HTMLButtonElement>("guide-stop").addEventListener("click", () => void stopGuide(true));

// ---- First-run setup (M4): three plain questions, then before and after on the page ----

type Answer = { label: string; set: Partial<AdaptSettings> };

const QUESTIONS: { ask: string; answers: Answer[] }[] = [
  {
    ask: WORDS.askText,
    answers: [
      { label: "No", set: { text: "normal" } },
      { label: "A little", set: { text: "larger" } },
      { label: "A lot", set: { text: "largest" } },
    ],
  },
  {
    ask: WORDS.askTargets,
    answers: [
      { label: "No", set: { targets: false } },
      { label: "Yes", set: { targets: true } },
    ],
  },
  {
    ask: WORDS.askCalm,
    answers: [
      { label: "No", set: { calm: false } },
      { label: "Yes", set: { calm: true } },
    ],
  },
];

async function startSetup(): Promise<void> {
  await stopGuide(false);
  setup = { step: 0, answers: { ...ADAPT_OFF }, before: false };
  await toPage({ type: "anchor:adapt-show", settings: null });
  await renderSetup();
}

async function renderSetup(): Promise<void> {
  if (!setup) return;
  showNote(null);
  everyday.hidden = true;
  helperBox.hidden = true;
  setupBox.hidden = false;
  const q = QUESTIONS[setup.step];
  setupTry.hidden = q !== undefined;
  if (q) {
    setupAnswers.hidden = false;
    setupAnswers.replaceChildren(
      ...q.answers.map((a) =>
        button(a.label, () => {
          if (!setup) return;
          setup.answers = { ...setup.answers, ...a.set };
          setup.step += 1;
          void renderSetup();
        }),
      ),
    );
    say(q.ask);
    return;
  }
  // All answered: show the page with the answers, straight away (not saved yet).
  setupAnswers.hidden = true;
  setupAnswers.replaceChildren();
  const idle = isIdle(planFor(setup.answers));
  setupToggle.hidden = idle;
  setupToggle.textContent = setup.before ? "See it after" : "See it before";
  if (idle) {
    await toPage({ type: "anchor:adapt-show", settings: null });
    say(WORDS.tryNothing);
    return;
  }
  const shown = await toPage<{ ok: boolean }>({
    type: "anchor:adapt-show",
    settings: setup.before ? ADAPT_OFF : setup.answers,
  });
  if (!shown) say(WORDS.tryNoPage);
  else say(setup.before ? WORDS.tryBefore : WORDS.tryAfter);
}

function endSetup(): void {
  setup = null;
  setupBox.hidden = true;
  everyday.hidden = false;
  helperBox.hidden = false;
}

setupToggle.addEventListener("click", () => {
  if (!setup) return;
  setup.before = !setup.before;
  void renderSetup();
});

$<HTMLButtonElement>("setup-keep").addEventListener("click", () => {
  const draft = setup;
  if (!draft) return;
  void (async () => {
    const r = await toStore({ type: "anchor:shelf-adapt-set", settings: draft.answers });
    if (!r.ok) {
      say(WORDS.problem);
      return;
    }
    endSetup();
    // The saved answers take over from the preview (the same, now kept).
    await toPage({ type: "anchor:adapt-show", settings: null });
    say(WORDS.setupSaved);
  })();
});

$<HTMLButtonElement>("setup-over").addEventListener("click", () => {
  if (!setup) return;
  setup = { step: 0, answers: { ...ADAPT_OFF }, before: false };
  void (async () => {
    await toPage({ type: "anchor:adapt-show", settings: null });
    await renderSetup();
  })();
});

$<HTMLButtonElement>("setup-later").addEventListener("click", () => {
  setupLater = true;
  endSetup();
  void (async () => {
    await toPage({ type: "anchor:adapt-show", settings: null });
    say(WORDS.setupLater);
  })();
});

$<HTMLButtonElement>("setup-ask").addEventListener("click", () => void startSetup());

// ---- Always there ----

$<HTMLButtonElement>("show-original").addEventListener("click", () => {
  void (async () => {
    showNote(null);
    await toPage({ type: "anchor:show-original" });
    if (recording) stopRecordingUi();
    await stopGuide(false);
    if (setup && setup.step >= QUESTIONS.length) {
      // Trying out the answers: the page now shows "before".
      setup.before = true;
      setupToggle.textContent = "See it after";
    }
    showChanges.hidden = setup !== null;
    say(WORDS.original);
  })();
});

showChanges.addEventListener("click", () => {
  void (async () => {
    await toPage({ type: "anchor:adapt-show", settings: null });
    showChanges.hidden = true;
    say(WORDS.changesBack);
  })();
});

$<HTMLButtonElement>("copy-note").addEventListener("click", () => {
  void navigator.clipboard.writeText(noteText.textContent ?? "").then(
    () => say(WORDS.copied),
    () => say(WORDS.copyFailed),
  );
});

// Events come from the content script of the tab this shelf is for.
browser.runtime.onMessage.addListener((message: unknown, sender) => {
  if (sender.tab?.id === undefined || sender.tab.id !== tabId) return undefined;
  const event = PageEventSchema.safeParse(message);
  if (!event.success) return undefined;
  const e = event.data;
  switch (e.type) {
    case "anchor:warning-changed":
      void warningChanged();
      break;
    case "anchor:recorded":
      if (recording && e.step.fingerprint?.site === recording.site) {
        recording.steps.push(e.step);
        renderRecorded();
      }
      break;
    case "anchor:step-done":
      stepDone(e.through);
      break;
    case "anchor:guide-update":
      if (guiding?.index === e.index) renderGuideReply(e.reply);
      break;
    case "anchor:pick-cancelled":
      repicking = null;
      say(WORDS.pickCancelled);
      break;
    case "anchor:picked":
      if (repicking) {
        void finishRepick(e.fingerprint);
        break;
      }
      pending = e.fingerprint;
      nameInput.defaultValue = displayName(pending);
      nameForm.reset();
      nameForm.hidden = false;
      $<HTMLDetailsElement>("helper").open = true;
      nameInput.focus();
      nameInput.select();
      say("What should this button be called?");
      break;
  }
  return undefined;
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && STORE_KEY in changes) void loadButtons();
});

browser.tabs.onActivated.addListener(() => {
  if (!pinned) void refresh();
});

browser.tabs.onUpdated.addListener((id, info) => {
  if (id !== tabId) return;
  // A page is loading after a step: its load will show the next step, not the timer.
  if (info.status === "loading" && advance) {
    clearTimeout(advance);
    advance = undefined;
  }
  if (info.status === "complete") void refresh();
});

void refresh();
