# Research: how to code, from a requirement to working, tested code

Date: 2026-12-24

Guide: [../guides/06-code.md](../guides/06-code.md)

Question: which work habits give correct, tested and safe code, and how strong is the evidence?

## Sources

All sources were opened on the date above. For DORA, Google and OWASP, the opened text is the source file in the public repository of the organization.

1. **DORA, "Working in small batches"** (updated 2025-12-08)
   - URL: https://github.com/dora-team/dora.dev/blob/main/hugo/content/capabilities/working-in-small-batches/index.md
   - Small batches give faster feedback and predict better delivery. The page says that they also reduce the instability that AI tools can add.
   - Evidence: strong for a survey program. It is a yearly survey of many teams, but it shows relations, not proof of cause.
2. **DORA, "Test automation"** (updated 2025-07-17)
   - URL: https://github.com/dora-team/dora.dev/blob/main/hugo/content/capabilities/test-automation/index.md
   - Teams do better when developers write and own fast, reliable tests. The page asks for results in less than ten minutes and recommends tests before code.
   - Evidence: survey research, plus advice from practice.
3. **Google, "Small CLs", Engineering Practices**
   - URL: https://github.com/google/eng-practices/blob/master/review/developer/small-cls.md
   - A change must do one thing and include its tests. Approximately 100 lines is usually good, and 1000 lines is usually too large. Refactors go in a separate change.
   - Evidence: long practice in one very large company. The page gives no data.
4. **Yuan and others, University of Toronto, "Simple Testing Can Prevent Most Critical Failures"** (OSDI 2014)
   - URL (copy in Papers We Love): https://github.com/papers-we-love/papers-we-love/blob/main/distributed_systems/simple-testing-can-prevent-most-critical-failures.pdf
   - The authors studied 198 reported failures in five distributed systems. Wrong handling of signaled errors caused 92% of the catastrophic failures.
   - A unit test can reproduce 77% of the failures. In 35% of the catastrophic failures, the error handler had a trivial mistake: ignored errors, a too wide catch, or a TODO.
   - Evidence: strong study of real failures, but only for data systems that run on many servers.
5. **OWASP, "Top 10:2025", introduction and A10 "Mishandling of Exceptional Conditions"**
   - URLs: https://github.com/OWASP/Top10/blob/master/2025/docs/en/0x00_2025-Introduction.md and https://github.com/OWASP/Top10/blob/master/2025/docs/en/A10_2025-Mishandling_of_Exceptional_Conditions.md
   - Broken access control is first, injection is fifth, and error handling is a new category. The text asks for a full rollback when a transaction fails.
   - Evidence: test data from more than 2.8 million applications, plus a community survey for two of the ten categories.
6. **OWASP Cheat Sheets: Input Validation, SQL Injection Prevention, Error Handling**
   - URLs: https://github.com/OWASP/CheatSheetSeries/blob/master/cheatsheets/Input_Validation_Cheat_Sheet.md, https://github.com/OWASP/CheatSheetSeries/blob/master/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.md and https://github.com/OWASP/CheatSheetSeries/blob/master/cheatsheets/Error_Handling_Cheat_Sheet.md
   - Validate form and meaning, and define what is permitted. Use parameters for SQL. Check permission separately. Show a general error and log the details on the server.
   - Evidence: long practice of security experts, not an experiment.
7. **Kent Beck, instructions for a coding agent in the BPlusTree3 project**
   - URL: https://github.com/KentBeck/BPlusTree3/blob/main/rust/docs/CLAUDE.md
   - Write one failing test, write the least code that makes it pass, then refactor. Never mix a structure change and a behavior change in one commit.
   - Evidence: opinion from long practice. It is useful here because the reader is an agent.
8. **John Ousterhout and Robert C. Martin, "A Philosophy of Software Design vs Clean Code"** (2024 to 2025)
   - URL: https://github.com/johnousterhout/aposd-vs-clean-code
   - They agree that unit tests are essential. Martin prefers a test first in very short cycles. Ousterhout prefers a larger unit of code first, then its tests.
   - Evidence: two expert opinions with worked examples.
9. **"Software Engineering at Google", chapter 12 "Unit Testing" (Erik Kuefler) and chapter 13 (test doubles)**
   - URLs: https://github.com/abseil/abseil.github.io/blob/master/resources/swe-book/html/ch12.html and https://github.com/abseil/abseil.github.io/blob/master/resources/swe-book/html/ch13.html
   - Test through public interfaces, check state instead of calls, and test behaviors instead of methods. A good test changes only when the requirement changes. Prefer a real dependency, then a fake.
   - Evidence: long practice at a large scale.

## What the sources agree on

- Small changes are easier to review, repair and remove (1, 3, 7).
- Tests belong in the same change as the code, and the author writes them (2, 3, 7, 8).
- A refactor and a behavior change must be separate (3, 7).
- Error paths need the same care and tests as the correct path (4, 5).
- Data from outside needs validation on the server, and SQL needs parameters (6).
- Tests must be reliable. An unstable test removes the trust in all tests (2, 9).

## Where the sources disagree, and the side that this project takes

- **Test first or test after.**
  - Beck, Martin and DORA prefer test first. Ousterhout says that it draws attention away from design.
  - This project permits both, in the same change. It requires that somebody sees the test fail for the correct reason.
  - Reason: the sources agree on the result, a good test suite. A reviewer can check the result but not the order of the work.
- **Where to handle an error.**
  - OWASP A10 says to catch each error at the place where it occurs, and also asks for one global handler.
  - This project handles an error where the code can do something useful, and passes other errors to one outer handler.
  - Reason: in source 4, handlers that only logged an error caused real failures. A local catch without an action is thus a risk.
- **Size of a change.**
  - Google gives approximately 100 lines as a normal size. The review rule of this project permits 400 lines at most.
  - The guide gives 100 as the aim and the project rule as the limit.
  - Reason: a target helps the author, and a limit protects the reviewer.
- **Real dependencies or mocks.**
  - DORA warns about too many mocks but accepts test doubles. The Google book prefers real code or fakes.
  - This project takes the Google side. Reason: a mock can repeat a wrong assumption of the author.

## Limits of this research

- The DORA pages summarize surveys. They show relations between habits and results, not cause.
- The failure study covers five server systems from before 2014. It does not cover small web applications.
- The number 92% is about catastrophic failures only. In other failures, wrong error handling had a share of 25%.
- No controlled experiment on test-driven development was opened. The guide thus makes no claim that it gives fewer faults.
- No study was opened that measures these rules on code from AI agents. DORA is the only source here with data about AI use.
- The debugging steps come from practice and from the reproduction results in source 4. No separate debugging study was opened.
- The rules in the guide about secrets, dependencies and retries are common practice. Not each one has its own source here.
