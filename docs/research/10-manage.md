# Research report 10: how to manage running work

Date: 2026-12-24
Guide: [../guides/10-manage.md](../guides/10-manage.md)

Question: When many tasks run at the same time, how does the work keep moving, and how does low-value work stop?

[Report 3](03-manage-a-project.md) plans one project from start to end. This report is about the queue, which has no end and holds work from all projects.

## Sources

All pages were opened on 2026-12-24.

1. **The Kanban Guide, May 2025** (Kanban Guides)
   https://kanbanguides.org/the-kanban-guide/2025.5/
   - It says: define when work starts and ends, and control how many items are open. Pull a new item only when there is capacity. Follow four numbers: open items, finished items for each period, age, and time from start to end.
   - Strength: long practice, wide use. It is a definition and not a study.
2. **Work in process limits** (DORA, Google Cloud)
   https://dora.dev/capabilities/wip-limits/
   - It says: too much open work makes all work slower. Set limits that match the capacity. When people have no work, do not increase the limit. Help at the place that is blocked. Limits work best together with a visible board and feedback.
   - Strength: many years of surveys.
3. **Visibility of work in the value stream** (DORA, Google Cloud)
   https://dora.dev/capabilities/work-visibility-in-value-stream/
   - It says: compare the waiting time with the working time in each stage. Count how often a stage gets work that it can use without repair.
   - Strength: surveys and long practice.
4. **Dealing with Interrupts** (Google SRE book, chapter 29)
   https://sre.google/sre-book/dealing-with-interrupts/
   - It says: a short interruption can cost a person hours of good work. Separate the time for interruptions from the time for projects. Give interruptions to one role.
   - Strength: long practice. The cost of hours is an estimate of the author.
5. **Speed of Code Reviews** (Google engineering practices)
   https://google.github.io/eng-practices/review/reviewer/speed.html
   - It says: a slow review delays the full team. Answer in one working day at most, but do not stop focused work to do it.
   - Strength: long practice.
6. **Bets, Not Backlogs** (Shape Up, chapter 7, Basecamp)
   https://basecamp.com/shapeup/2.1-chapter-07
   - It says: a long list of old ideas costs time and gives a bad feeling. Let ideas go. An important idea comes back.
   - Strength: long practice of one company, strong opinion.

## What they agree on

- Finish work before you start new work (1, 2).
- Waiting is the hidden cost, not slow work (2, 3, 5).
- Make the open work visible (1, 2, 3).
- Choose again often what is worth the time (2, 6).

## Where they disagree, and the side of this project

- **Keep a backlog or delete it.** Kanban and DORA manage a visible queue. Shape Up keeps no central list.
  - This project keeps the queue, but it parks low-value work. A parked task is in no queue, and its code stays. This gives most of the effect of Shape Up without lost work.
- **Limit on agents.** The hub permits as many coding agents as tasks. Kanban wants a limit on all open work.
  - This project limits the stage that is slowest. That stage is usually the review by one person. More code before a full review queue gives no value.
- **Fast answer or no interruption.** Source 5 wants quick reviews. Source 4 protects focused time.
  - This project collects the requests in one inbox. The person selects the time. Agents do not send a reminder for each item.

## Result for the guide

- Look at the end of the pipeline first: finish, then start.
- Limit the work that waits for the person.
- Each blocked item has a cause, an owner and a next date.
- Park or cancel work with a written reason.

## Limits

- DORA surveys teams of people. No source here measures limits for agents.
- The guide gives start values for limits and ages. They are rules of this project. Change them after you measure.
- Token cost is a load that these sources do not discuss. For numbers about it, see [report 5](05-lead.md).
