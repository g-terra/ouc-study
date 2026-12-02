// Every page of the app renders on the demo semester, with no errors in the browser console.
import { expect, test } from "@playwright/test";

const SEM = "/2026-Demo";
const PAGES: [path: string, name: string][] = [
  ["", "Dashboard"], ["/plan", "Plan"], ["/timeline", "Timeline"], ["/courses", "Courses"],
  ["/notes", "Notes"], ["/quizzes", "Quizzes"], ["/assignments", "Assignments"], ["/updates", "Updates"],
];

// what went wrong in the browser during the current test (tests in a worker run one at a time)
let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  // these tests cover the classic look (the new look, the default, is in v2.spec.ts)
  await page.addInitScript(() => { try { localStorage.setItem("ouc-ui", "classic"); localStorage.setItem("ouc-tour-seen", "1"); } catch {} });
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
});
test.afterEach(async () => expect(errors, "browser errors").toEqual([]));

for (const [path, name] of PAGES) {
  test(`${name} page renders`, async ({ page }) => {
    await page.goto(`${SEM}${path}`);
    await expect(page.getByRole("link", { name, exact: true }).first()).toBeVisible();
    await expect(page.locator("main")).not.toBeEmpty();
  });
}

test("the demo course, its note and assignment show up", async ({ page }) => {
  await page.goto(`${SEM}/courses`);
  await expect(page.getByText("Demo Studies").first()).toBeVisible();
  await page.goto(`${SEM}/notes`);
  await page.getByText("Week 1 · Getting started").first().click();
  await expect(page.getByText("Smoke tests open every page")).toBeVisible();
  await page.goto(`${SEM}/assignments`);
  await expect(page.getByText("Assignment 1").first()).toBeVisible();
});

test("a quiz plays to the end, and its score is saved and shown", async ({ page }) => {
  await page.goto(`${SEM}/quizzes`);
  await page.getByText("Week 1 · Getting started").first().click();
  // true or false: right
  await page.getByRole("radio", { name: "True" }).click();
  await page.getByRole("button", { name: "Check answer" }).click();
  await expect(page.getByText("Right!")).toBeVisible();
  await page.getByRole("button", { name: "Next question" }).click();
  // one answer: wrong
  await page.getByRole("radio", { name: "Your own semester" }).click();
  await page.getByRole("button", { name: "Check answer" }).click();
  await expect(page.getByText("Not quite. The answer: The demo semester")).toBeVisible();
  await page.getByRole("button", { name: "Next question" }).click();
  // select all that apply, with "None of the above" kept last
  await expect(page.getByRole("checkbox").last()).toHaveText(/None of the above/);
  for (const name of ["Demo data", "App", "Smoke test"]) await page.getByRole("checkbox", { name }).click();
  await page.getByRole("button", { name: "Check answer" }).click();
  await page.getByRole("button", { name: "See my score" }).click();
  await expect(page.getByText("You scored 2 out of 3")).toBeVisible();
  await expect(page.getByText("+20 points")).toBeVisible();
  await expect(page.getByText("Score saved on this computer.")).toBeVisible();
  // the quiz list and the course page show the best score
  await page.getByRole("link", { name: "All quizzes" }).last().click();
  await expect(page.getByText(/Best 2\/3 · \d+ tr(y|ies)/)).toBeVisible();   // (a retry adds a try)
  await page.goto(`${SEM}/courses/DEMO101`);
  await expect(page.getByText("best 67%").first()).toBeVisible();
});

const QUIZ = `${SEM}/quizzes/DEMO101/week-01-getting-started`;
const savedRun = async (page: import("@playwright/test").Page) =>
  (await (await page.request.get("/api/quiz/attempts?sem=2026-Demo")).json()).runs?.["DEMO101/week-01-getting-started"];

test("a quiz stopped midway picks up where it was left, or starts over", async ({ page }) => {
  await page.goto(QUIZ);
  await page.getByRole("radio", { name: "True" }).click();
  await page.getByRole("button", { name: "Check answer" }).click();
  await page.getByRole("button", { name: "Next question" }).click();
  await page.getByRole("radio", { name: "The demo semester" }).click();
  await expect.poll(async () => (await savedRun(page))?.answers?.[1]).toBeTruthy();   // saved as you go
  // later: the list says it's under way, and opening it picks up at the same question with the same answers
  await page.goto(`${SEM}/quizzes`);
  await expect(page.getByText("In progress · question 2 of 3")).toBeVisible();
  await page.getByText("Week 1 · Getting started").first().click();
  await expect(page.getByText("Question 2 of 3")).toBeVisible();
  await expect(page.getByText("1 right so far")).toBeVisible();
  await expect(page.getByRole("radio", { name: "The demo semester" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("Picked up where you left off.")).toBeVisible();
  // or start over
  await page.getByRole("button", { name: "Start over" }).click();
  await expect(page.getByText("Question 1 of 3")).toBeVisible();
  await expect(page.getByRole("radio", { name: "True" })).toHaveAttribute("aria-checked", "false");
  await expect.poll(() => savedRun(page)).toBeUndefined();
});

test("each question links to the material it comes from, and its explanation says where that is", async ({ page }) => {
  await page.goto(QUIZ);
  const q = page.getByRole("region", { name: "Question" });
  // a cited slide opens the slide viewer at that slide, in a new tab so the quiz stays open
  const slide = q.getByRole("link", { name: "Demo lecture.pptx, slide 2" });
  await expect(slide).toHaveAttribute("href", "/2026-Demo/slides/courses%2FDEMO101-Demo-Studies%2F01-Week-1-Getting-started%2FDemo%20lecture.pptx#2");
  await expect(slide).toHaveAttribute("target", "_blank");
  await page.getByRole("radio", { name: "True" }).click();
  await page.getByRole("button", { name: "Check answer" }).click();
  const why = page.getByRole("note", { name: "Where this comes from" });
  await expect(why.getByRole("link", { name: "Demo lecture.pptx, slide 2" })).toBeVisible();
  await page.getByRole("button", { name: "Next question" }).click();
  // a PDF page and a web page
  await expect(q.getByRole("link", { name: "Demo reading.pdf, p. 1" })).toHaveAttribute("href", /\/2026-Demo\/pdf\/.*Demo%20reading\.pdf#page=1$/);
  await expect(q.getByRole("link", { name: "example.org" })).toHaveAttribute("href", "https://example.org/smoke-testing");
  await page.getByRole("radio", { name: "The demo semester" }).click();
  await page.getByRole("button", { name: "Check answer" }).click();
  await page.getByRole("button", { name: "Next question" }).click();
  // a question with no citations of its own points to what the whole quiz was made from
  await expect(q.getByText("From the material:")).toBeVisible();
  await expect(q.getByRole("link", { name: "week-01-getting-started" })).toHaveAttribute("href", "/2026-Demo/notes/DEMO101/week-01-getting-started");
  await page.getByRole("button", { name: "Start over" }).click();
  await expect.poll(() => savedRun(page)).toBeUndefined();
});

test("you can go back to an answered question, and the end sums up the concepts the quiz covered", async ({ page }) => {
  await page.goto(QUIZ);
  await expect(page.getByRole("button", { name: "Previous question" })).toHaveCount(0);   // nothing before the first
  await page.getByRole("radio", { name: "True" }).click();
  await page.getByRole("button", { name: "Check answer" }).click();
  await page.getByRole("button", { name: "Next question" }).click();
  // back to question 1: it shows the answer given and the explanation, and can't be answered again
  await page.getByRole("button", { name: "Previous question" }).click();
  await expect(page.getByText("Question 1 of 3")).toBeVisible();
  await expect(page.getByRole("radio", { name: "True" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("radio", { name: "True" })).toBeDisabled();
  await expect(page.getByText("Right!")).toBeVisible();
  await page.getByRole("button", { name: "Next question" }).click();
  await expect(page.getByText("Question 2 of 3")).toBeVisible();
  await page.getByRole("radio", { name: "Your own semester" }).click();
  await page.getByRole("button", { name: "Check answer" }).click();
  await page.getByRole("button", { name: "Next question" }).click();
  for (const name of ["Demo data", "App", "Smoke test"]) await page.getByRole("checkbox", { name }).click();
  await page.getByRole("button", { name: "Check answer" }).click();
  await page.getByRole("button", { name: "See my score" }).click();
  // the concepts: the quiz's overview with how you did on each, and a topic only the questions name
  const concepts = page.getByRole("region", { name: "Concepts in this quiz" });
  await expect(concepts.getByRole("heading", { name: "What smoke tests are for" })).toBeVisible();
  await expect(concepts).toContainText("Smoke tests open every page of the app");
  await expect(concepts.getByRole("link", { name: "Demo lecture.pptx, slide 2" })).toBeVisible();
  await expect(concepts.getByText("1 of 1 right").first()).toBeVisible();
  await expect(concepts.getByRole("heading", { name: "Demo data" }).locator("xpath=..")).toContainText("0 of 1 right");
  await expect(concepts.getByRole("heading", { name: "How it fits together" })).toBeVisible();
});

test("a quiz's progress can be reset; Make a quiz opens a pop-up; Remove asks first", async ({ page }) => {
  await page.goto(`${SEM}/quizzes/DEMO101/week-01-getting-started`);
  for (const pick of [page.getByRole("radio", { name: "True" }), page.getByRole("radio").first(), page.getByRole("checkbox").first()]) {
    await pick.click();
    await page.getByRole("button", { name: "Check answer" }).click();
    await page.getByRole("button", { name: /Next question|See my score/ }).click();
  }
  await expect(page.getByText("Score saved on this computer.")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "↺ Reset progress" }).click();
  await expect(page.getByText("Question 1 of 3")).toBeVisible();
  await page.goto(`${SEM}/quizzes`);
  await expect(page.getByText("Not played yet")).toBeVisible();
  // Remove: cancelling keeps the quiz
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "🗑 Remove" }).click();
  await expect(page.getByText("Week 1 · Getting started")).toBeVisible();
  // the pop-up picks one class or the whole course, without opening the chat
  await page.getByRole("button", { name: "Make a quiz" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Make a quiz" });
  await dialog.getByText("One class").click();
  await expect(dialog.getByRole("combobox", { name: "Class", exact: true })).toHaveValue("1");
  // a proposed name that follows the choice, until you type your own
  const name = dialog.getByRole("textbox", { name: "Name" });
  await expect(name).toHaveValue("Lecture 1 · Getting started");
  await dialog.getByText("Whole course", { exact: true }).click();
  await expect(name).toHaveValue("Demo Studies · Whole course");
  await name.fill("My revision quiz");
  await dialog.getByText("One class").click();
  await expect(name).toHaveValue("My revision quiz");
  await name.fill("");   // emptied: the proposal comes back
  await expect(name).toHaveValue("Lecture 1 · Getting started");
  // Sync now makes a quiz for every class, so the pop-up doesn't offer it
  await expect(dialog.getByText("Every class", { exact: true })).toHaveCount(0);
  // a custom quiz: your topics, the course material only or the web too
  await dialog.getByText("Custom", { exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Make quiz" })).toBeDisabled();   // no topics yet
  await dialog.getByRole("textbox", { name: "Topics" }).fill("Smoke tests and demo data");
  await expect(name).toHaveValue("Demo Studies · Smoke tests and demo data");
  await expect(dialog.getByRole("radio", { name: /Course material only/ })).toBeChecked();
  await dialog.getByText("Course material and the web").click();
  await expect(dialog.getByRole("button", { name: "Make quiz" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

test("settings shows the installed app version", async ({ page }) => {
  const { version } = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("../package.json", import.meta.url), "utf8"));
  await page.goto(SEM);
  await page.getByRole("button", { name: /^Settings/ }).click();
  await expect(page.getByRole("dialog", { name: "Settings" }).getByTestId("app-version")).toContainText(`v${version}`);
});

test("settings: video transcripts are optional; Set up Whisper, then an on/off switch", async ({ page }) => {
  let w = { enabled: true, available: false, engine: null as string | null, installing: false, error: null, manual: "ouc transcribe --setup" };
  const posted: unknown[] = [];
  await page.route("**/api/ai/transcribe**", (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      posted.push(body);
      w = body.setup ? { ...w, available: true, engine: "whisper.cpp (small)" } : { ...w, enabled: body.enabled };
    }
    return route.fulfill({ json: w });
  });
  await page.goto(SEM);
  await page.getByRole("button", { name: /^Settings/ }).click();
  const box = page.getByRole("dialog", { name: "Settings" }).getByTestId("video-transcripts");
  await expect(box).toContainText("Whisper isn't set up");
  await box.getByRole("button", { name: "Set up Whisper" }).click();
  const sw = box.getByRole("switch", { name: "Make video transcripts" });
  await expect(sw).toBeChecked();
  await expect(box).toContainText("whisper.cpp (small)");
  await sw.uncheck();
  await expect(box).toContainText("Off");
  // a sliding switch, not a checkbox, and the keyboard flips it too
  await expect(box.getByRole("checkbox")).toHaveCount(0);
  await sw.focus();
  await page.keyboard.press("Space");
  await expect(sw).toBeChecked();
  expect(posted).toEqual([{ setup: true }, { enabled: false }, { enabled: true }]);
});

test("the app's local APIs answer", async ({ request }) => {
  const u = await request.get("/api/update");
  expect(u.ok()).toBeTruthy();
  expect(await u.json()).toHaveProperty("current");
  expect((await request.get("/api/eclass/status")).status()).toBeLessThan(500);
  expect((await request.get("/api/quiz/attempts?sem=2026-Demo")).ok()).toBeTruthy();
  expect((await request.post("/api/quiz/attempts", { data: { sem: "2026-Demo", quiz: "../x", results: [true] } })).status()).toBe(400);
  expect((await request.delete("/api/quiz?sem=2026-Demo&quiz=DEMO101/nope")).status()).toBe(404);
  expect((await request.delete("/api/quiz?sem=2026-Demo&course=NOPE101")).ok()).toBeTruthy();   // nothing to remove
  expect((await request.delete("/api/quiz?sem=2026-Demo&course=../x")).status()).toBe(400);
  expect((await request.get("/api/ai/quiz")).ok()).toBeTruthy();
  expect(await (await request.get("/api/ai/transcribe")).json()).toHaveProperty("available");
});

test("a course's slides open in the slide viewer", async ({ page }) => {
  await page.goto(`${SEM}/courses/DEMO101`);
  const link = page.getByRole("link", { name: /Demo lecture/ });
  if (!(await link.isVisible())) await page.getByRole("button", { name: /Getting started/ }).click();
  await link.click();
  await expect(page).toHaveURL(/\/slides\//);
  // with LibreOffice the slides show (the first with its narration); without it, how to get it
  await expect(page.getByTestId("slide-counter").or(page.getByText("can't be shown here yet"))).toBeVisible({ timeout: 60_000 });
  if (await page.getByTestId("slide-counter").isVisible()) {
    await expect(page.getByTestId("slide-counter")).toHaveText("Slide 1 / 2");
    await expect(page.locator("audio")).toHaveCount(1);
    await expect(page.getByTestId("slide-transcript")).toContainText("This first slide says hello.");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("slide-counter")).toHaveText("Slide 2 / 2");
    await expect(page.locator("audio")).toHaveCount(0);
    await expect(page.getByTestId("slide-transcript")).toHaveCount(0);
  }
  await expect(page.getByRole("link", { name: /Download/ }).first()).toHaveAttribute("href", /Demo%20lecture\.pptx$/);
});

test("a course's PDF opens in the app's PDF viewer, not a new tab", async ({ page }) => {
  await page.goto(`${SEM}/courses/DEMO101`);
  const link = page.getByRole("link", { name: /Demo reading/ });
  if (!(await link.isVisible())) await page.getByRole("button", { name: /Getting started/ }).click();
  await expect(link).not.toHaveAttribute("target", "_blank");
  await link.click();
  await expect(page).toHaveURL(/\/pdf\/.*Demo%20reading\.pdf/);
  await expect(page.getByRole("heading", { name: "Demo reading" })).toBeVisible();
  await expect(page.getByTestId("slide-counter")).toHaveText("Page 1 / 3");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("slide-counter")).toHaveText("Page 2 / 3");
  await expect(page).toHaveURL(/#page=2$/);
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByTestId("slide-counter")).toHaveText("Page 3 / 3");
  await expect(page.getByRole("link", { name: /Download/ }).first()).toHaveAttribute("href", /Demo%20reading\.pdf$/);
});

test("a class video opens on its own page, the transcript beside it: a line jumps there, full screen works", async ({ page }) => {
  await page.goto(`${SEM}/courses/DEMO101`);
  const video = page.getByRole("link", { name: /Welcome to the demo/ });
  if (!(await video.isVisible())) await page.getByRole("button", { name: /Getting started/ }).click();
  // a video and narrated slides open with their transcript (marked on the week), not as .md files
  await expect(page.getByText("transcript", { exact: true })).toHaveCount(2);
  await expect(video).toHaveAttribute("href", /\/video\/.*Welcome\.mp4$/);
  await video.click();
  await expect(page).toHaveURL(/\/video\/courses%2FDEMO101/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Video: Welcome to the demo");
  await expect(page.getByTestId("class-video")).toHaveAttribute("src", /Video-Welcome-to-the-demo\/Welcome\.mp4$/);
  const transcript = page.getByTestId("transcript");
  await expect(transcript).toContainText("Welcome to the demo course.");
  const later = transcript.getByRole("button", { name: /0:30 Next, open the lecture slides/ });
  await later.click();
  await expect(later).toHaveAttribute("aria-current", "true");
  expect(await page.getByTestId("class-video").evaluate((v) => Math.round((v as unknown as { currentTime: number }).currentTime))).toBe(30);
  await page.getByRole("button", { name: /Full screen/ }).click();
  await expect.poll(() => page.evaluate("document.fullscreenElement?.tagName")).toBe("VIDEO");
});

test("a transcript in the wrong language can be made again from the video page", async ({ page }) => {
  let posted: unknown = null;
  await page.route("**/api/ai/transcribe", (route) => {
    posted = route.request().postDataJSON();
    return route.fulfill({ json: { ok: true } });
  });
  // while it's being made again the transcript is gone, then it's back
  let gone = false;
  await page.route("**/Welcome.transcript.md", (route) => (gone ? route.fulfill({ status: 404, body: "File not found" }) : route.continue()));
  await page.goto(`${SEM}/video/${encodeURIComponent("courses/DEMO101-Demo-Studies/01-Week-1-Getting-started/Video-Welcome-to-the-demo/Welcome.mp4")}`);
  const redo = page.getByTestId("transcript-redo");
  await redo.getByRole("combobox", { name: "Language spoken" }).selectOption("el");
  gone = true;
  await redo.getByRole("button", { name: "Make it again" }).click();
  await expect(page.getByTestId("transcript-redoing")).toBeVisible();
  expect(posted).toEqual({ redo: "courses/DEMO101-Demo-Studies/01-Week-1-Getting-started/Video-Welcome-to-the-demo/Welcome.mp4", language: "el" });
  gone = false;
  await expect(page.getByTestId("transcript")).toContainText("Welcome to the demo course.", { timeout: 15_000 });
});

test("the activity bar shows background work, and Details opens each part", async ({ page }) => {
  await page.route("**/api/ai/prep", (r) => r.fulfill({ json: {
    enabled: true, busy: false, running: [], queue: [], finished: [], total: 0, done: 0, error: null,
    transcribe: { enabled: true, busy: true, total: 3, done: 1, made: 1, failed: 0, current: "courses/DEMO101-Demo-Studies/01-Week-1-Getting-started/Video-Welcome-to-the-demo/Welcome.mp4", error: null },
  } }));
  await page.goto(SEM);
  await expect(page.getByText("Transcribing class videos: 1 of 3")).toBeVisible();
  await page.getByRole("button", { name: /Details/ }).click();
  await expect(page.getByTestId("activity-details")).toContainText("now: Welcome.mp4");
  await page.getByRole("button", { name: /Hide details/ }).click();
  await expect(page.getByTestId("activity-details")).toHaveCount(0);
});

test("Ask AI expands to a full page and back to the pop-up, keeping what's typed", async ({ page }) => {
  await page.goto(`${SEM}/courses`);
  await page.getByRole("button", { name: "Ask AI" }).click();
  const popup = page.getByRole("dialog", { name: "Ask AI" });
  await popup.getByRole("textbox", { name: "Message" }).fill("Explain week 1 in depth");
  await popup.getByRole("button", { name: "Open as a full page" }).click();
  await expect(page).toHaveURL(/\/2026-Demo\/chat$/);
  await expect(popup).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Ask AI" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Chat history" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("Explain week 1 in depth");
  await page.getByRole("button", { name: "Back to the pop-up" }).click();
  await expect(page).toHaveURL(/\/2026-Demo\/courses$/);
  await expect(popup.getByRole("textbox", { name: "Message" })).toHaveValue("Explain week 1 in depth");
});

test("chat history can be hidden on the full page, and chats deleted one by one or all at once", async ({ page }) => {
  // made-up chats served by the test, so your own saved chats are never touched
  let chats = ["one", "two", "three"].map((id, i) => ({ id: `chat-${id}`, title: `Chat ${id}`, updatedAt: `2026-10-0${3 - i}T10:00:00Z` }));
  await page.route("**/api/ai/chats**", (route) => {
    const id = new URL(route.request().url()).pathname.split("/api/ai/chats")[1].replace(/^\//, "");
    if (route.request().method() === "DELETE") {
      const before = chats.length;
      chats = id ? chats.filter((c) => c.id !== id) : [];
      return route.fulfill({ json: { deleted: before - chats.length, kept: 0 } });
    }
    const c = chats.find((x) => x.id === id);
    return id ? route.fulfill(c ? { json: { ...c, messages: [] } } : { status: 404, json: {} }) : route.fulfill({ json: { chats } });
  });
  page.on("dialog", (d) => d.accept());
  await page.goto(`${SEM}/chat`);
  const side = page.getByRole("navigation", { name: "Chat history" });
  await expect(side.getByText("Chat two")).toBeVisible();
  await side.getByRole("button", { name: "Delete Chat two" }).click();
  await expect(side.getByText("Chat two")).toBeHidden();
  await expect(side.getByText("Chat one")).toBeVisible();
  // hidden stays hidden after a reload
  await side.getByRole("button", { name: "Hide" }).click();
  await expect(side).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Ask AI" })).toBeVisible();
  await expect(side).toBeHidden();
  await page.getByRole("button", { name: "Show history" }).click();
  await side.getByRole("button", { name: "Delete all chats" }).click();
  await expect(side.getByText("No chats yet.")).toBeVisible();
});

test("a flow in a chat reply shows as a Mermaid diagram; code that isn't a diagram stays as code", async ({ page }) => {
  const text = "How a neuron fires:\n\n```mermaid\nflowchart TD\n  A[Input] --> B[\"V ≥ threshold?\"]\n  B -- yes --> C[Spike]\n```\n\nNot a diagram:\n\n```mermaid\nthis is not mermaid -->\n```";
  const chat = { id: "chat-flow", title: "Flows", updatedAt: "2026-10-01T10:00:00Z", messages: [{ role: "user", text: "Explain it" }, { role: "assistant", text }] };
  await page.route("**/api/ai/chats**", (route) => route.fulfill({ json: route.request().url().includes("chat-flow") ? chat : { chats: [chat] } }));
  await page.goto(`${SEM}/chat/chat-flow`);
  const diagram = page.locator("figure[data-diagram] svg");
  await expect(diagram).toHaveCount(1, { timeout: 20_000 });   // mermaid loads on demand, slowly on a busy machine
  await expect(diagram).toContainText("Spike");
  await expect(page.getByText("this is not mermaid -->")).toBeVisible();
});

test("a formula in a chat reply has a Copy LaTeX button, and copying selected maths gives its LaTeX", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const text = "The length constant:\n\n$$\n\\lambda = \\sqrt{\\frac{r_m}{r_i}}\n$$\n\nand inline $\\tau = r_m c_m$ too.";
  const chat = { id: "chat-math", title: "Maths", updatedAt: "2026-10-01T10:00:00Z", messages: [{ role: "user", text: "Explain it" }, { role: "assistant", text }] };
  await page.route("**/api/ai/chats**", (route) => route.fulfill({ json: route.request().url().includes("chat-math") ? chat : { chats: [chat] } }));
  await page.goto(`${SEM}/chat/chat-math`);
  const copy = page.getByRole("button", { name: "Copy LaTeX" });
  await expect(copy).toHaveCount(1);   // display formulas only
  await page.locator(".math-display").hover();
  await copy.click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  // (browser code as strings: this package is typed without the DOM)
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe("\\lambda = \\sqrt{\\frac{r_m}{r_i}}");
  // selecting maths and copying gives the LaTeX, not KaTeX's jumbled text
  const copied = await page.evaluate(`(() => {
    const math = document.querySelector(".math-inline");
    getSelection().selectAllChildren(math);
    const data = new DataTransfer();
    math.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData("text/plain");
  })()`);
  expect(copied).toBe("$\\tau = r_m c_m$");
});

test("the AI and its model are picked next to Send; the default is named and the pick is sent", async ({ page }) => {
  // a made-up status: Claude Code (its own default unknown) and Codex (default gpt-5)
  const tool = (id: string, label: string, models: string[], chosen = false, model?: string) => ({ id, label, state: "connected", chosen, models, model });
  await page.route("**/api/ai/status**", (route) => route.fulfill({ json: {
    chosen: "claude", label: "Claude Code", agentic: true, ready: true, reason: "", token: "t",
    tools: [tool("claude", "Claude Code", ["sonnet", "opus", "haiku"], true), tool("codex", "Codex", ["gpt-5", "gpt-5-codex"], false, "gpt-5"),
      { ...tool("opencode", "opencode", ["gemma4:26b"], false, "gemma4:26b"), detail: "gemma4:26b on Ollama" }],
  } }));
  let sent: Record<string, unknown> | undefined;
  await page.route("**/api/ai/run", (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ contentType: "text/event-stream", body: 'data: {"type":"text","text":"Hi!"}\n\ndata: {"type":"done","ok":true}\n\n' });
  });
  await page.goto(`${SEM}/chat`);
  const model = page.getByRole("combobox", { name: "Model" });
  // the AI list names each AI only; its model is in the Model picker
  await expect(page.getByRole("combobox", { name: "Which AI answers" }).locator("option")).toHaveText(["Claude Code", "Codex", "opencode"]);
  await expect(model.locator("option")).toHaveText(["Default (Claude Code's own)", "sonnet", "opus", "haiku"]);
  await model.selectOption("opus");
  // another AI has its own models, its default named
  await page.getByRole("combobox", { name: "Which AI answers" }).selectOption("codex");
  await expect(model.locator("option")).toHaveText(["Default (gpt-5)", "gpt-5-codex"]);
  await expect(model).toHaveValue("");
  await page.getByRole("combobox", { name: "Which AI answers" }).selectOption("claude");
  await expect(model).toHaveValue("opus");
  await page.getByRole("textbox", { name: "Message" }).fill("Hello");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Hi!")).toBeVisible();
  expect(sent).toMatchObject({ message: "Hello", model: "opus" });
  // the pick isn't kept: the default is set in Settings
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Model" })).toHaveValue("");
});

test("while the AI works on a message, the chat says it's thinking", async ({ page }) => {
  await page.route("**/api/ai/status**", (route) => route.fulfill({ json: {
    chosen: "claude", label: "Claude Code", agentic: true, ready: true, reason: "", token: "t",
    tools: [{ id: "claude", label: "Claude Code", state: "connected", chosen: true }],
  } }));
  let answer = () => {};
  const answered = new Promise<void>((ok) => { answer = ok; });
  await page.route("**/api/ai/run", async (route) => {
    await answered;
    return route.fulfill({ contentType: "text/event-stream", body: 'data: {"type":"chat","id":"c1","title":"Hello"}\n\ndata: {"type":"text","text":"Hi! How can I help?"}\n\ndata: {"type":"done","ok":true}\n\n' });
  });
  await page.goto(`${SEM}/chat`);
  await page.getByRole("textbox", { name: "Message" }).fill("hi");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Thinking…")).toBeVisible();
  await expect(page.getByText(/Planning the answer/)).toHaveCount(0);
  answer();
  await expect(page.getByText("Hi! How can I help?")).toBeVisible();
});

test("a note cites where each point comes from, and a citation opens the slide or the moment in the video", async ({ page }) => {
  await page.goto(`${SEM}/notes/DEMO101/week-01-getting-started`);
  const slide = page.getByRole("link", { name: "Demo lecture.pptx, slide 2" });
  await expect(page.getByText("From the material")).toBeVisible();
  await slide.click();
  await expect(page).toHaveURL(/\/slides\/.*Demo%20lecture\.pptx#2$/);
  await expect(page.getByTestId("slide-counter").or(page.getByText("can't be shown here yet"))).toBeVisible({ timeout: 60_000 });
  if (await page.getByTestId("slide-counter").isVisible()) await expect(page.getByTestId("slide-counter")).toHaveText("Slide 2 / 2");
  await page.goBack();
  await page.getByRole("link", { name: "Demo reading.pdf, p. 2" }).click();
  await expect(page).toHaveURL(/\/pdf\/.*Demo%20reading\.pdf#page=2$/);
  await expect(page.getByTestId("slide-counter")).toHaveText("Page 2 / 3");
  await page.goBack();

  await page.getByRole("link", { name: "Welcome.mp4 at 0:30" }).click();
  await expect(page).toHaveURL(/\/video\/.*Welcome\.mp4#t=30$/);
  await expect(page.getByTestId("transcript").getByRole("button", { name: /0:30 Next, open the lecture slides/ })).toHaveAttribute("aria-current", "true");
  await page.goBack();

  // citing the transcript works too: the video plays beside it, from that moment
  await page.getByRole("link", { name: "Welcome at 0:30" }).click();
  await expect(page).toHaveURL(/\/video\/.*Welcome\.transcript\.md#t=30$/);
  await expect(page.getByTestId("class-video")).toHaveAttribute("src", /Video-Welcome-to-the-demo\/Welcome\.mp4$/);
  await expect(page.getByTestId("transcript").getByRole("button", { name: /0:30 Next, open the lecture slides/ })).toHaveAttribute("aria-current", "true");
});
