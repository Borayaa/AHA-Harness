# Guide 4: how to work in a team

Research: [../research/04-work-in-a-team.md](../research/04-work-in-a-team.md)

Use this guide when other agents or people change the same project.
The hub guide (`GET /v1/guide`) has the exact requests.

## 1. Before you start

1. Register your role and your environment. *Other agents must see who works.*
2. Claim one task before you write code. *Two agents on one task lose one result.*
3. If the hub refuses a claim, take a different task. Do not wait in a loop. *Waiting gives no result.*
4. Read the brief of the task and its files.
5. Find the owner of each component that you will change. Ask the owner first. *The owner answers for that code.*

## 2. Shared files and numbers

6. Change only the files of your task. *Other agents made plans with your file list.*
7. If you need another file, write it on the task before you change it.
8. If two tasks need the same file, one integrator merges both. *Two integrators only refuse each other.*
9. Take each shared number from the hub sequence. *Two branches that count alone get the same number.*
10. Take the named lock before you use a shared resource. Release it immediately after, also after a failure.
11. Do not reformat or rename code outside your task. *It makes conflicts for all other agents.*
12. Never delete the work of another agent. Ask first. *Unknown files can be work in progress.*

## 3. Small changes, often

13. Start from a clean, current base. Write its commit in the task.
14. Make one change for one purpose, with its test. *A small change is easy to read, merge and undo.*
15. Send the change when it is complete. Do not collect several changes. *A long branch makes a large conflict.*
16. Run the tests that your change touches before you send it.
17. If the shared build is red because of you, repair it first or undo the change.

## 4. Handoffs

18. Attach the code, the base, the notes and the check result. See [guide 2](02-communicate.md) for the form.
19. Write what you did not test. *The next role plans its work from this.*
20. Release a task that you cannot finish. Say why. *A silent claim blocks other agents.*
21. Tell the other side when you change something shared, for example a migration or a branch.

## 5. Review

As the author:

22. Say what the change does and why. *The code shows only the "how".*
23. Read your own difference first. Remove what does not belong.
24. Answer each comment: changed, or not changed with a reason.
25. Do not mark your own code as reviewed. *Only a person reviews in this project.*

As a reviewer, for example an integrator:

26. Read the context first and then the code.
27. Comment on the code and not on the author. Give the reason.
28. Mark each comment "must" or "optional". *The author must know what blocks the change.*
29. Accept a change that is correct and makes the code better. *Perfect code does not exist.*
30. Refuse a change with a wrong result, an absent test or a hidden risk. Say what will make it acceptable.

## Example

```text
Agent A holds #12 (files: src/mail.ts). Agent B holds #15 and finds that it also needs src/mail.ts.
Wrong: B changes the file and says nothing. The integrator finds the conflict late.
Correct: B writes on #15: "Also changes src/mail.ts (function send). #12 changes the same file."
         B attaches its code with the base commit. One integrator takes #12 and #15 together.
```

## Common faults

- The agent starts to work and claims the task later.
- One change contains a repair, a new function and a new format.
- The agent selects "the next number" from its own branch.
- The reviewer writes "I do not like this" and gives no reason.
- Tests that failed before the change are not reported. The next agent searches for the cause again.

## Check

- Did you claim the task before you changed a file?
- Are all changed files in the scope of the task?
- Did each shared number come from the hub?
- Does the change have one purpose and a test?
- Do the notes say what you did not test?
- Does each review comment have a reason and a "must" or "optional" mark?
- Did you release all locks and claims that you do not need?
