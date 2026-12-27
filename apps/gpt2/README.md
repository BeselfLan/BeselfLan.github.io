# GPT-2 Chat's service

A visitor writes to GPT-2, and the owner's own C++ program,
[GPT2-In-Cpp](https://github.com/BeselfLan/GPT2-In-Cpp) at 71af14d, answers.
The program in `cpp/gpt2-in-cpp/` is that code byte for byte, and a test keeps
it so. Why it is built this way: [ADR-0038](../../docs/decisions/ADR-0038-gpt2-service.md).
The contract with the chat window: `packages/content/src/gpt2.ts`.

## Run it

It needs Node 24, `g++` and about 600 MB of memory while GPT-2 is loaded.

```sh
npm ci
npm run weights -w apps/gpt2 -- weights          # about 500 MB, checked
sh apps/gpt2/cpp/build.sh apps/gpt2/build/chat   # the program
PORT=8090 GPT2_WEIGHTS=weights/gpt2_124M.bin GPT2_PROGRAM=build/chat \
  npm run dev -w apps/gpt2
```

The two paths are read from `apps/gpt2`. Behind a proxy, `ADDRESS_HEADER` names
the header that holds a visitor's address, such as `CF-Connecting-IP`. Unset,
the connection's address counts, so behind a proxy all visitors share one
limit.

| Request | Answer |
| --- | --- |
| `GET /health` | `{"ok":true,"state":"asleep"}`, or `waking` or `ready`. Never starts GPT-2. |
| `POST /api/gpt2/wake` | Starts GPT-2 and answers `{"state":"ready"}` when it can reply |
| `POST /api/gpt2/chat` | The reply as `text/event-stream`, or a refusal |

```sh
curl -N http://127.0.0.1:8090/api/gpt2/chat -H 'content-type: application/json' \
  -d '{"messages":[{"from":"visitor","text":"Hi, how are you today?"}]}'
```

GPT-2 is loaded when someone asks and unloaded after 10 idle minutes. It writes
one reply at a time and three visitors wait. A visitor gets 30 messages an
hour, everyone together 2,000 replies a day, both counted in memory. The log
has one line for each reply and nothing a visitor wrote or is.

`npm run -s record -w apps/gpt2 -- --seed <n>`, with `GPT2_WEIGHTS` and
`GPT2_PROGRAM` set, prints the chat window's recorded answers.

## Known limits of the filter

The words it stops are in `src/words.ts` and in the lists of
[obscenity](https://github.com/jo3-l/obscenity) and
[leo-profanity](https://github.com/jojoee/leo-profanity).

- Letters with spaces between them pass.
- An ugly sentence made of clean words passes.
- Some first names are stopped as a topic, such as Christian.

## Who made what

GPT-2 is OpenAI's model, and the C++ that runs it is the owner's. Claude
generated the service around it, the tokenizer (`src/tokenizer.ts`) and the
code that picks each word (`cpp/chat.cpp`).
