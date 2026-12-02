import { defineConfig, type Plugin, type Connect } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
// @ts-ignore: plain JS module shared with the `ouc` command line
import { createAiApi } from "../../packages/ai/src/api.ts";
import { addAttempt, clearRun, readAttempts, readRuns, removeCourseQuizzes, removeQuiz, resetAttempts, saveRun } from "../../packages/content/src/quiz-store.ts";
import { readProgress, setDone } from "../../packages/content/src/progress-store.ts";
import { MAX_IMAGE, allAnswers, allChecks, allLayouts, allPolish, discardPolish, homeworkDir, saveAnswer, saveImage, saveLayout, saveTaskType } from "../../packages/content/src/homework-store.ts";
import { NO_BROWSER, findBrowser, makeHomeworkPdf, pdfFileName } from "../../packages/ai/src/homework-pdf.ts";
import { removeDate, saveDate } from "../../packages/content/src/dates.ts";
import { search, semesterDocs } from "../../packages/content/src/search.ts";
// @ts-ignore: plain JS module shared with the `ouc` command line
import { checkForUpdate, restartDetached } from "../../packages/cli/src/update.ts";
// @ts-ignore: plain JS module shared with the `ouc` command line
import { createSlidesApi, sendFile } from "../../packages/ai/src/slides.ts";
import { findBin } from "../../packages/ai/src/transcribe.ts";
import { createBackupApi } from "../../packages/backup/src/api.ts";
import { githubClientId } from "../../packages/backup/src/clients.ts";
import { backupNow } from "../../packages/backup/src/now.ts";

const HERE = fileURLToPath(new URL(".", import.meta.url));

// OUC_SEMESTERS / OUC_PUBLIC: another data folder, e.g. the demo semester of the smoke tests (e2e/)
const SEMESTERS = process.env.OUC_SEMESTERS ? resolve(process.env.OUC_SEMESTERS) : resolve(HERE, "../../semesters");
const MIME: Record<string, string> = {
  ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".json": "application/json", ".ipynb": "application/json", ".html": "text/html; charset=utf-8",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  // class videos play in the browser (sendFile answers byte ranges, so they can seek)
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav",
};

/** Runs a Node script from the repo root and resolves with its last JSON line on stdout. */
function runJson(args: string[]): Promise<any> {
  return new Promise((done) => {
    let out = "";
    const p = spawn(process.execPath, args, { cwd: resolve(HERE, "../..") });
    p.stdout.on("data", (d) => (out += d));
    p.on("exit", () => {
      const line = out.trim().split("\n").reverse().find((l) => l.startsWith("{"));
      try { done(line ? JSON.parse(line) : { ok: false, state: "error", error: "No response from sync script" }); }
      catch { done({ ok: false, state: "error", error: "Couldn't read the sync result" }); }
    });
  });
}
const SYNC = () => resolve(HERE, "../../packages/eclass-sync/daily.mjs");
/** Is the newest semester's course structure from the eClass API (so pull.mjs can fetch new files)? */
const apiSemester = () => {
  const dir = resolve(HERE, "../../semesters");
  const metas = existsSync(dir) ? readdirSync(dir).map((d) => resolve(dir, d, "_meta/eclass-meta.json")).filter(existsSync) : [];
  const newest = metas.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  return !!newest && /"source":\s*"api"/.test(readFileSync(newest, "utf8"));
};
const TSX = () => resolve(HERE, "../../node_modules/tsx/dist/cli.mjs");

/** /api/eclass/status (GET, cached 5 min; ?fresh=1 to force) and /api/eclass/sync (POST). */
function eclassApi(): Plugin {
  let cache: { at: number; body: any } | undefined;
  let syncing: Promise<any> | undefined;
  // what Sync now is doing, for the activity bar: { step: 1 check eClass, 2 download files, 3 build the app data; done/total/detail of the downloads }
  let progress: { step: number; phase?: string; done?: number; total?: number; detail?: string } | undefined;
  const send = (res: any, body: any) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); };
  const handler: Connect.NextHandleFunction = async (req, res, next) => {
    if (!req.url?.startsWith("/api/eclass/")) return next();
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/api/eclass/status") {
      // while syncing, answer from the cache (the activity bar asks every few seconds)
      if (!syncing && (!cache || Date.now() - cache.at > 5 * 60_000 || url.searchParams.has("fresh"))) {
        const body = await runJson([SYNC(), "--check", "--json"]);
        cache = { at: Date.now(), body: { ...body, checkedAt: new Date().toISOString(), syncing: !!syncing } };
      }
      return send(res, { ...cache?.body, syncing: !!syncing, progress: syncing ? progress : undefined });
    }
    if (url.pathname === "/api/eclass/sync" && req.method === "POST") {
      const node = (args: string[], onLine?: (l: string) => void) => new Promise((ok) => {
        const p = spawn(process.execPath, args, { cwd: resolve(HERE, "../..") });
        let buf = "";
        p.stdout.on("data", (d) => { buf += d; const lines = buf.split("\n"); buf = lines.pop()!; if (onLine) lines.forEach(onLine); });
        p.on("exit", ok);
      });
      if (!syncing) progress = { step: 1 };
      syncing ??= runJson([SYNC(), "--json", "--quiet"]).then(async (r) => {
        // new course files too (like `ouc sync`), for semesters whose structure comes from the eClass API
        if (r.ok && apiSemester()) {
          progress = { step: 2 };
          await node([resolve(HERE, "../../packages/eclass-sync/pull.mjs"), "--quiet", "--progress"], (l) => {
            try { const p = JSON.parse(l).progress; if (p) progress = { step: 2, ...p }; } catch { /* not a progress line */ }
          });
        }
        progress = { step: 3 };
        await node([TSX(), "packages/content/src/build.ts"]);
        cache = { at: Date.now(), body: { ok: r.ok, state: r.state, user: r.user ?? cache?.body?.user, error: r.error, checkedAt: new Date().toISOString() } };
        // then the backup (when it's set up and left on) and whatever notes and prep packs the AI still has to make
        if (r.ok) void autoBackup?.();
        return { ...r, ai: r.ok ? aiHandler?.catchUp() : undefined };
      }).finally(() => { syncing = undefined; });
      return send(res, await syncing);
    }
    res.statusCode = 404; res.end("{}");
  };
  return { name: "eclass-api", configureServer: (s) => { s.middlewares.use(handler); }, configurePreviewServer: (s) => { s.middlewares.use(handler); } };
}

/** /api/ai/*: the Ask AI panel talks to the agent chosen with `ouc ai setup` (see packages/ai/src/api.ts). */
let aiHandler: ReturnType<typeof createAiApi> | undefined;
function aiApi(): Plugin {
  const use = (s: { middlewares: Connect.Server }) => { aiHandler ??= createAiApi(resolve(HERE, "../..")); s.middlewares.use(aiHandler); };
  return {
    name: "ai-api", configurePreviewServer: use,
    configureServer(s) {
      use(s);
      // prepare open assignments that have no prep pack yet (again after each sync: see semesterFiles)
      setTimeout(() => aiHandler?.autoPrep(), 20_000).unref();
      // load the default AI's model now, so the first message doesn't wait for it ("warmUp": false turns it off)
      setTimeout(() => void aiHandler?.warmUp(), 3_000).unref();
    },
  };
}

/** /api/backup/*: Settings › Backup and the one-time prompt (packages/backup/src/api.ts). OUC_BACKUP_ROOT: another study folder, OUC_NO_BACKUP_PROMPT=1: no prompt (e2e). */
let autoBackup: (() => Promise<unknown>) | undefined;
function backupApi(): Plugin {
  const root = process.env.OUC_BACKUP_ROOT ? resolve(process.env.OUC_BACKUP_ROOT) : resolve(HERE, "../..");
  const backup = (r: string) => backupNow(r, { ffmpeg: findBin("ffmpeg") });
  const api = createBackupApi({ root, backup, githubClientId: githubClientId(), askToSetUp: process.env.OUC_NO_BACKUP_PROMPT !== "1" });
  autoBackup = api.auto;
  const handler: Connect.NextHandleFunction = (req, res, next) => { void api(req, res, next); };
  return { name: "backup-api", configureServer: (s) => { s.middlewares.use(handler); }, configurePreviewServer: (s) => { s.middlewares.use(handler); } };
}

/**
 * /api/update (GET): is a newer release out? (asks GitHub at most once an hour; ?fresh=1 to force)
 * /api/update (POST): update and restart the background app (`ouc restart`); the page waits for it to come back.
 */
function updateApi(): Plugin {
  const ROOT = resolve(HERE, "../..");
  const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
  let updating = false;
  const send = (res: any, body: any, status = 200) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); };
  const handler: Connect.NextHandleFunction = async (req, res, next) => {
    if (!req.url?.startsWith("/api/update")) return next();
    // only pages from this app on this computer (the update runs git and npm)
    const origin = req.headers.origin;
    if (!LOCAL.test(req.headers.host ?? "") || (origin && !LOCAL.test(origin.replace(/^https?:\/\//, "")))) return send(res, { error: "Forbidden" }, 403);
    // the button restarts the background app; with `npm run dev` there is none, so it shows the command instead
    const canUpdate = process.env.OUC_BACKGROUND === "1";
    if (req.method === "POST") {
      if (!canUpdate) return send(res, { ok: false, error: "Run in Terminal: ouc update, then restart the app" }, 409);
      if (!updating) { updating = true; restartDetached(ROOT); }
      return send(res, { ok: true, updating: true });
    }
    const fresh = new URL(req.url, "http://x").searchParams.has("fresh");
    send(res, { ...(await checkForUpdate(ROOT, { fresh })), canUpdate, updating });
  };
  return { name: "update-api", configureServer: (s) => { s.middlewares.use(handler); }, configurePreviewServer: (s) => { s.middlewares.use(handler); } };
}

// the quiz and progress APIs: only pages from this app on this computer may save
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const send = (res: any, body: any, status = 200) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(body)); };
const semDir = (sem: unknown) => {
  const id = String(sem ?? "");
  return /^\w[\w.-]*$/.test(id) && existsSync(resolve(SEMESTERS, id, "semester.json")) ? resolve(SEMESTERS, id) : null;
};

/**
 * /api/quiz/attempts?sem=… (GET): the quiz scores saved on this computer.
 * /api/quiz/attempts (POST { sem, quiz, title, results }): saves a finished quiz (points worked out on the server).
 * /api/quiz/attempts?sem=…&quiz=CODE/name (DELETE): starts a quiz over (its scores cleared); without quiz, every quiz.
 * /api/quiz?sem=…&quiz=CODE/name (DELETE): removes the quiz file and its scores (the app data rebuilds on its own).
 * /api/quiz?sem=…&course=CODE (DELETE): removes every quiz of a course and their scores.
 * /api/quiz/run (PUT { sem, quiz, key, salt, current, checked, answers }): where the student stopped in a quiz, to pick up there.
 * /api/quiz/run?sem=…&quiz=CODE/name (DELETE): forgets it (Start over).
 * Every answer carries { attempts, runs }. Stored in semesters/<sem>/quizzes/attempts.json and in-progress.json, see packages/content/src/quiz-store.ts.
 */
function quizApi(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    if (!/^\/api\/quiz(\/|\?|$)/.test(req.url ?? "")) return next();
    // only pages from this app on this computer may save scores
    const origin = req.headers.origin;
    if (!LOCAL.test(req.headers.host ?? "") || (origin && !LOCAL.test(origin.replace(/^https?:\/\//, "")))) return send(res, { error: "Forbidden" }, 403);
    const url = new URL(req.url!, "http://x");
    if (req.method === "DELETE") {
      const dir = semDir(url.searchParams.get("sem"));
      if (!dir) return send(res, { error: "No such semester." }, 404);
      const quiz = url.searchParams.get("quiz") ?? undefined;
      try {
        const course = url.searchParams.get("course");
        if (url.pathname === "/api/quiz" && quiz) removeQuiz(dir, quiz);
        else if (url.pathname === "/api/quiz" && course !== null) removeCourseQuizzes(dir, course);
        else if (url.pathname === "/api/quiz/attempts") resetAttempts(dir, quiz);
        else if (url.pathname === "/api/quiz/run" && quiz) clearRun(dir, quiz);
        else return send(res, { error: "Not found" }, 404);
      } catch (e) { return send(res, { error: (e as Error).message }, (e as { code?: number }).code === 404 ? 404 : 400); }
      return send(res, { attempts: readAttempts(dir), runs: readRuns(dir) });
    }
    const save = url.pathname === "/api/quiz/run" && req.method === "PUT";
    if (url.pathname !== "/api/quiz/attempts" && !save) return send(res, { error: "Not found" }, 404);
    if (req.method === "GET") {
      const dir = semDir(url.searchParams.get("sem"));
      return dir ? send(res, { attempts: readAttempts(dir), runs: readRuns(dir) }) : send(res, { error: "No such semester." }, 404);
    }
    if (req.method !== "POST" && !save) return send(res, { error: "Not found" }, 404);
    let raw = "";
    req.on("data", (d) => { raw += d; if (raw.length > 50_000) req.destroy(); });
    req.on("end", () => {
      try {
        const body = JSON.parse(raw || "{}");
        const dir = semDir(body.sem);
        if (!dir) return send(res, { error: "No such semester." }, 404);
        if (save) return send(res, { run: saveRun(dir, body), runs: readRuns(dir) });
        send(res, { attempt: addAttempt(dir, body), attempts: readAttempts(dir), runs: readRuns(dir) });
      } catch (e) { send(res, { error: (e as Error).message }, 400); }
    });
  };
  return { name: "quiz-api", configureServer: (s) => { s.middlewares.use(handler); }, configurePreviewServer: (s) => { s.middlewares.use(handler); } };
}

/**
 * /api/progress?sem=… (GET): what's been ticked off as watched or read, on this computer.
 * /api/progress (POST { sem, key, done, course, week, title, kind, how? }): ticks an item, or unticks it (done: false).
 * Stored in semesters/<sem>/progress.json, see packages/content/src/progress-store.ts.
 */
function progressApi(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    if (!/^\/api\/progress(\?|$)/.test(req.url ?? "")) return next();
    const origin = req.headers.origin;
    if (!LOCAL.test(req.headers.host ?? "") || (origin && !LOCAL.test(origin.replace(/^https?:\/\//, "")))) return send(res, { error: "Forbidden" }, 403);
    if (req.method === "GET") {
      const dir = semDir(new URL(req.url!, "http://x").searchParams.get("sem"));
      return dir ? send(res, { done: readProgress(dir) }) : send(res, { error: "No such semester." }, 404);
    }
    if (req.method !== "POST") return send(res, { error: "Not found" }, 404);
    let raw = "";
    req.on("data", (d) => { raw += d; if (raw.length > 20_000) req.destroy(); });
    req.on("end", () => {
      try {
        const body = JSON.parse(raw || "{}");
        const dir = semDir(body.sem);
        if (!dir) return send(res, { error: "No such semester." }, 404);
        send(res, { done: setDone(dir, body) });
      } catch (e) { send(res, { error: (e as Error).message }, 400); }
    });
  };
  return { name: "progress-api", configureServer: (s) => { s.middlewares.use(handler); }, configurePreviewServer: (s) => { s.middlewares.use(handler); } };
}

/**
 * /api/homework?sem=… (GET): every assignment's homework answers, { answers: { "<CODE>/<folder>": { <task id>: answer } } }.
 * /api/homework (POST { sem, assignment, task, text?, choice?, why?, done? }): saves a change to one answer.
 * /api/homework/image?sem=…&assignment=CODE/folder (POST, the picture as the body): saves a picture added to an answer, { src }.
 * /api/homework/task (POST { sem, assignment, task, type, options? }): changes a task's type in tasks.json (the app data rebuilds on its own).
 * /api/homework/polish (POST { sem, assignment, task }): drops the AI's more academic wording of an answer once kept or turned down.
 * /api/homework/pdf (POST { sem, assignment, title, name }): prints the homework's print page to my-submission/<title> - <name>.pdf, { pdf }.
 * /api/homework/layout (POST { sem, assignment, breaks }): saves the parts moved to a new page in the PDF's page preview, { layout }.
 * Stored in assignments/<CODE>/<folder>/homework/ (answers.json, images/), see packages/content/src/homework-store.ts.
 */
function homeworkApi(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    if (!/^\/api\/homework(\/image|\/pdf|\/polish|\/task|\/layout)?(\?|$)/.test(req.url ?? "")) return next();
    const origin = req.headers.origin;
    if (!LOCAL.test(req.headers.host ?? "") || (origin && !LOCAL.test(origin.replace(/^https?:\/\//, "")))) return send(res, { error: "Forbidden" }, 403);
    const url = new URL(req.url!, "http://x");
    if (url.pathname === "/api/homework/image") {
      if (req.method !== "POST") return send(res, { error: "Not found" }, 404);
      const sem = url.searchParams.get("sem") ?? "", assignment = url.searchParams.get("assignment") ?? "";
      const dir = semDir(sem);
      if (!dir) return send(res, { error: "No such semester." }, 404);
      const parts: Buffer[] = [];
      let size = 0;
      req.on("data", (d: Buffer) => { size += d.length; if (size > MAX_IMAGE + 1) req.destroy(); else parts.push(d); });
      req.on("end", () => {
        try {
          const name = saveImage(dir, assignment, Buffer.concat(parts));
          send(res, { src: `/files/${[sem, "assignments", ...assignment.split("/"), "homework", ...name.split("/")].map(encodeURIComponent).join("/")}` });
        } catch (e) { send(res, { error: (e as Error).message }, (e as { code?: number }).code === 404 ? 404 : 400); }
      });
      return;
    }
    if (req.method === "GET") {
      const dir = semDir(new URL(req.url!, "http://x").searchParams.get("sem"));
      return dir ? send(res, { answers: allAnswers(dir), checks: allChecks(dir), polish: allPolish(dir), layouts: allLayouts(dir) }) : send(res, { error: "No such semester." }, 404);
    }
    if (req.method !== "POST") return send(res, { error: "Not found" }, 404);
    let raw = "";
    req.on("data", (d) => { raw += d; if (raw.length > 500_000) req.destroy(); });
    req.on("end", async () => {
      try {
        const body = JSON.parse(raw || "{}");
        const dir = semDir(body.sem);
        if (!dir) return send(res, { error: "No such semester." }, 404);
        if (url.pathname === "/api/homework/task") return send(res, { homework: saveTaskType(dir, body) });
        if (url.pathname === "/api/homework/layout") return send(res, { layout: saveLayout(dir, body) });
        if (url.pathname === "/api/homework/polish") {
          discardPolish(dir, String(body.assignment ?? ""), String(body.task ?? ""));
          return send(res, { ok: true });
        }
        if (url.pathname === "/api/homework/pdf") {
          const hw = homeworkDir(dir, String(body.assignment ?? ""));
          if (!existsSync(resolve(hw, "tasks.json"))) return send(res, { error: "This assignment has no interactive version." }, 404);
          const name = String(body.name ?? "").slice(0, 100), file = pdfFileName(String(body.title ?? ""), name);
          const page = `http://${req.headers.host}/print/homework/${[body.sem, ...String(body.assignment).split("/")].map(encodeURIComponent).join("/")}?name=${encodeURIComponent(name)}`;
          const browser = findBrowser();
          if (!browser) return send(res, { error: NO_BROWSER, noBrowser: true }, 501);
          await makeHomeworkPdf({ browser, url: page, out: resolve(hw, "..", "my-submission", file) });
          return send(res, { pdf: `/files/${[body.sem, "assignments", ...String(body.assignment).split("/"), "my-submission", file].map(encodeURIComponent).join("/")}` });
        }
        send(res, { answers: saveAnswer(dir, body) });
      } catch (e) { send(res, { error: (e as Error).message }, (e as { code?: number }).code === 404 ? 404 : 400); }
    });
  };
  return { name: "homework-api", configureServer: (s) => { s.middlewares.use(handler); }, configurePreviewServer: (s) => { s.middlewares.use(handler); } };
}

/**
 * /api/dates (POST { sem, id?, code, title, kind, date, time?, topics? }): adds an important date to a course, or changes the one with that id.
 * /api/dates?sem=…&id=… (DELETE): removes it.
 * Stored in semesters/<sem>/_meta/dates.json (see packages/content/src/dates.ts); the app data rebuilds on its own.
 */
function datesApi(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    if (!/^\/api\/dates(\?|$)/.test(req.url ?? "")) return next();
    const origin = req.headers.origin;
    if (!LOCAL.test(req.headers.host ?? "") || (origin && !LOCAL.test(origin.replace(/^https?:\/\//, "")))) return send(res, { error: "Forbidden" }, 403);
    const fail = (e: unknown) => send(res, { error: (e as Error).message }, (e as { code?: number }).code === 404 ? 404 : 400);
    if (req.method === "DELETE") {
      const url = new URL(req.url!, "http://x");
      const dir = semDir(url.searchParams.get("sem"));
      if (!dir) return send(res, { error: "No such semester." }, 404);
      try { return send(res, { dates: removeDate(dir, url.searchParams.get("id") ?? "") }); } catch (e) { return fail(e); }
    }
    if (req.method !== "POST") return send(res, { error: "Not found" }, 404);
    let raw = "";
    req.on("data", (d) => { raw += d; if (raw.length > 20_000) req.destroy(); });
    req.on("end", () => {
      try {
        const body = JSON.parse(raw || "{}");
        const dir = semDir(body.sem);
        if (!dir) return send(res, { error: "No such semester." }, 404);
        const codes = (JSON.parse(readFileSync(resolve(dir, "semester.json"), "utf8")).courses ?? []).map((c: { code: string }) => c.code);
        send(res, { dates: saveDate(dir, body, codes) });
      } catch (e) { fail(e); }
    });
  };
  return { name: "dates-api", configureServer: (s) => { s.middlewares.use(handler); }, configurePreviewServer: (s) => { s.middlewares.use(handler); } };
}

/**
 * /api/search?sem=…&q=… (GET): notes, slides and PDFs (their text copies), transcripts, assignments and
 * eClass posts that have every word of q, best first (packages/content/src/search.ts). Nothing leaves this computer.
 */
function searchApi(): Plugin {
  const PUBLIC = process.env.OUC_PUBLIC ? resolve(process.env.OUC_PUBLIC) : resolve(HERE, "public");
  const built = new Map<string, { key: string; data: any }>();   // the app data, re-read when it is rebuilt
  const send = (res: any, body: any, status = 200) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(body)); };
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    if (!/^\/api\/search(\?|$)/.test(req.url ?? "")) return next();
    const url = new URL(req.url!, "http://x");
    const sem = url.searchParams.get("sem") ?? "";
    const file = resolve(PUBLIC, "data", `${sem}.json`);
    if (!/^\w[\w.-]*$/.test(sem) || !existsSync(file) || !existsSync(resolve(SEMESTERS, sem))) return send(res, { error: "No such semester." }, 404);
    try {
      const st = statSync(file), key = `${st.size}:${st.mtimeMs}`;
      let b = built.get(sem);
      if (b?.key !== key) built.set(sem, (b = { key, data: JSON.parse(readFileSync(file, "utf8")) }));
      const q = (url.searchParams.get("q") ?? "").slice(0, 200);
      send(res, { q, hits: search(semesterDocs(b.data, resolve(SEMESTERS, sem)), q, b.data) });
    } catch (e) { send(res, { error: (e as Error).message }, 500); }
  };
  return { name: "search-api", configureServer: (s) => { s.middlewares.use(handler); }, configurePreviewServer: (s) => { s.middlewares.use(handler); } };
}

/** Serves the course files from ../../semesters at /files/<semester>/<path> (dev + preview). */
function semesterFiles(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    if (!req.url?.startsWith("/files/")) return next();
    const rel = decodeURIComponent(req.url.slice("/files/".length).split("?")[0]);
    const abs = resolve(SEMESTERS, rel);
    if (!(abs + sep).startsWith(SEMESTERS + sep) || !existsSync(abs) || !statSync(abs).isFile()) {
      res.statusCode = 404;
      return res.end("File not found");
    }
    sendFile(req, res, abs, MIME[extname(abs).toLowerCase()] ?? "application/octet-stream");
  };
  return {
    name: "semester-files",
    configureServer(server) {
      server.middlewares.use(handler);
      // Rebuild the data when notes, metadata or semester config change.
      let timer: NodeJS.Timeout | undefined;
      // Vite's watcher takes paths, not globs: watch these folders of every semester (the handler below filters files)
      const sems = existsSync(SEMESTERS) ? readdirSync(SEMESTERS).filter((d) => existsSync(resolve(SEMESTERS, d, "semester.json"))) : [];
      for (const d of sems) for (const x of ["notes", "plans", "quizzes"]) mkdirSync(resolve(SEMESTERS, d, x), { recursive: true }); // so the first note, plan or quiz is seen
      server.watcher.add(sems.flatMap((d) => ["notes", "plans", "quizzes", "_meta", "updates", "assignments", "semester.json"].map((x) => resolve(SEMESTERS, d, x))));
      // Check eClass for news when the app starts (only if a key has been set up).
      if (existsSync(resolve(HERE, "../../.eclass-token")) && !process.env.NO_SYNC) {
        spawn(process.execPath, [resolve(HERE, "../../packages/eclass-sync/daily.mjs"), "--quiet"], { cwd: resolve(HERE, "../.."), stdio: "inherit" });
      }
      server.watcher.on("all", (_event, file) => {
        if (!file.startsWith(SEMESTERS) || !/(\/notes\/.*\.md|\/plans\/[^/]+\.md|\/quizzes\/[^/]+\/[^/]+\.json|\/assignments\/.*\/(PREP\.md|homework\/(tasks|check)\.json)|\/_meta\/(?!sync-state).*\.json|\/updates\/(?!connection).*\.json|semester\.json)$/.test(file.replaceAll(sep, "/"))) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          // use this same Node + local tsx (works in the background service where npm isn't on PATH)
          const p = spawn(process.execPath, [resolve(HERE, "../../node_modules/tsx/dist/cli.mjs"), "packages/content/src/build.ts"], { cwd: resolve(HERE, "../.."), stdio: "inherit" });
          // the app re-reads its data in place (no page reload, so an Ask AI run on screen isn't interrupted)
          p.on("exit", () => {
            server.ws.send({ type: "custom", event: "ouc:data" });
            aiHandler?.autoPrep(); // a sync may have brought a new assignment
          });
        }, 300);
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

/** pdf.js's own files at /pdfjs/<folder>/<file>: image decoders (scans are often CCITT or JBIG2), fonts and character maps. */
function pdfjsFiles(): Plugin {
  const root = resolve(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"), "..");
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    const m = req.url?.split("?")[0].match(/^\/pdfjs\/(wasm|standard_fonts|cmaps|iccs)\/([\w.-]+)$/);
    if (!m) return next();
    const abs = resolve(root, m[1], m[2]);
    if (!existsSync(abs)) { res.statusCode = 404; return res.end("File not found"); }
    sendFile(req, res, abs, extname(abs) === ".wasm" ? "application/wasm" : "application/octet-stream");
  };
  return { name: "pdfjs-files", configureServer: (s) => { s.middlewares.use(handler); }, configurePreviewServer: (s) => { s.middlewares.use(handler); } };
}

/** /api/slides/*: PowerPoint files as a PDF plus their narration, for the slide viewer (packages/ai/src/slides.ts). */
function slidesApi(): Plugin {
  const handler = createSlidesApi({ semesters: SEMESTERS, cache: resolve(HERE, "../../.ouc/slides") });
  return { name: "slides-api", configureServer: (s) => { s.middlewares.use(handler); }, configurePreviewServer: (s) => { s.middlewares.use(handler); } };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), semesterFiles(), pdfjsFiles(), slidesApi(), eclassApi(), aiApi(), updateApi(), backupApi(), quizApi(), progressApi(), homeworkApi(), datesApi(), searchApi()],
  server: { port: 5173 },
  ...(process.env.OUC_PUBLIC ? { publicDir: resolve(process.env.OUC_PUBLIC) } : {}),
});
