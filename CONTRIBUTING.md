# Contributing

Corrections and additions are welcome, from a one-word typo fix upward.

## Before you open a pull request

**Nothing from a real exam.** Do not submit questions, wording or screenshots
taken from a Cisco exam, from a "dump" site, or from anyone's paid course or
book. Everything here is written from published documentation and from how the
equipment behaves, and it has to stay that way. A pull request that copies
protected material will be closed.

By opening a pull request you agree that your code goes in under the MIT licence
and your study content under CC BY-SA 4.0, the same as the rest of the project
([LICENSE](LICENSE), [LICENSE-CONTENT.md](LICENSE-CONTENT.md)).

## Getting set up

```
git clone https://github.com/mkdanish/pontis-labs.git
cd pontis-labs
npm install
npm run build                 # dist/
npx serve dist                # or: python3 -m http.server 8765 --directory dist
```

## Running the tests

```
npm test                      # plays every lab's solution, checks grading and the decks
npm run test:ui               # the app in a real browser (needs Playwright, see below)
npm run test:ui -- ui11       # just one of them
```

The browser tests need Chromium:

```
npm install --no-save playwright
npx playwright install chromium
```

`npm test` has to pass before a pull request can be merged; the browser tests run
in CI as well.

## What goes where

`README.md` has a map of the folders and a walk through how one typed command
becomes a graded task. In short: `src/ios/` is the simulated command line,
`src/net/` works out what the network does, `src/labs/` holds the labs and their
grading, `src/study/` and `src/exam/` hold the study content, and `src/ui/` is the
app.

## House style

- Plain HTML, CSS and JavaScript. No framework, no runtime dependency. esbuild
  bundles it; that is the only build tool.
- The code is kept short: small functions, often one statement per line, and
  study content keeps one card, question or task per line like rows in a table.
- Every file starts with a comment saying what it holds, and any function whose
  name does not say it all gets a one-line comment above it.
- British or American spelling in prose is fine; keep a file consistent with
  itself. Exam content uses the spelling Cisco uses.

## Adding study content

- **A flashcard** goes in the deck it belongs to in `src/study/d1.js` …
  `d6.js`. Keep the question answerable in one line.
- **A practice question** goes in `src/exam/bank1.js` … `bank4.js`, with an `obj`
  naming the exam topic it tests and an explanation of why the right answer is
  right.
- **A lab** goes in the file for its topic in `src/labs/`, with a `solution` that
  `npm test` can play. The test fails if any task passes before the solution has
  been typed, so write checks that really test the task.

## Reporting something

Open an issue with the version (the tag, or "built from main"), the browser, and
what you typed or clicked. For a wrong answer in a card, lab or question, quote
it and say what it should be and why — a link to Cisco's documentation helps.
