# Research: how to design the structure of code

Date: 2026-12-24

Guide: [../guides/07-code-architecture.md](../guides/07-code-architecture.md)

Question: which structure keeps the cost of a change low, and how strong is the evidence?

## Sources

All sources were opened on the date above. Some papers were read as a copy in a public repository. The entry says so.

1. **David Parnas, "On the Criteria To Be Used in Decomposing Systems into Modules"** (Carnegie Mellon University report, 1971)
   - Read as a copy that is not at the publisher. Find the paper by its title.
   - Start from the difficult decisions and the decisions that are likely to change. Hide each one in a module. Do not divide by the steps of the process.
   - He also separates two properties: a clean division, and a "uses" relation without cycles.
   - Evidence: an argument with two worked examples. It is the base of later work on information hiding.
2. **DORA, "Loosely coupled teams"**
   - URL: https://github.com/dora-team/dora.dev/blob/main/hugo/content/capabilities/loosely-coupled-teams/index.md
   - Good results come when a team can change, test and release its part without other teams. Microservices do not give this automatically. A public interface needs compatible versions.
   - Evidence: survey research on many teams. It shows relations, not cause.
3. **Chris Kemerer, MIT, "Software complexity and software maintenance: a survey of empirical research"** (1995)
   - Read as a copy that is not at the publisher. Find the paper by its title.
   - Studies of module size give mixed results. Modules that are too large and modules that are too small are both a problem. The work on coupling supports less coupling.
   - Evidence: a review of many studies. The studies are old, and their languages include COBOL and Ada.
4. **Kim, Zimmermann and Nagappan, "An Empirical Study of Refactoring Challenges and Benefits at Microsoft"** (IEEE TSE, 2014)
   - Read as a copy that is not at the publisher. Find the paper by its title.
   - The Windows 7 modules with the most refactoring lost more dependencies than the other modules, but they also grew more. Engineers said that refactoring has a real cost and risk.
   - Evidence: a strong field study of one company: a survey with 328 engineers, interviews and version history.
5. **El Emam and others, "The Confounding Effect of Class Size on the Validity of Object-Oriented Metrics"** (IEEE TSE, 2001)
   - Read as a copy that is not at the publisher. Find the paper by its title.
   - Coupling and other class metrics seemed to predict faults. After a control for class size, the studied metrics did not predict them.
   - Evidence: a careful study, but of one large C++ system.
6. **Ben Moseley and Peter Marks, "Out of the Tar Pit"** (2006)
   - URL (copy in Papers We Love): https://github.com/papers-we-love/papers-we-love/blob/main/design/out-of-the-tar-pit.pdf
   - State that can change is the largest cause of complexity. Keep only the data that the user needs, and calculate the other data again.
   - Evidence: an argument from experience, without measurements.
7. **"Software Engineering at Google", chapter 1 and chapter 21 (dependency management)**
   - URLs: https://github.com/abseil/abseil.github.io/blob/master/resources/swe-book/html/ch01.html and https://github.com/abseil/abseil.github.io/blob/master/resources/swe-book/html/ch21.html
   - Hyrum's Law: with many users, somebody depends on each behavior that they can see. A dependency is a contract with a cost for years.
   - Evidence: long practice at a large scale.
8. **Google, "What to look for in a code review"**
   - URL: https://github.com/google/eng-practices/blob/master/review/reviewer/looking-for.md
   - The design is the most important part of a review. Solve the problem that exists now, not a problem that can come later.
   - Evidence: long practice in one company.
9. **Jasmin Blanchette, Trolltech, "The Little Manual of API Design"** (2008)
   - URL (copy in Papers We Love): https://github.com/papers-we-love/papers-we-love/blob/main/api_design/api-design.pdf
   - An interface must be easy to learn and must lead to readable code. It must be difficult to use incorrectly.
   - Evidence: long practice with one large library (Qt).

## What the sources agree on

- A boundary must hide a decision, so that a change stays in one place (1, 2, 9).
- Less coupling between parts is better for maintenance (1, 2, 3).
- An interface is a promise. A change to it must stay compatible (2, 7).
- Structure has a cost. More parts are not better without a reason (3, 7, 8).
- Dependencies need a direction and an owner (1, 7).

## Where the sources disagree, and the side that this project takes

- **Design for change, or build only what you need now.**
  - Parnas asks for a list of decisions that are likely to change. Google warns against work for a possible future.
  - This project hides a likely decision behind a small interface. It does not build the second option before a need exists.
  - Reason: a hidden decision is cheap. An unused feature costs tests and reading time.
- **Many small modules, or fewer larger modules.**
  - The review by Kemerer reports results in both directions, and a possible best size between the extremes.
  - This project gives no size limit. It asks if the module hides a decision and has a simple interface.
  - Reason: small modules move the complexity into the interfaces between them.
- **One program, or services.**
  - DORA shows good results with loose coupling, and lists costs and benefits for each style.
  - This project starts with modules in one program, and makes a service only for a stated need.
  - Reason: DORA itself says that teams can reach these results with different technologies.
- **Metrics as proof of good structure.**
  - Many studies connect coupling metrics to faults. El Emam and others show that size can explain this connection.
  - This project does not use a coupling number in the rubric. The grader reads the interface and the imports.
  - Reason: a number without context can reward the wrong thing.
- **Stored or calculated data.**
  - Moseley and Marks remove all derived state in an ideal system, and discuss exceptions for practical use.
  - This project permits a stored copy after a measurement, with a named source and a rule to make it fresh.

## Limits of this research

- The strongest idea here, information hiding, comes from an argument and examples. It does not come from an experiment.
- The studies on size and coupling are old, and most used languages that this project does not use.
- The copies of the papers are not at the publisher. The text of source 1 is the 1971 report, not the 1972 journal article.
- The file name of source 5 has the year 2016, but the pages of the paper show July 2001.
- The books of John Ousterhout and the articles of Martin Fowler were not opened for this topic. The report does not cite them.
- The rule "one owner for each piece of data" is common practice. The sources support it only in part (1, 2, 6).
- No opened source measures the structure of code that AI agents write.
