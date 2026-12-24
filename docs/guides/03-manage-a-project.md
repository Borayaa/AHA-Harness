# Guide 3: how to manage a project

Research: [../research/03-manage-a-project.md](../research/03-manage-a-project.md)

Use this guide for **one project**, from its spec to "done".
For the flow of all running tasks, use [guide 10](10-manage.md).

## 1. Fix the goal

1. Write the problem and the user in two sentences. *A request often describes a solution and not the problem.*
2. Write what is out of scope. *Scope grows when no border exists.*
3. Write the "Done when" checks before the plan. *A later check follows the code, not the need.*
4. Make each check a command or an action with a visible result. *"Works well" is not a check.*
5. Ask the blocking questions now. *An answer after the build costs a second build.*

## 2. Divide the work

6. Divide a big spec into systems. Give each system the requirement IDs that it covers.
7. Make sure that each requirement ID is in a system. *A forgotten ID shows only at the end.*
8. Write the interface between two systems before the build. *Then two agents can work at the same time.*
9. Divide each system into slices. A slice goes through all layers and shows a result.
10. Keep a slice small: one purpose, 400 changed lines at most. *One person must read all of it.*
11. If you need the word "and" to describe a slice, divide it.

## 3. Select the order

12. Build one thin slice through all systems first. *It proves that the parts connect.*
13. Then do the part with the most unknowns. *Bad news is cheap at the start.*
14. Then do the parts that other parts need.
15. Do the easy and optional parts last. *You can cut them without damage.*

## 4. Control the risk

16. Write one line for each real risk: event, probability, effect, signal, action.
17. Give each high risk an early test. A [prototype](11-prototype.md) is one possible test.
18. Write the signal that starts the action. *Without a signal, all people wait too long.*
19. Keep five risks or fewer in the plan. *A long list gets no attention.*

## 5. Get the approval and build

20. Run `aha plan check`. Then submit the plan to the person.
21. Do not start the build before the approval. *The person answers for the result.*
22. If the plan changes, submit it again. *An approval is for one exact content.*
23. After each slice, run its checks and show the result.
24. Report the unknown points, not a percentage. *"80% done" hides the difficult part.*
25. If a slice takes two times the planned effort, stop. Divide it, cut it or ask.
26. Propose a cut of scope to the person. Never cut a requirement silently.

## 6. Finish

27. Run each "Done when" check on the complete project. *Parts that pass alone can fail together.*
28. Write the result of each check in the report. Include each check that did not run.
29. Make a task for each open point, or say that it is dropped. *An unwritten point is lost.*

## Example

```text
Project: export of lesson reports            Done when: `npm test` passes; a person opens a PDF.
Systems: A data (R1, R2)   B page layout (R3)   C download (R4)
Interface A-B: ReportData { title, rows[] }
Order: 1. one fixed report through A, B, C   2. page breaks in B (unknown)   3. filters in A   4. colours
Risk: the PDF library is too large for the Worker. Probability: medium. Effect: B fails.
      Signal: the bundle is above 3 MB. Action: move B to the browser.
```

Step 1 is small, but a person can open its result.

## Common faults

- The plan has layers ("all tables, then all APIs") and no slice that a person can try.
- The easy work comes first, and the unknown comes in the last week.
- "Done" means "the code exists".
- The plan has risks but no signal and no action.
- The agent changes an approved plan and continues.

## Check

- Did you write the "Done when" checks before the plan?
- Is each requirement ID in one system or more?
- Does the first slice connect all systems?
- Is the most uncertain part near the start?
- Does each risk have a signal and an action?
- Did a person approve exactly this plan?
- Does the final report show each check with its result?
