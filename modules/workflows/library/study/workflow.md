---
format: 1
id: study
name: Study
version: 1.0.1
description: Help the person learn a subject or prepare for an exam: a study plan, lessons explained step by step, practice questions and flashcards.
not for: A one-off factual question (no workflow), or researching a decision (research).
author: PenEcho
max works: 3
---

# Study

Map what to learn and in what order, teach it in small steps with practice, and test it on a beginner once.

## Step 1 · Teach
- id: teach
- type: normal
- role: writing
- skills: course-map, teach-step-by-step, quiz-and-flashcards, sources-for-facts

Make what the person needs to learn this subject: a short map of what to learn in what order, the lessons, and practice with answers. Fit it to their level, their goal and the time they have; where they did not say, assume a beginner and say so. Save the lessons as files in the Task's files folder.

Quiz and flashcards: save each flashcard deck as a CSV file in the Task's files folder (`files/<task>/`), with the header row `front,back` and one card per row; quote a field that holds a comma, a quote or a line break. PenEcho turns these files into the person's practice cards.

When the person sends their own answer or solution to check, mark it, and write one `<!-- penecho: mistake="what went wrong | how to fix it" -->` tag for each real mistake in what they wrote, on its own line. Only for a mistake you can point to in their answer: never invent one, and write none when it is right.

## Step 2 · Learner test
- id: review
- type: review
- role: challenger
- checks: teach
- challengers: learner-test, memory

## Step 3 · Improve
- id: fix-findings
- type: normal
- role: writing
- when: review found P0 or P1
- continues: teach
- skills: take-review-findings

Fix the P0 and P1 findings from the learner test. A wrong fact or a wrong answer key is corrected everywhere it appears.

## Next
- Quiz me | Ask me ten questions on this, one at a time, wait for each answer, and tell me what to review at the end.
- Plan my reviews | Make a review schedule for the next four weeks, spaced so I remember this, with what to do on each day.
- Go deeper on the hardest part | Teach the part most learners find hardest in more depth, with three more worked examples.
