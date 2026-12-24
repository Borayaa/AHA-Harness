# How to code: from a requirement to working, tested code

Research: [../research/06-code.md](../research/06-code.md)

Use this guide when you add or change behavior. Do the steps in this order.

## 1. Understand the requirement

1. Write each requirement as an input, an action and an expected result. Reason: you can test only what you can state.
2. List the edge cases: empty, zero, maximum, duplicate, absent, wrong type, repeated call. Reason: they are easy to forget later.
3. List each operation that can fail, and write what the caller must see. Reason: poor error handling causes many serious failures.
4. Ask when two readings of the requirement give different code. Reason: a guess is expensive to undo.
5. Read the code near the change, and find its tests and its callers. Reason: the pattern that you need often exists.
6. Look for an existing component before you write a new one. Reason: used code has fewer unknown faults.

## 2. Work in small steps

1. Split the work into changes that each do one thing. Reason: a reviewer finds more faults in a small change.
2. Keep the build and all tests correct after each change. Reason: the last step is then the only suspect.
3. Put a refactor and a behavior change in different commits. Reason: a reviewer can then see what changed.
4. Aim for approximately 100 changed lines, and obey the limit of the project. Reason: Google calls 1000 lines too large.
5. Do not add options or features that no requirement asks for. Reason: each one needs tests and maintenance.

## 3. Write the tests with the code

1. Ship the test in the same change as the behavior. Reason: a later test is often not written.
2. See the test fail for the correct reason before you trust it. Reason: a test that cannot fail proves nothing.
3. Choose test first or test immediately after a small unit. Reason: the evidence does not show one winner.
4. Test through the public interface, and check results, not internal calls. Reason: the test survives a refactor.
5. Write a test for each error path. Reason: error code runs rarely, so faults stay hidden.
6. Control the time, the random values and the network in tests. Reason: an unstable test destroys trust.
7. Use the real dependency when it is fast and stable. If not, use a fake. Reason: a mock can agree with wrong code.
8. Never weaken or delete a test to make it pass. Reason: this hides the fault.

## 4. Handle errors

1. Handle an error where you can do something useful. If you cannot, pass it to the caller with context.
2. Never leave a `catch` block empty, with only a log line, or with a `TODO`. Reason: the program continues in a wrong state.
3. Catch only the errors that you expect. Reason: a wide catch hides other faults.
4. When a check cannot complete, refuse the action. Reason: a failure must not open access.
5. When a step in a group of writes fails, undo the group. Reason: half of a change is wrong data.
6. Set a time limit on each network call, and a maximum number of retries. Reason: a call without a limit can stop the system.
7. Give the user a short, safe message, and keep the details in the server log. Reason: details help an attacker.

```ts
type SaveResult = { ok: true; id: string } | { ok: false; reason: "duplicate" };

export async function saveUser(db: Db, input: unknown): Promise<SaveResult> {
  const user = parseUser(input); // throws ValidationError; the HTTP layer returns 400
  try {
    return { ok: true, id: await db.insertUser(user) };
  } catch (error) {
    if (error instanceof DuplicateKeyError) return { ok: false, reason: "duplicate" };
    throw error; // an unknown fault must stay visible
  }
}
```

The tests for this function are: a valid user, an invalid input, a duplicate, and a different database error.

## 5. Apply the security basics

1. Treat all data from outside as `unknown`, and validate it on the server. Reason: a caller can skip the client.
2. Accept only what you define: type, length, range and permitted fields. Reason: a list of bad values is never complete.
3. Send values to SQL as parameters, never as joined text. Reason: joined text can change the query.
4. Encode output for its context, for example HTML. Reason: validation does not make text safe to show.
5. Check on each request that this caller can use this record. Reason: a valid ID is not a permission.
6. Never put a secret or personal data in code, logs, errors or test data. Reason: many people can read them.
7. Add a dependency only when it saves more work than it causes. Pin its version. Reason: its faults become your faults.

## 6. Debug

1. Reproduce the fault first, with a failing test if possible. Reason: you can then prove the repair.
2. Read the full error message and the log before you change code. Reason: they often name the cause.
3. Make one guess, test it, then make the next one. Reason: two changes together hide the cause.
4. Repair the cause, not the symptom. Look for the same fault in other places. Keep the test.

## 7. Before you say that it is done

1. Run the type check, the linter and all tests, and read the output.
2. Compare each requirement with a test that proves it.
3. Read your own diff line by line. Remove debug code, dead code and changes that are not related.
4. Report what you did not test.

## Common faults

- The tests cover only the correct path.
- The test repeats the logic of the code, so both have the same fault.
- The code calls a function or an option that does not exist in the installed version.
- `any`, `!` or `as` hides a type error at a boundary.
- An `await` is absent, so an error is lost.

## Rubric

- Correct behavior (weight 25): the code gives wrong results for stated or clear inputs; the code gives the correct result for all stated inputs and edge cases.
- Test proof (weight 25): tests are absent or cannot fail when the behavior breaks; each public behavior has a stable test that fails when the behavior breaks.
- Error handling (weight 20): errors are lost, caught too widely or leave partial changes; each expected failure has a defined, tested result and unknown errors stay visible.
- Input safety (weight 15): outside data goes into queries, output or logic without checks; all outside data is validated at the boundary and passed safely to each sink.
- Access and secrets (weight 10): secrets or personal data are in code or logs, or a necessary permission check is absent; no secret or personal data is exposed and each protected action checks its caller or states in its interface that the caller must check.
- Scope (weight 5): the code has debug code, dead code or features without a use; each part serves the stated purpose of the component.
