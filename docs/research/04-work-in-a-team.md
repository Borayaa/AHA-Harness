# Research report 4: how to work in a team

Date: 2026-12-24
Guide: [../guides/04-work-in-a-team.md](../guides/04-work-in-a-team.md)

Question: How do many agents and one person change the same project without lost work?

## Sources

All pages were opened on 2026-12-24.

1. **Building a C compiler with a team of parallel Claudes** (Anthropic)
   https://www.anthropic.com/engineering/building-c-compiler
   - It says: 16 agents built about 100,000 lines and took each task with a lock file. Parallel work was good with many separate failing tests. When all agents met one large problem, they found the same fault and overwrote each other's work.
   - Strength: one detailed experiment. It is very near to our case.
2. **Trunk-based development** (DORA, Google Cloud)
   https://dora.dev/capabilities/trunk-based-development/
   - It says: short branches with small, frequent merges are simpler to combine. Long branches cause large merges and more faults. Repair a red build first.
   - Strength: many years of surveys.
3. **The Standard of Code Review** (Google engineering practices)
   https://google.github.io/eng-practices/review/reviewer/standard.html
   - It says: approve a change when it clearly makes the code better, even if it is not perfect. Facts are stronger than opinions.
   - Strength: long practice.
4. **Small CLs** (Google engineering practices)
   https://google.github.io/eng-practices/review/developer/small-cls.html
   - It says: one change does one thing and includes its tests. About 100 lines is usually good, and 1,000 lines is usually too large.
   - Strength: long practice. The page says that the limits are a judgement.
5. **How to write code review comments** (Google engineering practices)
   https://google.github.io/eng-practices/review/reviewer/comments.html
   - It says: write about the code and not about its author. Give the reason. Mark which comments are optional.
   - Strength: long practice.
6. **Modern Code Review: A Case Study at Google** (Sadowski and others, 2018)
   https://research.google/pubs/modern-code-review-a-case-study-at-google/
   - It says: it studies why Google reviews code and how, with 12 interviews, 44 survey answers and the logs of 9 million changes.
   - Strength: study. Only the abstract was opened. It is used here for context, not for a rule.
7. **Following the data: the research behind great managers** (Google re:Work, 2025)
   https://rework.withgoogle.com/intl/en/guides/following-the-data-the-research-behind-great-managers
   - It says: in a study of hundreds of teams, how a team works together had more effect than who was in it. Clear goals and open communication helped.
   - Strength: internal company study. The page gives no method that other people can check.

## What they agree on

- Small and separate work makes parallel work possible (1, 2, 4).
- A person or an agent must see who works on what (1, 7).
- Tests that run for each merge protect the work of others (1, 2).
- A review improves the code. It is not a judgement of the author (3, 5).

## Where they disagree, and the side of this project

- **A coordinator or none.** The team of source 1 had no lead agent. Other work finds that central checks reduce errors ([report 5](05-lead.md)).
  - This project uses a lead, a hub and an integrator. The hub gives the locks, and the integrator checks each merge.
- **Direct to trunk or a review first.** DORA wants merges to trunk one time each day or more. This project never pushes to `main` directly.
  - The project keeps the short branches of DORA, but a person reviews before the merge. The reason is accountability: a person must answer for the code.
- **Size of a review.** Google prefers about 100 lines. This project permits 400.
  - The limit of 400 is a maximum, not a target. The guide says "smaller is better".

## Result for the guide

- Claim, then work. Keep to the files of the task.
- Take shared numbers and shared files through the hub.
- Merge small and often. A refused claim means: take other work.
- Label each review comment as "must" or "optional".

## Limits

- Source 1 is one project with one type of model. It had a very good test suite, and most projects do not.
- DORA and Google describe teams with many human reviewers. This project has one. The review queue is thus a larger risk here.
