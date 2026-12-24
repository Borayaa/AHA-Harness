# Guide 10: how to manage running work

Research: [../research/10-manage.md](../research/10-manage.md)

Use this guide for the **queue of all running work**. It has no end date.
[Guide 3](03-manage-a-project.md) plans one project. This guide keeps all tasks moving and stops bad ones.

| | Guide 3: a project | Guide 10: running work |
| --- | --- | --- |
| Object | One spec | All open tasks of the hub |
| Question | What do we build, in which order? | What must move, wait or stop now? |
| End | The "Done when" checks pass | Never. You repeat it. |

## 1. See the work

1. Read the board and the inbox before you start new work. *A decision without data is a guess.*
2. Make sure that all work is a task. *Work that nobody sees takes capacity too.*
3. Look from the end of the pipeline to the start: test, integrate, review, code. *Almost finished work gives value first.*
4. Find the stage where the most tasks wait. This is the limit of the system.

## 2. Limit the work

5. Finish before you start. *Ten half tasks give no value.*
6. Hold one task for each agent. *Two tasks make both slower.* An integrator can take one batch.
7. Limit the work that waits for the person. Start with three plans and reviews at most.
8. If a limit is full, do not raise it. Help the full stage. *More input makes the queue longer.*
9. Useful help is: make a review smaller, add a test, answer a comment, or remove a conflict.
10. If no help is possible, start no new agent. *An agent without useful work only costs money.*

## 3. Keep the queue in order

11. Give each task a priority from its value and its delay cost. *"All urgent" means that nothing is urgent.*
12. Take the most urgent task that is ready. Do not take the most pleasant one.
13. Divide a task that is too large for one review. Do this before an agent claims it.
14. Merge double tasks into one. Link the closed one.

## 4. Remove blockers

15. Write for each blocker: the cause, who can remove it, and the next date to look.
16. Make the oldest blocker your first work. *Its cost grows each day.*
17. Release a claim when its agent is gone. Read its notes and its code first.
18. Send the questions for the person in one message. *One person cannot answer ten interruptions.*
19. If a blocker returns, repair its cause. Do not repair only the task.

## 5. Stop low-value work

Ask these questions about each old or large task:

20. Who will notice if we never do this? If nobody will, stop it.
21. Is the reason for the task still true? If not, cancel it.
22. Does a better task wait for this agent? If yes, park this one.
23. Park a task when it can become useful later. Cancel it when it will not. Write the reason.
24. Do not continue only because much work is done. *That cost is gone in both cases.*

Only an integrator can park or cancel in the hub. Other roles write a proposal on the task.
Cancel a requirement of an approved plan only after the person agrees.

## 6. Review the load

Do this at the start and the end of each run, and one time each day in long work:

25. Read four numbers: open tasks, finished tasks, age of the oldest task, and usual time to finish.
26. Compare them with the last review. Look at the direction and not at one value.
27. Look at the waiting tasks of the person. If the number grows, stop new code first.
28. Select one change to the way of work. Try it, and look at the numbers again.
29. Never use the numbers to judge a person. *People then change the numbers and not the work.*

## Example

```text
Board: todo 14, coded 9, integrated 1. Waiting for the person: 4 reviews. Oldest: 6 days.
Limit of the system: review by the person (4, limit 3).
Actions: 1. No new coding agents.
         2. Divide review #33 (380 lines) into two components.
         3. #21 "new icon set": nobody asked for it. Parked, reason written.
         4. #28 blocked for 5 days: the owner must select a storage. One message sent, look again tomorrow.
```

## Common faults

- The manager starts more agents when the review queue is full.
- A task is "blocked" for a week, and no person or agent has the next action.
- Nobody closes old tasks, so nobody reads the list.
- The report counts started tasks and not finished tasks.

## Check

- Can you name the stage that limits the work now?
- Is the number of items that wait for the person inside its limit?
- Does each blocked task have a cause, an owner and a next date?
- Does each agent hold one task, or one batch for an integrator?
- Did you park or cancel the low-value tasks, with a reason?
- Did you compare the four numbers with the last review?
