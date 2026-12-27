// The C++ program (cpp/chat.cpp) as a child process, and its protocol: one line
// in, one line out, one command at a time. A program that exits, answers
// wrongly or stays silent is killed, and the next start() makes a new one.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";

export type ProgramState = "asleep" | "waking" | "ready";

export interface ProgramOptions {
  command: string;
  args: readonly string[];
  /** Runs when the program has loaded. The start is not done before it ends. */
  prepare?: () => Promise<void>;
  /** How long loading may take. */
  startMs?: number;
  /** How long any other answer may take. */
  commandMs?: number;
  /** A start that failed is not tried again for this long. */
  retryMs?: number;
  /** How long stop() waits before it kills. */
  stopMs?: number;
}

interface Waiting {
  /** Lines this is true of are not the answer. */
  skip?: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

interface Child {
  process: ChildProcessWithoutNullStreams;
  waiting?: Waiting;
  loaded: boolean;
  /** The end of what it wrote to stderr, which says why it ended. */
  errors: string;
  closed: Promise<void>;
}

export class Program {
  /** How many processes were started, so also which one holds the cache. */
  starts = 0;
  /** The words and positions of the loaded model. */
  vocabulary = 0;
  positions = 0;

  private child?: Child;
  private starting?: Promise<void>;
  private stopping: Promise<void> = Promise.resolve();
  private stops = 0;
  private ended = false;
  private failedAt = -Infinity;
  private readonly options: Required<Omit<ProgramOptions, "prepare">> &
    Pick<ProgramOptions, "prepare">;

  constructor(options: ProgramOptions) {
    this.options = {
      startMs: 30_000,
      commandMs: 10_000,
      retryMs: 10_000,
      stopMs: 2_000,
      ...options,
    };
  }

  get state(): ProgramState {
    if (this.starting) return "waking";
    return this.child?.loaded ? "ready" : "asleep";
  }

  get pid(): number | undefined {
    return this.child?.process.pid;
  }

  /** True while start() refuses to try again. */
  get failedRecently(): boolean {
    return performance.now() - this.failedAt < this.options.retryMs;
  }

  /** Callers that come while it is starting share that start. */
  start(): Promise<void> {
    if (this.ended) return Promise.reject(new Error("the program has ended"));
    if (this.starting) return this.starting;
    if (this.child?.loaded) return Promise.resolve();
    if (this.failedRecently) {
      return Promise.reject(new Error("the program failed to start just now"));
    }
    this.starting = this.launch().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  async read(pos: number, id: number): Promise<void> {
    await this.command(`read ${pos} ${id}`, (answer) => answer === "ok");
  }

  /** Runs the token `id` at `pos` and returns the one picked after it. */
  async next(
    pos: number,
    id: number,
    penalised: Iterable<number>,
  ): Promise<number> {
    const line = ["next", pos, id, ...penalised].join(" ");
    const answer = await this.command(
      line,
      (a) => /^\d+$/.test(a) && Number(a) < this.vocabulary,
    );
    return Number(answer);
  }

  /**
   * Ends its input, which ends it, and kills it if that was not enough. An idle
   * stop is only for a ready program with no reply in progress: stopped during
   * a start, a start() that follows at once gets that start's rejection.
   */
  stop(): Promise<void> {
    this.stops++;
    const child = this.child;
    if (!child) return this.stopping;
    this.child = undefined;
    this.settle(child, new Error("the program was stopped"));
    child.process.stdin.end();
    const timer = setTimeout(
      () => child.process.kill("SIGKILL"),
      this.options.stopMs,
    );
    this.stopping = child.closed.then(() => clearTimeout(timer));
    return this.stopping;
  }

  /** stop(), and no start() after it. */
  end(): Promise<void> {
    this.ended = true;
    return this.stop();
  }

  private async launch(): Promise<void> {
    const stops = this.stops;
    try {
      // The one before gives its memory back first.
      await this.stopping;
      if (stops !== this.stops) throw new Error("the program was stopped");
      const child = this.spawn();
      const ready = await this.answer(
        child,
        this.options.startMs,
        // gpt2.cpp prints a line of its own while loading.
        (line) => !line.startsWith("ready "),
      );
      const [, vocabulary, positions] = ready.split(" ");
      this.vocabulary = Number(vocabulary);
      this.positions = Number(positions);
      await this.options.prepare?.();
      if (this.child !== child) throw new Error("the program ended");
      child.loaded = true;
    } catch (error) {
      // Being told to stop is not a failure.
      if (stops === this.stops) {
        this.failedAt = performance.now();
        if (this.child) this.kill(this.child, new Error("the start failed"));
      }
      throw error;
    }
  }

  private spawn(): Child {
    const proc = spawn(this.options.command, this.options.args);
    this.starts++;
    let closed!: () => void;
    const child: Child = {
      process: proc,
      loaded: false,
      errors: "",
      closed: new Promise((resolve) => (closed = resolve)),
    };
    this.child = child;
    // First: with no file descriptor free there is no stderr, the next line
    // throws, and an "error" nobody listens to would end Node.
    proc.on("error", (error) => {
      this.kill(child, error);
      // A program that never started has no "close" to wait for.
      if (proc.pid === undefined) closed();
    });
    proc.stderr.on("data", (chunk: Buffer) => {
      child.errors = (child.errors + chunk.toString()).slice(-500);
    });
    // Writing to a program that has just ended. "close" reports it.
    proc.stdin.on("error", () => {});
    createInterface({ input: proc.stdout }).on("line", (line) => {
      if (this.child !== child) return;
      const waiting = child.waiting;
      if (!waiting) return this.kill(child, new Error("unasked-for output"));
      if (waiting.skip?.(line)) return;
      clearTimeout(waiting.timer);
      child.waiting = undefined;
      waiting.resolve(line);
    });
    proc.on("close", (code, signal) => {
      const why = child.errors.trim();
      this.kill(
        child,
        new Error(
          `the program ended (${signal ?? code})${why ? `: ${why}` : ""}`,
        ),
      );
      closed();
    });
    return child;
  }

  private answer(
    child: Child,
    ms: number,
    skip?: Waiting["skip"],
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.kill(child, new Error(`no answer in ${ms} ms`)),
        ms,
      );
      child.waiting = { skip, resolve, reject, timer };
    });
  }

  private async command(
    line: string,
    valid: (answer: string) => boolean,
  ): Promise<string> {
    const child = this.child;
    if (!child) throw new Error("the program is not running");
    if (child.waiting) throw new Error("the program has a command already");
    const answered = this.answer(child, this.options.commandMs);
    child.process.stdin.write(`${line}\n`);
    const answer = await answered;
    if (valid(answer)) return answer;
    const error = new Error(`the program answered "${answer.slice(0, 40)}"`);
    this.kill(child, error);
    throw error;
  }

  private settle(child: Child, error: Error): void {
    const waiting = child.waiting;
    if (!waiting) return;
    clearTimeout(waiting.timer);
    child.waiting = undefined;
    waiting.reject(error);
  }

  private kill(child: Child, error: Error): void {
    if (this.child === child) {
      this.child = undefined;
      // The next start, and stop(), wait until it is gone.
      this.stopping = child.closed;
    }
    child.process.kill("SIGKILL");
    this.settle(child, error);
  }
}
