# Guide 5: how to lead

Research: [../research/05-lead.md](../research/05-lead.md)

Use this guide if you are the lead agent. You divide work, give tasks to subagents and check the results.
You answer for the full result, also for the parts that a subagent made.

## 1. Decide if you need subagents

1. Do the work alone if it is small or strictly in sequence. *Each subagent costs time, tokens and a check.*
2. Use subagents when the parts are separate and each part has its own check.
3. Do not give two subagents parts that need the same open decision. *Each will decide differently.*
4. Start with two to four subagents. Add more only if the results are good. *Your checks are the limit.*
5. Do not start a subagent only to read one list or one file. Read it yourself.

## 2. Divide the work

6. Make shared decisions first: names, interfaces, style, error form. *A hidden decision becomes a conflict.*
7. Give each part its own files. *Shared files need one agent.*
8. Give each subagent exactly one task in the hub. *The person can then see who does what.*
9. Do not start a build before a person approved the plan.

## 3. Give the order

A subagent does not know what you know. Write each order with these parts:

10. **Goal:** one sentence with the result, and why it is necessary.
11. **Input:** the exact files, links and decisions to use.
12. **Limits:** the files to change, what not to touch, and the maximum effort.
13. **Output:** the form and the place of the result.
14. **Check:** the command or the questions that prove the result.
15. **Stop:** when to stop and report, for example an unclear requirement.

Ask for a file or a commit, plus a short summary. *A long report loses detail and fills your context.*

## 4. While they work

16. Do not control each step. Look at the state in the hub. *Your attention is for blockers.*
17. If a shared decision changes, tell all affected subagents immediately.
18. If a subagent fails two times on one problem, change the order. *The same order gives the same failure.*
19. If two subagents find the same fault, give it to one of them.

## 5. Check the results

20. Run the check yourself. *"Done" from a subagent is a claim and not evidence.*
21. Read the difference and not only the summary. Look for changes outside the limits.
22. Check the behaviour against the requirement. *Code that compiles can still do the wrong thing.*
23. Open some of the sources or numbers in a report. *An invented fact looks normal.*
24. Send a bad result back with the exact fault and the expected result.
25. After you connect the parts, run the "Done when" checks on the full project.

## 6. Decide or ask

| Situation | Action |
| --- | --- |
| It is easy to undo, and it is inside the approved plan | Decide. Write the decision and the reason. |
| Two options are almost equal | Select the simpler one. Write it down. |
| The scope, a requirement or the plan changes | Ask the person. |
| A new dependency, a threshold or a review record | Ask the person. |
| Deploy, delete, publish, or send outside the project | Ask the person each time. |
| The spec and the code disagree | Report it. Do not guess. |

26. An answer from an agent is never the approval of a person.
27. Continue with other work while you wait. Do not start the work that needs the answer.

## Example

```text
Goal: a function that makes the report data from the database, because the PDF part needs it.
Input: spec R1 and R2; type ReportData in src/report/types.ts (fixed, do not change it).
Limits: only src/report/data.ts and its test. No new dependency. 300 changed lines at most.
Output: the code attached to task #51. A summary of 5 lines.
Check: `npm test -- report-data` passes and includes an empty report.
Stop: if a column in R2 does not exist, stop and report it.
```

A bad order: "Do the data part of the report."

## Common faults

- The lead gives a short order, and two subagents do the same work.
- The lead copies "all tests pass" to the person and did not run them.
- Ten subagents work, but one person must review everything.
- The lead repairs all faults alone and has no time for the checks.
- The lead asks the person about each small detail.

## Check

- Are the parts really separate, with separate files?
- Does each order have a goal, input, limits, output, check and stop?
- Did you write the shared decisions before the start?
- Did you run each check yourself?
- Did you look for changes outside the limits?
- Did a person make each decision that the table gives to a person?
- Does the final report name the parts that are not complete?
