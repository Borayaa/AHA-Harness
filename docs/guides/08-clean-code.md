# How to write code that another person can read and change

Research: [../research/08-clean-code.md](../research/08-clean-code.md)

Use this guide while you write code, and again when you read your own diff.

The goal: a new reader understands the code quickly and changes it safely. When a rule here works against this goal, follow the goal and write the reason.

## 1. Follow the code that exists

1. Use the formatter, the linter and the names of the project. Reason: readers learn one style only once.
2. Use one word for one idea in all of the code. Reason: `fetch`, `get` and `load` together look like three ideas.
3. Do not reformat lines that your change does not need. Reason: it hides the real change.

## 2. Choose names

1. Say what a thing is or does in the words of the problem, for example `overdueInvoices`. Reason: `data2` tells nothing.
2. Use full words. Keep only the short forms that all readers know, such as `id` and `url`.
3. Make the name longer when its scope is larger. `i` is correct in a loop of three lines.
4. Put the unit in the name or the type: `timeoutMs`. Reason: a wrong unit gives no type error.
5. Name a boolean as a fact that is true or false: `isPaid`. Avoid `isNotPaid`.
6. Rename a thing when its meaning changes. Reason: a false name is worse than a vague name.

## 3. Shape the functions

1. Make each function do one complete job that its name describes.
2. Split a function when a part has its own meaning and the reader does not need its body.
3. Do not split a function only to obey a number of lines. Reason: many small parts make the reader jump.
4. Join two functions when you cannot understand one without the other.
5. Handle special cases first and return early. Reason: less nesting is less to remember.
6. Keep calculation apart from input and output. Reason: a pure function is easy to test and read.
7. Show side effects in the name: `saveInvoice`, not `checkInvoice`.
8. Use an object when a function has many parameters, or when two parameters have the same type.
9. Replace a boolean parameter with two functions or a named option. Reason: `send(user, true)` says nothing.

```ts
// Hard to read: vague names, nesting, an unknown number.
function proc(d: Invoice[], f: boolean) {
  const r = [];
  for (const x of d) { if (!x.paid) { if (f || x.age > 30) { r.push(x); } } }
  return r;
}

// Easy to read: the names carry the meaning.
const GRACE_PERIOD_DAYS = 30; // Agreed with customers in the terms of payment.

function findInvoicesToRemind(invoices: Invoice[]): Invoice[] {
  return invoices.filter((invoice) => !invoice.paid && invoice.ageDays > GRACE_PERIOD_DAYS);
}
```

The boolean `f` is now a different function: `findUnpaidInvoices`.

## 4. Write comments that add information

1. Write why the code is as it is: a limit, a decision, a fault in a library, a source. Reason: code cannot say this.
2. Write a doc comment on each public function when the name and the types do not say all. Include errors, units and side effects.
3. Explain what the code does only for a difficult algorithm or a regular expression.
4. Do not repeat the code in words. Reason: the reader reads twice and learns nothing.
5. Correct or remove a comment in the same change as the code. Reason: a false comment misleads.
6. Delete code that is commented out. Reason: version control keeps it.

## 5. Keep it simple

1. Choose the simplest code that meets the present need. Reason: a guess about the future is often wrong.
2. Accept two similar pieces of code until you know that they change for the same reason. Then join them.
3. When a shared function gets more flags for each caller, divide it again. Reason: the callers are not the same.
4. Prefer standard language features to clever ones. Reason: the next reader knows them.
5. Delete code that nothing uses. Reason: people still read it and maintain it.
6. Give a name to a number or a text that has a meaning. Leave clear values, such as `0` in a sum, alone.

## 6. Write tests that a person can read

1. Name the test after the behavior: `returns no invoices when all are paid`.
2. Show the setup, the action and the check in this order. Reason: each test then reads the same way.
3. Keep the important values in the test itself. Some repetition is good here.
4. Do not put loops, conditions or calculations in the expected result. Reason: a test has no test.
5. Check one behavior in each test. Reason: the name of a failed test then tells the fault.

## 7. Refactor safely

1. Make sure that tests cover the behavior first. Reason: they show that the behavior stayed the same.
2. Refactor the code that you must change now. Leave good, stable code alone. Reason: each edit has a risk.
3. Stop when a new reader can follow the code.

## When the "clean" rules hurt

- A limit on lines makes ten functions that you must read together.
- "Do not repeat yourself" joins two rules that only look the same.
- "No comments" removes the reason for a strange line.
- An interface for each class adds files and gives no choice.
- A metric is a signal to look, not a proof. Do not write code to please it.

## Rubric

- Names (weight 20): names are vague, false or not consistent; each name states its meaning and unit, and one word has one meaning.
- Function shape (weight 25): functions mix jobs, nest deeply or make no sense without each other; each function does one complete job that a reader understands from its name and signature.
- Simplicity (weight 20): there are clever tricks, unused code or abstractions without a use; the code is the simplest form that meets its purpose.
- Comments (weight 15): reasons and contracts are absent, or comments repeat or contradict the code; comments give the reasons and contracts that the code cannot show, and nothing more.
- Test clarity (weight 10): tests hide their setup, contain logic or have vague names; each test names one behavior and shows its input and expected result.
- Consistency (weight 10): style and patterns change from file to file; the component uses one style and one pattern for the same problem.
