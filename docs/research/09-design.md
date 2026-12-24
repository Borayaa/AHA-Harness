# Research report 9: how to design a product and its screens

Date: 2026-12-24
Guide: [../guides/09-design.md](../guides/09-design.md)

Question: How does an agent design a screen that a person can use the first time, on any device, with any ability?

## Sources

All pages were opened on 2026-12-24.

1. **Government Design Principles** (GOV.UK)
   https://www.gov.uk/guidance/government-design-principles
   - It says: start with user needs, do less, make it simple to use, improve in small steps, and design for all people.
   - Strength: long practice with services for a whole country.
2. **Learning about users and their needs** (GOV.UK Service Manual)
   https://www.gov.uk/service-manual/user-research/start-by-learning-user-needs
   - It says: a need describes the problem of the user and not a solution. An idea that does not come from users is an assumption that you must prove.
   - Strength: long practice.
3. **Web Content Accessibility Guidelines 2.2** (W3C)
   https://www.w3.org/TR/WCAG22/
   - It says: at level AA, normal text has a contrast of 4.5:1 or more. All functions work with a keyboard. Colour is not the only sign. Content fits a width of 320 CSS pixels. A pointer target has 24 by 24 CSS pixels or enough space. Status messages reach assistive technology.
   - Strength: international standard, made by expert consensus. The GOV.UK Service Manual requires level AA.
4. **10 Usability Heuristics** (Nielsen, NN/G, 1994, reviewed 2024)
   https://www.nngroup.com/articles/ten-usability-heuristics/
   - It says: show the system state, use the words of the user, let people undo, prevent errors, and keep the screen free of unnecessary information.
   - Strength: long practice. The author calls them broad rules, not exact ones.
5. **Error message** (GOV.UK Design System)
   https://design-system.service.gov.uk/components/error-message/
   - It says: say what went wrong and how to correct it, next to the field. Keep what the user typed.
   - Strength: long practice with a tested component.
6. **Response Times: The 3 Important Limits** (Nielsen, NN/G, 1993)
   https://www.nngroup.com/articles/response-times-3-important-limits/
   - It says: 0.1 second feels immediate. After 1 second the user notices the wait. After 10 seconds the user goes away, so show the progress.
   - Strength: based on older studies of perception. The limits are old, but they come from people and not from machines.

## What they agree on

- The task of the user comes before the look of the screen (1, 2, 4).
- Less on a screen is usually better (1, 4).
- The user must always know the state and the next step (3, 4, 5, 6).
- Accessibility belongs in the first design (1, 3).

## Where they disagree, and the side of this project

- **Test with users or use rules.** GOV.UK wants research with real users. Heuristics let one expert review without users.
  - This project has one user of its app now. An agent applies the rules first. Then the person tries the screen and decides.
- **Ask to confirm or let the user undo.** Heuristics accept both. Too many questions make people click without reading.
  - This project prefers undo. It asks only before an action that cannot be undone, for example a decision about a plan.
- **Minimum width.** WCAG tests at 320 pixels. The spec of this project tests at 360 pixels (R30).
  - The guide uses 320 pixels, because it includes 360. The project rule stays valid.

## Result for the guide

- One need, one main action, one simple flow.
- Design all states: first use, empty, loading, error, success and no permission.
- Use native HTML controls. They have keyboard and name support.
- Test with the keyboard, at 320 pixels and at 200% zoom.

## Limits

- A check of WCAG does not prove that a screen is easy to use.
- An automatic tool finds only a part of the accessibility faults. This statement is common knowledge in the field, and no source here measures it.
- An agent cannot replace a test with a person who uses a screen reader.
- The list of states in the guide is a rule of this project. It is made from sources 4, 5 and 6.
