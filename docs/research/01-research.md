# Research report 1: how to research

Date: 2026-12-24
Guide: [../guides/01-research.md](../guides/01-research.md)

Question: How does an agent find evidence that a person can trust and check quickly?

## Sources

All pages were opened on 2026-12-24.

1. **Cochrane Handbook, chapter 14** (Schünemann and others, version 6.5)
   https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-14
   - It says: start with a question, then give each result one of four certainty levels. Five faults lower the level: bias, results that disagree, indirect evidence, too little data, and unpublished results.
   - Strength: long practice, with a formal method. It is made for health studies, not for software.
2. **Lateral Reading and the Nature of Expertise** (Wineburg and McGrew, Stanford, 2018)
   https://purl.stanford.edu/yk133ht8603
   - It says: it compares how fact checkers, historians and students judge online information. It describes the methods that let fact checkers find trustworthy information efficiently.
   - Strength: study. Only the abstract was opened, not the full paper.
3. **Improving college students' fact-checking strategies** (Brodsky and others, 2021)
   https://pmc.ncbi.nlm.nih.gov/articles/PMC8012470/
   - It says: students who learned to leave a page and check it elsewhere judged sources better than a control group (136 and 94 students).
   - Strength: controlled study in one institution. The authors do not know how long the effect stays.
4. **How we built our multi-agent research system** (Anthropic, 2025)
   https://www.anthropic.com/engineering/multi-agent-research-system
   - It says: start with short, wide searches and then make them narrow. Human tests found agents that chose content farms before better sources. A judge must check facts and citations.
   - Strength: practice report with internal tests. Other people cannot repeat the tests.
5. **Concise Guide for Evaluating Open Source Software** (OpenSSF, 2025-03-28)
   https://best.openssf.org/Concise-Guide-for-Evaluating-Open-Source-Software
   - It says: first ask if the dependency is necessary. Then check authenticity, activity in the last 12 months, maintainers, licence, known vulnerabilities, and behaviour in an isolated test.
   - Strength: expert consensus from long practice. It gives no measured effect for each check.

## What they agree on

- The question comes before the search (1, 4, 5).
- A source cannot prove itself. Check it from outside (2, 3, 5).
- Evidence has levels. Say the level, not only the claim (1, 4).
- A popular or high-ranked page is not automatically a good source (4, 5).

## Where they disagree, and the side of this project

- **How much to search.** Cochrane wants a full search of a topic. Anthropic scales the effort to the question.
  - This project takes the second side. One person reads the result, and a decision in a plan is usually possible to change.
- **How to read a source.** Sources 2 and 3 want the reader to leave the page early. Source 1 wants a deep judgement of each study.
  - This project uses both, in order. Check who speaks first. Then read deeply only the sources that stay.
- **Popularity.** OpenSSF counts wide use as a good sign, but it warns against fashion.
  - This project uses stars as a minimum only (rule R8 of the spec). Stars never replace the other checks.

## Result for the guide

- One question, and the decision that it serves.
- Three independent sources or more, primary sources first.
- One level of evidence for each source: study, long practice or opinion.
- One verdict line, because the plan check reads exactly one.

## Limits

- The studies tested people, not software agents. The effect on agents is an assumption.
- "Three sources" is a rule of this project. No source here proves that three is the correct number.
- No source measures if a one-line verdict helps the person who decides.
- The three evidence levels are simpler than the four Cochrane levels. They lose detail to save reading time.
