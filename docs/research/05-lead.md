# Research report 5: how to lead

Date: 2026-12-24
Guide: [../guides/05-lead.md](../guides/05-lead.md)

Question: When does a lead agent divide work between subagents, and how does it keep the result correct?

## Sources

All pages were opened on 2026-12-24.

1. **How we built our multi-agent research system** (Anthropic, 2025)
   https://www.anthropic.com/engineering/multi-agent-research-system
   - It says: each subagent needs a goal, an output form, tools and sources, and clear limits. Short orders caused double work and gaps. The system used about 15 times the tokens of a chat. It did 90.2% better than one agent on an internal research test. Work with many dependencies, such as most coding, fits less well.
   - Strength: practice report with internal tests.
2. **Building effective agents** (Anthropic, 2024)
   https://www.anthropic.com/engineering/building-effective-agents
   - It says: use the simplest design that works. Add agents only when they give a clear gain. Stop at checkpoints or blockers and ask a person.
   - Strength: practice with many customers. It is advice, not a study.
3. **Don't Build Multi-Agents** (Cognition, 2025)
   https://cognition.com/blog/dont-build-multi-agents
   - It says: each action contains hidden decisions. Agents that do not see each other's decisions make parts that do not fit. Use one agent with one continuous context as the default.
   - Strength: opinion from practice. It gives examples and no measurements.
4. **Towards a Science of Scaling Agent Systems** (Kim and others, 2025, preprint)
   https://arxiv.org/html/2512.08296
   - It says: in 260 configurations, the effect of more agents was between +80.8% and -70.0%. The type of task decided it. Work in a strict sequence became worse. When one agent already had more than about 45% success, more agents usually did not help. Independent agents multiplied errors 17.2 times, and a central check kept this to 4.4 times.
   - Strength: controlled study. Its model explains only a part of the variation (R² = 0.373).
5. **Why Do Multi-Agent LLM Systems Fail?** (Cemri and others, 2025, preprint)
   https://arxiv.org/html/2503.13657
   - It says: 14 failure types in three groups: system design, agents that do not agree, and weak checks. Many checkers looked only at the surface, for example only if the code compiles.
   - Strength: study of more than 1,600 traces.
6. **Following the data: the research behind great managers** (Google re:Work, 2025)
   https://rework.withgoogle.com/intl/en/guides/following-the-data-the-research-behind-great-managers
   - It says: good managers give clear goals, let the team work without control of each step, and make decisions.
   - Strength: large internal study of human managers.

## What they agree on

- The type of task decides if parallel agents help (1, 3, 4).
- Vague orders cause most of the waste that a lead can prevent (1, 3, 5).
- A real check by the lead is necessary (4, 5).
- Start simple (2, 3).

## Where they disagree, and the side of this project

- **Many agents or one agent.** Sources 1 and 3 seem opposite. They speak about different work: wide search in source 1, and connected code in source 3.
  - This project takes both sides. Work is parallel only between systems with written interfaces. One agent does the work inside one system.
- **Full context or a clear order.** Cognition wants to share the full history. Anthropic gives a precise task and saves results in files.
  - This project takes the second side, because a full history is large and costs much. The lead writes shared decisions into the order, so that they are not hidden.
- **Control or freedom.** Source 6 is against control of each step. Sources 4 and 5 want strong checks.
  - This project checks results and not steps.

## Result for the guide

- First test: is the work really separate? If not, use one agent.
- One form for each order: goal, reason, limits, decisions, output, check.
- The lead runs the check itself. "The agent said so" is not evidence.
- The lead decides what is cheap to undo. The person decides plans, reviews and all actions outside the repository.

## Limits

- Models change quickly. The numbers of sources 1, 4 and 5 are for older models.
- Sources 4 and 5 are preprints.
- Source 4 tested nine agents at most.
- Source 6 is about people. Agents have no motivation to protect, so only its advice on goals and decisions is used.
