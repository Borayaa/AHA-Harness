# Research report 2: how to communicate

Date: 2026-12-24
Guide: [../guides/02-communicate.md](../guides/02-communicate.md)

Question: How does an agent write so that a person or another agent can act without a second question?

## Sources

All pages were opened on 2026-12-24.

1. **Handoffs** (PSNet, US Agency for Healthcare Research and Quality, reviewed 2024)
   https://psnet.ahrq.gov/primer/handoffs
   - It says: a standard handoff has the severity, a summary, an action list, what to do if things change, and a repeat by the receiver. The I-PASS study found that such a bundle clearly reduced preventable harm. Results for the simpler SBAR form are mixed.
   - Strength: review of studies. The I-PASS bundle also included training, so the form alone is not proved.
2. **Concise, SCANNABLE, and Objective** (Morkes and Nielsen, NN/G, 1997)
   https://www.nngroup.com/articles/concise-scannable-and-objective-how-to-write-for-the-web/
   - It says: people scan. In a test of five versions of a site, the short version scored 58% better, the easy-to-scan version 47%, and neutral language 27%.
   - Strength: study, but old, small in scope and about web pages.
3. **Postmortem Culture** (Google SRE book, chapter 15)
   https://sre.google/sre-book/postmortem-culture/
   - It says: write the effect, the actions, the causes and the next steps of a failure. Look for causes in the system and not in a person. Blame makes people hide problems.
   - Strength: long practice in one large company.
4. **Managing Incidents** (Google SRE book, chapter 14)
   https://sre.google/sre-book/managing-incidents/
   - It says: a handoff is complete only when the receiver says so clearly. Keep one live document, with the most important facts at the top.
   - Strength: long practice.
5. **Why Do Multi-Agent LLM Systems Fail?** (Cemri and others, 2025, preprint)
   https://arxiv.org/html/2503.13657
   - It says: from more than 1,600 agent traces, the authors made a list of 14 failure types. Wrong assumptions in place of a question are 6.8% of failures. Reasoning that does not agree with the action is 13.2%.
   - Strength: study with checked labels. The models and the frameworks are from 2025 or earlier.
6. **Writing good CL descriptions** (Google engineering practices)
   https://google.github.io/eng-practices/review/developer/cl-descriptions.html
   - It says: the first line must make sense alone. The text says what changed and why, because the code does not show the reason.
   - Strength: long practice.

## What they agree on

- Put the important fact first (2, 4, 6).
- A fixed form prevents missing information (1, 4).
- The receiver must confirm or ask (1, 4, 5).
- Give the reason, not only the action (3, 6).

## Where they disagree, and the side of this project

- **Short or complete.** Source 2 favours short text. Sources 1 and 3 favour a complete record.
  - This project splits them: a short message with a link to the full record. A person reads the first part. The next agent opens the link.
- **When to ask.** Source 5 shows the cost of silent assumptions. Google advice on interruptions shows the cost of each question (see [report 10](10-manage.md)).
  - This project asks only when the answer changes the work and no file gives it. The agent asks all questions together and gives a default.
- **Blame.** Source 3 names no person. A component in this project does have a named owner.
  - There is no conflict. An owner answers for future changes. A failure report describes the system.

## Result for the guide

- One form for a question, one for a handoff and one for a failure.
- Result first, link second, detail last.
- The receiver confirms a handoff.
- Short sentences and one word for one meaning. This is the rule of the repository (AGENTS.md, rule 7).

## Limits

- The handoff studies are about doctors and nurses. The transfer to agents is an assumption.
- The site of the ASD-STE100 standard did not open. Thus this report does not cite it. The style rule comes from the project itself.
- The page of the I-PASS study in the journal did not open. This report uses the government review of it.
