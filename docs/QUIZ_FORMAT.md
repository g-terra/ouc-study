# Quiz format

Quizzes live in `semesters/<semester>/quizzes/<COURSE CODE>/<name>.json`. The app plays them under **Quizzes** and keeps the scores in `semesters/<semester>/quizzes/attempts.json` and where a quiz was stopped midway in `semesters/<semester>/quizzes/in-progress.json` (on this computer only, never committed).
An AI makes them with the `make-quiz` skill. The course material (the downloaded files, their text copies and the student's notes) decides the **topics**; the questions can go wider than the material (examples, scenarios, related ideas from the same field) as long as they are accurate.

- A **lecture quiz** covers one eClass section (one week or lecture): `"scope": "lecture"` and its `"section"` index. Name it like the note for that week, e.g. `lecture-03-attention.json`.
- A **course quiz** covers the whole course so far: `"scope": "course"`, no section. Name it `course-<short-name>.json`.
- A **custom quiz** is on topics the student wrote in the app (from the course material only, or the web too): `"scope": "course"`, with the topics in `"description"`. The app names the file after the quiz's name.

```json
{
  "title": "Lecture 3 · What determines our attention",
  "course": "COS511",
  "scope": "lecture",
  "section": 4,
  "description": "Selective attention, bottlenecks and the cocktail-party effect.",
  "sources": ["courses/COS511-Cognitive-Psychology/04-Week-3.-September-28/What determines our attention_audio.pptx"],
  "concepts": [
    { "name": "Early vs late selection", "summary": "Where the attention filter sits. Early-selection models (Broadbent) filter on physical features before meaning is analysed; late-selection models analyse every message for meaning and select afterwards. Evidence that ignored messages are understood favours later selection.", "sources": ["courses/COS511-Cognitive-Psychology/04-Week-3.-September-28/What determines our attention_audio.pptx#slide=6-8"] },
    { "name": "Cocktail-party effect", "summary": "Noticing your own name in a conversation you were ignoring. It shows unattended speech can still be processed for meaning." },
    { "name": "Limits of attention", "summary": "What we miss because attention is limited: inattentional blindness (an unexpected object goes unseen) and the attentional blink (a second target shortly after a first is missed)." }
  ],
  "questions": [
    {
      "type": "true-false",
      "question": "Early-selection theories put the attention filter before meaning is analysed.",
      "answer": true,
      "explanation": "Broadbent's filter model says the brain first registers only physical features of every message (pitch, loudness, location) and lets one message through to be analysed for meaning. So the filter sits early, before meaning. Late-selection theories put it after meaning has been analysed, which is why hearing your own name in another conversation was a problem for Broadbent's model.",
      "source": "Early vs late selection",
      "sources": ["courses/COS511-Cognitive-Psychology/04-Week-3.-September-28/What determines our attention_audio.pptx#slide=6-8"]
    },
    {
      "type": "single",
      "question": "Which effect shows that unattended speech can still be processed for meaning?",
      "options": [
        { "text": "The Stroop effect", "correct": false },
        { "text": "The cocktail-party effect", "correct": true },
        { "text": "Change blindness", "correct": false }
      ],
      "explanation": "At a noisy party you follow one conversation, yet you notice your name in another one. That means the ignored speech was still processed far enough to recognise its meaning. The Stroop effect is about reading interfering with naming a colour, and change blindness is failing to see a change in a scene, so neither shows meaning being picked up from an unattended message.",
      "source": "Cocktail-party effect",
      "sources": ["courses/COS511-Cognitive-Psychology/04-Week-3.-September-28/What determines our attention_audio.pptx#slide=9", "text/COS511/Syllabus.txt"]
    },
    {
      "type": "multiple",
      "question": "Which of these are limits on attention named in the lecture? (Select all that apply.)",
      "options": [
        { "text": "Inattentional blindness", "correct": true },
        { "text": "The attentional blink", "correct": true },
        { "text": "Iconic memory", "correct": false },
        { "text": "All of the above", "correct": false }
      ],
      "explanation": "Inattentional blindness (missing the gorilla while counting passes) and the attentional blink (missing a second target shortly after a first) both show what we fail to notice because attention is limited. Iconic memory is a very brief visual sensory store that holds the whole scene for a fraction of a second, so it is not a limit of attention. Since one option is wrong, \"All of the above\" is wrong too.",
      "source": "Limits of attention",
      "sources": ["courses/COS511-Cognitive-Psychology/04-Week-3.-September-28/What determines our attention_audio.transcript.md#t=14:20"]
    }
  ]
}
```

## Question types

| `type` | Shape | Right when |
|---|---|---|
| `true-false` | `"answer": true` or `false` (no quotes) | the student picks that value |
| `single` | 2–8 `options`, exactly one `"correct": true` | they pick that option |
| `multiple` | 2–8 `options`, one or more `"correct": true` | they tick exactly the right options, no more and no fewer |

"All of the above" and "None of the above" are ordinary options: put them **last** (the app shuffles the other options and keeps these at the end) and mark them `correct` when they are.

Every question needs a full `explanation`, shown after answering. It teaches on its own: why the right answer is right and why the tempting wrong ones are wrong, usually 3 to 5 sentences. Don't point to the material instead ("see slide 9", "as the lecture says"). `source` is optional: a short topic label, not a file path.

## Sources

Every question gives `sources`: where its point comes from, so the student can check it. The app links each one under the question ("Check it in the material") and under the explanation ("Where this comes from"), opening the material at that spot in a new tab. They are cited the way notes cite them (`docs/NOTE_FORMAT.md`), as paths relative to the semester folder with the spot at the end:

| What | Write | Opens |
|---|---|---|
| PDF | `courses/…/Reading.pdf#page=12` (or `#page=12-14`) | the PDF at that page |
| Slides (.pptx) | `courses/…/Lecture 3.pptx#slide=5` (or `#slide=5-7`) | the slide viewer at that slide |
| Class video | `courses/…/Lecture 3.mp4#t=12:03` | the video page, playing from that moment |
| A recording that is only a link (Panopto) | `courses/…/Lecture 2.transcript.md#t=12:03` | its transcript at that line |
| A web page (quizzes allowed to use the web) | `https://…` | the page |

Take page numbers from the `--- page N ---` lines of the text copies, slides from `--- slide N ---` or a transcript's `## Slide N`, times from a transcript's `[mm:ss]` stamps; never guess a spot. Leave `sources` out of a question nothing covers rather than citing something unrelated. The sources are where to read more: the explanation still teaches on its own.
Cite one to three spots per question, the most specific ones (the app shows the first three). A quiz made before questions cited their material shows its top-level `sources` instead ("From the material") only when they are one or two files, otherwise nothing; and **Sync now** adds the citations in the background (one run per quiz, at most once a week).

## Concepts

`concepts` sums up the quiz at the end: the 3 to 8 ideas it covers, each with a `name`, a `summary` of 2 to 4 sentences that teaches the idea on its own, and optional `sources` (cited like a question's). Give each question the `source` label of the concept it tests, using the concept's exact `name`: the end of the quiz shows every concept with its summary, where to read more and how many of its questions the student got right. A quiz without `concepts` shows its questions' `source` labels instead, and **Sync now** adds the overview in the background along with the sources.

## Scoring

- 10 points per right answer, plus 20 for a perfect score. Points add up over every attempt.
- Each quiz shows the student's best score; a perfect best score marks it **mastered**.
- The streak counts the days in a row with at least one finished quiz.
- **Previous question** goes back to an answered question to read it again (its answer can't be changed).
- A quiz stopped midway picks up at the same question with the same answers next time it's opened, until it's finished or the student presses **Start over**. If the quiz file changes meanwhile, it starts over.

## Check a quiz

```bash
node packages/ai/validate.mjs semesters/<semester>/quizzes/<CODE>/<name>.json
node packages/ai/validate.mjs --all     # every note, prep pack and quiz
```
