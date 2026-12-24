# Research report 3: how to manage a project

Date: 2026-12-24
Guide: [../guides/03-manage-a-project.md](../guides/03-manage-a-project.md)

Question: How does an agent plan one project so that it finishes, and so that a wrong idea shows early?

This report is about one project from its spec to "done". [Report 10](10-manage.md) is about the flow of all running work.

## Sources

All pages were opened on 2026-12-24.

1. **Shape Up, chapter 3: Set Boundaries** (Basecamp)
   https://basecamp.com/shapeup/1.2-chapter-03
   - It says: first decide how much time the idea is worth. Then keep the time fixed and change the scope. Find the real problem before you accept the request.
   - Strength: long practice of one company, written by its own people.
2. **Shape Up, chapter 11: Get One Piece Done** (Basecamp)
   https://basecamp.com/shapeup/3.2-chapter-11
   - It says: complete one small part through all layers in the first days. Many finished tasks prove nothing if no person can try the result.
   - Strength: long practice, one company.
3. **Shape Up, chapter 13: Show Progress** (Basecamp)
   https://basecamp.com/shapeup/3.4-chapter-13
   - It says: work has a part with unknowns and a part that is only execution. A count of closed tasks hides the unknowns. Report what is still unknown.
   - Strength: long practice, one company.
4. **Working in small batches** (DORA, Google Cloud)
   https://dora.dev/capabilities/working-in-small-batches/
   - It says: small, independent and testable batches predict better delivery. This is more important with AI tools, because they make large changes quickly and large changes are difficult to review.
   - Strength: many years of surveys. A survey shows a relation, not always a cause.
5. **Technical Risk Management, section 6.4** (NASA Systems Engineering Handbook)
   https://www.nasa.gov/reference/6-4-technical-risk-management/
   - It says: a risk has a scenario, a likelihood and a consequence. Decide before the event what will trigger an action.
   - Strength: long practice in work where a failure is very expensive.
6. **The Scrum Guide** (Schwaber and Sutherland)
   https://scrumguides.org/scrum-guide.html
   - It says: "done" is a written quality state that all people share. An item that does not meet it goes back to the list. One person, not a committee, answers for the order of the list.
   - Strength: long practice, wide use.

## What they agree on

- Small complete parts are better than large incomplete parts (2, 4, 6).
- Attack the unknown and the risky part first (3, 5).
- "Done" needs a test that was written before the work (4, 5, 6).

## Where they disagree, and the side of this project

- **Formal risk records or judgement.** NASA keeps formal records. Shape Up removes risk with a short review before the start.
  - This project takes a middle way: one line for each risk, in the plan. NASA itself says to fit the process to the project.
- **Fixed time or fixed scope.** Shape Up fixes time and cuts scope. A spec in this project fixes the requirements that a person approved.
  - This project fixes the approved requirements. An agent can propose a cut, but only the person can approve it. One changed word in the plan needs a new approval (R25).
- **Slices or parallel systems.** Source 2 completes one slice first. This project also builds systems in parallel (R14).
  - This project does both: one thin slice that proves the connections, then the parallel work.

## Result for the guide

- Write the "Done when" checks before the plan.
- Order: the unknown first, then the parts that other parts need, then the easy parts.
- One review has 400 changed lines at most (R26). This sets the size of a slice.

## Limits

- Most sources are about human teams. DORA includes AI tools, but not teams of agents.
- The number 400 is a rule of this project. No source here proves it. Google gives 100 lines as a usual size ([report 4](04-work-in-a-team.md)).
- Shape Up works in cycles of six weeks. An agent project can be hours or days long.
