# ADR-0038: GPT-2 Chat has a service of its own

## Status

Accepted 2026-12-27, from the owner's request (#241).

## Context

The owner wants visitors to chat with GPT-2, run by the owner's own C++
program. Loaded, it holds over half a gigabyte and keeps one core busy while it
writes. It only continues text and checks none of its limits.

## Decision

1. **`apps/gpt2` is its own service,** not a route of `apps/api`, so that it
   can fail or restart alone. It reuses the API's libraries and imports its
   error shape.
2. **The owner's C++ is unchanged.** A small `main` beside it reads one token
   id at a time and writes the next. Node keeps track of what the program has
   read, queues, filters and stops.
3. **One reply at a time, on one thread.** Three wait. The program starts when
   asked and stops after 10 idle minutes.
4. **What it may not say is checked on both sides:** a visitor's message before
   the model reads it, and the reply as it grows, two words behind.
5. **Nothing a visitor writes is stored or logged.**
6. **The contract with the window is one file,**
   `packages/content/src/gpt2.ts`, which both import.

## Consequences

- A visitor may wait for up to three replies before theirs.
- Waking has no limit of its own: one caller can keep GPT-2 loaded, and the
  server's memory is set aside for that.
- A reply starts sooner when GPT-2 has just read the same words, so its timing
  can confirm a guess at the previous visitor's question. Accepted.
- The counts of the limits start again with the service.
- The filter has known limits (`apps/gpt2/README.md`). A better one would be
  a second model, which this server has no room for.
