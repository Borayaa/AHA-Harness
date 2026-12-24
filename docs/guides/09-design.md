# Guide 9: how to design a product and its screens

Research: [../research/09-design.md](../research/09-design.md)

Use this guide before you write the code of a screen, a form or a command for people.

## 1. Start with the need

1. Write the need: "I need to …, so that …, when …". *A screen without a need is waste.*
2. Describe the problem and not the solution. *"I need a button" stops better ideas.*
3. Mark each point that no user confirmed as an assumption. *The person can then correct it.*
4. Write where the user is: phone or desktop, hurried or calm, new or expert.

## 2. Design the flow

5. Write the steps from the start to the result as a list. Do not draw yet.
6. Remove each step that the user does not need. *Each step loses some users.*
7. Do not ask for data that the system already has.
8. Give each screen one main action. *Two equal buttons make the user stop and think.*
9. Show the way back and the way out on each screen.
10. Reuse the patterns that the product has. *A known pattern needs no lesson.*

## 3. Design each state

Design all of these states before you write code:

| State | Show |
| --- | --- |
| First use or empty | Why it is empty, and the first action. |
| Loading | A sign after 1 second. The progress after 10 seconds. |
| Partial or old data | What is absent, and the time of the data. |
| Error | What happened, how to repair it, and the input of the user. |
| No permission | Why, and who can help. |
| Success | What changed, and the next step. |
| Very long or very much content | A layout that does not break. |

11. Put an error next to its field, in words. *A red border alone says nothing.*
12. Never delete what the user typed after an error.
13. Prefer "undo" to a question. *People confirm questions without reading.*
14. Ask before an action that nobody can undo. Name the exact effect on the button.

## 4. Write the words

15. Use the words of the user and not the words of the code.
16. Start a button with a verb: "Send report" and not "OK".
17. Use the same word for the same thing on all screens.

## 5. Make it accessible from the start

The minimum is WCAG 2.2, level AA. These rules are the most important part, not all of it:

18. Use native HTML elements first. *They give keyboard, focus and names without extra code.*
19. Make each function work with the keyboard only. Keep the focus visible.
20. Give each control a name, and each image a text or an empty `alt`.
21. Use a contrast of 4.5:1 or more for normal text. Use 3:1 or more for large text and control borders.
22. Never use colour as the only sign. Add a word or a symbol.
23. Make each target 24 by 24 CSS pixels or larger. *A finger is not exact.*
24. Test at a width of 320 CSS pixels and at 200% text zoom. No text may disappear.
25. Tell assistive technology about a status message, for example with `role="status"`.

## 6. Try it

26. Do the full task yourself with real data, the keyboard and a phone width.
27. Run an automatic accessibility tool. Then test by hand. *A tool finds only a part of the faults.*
28. Let a person try the flow. Look, and do not explain. *Your explanation hides the problem.*
29. Repair the largest problem first and test again.

## Example

```text
Need: I need to approve a plan, so that the agents can start, when I have two minutes on my phone.
Flow: inbox -> plan -> decision. (Removed: a separate "details" page.)
Main action: "Approve plan". Others: "Ask for changes", "Refuse".
Empty: "No plans wait for you."   Error: "The plan changed. Read the new version, then decide."
No undo is possible, so the button names the effect: "Approve version 3".
```

## Common faults

- The design shows only the normal state with perfect data.
- The screen shows the structure of the database and not the task.
- A `div` with a click handler replaces a button. The keyboard cannot use it.
- The error says "Something went wrong" and gives no next step.
- Accessibility is a task for "later".

## Check

- Does the design name one need, and does it mark the assumptions?
- Does each screen have one main action and a way out?
- Is each state in the table designed or marked "not possible"?
- Can you complete the full flow with the keyboard only?
- Does the screen work at 320 pixels and 200% text zoom?
- Does each error say how to repair it and keep the input?
- Did a person try the flow without help?
