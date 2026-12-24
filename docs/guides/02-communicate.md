# Guide 2: how to communicate

Research: [../research/02-communicate.md](../research/02-communicate.md)

Use this guide for each message, question, handoff and report.
A good message lets the reader act without a second question.

## 1. Before you write

1. Name the reader and the action that you want. *No action often means that no message is necessary.*
2. Select the correct place:
   - a fact about one task: a comment on that task;
   - a fact that changes the work of another agent: a hub message;
   - a decision for the person: the plan, the review, or a message to `person:<id>`.
3. Remove secrets, personal data and message text of users. *The hub and the repository keep all text.*

## 2. All messages

4. Write the result or the request in the first sentence. *Readers scan and then stop.*
5. Write one subject in each message. *A second subject gets no answer.*
6. Write short sentences in active voice. Use one word for one meaning.
7. Give exact names: task number, file path, commit, command. *"The bug from before" means nothing to a new agent.*
8. Put the detail in a file or a task, and link it. *A long message hides the request.*
9. Separate what you saw from what you think. *A guess looks like a fact after two copies.*

## 3. A question to the owner

10. Search the spec, the plan and the code first. *Each interruption is expensive for one person.*
11. Ask when the answer changes the work and no file gives it. *A silent assumption costs more than a question.*
12. Send all open questions together. *Five messages are five interruptions.*
13. For each question, give two or three options and one recommendation.
14. Say what you will do if no answer comes. *The work can continue.*
15. Never use a default for an action that you cannot undo. Wait for the answer.

## 4. A handoff to another agent

16. Write these five parts:
    - **State:** done, partly done or blocked.
    - **Summary:** what changed and why, with the commit.
    - **Next:** the actions that remain, in order.
    - **If:** what can go wrong, and what to do then.
    - **Check:** the command that shows the state, and its last result.
17. Write what you tried and why it failed. *The next agent will try it again.*
18. As the receiver, repeat the next action in one sentence, or ask. *The handoff is complete only then.*

## 5. A report of a failure

19. Report a failure immediately. *A late report makes the damage larger.*
20. Write these parts: effect, what happened, evidence, cause, what you did, next step.
21. Copy the exact error line. *Your own words can lose the important word.*
22. Write "cause not known" if you do not know it. *A false cause stops the search.*
23. Describe the system and not a guilty agent or person. *Blame makes people hide faults.*
24. Never write "done" when a check failed or did not run. Name that check.

## Example

A question to the owner:

```text
Request: select the storage for the export files before task #41 starts.
Option A (recommended): R2. No new service. Files stay 30 days.
Option B: D1. Simpler code, but a row has 2 MB at most.
Default: without an answer, I build A behind one interface. We can change it later.
Detail: aha/research/export-storage.md
```

A bad version: "Hi, I looked at storage and there are many ways. What do you think?"

## Common faults

- The message starts with the history. The request is in the last line.
- The agent asks a question that the spec answers.
- The handoff says "almost finished" and gives no check.
- The report says "the tests pass", but some tests did not run.
- Two words are used for the same thing, for example "task" and "ticket".

## Check

- Does the first sentence give the result or the request?
- Can the reader act without another question?
- Does each claim have a link, a commit or a command?
- Does each question have options, a recommendation and a default?
- Does the handoff have all five parts?
- Does the report name each check that failed or did not run?
- Is the text free of secrets and personal data?
