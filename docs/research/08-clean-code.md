# Research: how to write code that another person can read and change

Date: 2026-12-24

Guide: [../guides/08-clean-code.md](../guides/08-clean-code.md)

Question: which habits make code easier to read and change, and when do "clean code" rules hurt?

## Sources

All sources were opened on the date above. Some papers were read as a copy in a public repository. The entry says so.

1. **John Ousterhout and Robert C. Martin, "A Philosophy of Software Design vs Clean Code"** (September 2024 to February 2025)
   - URL: https://github.com/johnousterhout/aposd-vs-clean-code
   - The two authors compare their books. They agree that code must be easy to understand and that too much division is possible. They disagree on function length, comments and test-first work.
   - Evidence: expert opinion, with one program that both authors rewrite.
2. **Google, "What to look for in a code review"**
   - URL: https://github.com/google/eng-practices/blob/master/review/reviewer/looking-for.md
   - Code is too complex when a reader cannot understand it quickly. Names must be complete but not too long. Comments mostly explain why. Personal style must not stop a change.
   - Evidence: long practice in one very large company.
3. **Chowdhury, Holmes, Zaidman and Kazman, "Revisiting the Debate: Are Code Metrics Useful for Measuring Maintenance Effort?"**
   - URL (draft from the authors): https://github.com/shaifulcse/codemetrics-with-context-replication/blob/HEAD/paper-draft.pdf
   - The study covers approximately 730,000 Java methods from 47 open projects. Metrics help to predict how often a method changes, also after a control for size. Their use depends much on the context.
   - Evidence: a large study. It measures how often code changes, not how well a person reads it.
4. **Chris Kemerer, MIT, "Software complexity and software maintenance: a survey of empirical research"** (1995)
   - Read as a copy that is not at the publisher. Find the paper by its title.
   - The review reports that parts can be too large and also too small. In one experiment with 48 programmers, comments helped more than differences in modularization.
   - Evidence: a review of many studies. The studies are old and some are small.
5. **"An Empirical Study of the Relationships between Code Readability and Software Complexity"** (the copy shows no author names)
   - Read as a copy that is not at the publisher. Find the paper by its title.
   - In 35 Java programs, readability goes down when complexity goes up. Comments, spacing, loops and meaningful names had the largest effect on the readability score.
   - Evidence: weak. The sample is small, and formulas gave the readability scores.
6. **Erik Kuefler, "Unit Testing", chapter 12 of "Software Engineering at Google"**
   - URL: https://github.com/abseil/abseil.github.io/blob/master/resources/swe-book/html/ch12.html
   - Name a test after a behavior, and keep logic out of it. Some repetition in tests is good when it makes them clear.
   - Evidence: long practice at a large scale.
7. **DORA, "Code maintainability"**
   - URL: https://github.com/dora-team/dora.dev/blob/main/hugo/content/capabilities/code-maintainability/index.md
   - The 2019 survey connects maintainable code with better continuous delivery. Teams must find, reuse and change code easily, and keep dependencies current.
   - Evidence: survey research. It shows a relation, not cause, and it is about teams more than lines of code.
8. **Kim, Zimmermann and Nagappan, "An Empirical Study of Refactoring Challenges and Benefits at Microsoft"** (IEEE TSE, 2014)
   - Read as a copy that is not at the publisher. Find the paper by its title.
   - Refactoring reduced dependencies in the most refactored modules, but those modules also grew more. Engineers see a real cost and risk in it.
   - Evidence: a strong field study of one company.

## What the sources agree on

- The reader is more important than the author (1, 2).
- Names carry much of the meaning (1, 2, 5).
- Long, deeply nested code is a warning, and complexity makes code more difficult to read (2, 3, 5).
- Division into parts can go too far (1, 4).
- Comments are necessary for reasons that the code cannot show (1, 2).
- Clarity in a test is more important than the removal of repetition (6).

## Where the sources disagree, and the side that this project takes

- **Length of a function.**
  - Martin prefers very short functions. Ousterhout says that very small functions can depend on each other so much that reading becomes harder.
  - This project sets no line limit. A function must do one complete job, and a reader must understand it alone.
  - Reason: both authors agree that too much division is possible, and the older studies also show it. A number cannot see this.
- **Quantity of comments.**
  - Martin sees most comments in practice as not useful. Ousterhout would write 5 to 10 times more comments than Martin.
  - This project requires a comment for a reason and for a contract that the types do not show. It rejects comments that repeat the code.
  - Reason: both authors accept comments for public interfaces and for code that is not obvious. An agent also has no colleague to ask.
- **Long names or short names with a comment.**
  - Martin prefers a long name. Ousterhout prefers a shorter name with a comment.
  - This project asks for full words that fit the scope, and puts more detail in a doc comment. Google has a similar position.
- **Metrics.**
  - Chowdhury and others find that metrics help in the correct context. They also warn against use without context.
  - This project uses a metric as a signal to look. The rubric has no metric.
- **When to refactor.**
  - The agent instructions of Kent Beck in the [research for topic 6](06-code.md) refactor after each passing test. The Microsoft engineers report cost and risk.
  - This project refactors the code that must change now, with tests, and does not touch stable code.

## When "clean" rules hurt

- A hard line limit can divide one idea into parts that a reader must join again (1, 4).
- A rule against comments removes facts that no code can show (1).
- The removal of all repetition in tests hides the values that matter (6).
- Code for a possible future adds complexity now (2).
- A search for a better metric value does not show that a reader understands the code (3).

## Limits of this research

- "Readable" is a judgment of a person. The opened studies measure other things: changes, faults or a formula.
- The debate in source 1 is between two experts and uses one small program.
- A controlled experiment on names (Hofmeister and others) exists, but its page did not open. The report does not use its numbers.
- Most data is about Java. TypeScript has different habits, for example more small functions.
- No opened study tests these rules with AI agents as readers or authors.
- The rules in the guide about boolean parameters, units in names and early return are common practice. No opened study measures them.
- The weights in the rubric are a decision of this project. They do not come from a study.
