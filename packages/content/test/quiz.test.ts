// Quizzes: checking the file the AI writes, answers, points and streaks, and saving attempts.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isCorrect, makeAttempt, quizConcepts, makeRun, parseQuiz, pointsFor, proposedCustomQuizName, proposedQuizName, questionSources, quizKey, quizStats, resumeRun, seededRandom, shuffledOptions } from "../src/quiz.ts";
import { addAttempt, attemptsFile, clearRun, readAttempts, readRuns, removeCourseQuizzes, removeQuiz, resetAttempts, saveRun } from "../src/quiz-store.ts";
import type { QuizAttempt, QuizQuestion } from "../src/types.ts";

const where = { code: "AAA", name: "lecture-01-intro" };
const opt = (text: string, correct = false) => ({ text, correct });
const why = (x: string) => `${x} is right because of how the made-up idea works, and the other options mix it up with a neighbouring idea that looks similar.`;
const QUIZ = {
  title: "Lecture 1", course: "AAA", scope: "lecture", section: 2,
  questions: [
    { type: "true-false", question: "Sky is blue?", answer: true, explanation: why("True"), source: "slide 1" },
    { type: "single", question: "Pick B", options: [opt("A"), opt("B", true), opt("All of the above")], explanation: why("B"), source: "slide 2" },
    { type: "multiple", question: "Pick A and C", options: [opt("A", true), opt("B"), opt("C", true)], explanation: why("A and C"), source: "slide 3" },
  ],
};

test("a valid quiz is read with its id from where the file is", () => {
  const { quiz, errors, warnings } = parseQuiz(JSON.stringify(QUIZ), where);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.equal(quiz?.id, "AAA/lecture-01-intro");
  assert.equal(quiz?.section, 2);
  assert.equal(quiz?.questions.length, 3);
});

test("broken quizzes say what to fix", () => {
  assert.match(parseQuiz("{ nope", where).errors[0], /Not valid JSON/);
  const bad = (patch: object, q?: object) => parseQuiz({ ...QUIZ, ...patch, ...(q ? { questions: [q] } : {}) }, where).errors.join(" | ");
  assert.match(bad({ course: "BBB" }), /AAA folder/);
  assert.match(bad({ scope: "week" }), /"scope" must be/);
  assert.match(bad({ section: undefined }), /needs "section"/);
  assert.match(bad({ questions: [] }), /non-empty/);
  assert.match(bad({}, { type: "true-false", question: "Q", answer: "true" }), /true or false \(no quotes\)/);
  assert.match(bad({}, { type: "single", question: "Q", options: [opt("A", true), opt("B", true)] }), /exactly one/);
  assert.match(bad({}, { type: "multiple", question: "Q", options: [opt("A"), opt("B")] }), /at least one/);
  assert.match(bad({}, { type: "single", question: "Q", options: [opt("A", true), opt("a")] }), /same text/);
  assert.match(bad({}, { type: "essay", question: "Q" }), /"type" must be one of/);
  // a course quiz needs no section
  assert.deepEqual(parseQuiz({ ...QUIZ, scope: "course", section: undefined }, where).errors, []);
  // works, but could be better
  const { warnings } = parseQuiz({ ...QUIZ, questions: [{ type: "multiple", question: "Q", options: [opt("None of the above"), opt("A", true)] }] }, where);
  assert.equal(warnings.length, 3);   // no explanation, one right option, "None of the above" not last
  // explanations must teach on their own
  const tf = (explanation: string) => parseQuiz({ ...QUIZ, questions: [{ type: "true-false", question: "Q", answer: true, explanation }] }, where).warnings;
  assert.match(tf("Rayleigh.").join(" "), /explanation" is short/);
  assert.match(tf("The lecture contrasts private introspective reports with objective behavioural experiments that are easier to repeat and verify.").join(" "), /points to the material/);
  assert.match(tf("See slide 9 for why this is right, it is all explained there in detail with a long worked example and more.").join(" "), /points to the material/);
  assert.deepEqual(tf("Introspection is a private report of your own experience, so nobody else can check it directly. Two people can introspect on the same task and report different things, and there is no outside measure to settle who is right."), []);
});

test("answers: true/false, one option, and exactly the right set for multiple", () => {
  const [tf, single, multi] = parseQuiz(QUIZ, where).quiz!.questions as QuizQuestion[];
  assert.equal(isCorrect(tf, true), true);
  assert.equal(isCorrect(tf, false), false);
  assert.equal(isCorrect(tf, undefined), false);
  assert.equal(isCorrect(single, [1]), true);
  assert.equal(isCorrect(single, [0]), false);
  assert.equal(isCorrect(multi, [2, 0]), true);
  assert.equal(isCorrect(multi, [0]), false);          // missed one
  assert.equal(isCorrect(multi, [0, 1, 2]), false);    // ticked one too many
});

test("points: 10 per right answer, 20 more for a perfect score", () => {
  assert.equal(pointsFor([true, false, true]), 20);
  assert.equal(pointsFor([true, true, true]), 50);
  assert.equal(pointsFor([]), 0);
});

test("stats: best score per quiz, mastered, and a streak of days in a row", () => {
  const now = new Date(2026, 9, 19, 12);
  const on = (d: number, quiz: string, score: number, total = 4): QuizAttempt => ({ quiz, title: quiz, at: new Date(2026, 9, d, 10).toISOString(), score, total, points: score * 10, results: [] });
  const s = quizStats([on(16, "A/x", 1), on(17, "A/x", 4), on(18, "A/y", 2), on(18, "A/x", 3)], now);
  assert.deepEqual(s.best["A/x"], { score: 4, total: 4, pct: 1, attempts: 3, last: on(18, "A/x", 3).at });
  assert.equal(s.mastered, 1);
  assert.equal(s.points, 100);
  assert.equal(s.streak, 3);           // 16, 17, 18: still alive today, not played yet
  assert.equal(s.playedToday, false);
  assert.equal(quizStats([on(19, "A/x", 1), on(18, "A/x", 1), on(16, "A/x", 1)], now).streak, 2);
  assert.equal(quizStats([on(17, "A/x", 1)], now).streak, 0);   // missed yesterday
});

test("shuffling keeps \"All of the above\" last", () => {
  const texts = ["A", "B", "C", "All of the above"];
  for (let i = 0; i < 20; i++) {
    const order = shuffledOptions(4, texts);
    assert.equal(order.at(-1), 3);
    assert.deepEqual([...order].sort(), [0, 1, 2, 3]);
  }
});

test("options keep their order for the same seed (the page redraws), and another seed shuffles again", () => {
  const texts = ["A", "B", "C", "D", "E", "All of the above"];
  const order = shuffledOptions(6, texts, seededRandom("salt:0:1:Q?"));
  for (let k = 0; k < 20; k++) assert.deepEqual(shuffledOptions(6, texts, seededRandom("salt:0:1:Q?")), order);
  assert.equal(order.at(-1), 5);
  const others = new Set(Array.from({ length: 20 }, (_, k) => shuffledOptions(6, texts, seededRandom(`salt:${k}:1:Q?`)).join()));
  assert.ok(others.size > 1, "different rounds give different orders");
  const r = seededRandom("x");
  for (let k = 0; k < 100; k++) { const v = r(); assert.ok(v >= 0 && v < 1); }
});

test("attempts: checked, points worked out on the server, appended to attempts.json", () => {
  assert.throws(() => makeAttempt({ quiz: "../x", results: [true] }), /Bad quiz id/);
  assert.throws(() => makeAttempt({ quiz: "A/x", results: [] }), /Bad results/);
  const dir = mkdtempSync(join(tmpdir(), "ouc-quiz-"));
  assert.deepEqual(readAttempts(dir), []);
  const a = addAttempt(dir, { quiz: "AAA/lecture-01-intro", title: "Lecture 1", results: [true, true], points: 9999 }, new Date("2026-10-19T09:00:00Z"));
  assert.equal(a.points, 40);
  assert.equal(a.score, 2);
  addAttempt(dir, { quiz: "AAA/lecture-01-intro", results: [false, "yes"] });
  const all = readAttempts(dir);
  assert.equal(all.length, 2);
  assert.deepEqual(all[1].results, [false, false]);
  assert.match(readFileSync(attemptsFile(dir), "utf8"), /"attempts"/);
});

test("reset one quiz's progress or all of it, and remove a quiz with its scores", () => {
  const dir = mkdtempSync(join(tmpdir(), "ouc-quiz-"));
  for (const quiz of ["AAA/one", "AAA/one", "AAA/two", "BBB/three"]) addAttempt(dir, { quiz, results: [true] });
  assert.equal(resetAttempts(dir, "AAA/one"), 2);
  assert.deepEqual(readAttempts(dir).map((a) => a.quiz), ["AAA/two", "BBB/three"]);
  assert.equal(resetAttempts(dir, "AAA/none"), 0);
  assert.throws(() => resetAttempts(dir, "../x"), /Bad quiz id/);

  mkdirSync(join(dir, "quizzes/AAA"), { recursive: true });
  writeFileSync(join(dir, "quizzes/AAA/two.json"), "{}");
  removeQuiz(dir, "AAA/two");
  assert.equal(existsSync(join(dir, "quizzes/AAA/two.json")), false);
  assert.deepEqual(readAttempts(dir).map((a) => a.quiz), ["BBB/three"]);
  assert.throws(() => removeQuiz(dir, "AAA/two"), /doesn't exist/);
  assert.throws(() => removeQuiz(dir, "AAA/../../x"), /Bad quiz id/);
  assert.throws(() => removeQuiz(dir, "AAA/.hidden"), /Bad quiz id/);

  assert.equal(resetAttempts(dir), 1);
  assert.deepEqual(readAttempts(dir), []);
});

test("remove every quiz of a course with its scores, leaving other courses alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "ouc-quiz-"));
  mkdirSync(join(dir, "quizzes/AAA"), { recursive: true });
  mkdirSync(join(dir, "quizzes/BBB"), { recursive: true });
  for (const f of ["AAA/one", "AAA/two", "BBB/three"]) { writeFileSync(join(dir, `quizzes/${f}.json`), "{}"); addAttempt(dir, { quiz: f, results: [true] }); }
  writeFileSync(join(dir, "quizzes/AAA/notes.txt"), "not a quiz");
  assert.equal(removeCourseQuizzes(dir, "AAA"), 2);
  assert.deepEqual(["one", "two"].map((n) => existsSync(join(dir, `quizzes/AAA/${n}.json`))), [false, false]);
  assert.ok(existsSync(join(dir, "quizzes/AAA/notes.txt")) && existsSync(join(dir, "quizzes/BBB/three.json")));
  assert.deepEqual(readAttempts(dir).map((a) => a.quiz), ["BBB/three"]);
  assert.equal(removeCourseQuizzes(dir, "CCC"), 0);   // nothing there
  assert.throws(() => removeCourseQuizzes(dir, "../x"), /Bad course/);
});

test("the name the Make a quiz pop-up proposes: the lecture and its topic, or the whole course", () => {
  const c = { short: "CogPsy" };
  assert.equal(proposedQuizName(c, { index: 10, name: "Week 9. October 26", label: "How do we see in 3D?" }), "Lecture 9 · How do we see in 3D?");
  assert.equal(proposedQuizName(c, { index: 3, name: "Topic three", label: "Attention" }), "Lecture 3 · Attention");   // no number in the name: the section
  assert.equal(proposedQuizName(c, { index: 0, name: "General", label: "General" }), "CogPsy · General");
  assert.equal(proposedQuizName(c, null), "CogPsy · Whole course");
});

test("a custom quiz's proposed name: the course and the start of the topics", () => {
  assert.equal(proposedCustomQuizName({ short: "CogPsy" }, ""), "CogPsy · Custom quiz");
  assert.equal(proposedCustomQuizName({ short: "CogPsy" }, "  Signal detection\nand d-prime "), "CogPsy · Signal detection and d-prime");
  assert.equal(proposedCustomQuizName({ short: "CogPsy" }, "word ".repeat(30)), `CogPsy · ${"word ".repeat(30).slice(0, 40).trim()}…`);
});

test("each question can cite where it comes from, like notes do: a file with its spot, or a web page", () => {
  const cited = { ...QUIZ, sources: ["courses/AAA/01/Deck.pptx"], questions: [
    { ...QUIZ.questions[0], sources: ["courses/AAA/01/Deck.pptx#slide=4-5", " `text/AAA/Reading.pdf#page=12` ", "https://example.org/idea"] },
    { ...QUIZ.questions[1], sources: "courses/AAA/01/Lecture.mp4#t=12:03" },   // one citation, not a list
    QUIZ.questions[2],
  ] };
  const { quiz, warnings } = parseQuiz(cited, where);
  assert.deepEqual(warnings, []);
  assert.deepEqual(quiz?.questions[0].sources, ["courses/AAA/01/Deck.pptx#slide=4-5", "text/AAA/Reading.pdf#page=12", "https://example.org/idea"]);
  assert.deepEqual(quiz?.questions[1].sources, ["courses/AAA/01/Lecture.mp4#t=12:03"]);
  assert.equal(quiz?.questions[2].sources, undefined);
  // the question's own citations; an older quiz without them falls back to the files the whole quiz was made from
  assert.deepEqual(questionSources(quiz!, quiz!.questions[0]), { cited: true, paths: quiz!.questions[0].sources });
  assert.deepEqual(questionSources(quiz!, quiz!.questions[2]), { cited: false, paths: ["courses/AAA/01/Deck.pptx"] });
  assert.deepEqual(questionSources({ ...quiz!, sources: [] }, quiz!.questions[2]), { cited: false, paths: [] });
  // a quiz made from a whole course's files says nothing about one question: no list of every file
  const many = Array.from({ length: 25 }, (_, n) => `courses/AAA/${n}/Deck.pptx`);
  assert.deepEqual(questionSources({ ...quiz!, sources: many }, quiz!.questions[2]), { cited: false, paths: [] });
  assert.deepEqual(questionSources({ ...quiz!, sources: many.slice(0, 2) }, quiz!.questions[2]).paths.length, 2);
  // and a question that cites too much shows the first few
  assert.deepEqual(questionSources(quiz!, { sources: many }).paths, many.slice(0, 3));
});

test("a citation the app can't open is dropped with a warning", () => {
  const { quiz, warnings } = parseQuiz({ ...QUIZ, questions: [{ ...QUIZ.questions[0], sources: ["/Users/me/OUC/semesters/x/courses/a.pdf", "../secret.pdf", "courses/../../x.pdf", "slide 4", "courses/AAA/ok.pdf#page=2"] }] }, where);
  assert.deepEqual(quiz?.questions[0].sources, ["courses/AAA/ok.pdf#page=2"]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Question 1: 4 of its "sources".*relative to the semester folder/);
});

test("a quiz stopped midway: its progress is checked, kept per quiz, and resumes only while the quiz is unchanged", () => {
  const { quiz } = parseQuiz(QUIZ, where);
  const key = quizKey(quiz!);
  assert.equal(key, quizKey(parseQuiz(QUIZ, where).quiz!));   // the same questions, the same key
  assert.notEqual(key, quizKey({ ...quiz!, questions: quiz!.questions.slice(1) }));
  const run = makeRun({ quiz: quiz!.id, key, salt: "abc", current: 1, checked: true, answers: [true, [1], null] }, new Date("2026-12-01T10:00:00Z"));
  assert.deepEqual(run, { quiz: "AAA/lecture-01-intro", key, salt: "abc", current: 1, checked: true, answers: [true, [1], null], at: "2026-12-01T10:00:00.000Z" });
  assert.throws(() => makeRun({ ...run, quiz: "../x" }), /Bad quiz id/);
  assert.throws(() => makeRun({ ...run, answers: "nope" }), /Bad answers/);
  assert.throws(() => makeRun({ ...run, current: -1 }), /Bad question/);
  assert.deepEqual(makeRun({ ...run, answers: [true, ["x", 2, 2], 7] }).answers, [true, [2], null]);   // junk cleaned up
  // resuming: the same quiz picks up there; a quiz the AI changed meanwhile starts over
  assert.deepEqual(resumeRun(quiz!, run), run);
  assert.equal(resumeRun(quiz!, { ...run, key: "other" }), null);
  assert.equal(resumeRun(quiz!, { ...run, current: 3 }), null);
  assert.equal(resumeRun(quiz!, undefined), null);
});

test("progress is saved in quizzes/in-progress.json, and finishing, resetting or removing the quiz clears it", () => {
  const dir = mkdtempSync(join(tmpdir(), "ouc-quiz-"));
  mkdirSync(join(dir, "quizzes/AAA"), { recursive: true });
  writeFileSync(join(dir, "quizzes/AAA/one.json"), "{}");
  const body = { quiz: "AAA/one", key: "k", salt: "s", current: 2, checked: false, answers: [true, false] };
  assert.deepEqual(readRuns(dir), {});
  saveRun(dir, body);
  saveRun(dir, { ...body, quiz: "AAA/two" });
  assert.deepEqual(Object.keys(readRuns(dir)), ["AAA/one", "AAA/two"]);
  assert.equal(readRuns(dir)["AAA/one"].current, 2);
  assert.ok(existsSync(join(dir, "quizzes/in-progress.json")));
  clearRun(dir, "AAA/two");
  assert.deepEqual(Object.keys(readRuns(dir)), ["AAA/one"]);
  addAttempt(dir, { quiz: "AAA/one", results: [true, false] });   // finished: nothing to resume
  assert.deepEqual(readRuns(dir), {});
  saveRun(dir, body);
  resetAttempts(dir, "AAA/one");
  assert.deepEqual(readRuns(dir), {});
  saveRun(dir, body);
  resetAttempts(dir);
  assert.deepEqual(readRuns(dir), {});
  saveRun(dir, body);
  removeQuiz(dir, "AAA/one");
  assert.deepEqual(readRuns(dir), {});
  writeFileSync(join(dir, "quizzes/in-progress.json"), "{ broken");
  assert.deepEqual(readRuns(dir), {});
  assert.throws(() => clearRun(dir, "../x"), /Bad quiz id/);
});

test("a quiz can sum up its concepts; the end of the quiz shows each with how the student did on it", () => {
  const withConcepts = { ...QUIZ, concepts: [
    { name: "Slide 1", summary: "What the first slide is about, in a sentence or two.", sources: ["courses/AAA/01/Deck.pptx#slide=1"] },
    { name: "slide 2", summary: "  The second idea.  " },
    { name: "", summary: "no name: dropped" },
    "not an object",
  ] };
  const { quiz, warnings } = parseQuiz(withConcepts, where);
  assert.deepEqual(warnings, []);
  assert.deepEqual(quiz?.concepts, [
    { name: "Slide 1", summary: "What the first slide is about, in a sentence or two.", sources: ["courses/AAA/01/Deck.pptx#slide=1"] },
    { name: "slide 2", summary: "The second idea." },
  ]);
  // questions join a concept by their "source" label (any case); one the overview doesn't name gets its own row
  assert.deepEqual(quizConcepts(quiz!, [true, false, true]), [
    { name: "Slide 1", summary: "What the first slide is about, in a sentence or two.", sources: ["courses/AAA/01/Deck.pptx#slide=1"], right: 1, total: 1 },
    { name: "slide 2", summary: "The second idea.", sources: [], right: 0, total: 1 },
    { name: "slide 3", sources: [], right: 1, total: 1 },
  ]);
  // an older quiz without an overview: its questions' topic labels, with their sources
  const { quiz: old } = parseQuiz({ ...QUIZ, questions: [{ ...QUIZ.questions[0], source: "Colour", sources: ["courses/AAA/x.pdf#page=2"] }, { ...QUIZ.questions[1], source: "colour" }, { ...QUIZ.questions[2], source: undefined }] }, where);
  assert.deepEqual(quizConcepts(old!, [true, true, false]), [{ name: "Colour", sources: ["courses/AAA/x.pdf#page=2"], right: 2, total: 2 }]);
  assert.equal(parseQuiz(QUIZ, where).quiz?.concepts, undefined);
});
