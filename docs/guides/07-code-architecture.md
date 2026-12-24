# How to design the structure of code

Research: [../research/07-code-architecture.md](../research/07-code-architecture.md)

Use this guide when you add a module, change an interface or choose where data lives. Do the steps in this order.

A module is a unit with an interface: a file, a package or a service. An interface is all that a caller must know.

## 1. Find what can change

1. List the decisions that are difficult or likely to change: storage, format, vendor, business rule, algorithm. Reason: these decide the boundaries.
2. Write the quality needs that affect the structure, for example load, privacy and offline use. Reason: they are expensive to add later.
3. Plan only for changes that have evidence. Reason: a wrong guess adds cost and gives no value.

## 2. Set the boundaries

1. Put each such decision in one module, and hide it there. Reason: a change then stays in one place.
2. Divide by decision and by business area, not by the order of the steps. Reason: steps share formats, so they change together.
3. Keep things together when they change together. Reason: a split adds an interface and removes no work.
4. Give each module one purpose that you can write in one sentence without "and".
5. Do not make a module that only passes calls to another one. Reason: it adds an interface but hides nothing.
6. Start with modules in one deployable program. Reason: a network boundary adds failures, delay and operations work.
7. Make a separate service only for a stated need: a different owner, scale, security zone or release time.

## 3. Design the interface

1. Write the interface and one real call before you write the body. Reason: you see an awkward interface early.
2. Make the interface much simpler than the code behind it. Reason: this is the value of a module.
3. Show what the caller needs, and nothing about storage, vendors or order of work. Reason: callers depend on all that they see.
4. Use precise types, so that wrong use does not compile. Reason: a type is a check on each build.
5. State the errors, limits, units, side effects and order rules that the types cannot show.
6. Export only what a caller uses now. Reason: it is easy to add an export and difficult to remove one.

```ts
// Weak: the caller knows the table, the SQL and the time unit.
export function queryInvoices(sql: string): Promise<InvoiceRow[]>;

// Better: the storage can change and callers stay the same.
export interface InvoiceStore {
  /** Unpaid invoices with a due time before `now`, oldest first. Returns [] when there are none. */
  findOverdue(now: Date): Promise<Invoice[]>;
}
```

## 4. Control the dependencies

1. Make dependencies go in one direction, without cycles. Reason: you can then test and replace one part.
2. Keep business rules free of HTTP, database and vendor types. Reason: the rules live longer than the tools.
3. Pass the clock, the network, the storage and the configuration in as arguments. Reason: tests and new callers can replace them.
4. Put each vendor behind one small module of your own when you use it in more than one place.
5. Do not add an interface for one implementation unless a test or a boundary needs it. Reason: it is only more to read.
6. Never import the internal files of another module. Reason: this makes the hidden part public.
7. Before you add a package, check its owner, license, updates and size. Reason: a dependency is a cost for years.

## 5. Give each piece of data one owner

1. Name one module that owns each piece of stored data. Only the owner writes it. Reason: the rules for the data stay in one place.
2. Let other modules read through the interface of the owner. Reason: a shared table is a hidden interface.
3. Calculate derived values. Do not store them without a measured need. Reason: a copy can become wrong.
4. When you store a copy, name its source and how it becomes fresh. Reason: a reader must know which value is correct.
5. Keep global state that can change out of the design. Reason: any code can then change any result.
6. Put writes that must agree in one transaction, in one module.

## 6. Make change safe

1. Treat each behavior that callers can see as a promise. Reason: with many users, somebody depends on it.
2. Change a public interface in this order: add the new form, move the callers, remove the old form.
3. Make each data change work with the old code and the new code. Reason: both run during a release.
4. Write a contract test at each boundary that other people use. Reason: it finds a break before the user does.
5. Record a decision that is difficult to reverse: the context, the choice, the other options and the reason.

## 7. Check the design

1. Take the three most likely changes. Count the modules that each one touches. More than one module for one decision is a warning.
2. Test one module without the network and the database. If you cannot, a dependency is hidden.
3. Ask what you can remove. Reason: the cheapest part is the part that does not exist.

## Common faults

- Folders have the names of layers, but one small change touches all of them.
- A `utils` or `common` module grows, and everything depends on it.
- Two modules write the same table.
- A database row type goes from the storage to the public API.
- A plugin system or a service exists for one user.

## Rubric

- Boundaries (weight 20): one design decision is spread over many modules, or one module mixes unrelated purposes; each module has one purpose and hides the decisions that can change.
- Interface (weight 25): callers must know internal details, or the interface is as complex as the code; the interface is small, precisely typed and complete about errors, limits and side effects.
- Dependencies (weight 20): there are cycles, hidden globals or imports of internal files; dependencies are explicit, go in one direction and have a clear use.
- Data ownership (weight 15): many parts write the same data, or copies have no source; each piece of state has one owner that writes it, or the component keeps no state.
- Changeability (weight 10): a likely change to storage, vendor or rule needs edits in many places; each likely change stays in one module and callers stay the same.
- Fit for need (weight 10): the structure has layers, options or services without a present use, or lacks a necessary boundary; each structural part answers a need that the code shows.
