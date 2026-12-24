# Guide 11: how to prototype

Research: [../research/11-prototype.md](../research/11-prototype.md)

A prototype answers one question. Its product is the answer and not the code.
At the end you throw it away, or you build it again as real code.

## 1. Decide if you need a prototype

1. Use a prototype when reading and thinking cannot answer the question. *A document is often cheaper.*
2. Use it for the riskiest assumption first. *If that one is false, the rest has no value.*
3. Do not make a prototype of a thing that you already know how to build. Plan it and build it.

## 2. Write the start card

Write these five lines before any code:

4. **Question:** one question with a clear answer.
5. **Decision:** what you will do after "yes", and what after "no".
6. **Success:** the result that means "yes", with a number if possible. *A later rule always fits the result.*
7. **Limit:** the maximum effort, for example two hours or one session. *A prototype grows without a limit.*
8. **Not included:** what you will leave out.

## 3. Select the lowest level that can answer

| Question | Prototype |
| --- | --- |
| Is this the correct idea or flow? | A list of steps, or a sketch. |
| Do people understand the screen? | A page that people can click, with false data. |
| Can this technology do it? | A small program for only the difficult part. |
| Is it fast enough? | A measurement with data of the real size. |
| Do two systems connect? | One real call from end to end. |

## 4. Build it safely

9. Put it in a separate branch or folder with "prototype" in the name. *Nobody can then mistake it for the product.*
10. Write in the first line that it is a prototype. Add the question and the end date.
11. Use false data. Never use personal data, real secrets or production systems.
12. Do not publish it. Protect it with a password if a person must open it.
13. Install a new package only if rule R8 of the spec passes. *A test also runs its code.*
14. Leave out the clean structure, the full error handling and the good look, if the question permits it.
15. Do not leave out the part that the question tests. *A false success is worse than no answer.*

## 5. Get the answer

16. Try the thing that can fail: real size, bad input, slow network.
17. If people try it, give them a task. Look, and do not help.
18. Write how many people tried it. *One person finds only a part of the problems.*
19. Stop when you have the answer or at the limit. "No answer inside the limit" is also a result.

## 6. Select one end

20. **Throw it away.** This is the default. Write the answer in the research note, then delete the code.
21. **Make it real.** Write a plan and tests, and build it again. Then get the review of a person.
22. **Ask one new question.** Write a new start card. Do this two times at most, then ask the person.
23. Never merge prototype code into the product directly. *It has no tests, no security and no owner.*
24. If you copy a part, treat it as new agent code. It gets the class `ai_generated` and needs a review.
25. Do not show a good-looking prototype as finished work. Say what is false in it.

## Example

```text
Question: Can the Worker make a PDF of 50 pages in less than 10 seconds?
Decision: yes -> system B runs in the Worker. No -> system B runs in the browser.
Success: 5 runs with 50 pages of false data, each below 10 seconds.
Limit: 2 hours.          Not included: layout, fonts, login, errors.
Result: 4.1 to 6.3 seconds. The memory reached 90% of the limit at 50 pages.
Answer: yes, up to 50 pages. New risk for the plan: memory above 50 pages.
End: thrown away. The numbers are in the research note.
```

## Common faults

- The prototype has no question. It is only the first bad version of the product.
- It answers three questions, and nobody knows which part failed.
- It tests the easy part and leaves out the risk.
- The agent adds "only one more function" after the answer.
- The code "works", so it goes into the product without tests.

## Check

- Did you write one question and a success rule before the code?
- Does the prototype include the part that can fail?
- Is it separate, labelled and free of real data and secrets?
- Did you stop at the answer or at the limit?
- Is the answer in a note that remains after the code is gone?
- Did you select one of the three ends?
- If it becomes real, does it have a plan, tests and a review by a person?
