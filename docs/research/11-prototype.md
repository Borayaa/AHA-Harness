# Research report 11: how to prototype

Date: 2026-12-24
Guide: [../guides/11-prototype.md](../guides/11-prototype.md)

Question: How does an agent learn something from a prototype without unsafe prototype code in the product?

## Sources

All pages were opened on 2026-12-24.

1. **How the alpha phase works** (GOV.UK Service Manual)
   https://www.gov.uk/service-manual/agile-delivery/how-the-alpha-phase-works
   - It says: test the riskiest assumptions with the minimum that is necessary. Do not build production quality. Expect to discard the code and many ideas. Then decide which ideas go on.
   - Strength: long practice with many public services.
2. **Making prototypes** (GOV.UK Service Manual)
   https://www.gov.uk/service-manual/design/making-prototypes
   - It says: sketches are good for ideas, and code prototypes are good for research with users. Prototype code does not need to be secure, so do not copy it into production. Protect it with a password.
   - Strength: long practice.
3. **UX Prototypes: Low Fidelity vs. High Fidelity** (Pernice, NN/G, 2016)
   https://www.nngroup.com/articles/ux-prototype-hi-lo-fidelity/
   - It says: a prototype is a hypothesis. A simple one is fast to change, and people criticise it freely. A realistic one gets realistic behaviour, but managers can think that it is finished.
   - Strength: long practice.
4. **Why You Only Need to Test with 5 Users** (Nielsen, NN/G, 2000)
   https://www.nngroup.com/articles/why-you-only-need-to-test-with-5-users/
   - It says: five users find about 85% of the usability problems, if one user finds 31%. Three small tests with changes between them are better than one large test.
   - Strength: a model from older project data. The result depends on the 31%, which is an average.
5. **Sacrificial Architecture** (Fowler, 2014)
   https://martinfowler.com/bliki/SacrificialArchitecture.html
   - It says: code that a team later replaces can still have been the best choice. Low internal quality hurts sooner than the replacement comes. Good module borders make the replacement easy.
   - Strength: expert opinion with examples from large companies.
6. **Risks and Rabbit Holes** (Shape Up, chapter 5, Basecamp)
   https://basecamp.com/shapeup/1.4-chapter-05
   - It says: one unknown can use the full time budget. Ask before the start: is this new technical work, and do the parts really fit together?
   - Strength: long practice of one company.

## What they agree on

- A prototype exists to learn (1, 2, 3).
- Test the riskiest assumption first (1, 6).
- Build only what the question needs (1, 2, 3).
- Decide at the end what happens with it (1, 5).

## Where they disagree, and the side of this project

- **Discard the code or keep it.** GOV.UK says to discard it. Fowler accepts a first version that runs in production for some years, if its internal quality is good.
  - These are two different things: a prototype and a small first version. This project discards the prototype code as the default.
  - "Make it real" means: write a plan, write tests, build it again and get a review. The learning goes on, not the file.
- **Simple or realistic.** Source 3 gives good reasons for both.
  - This project selects the lowest level that can answer the question.
- **Number of testers.** Source 4 says five. This project often has one person.
  - One person finds only a part of the problems. The report of a prototype must say how many people tried it.

## Result for the guide

- One question, one time limit, one success rule, all written before the code.
- A separate place and a clear label.
- Three possible ends: discard, make real, or ask one new question.
- No prototype code enters a component without the normal plan and review.

## Limits

- The classic page about "spikes" (Extreme Programming) did not open. This report does not cite it.
- The sources are older than coding agents. Agents make code cheap, so the danger to keep a prototype is probably larger. This is an opinion of this report.
- No source gives a correct time limit. The limit in the guide is a rule of this project.
