import { fork, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { appLogger } from "@cvsa/logger";
import {
	AkariWorkerReplySchema,
	type AkariWorkerReply,
	type AkariWorkerRequest,
} from "@cvsa/contracts";
import { boundedOperation, OperationCancelledError } from "../crawler/shared/boundedOperation";
import { getTaskSignal, TaskDeadlineError } from "../crawler/shared/taskContext";
import type { AkariClassificationInput, AkariPrediction, AkariHealth } from "./akari";

function defaultWorkerUrl(): URL {
	const jsUrl = new URL("./akariWorker.js", import.meta.url);
	try {
		if (existsSync(fileURLToPath(jsUrl))) return jsUrl;
	} catch {}
	return new URL("./akariWorker.ts", import.meta.url);
}

export type ClassifierLifecycleEvent =
	| "start"
	| "exit"
	| "timeoutTermination"
	| "cancelTermination";

export interface ClassifierProcessHooks {
	onLifecycle?: (event: ClassifierLifecycleEvent) => void;
	onWait?: (waitMs: number) => void;
	/** Optional cold-start timeout used until the spawned child completes its first IPC reply. */
	initTimeoutMs?: () => number;
}

const MAX_COLD_START_TIMEOUT_MS = 120_000;
const MAX_STDERR_LINE_LENGTH = 1_000;

function raceWithSignal<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
	if (!signal) return promise;
	signal.throwIfAborted();
	let onAbort: () => void = () => {};
	const aborted = new Promise<never>((_, reject) => {
		onAbort = () => {
			const reason = signal.reason;
			if (reason instanceof TaskDeadlineError) {
				reject(reason);
				return;
			}
			reject(
				new OperationCancelledError(reason instanceof Error ? reason.message : undefined)
			);
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
	promise.catch(() => {});
	aborted.catch(() => {});
	return Promise.race([promise, aborted]).finally(() => {
		signal.removeEventListener("abort", onAbort);
	});
}

/** One native inference process, replaced on cancellation or timeout. */
export class IsolatedAkariClassifier {
	private child: ChildProcess | undefined;
	private childInitialized = false;
	private lastHealth: AkariHealth | undefined;
	private sequence = 0;
	private tail: Promise<unknown> = Promise.resolve();
	private active: { id: number; reject: (error: Error) => void } | undefined;
	private closed = false;
	private waiting = 0;
	constructor(
		private readonly timeoutMs: () => number = () => 30000,
		private readonly workerUrl = defaultWorkerUrl(),
		private readonly hooks: ClassifierProcessHooks = {}
	) {}
	private terminate(kind: ClassifierLifecycleEvent = "exit"): void {
		const child = this.child;
		if (!child) return;
		this.child = undefined;
		this.childInitialized = false;
		this.lastHealth = undefined;
		child.kill("SIGKILL");
		this.active?.reject(new Error("Inference process stopped"));
		this.active = undefined;
		this.hooks.onLifecycle?.(kind);
	}
	get pid(): number | undefined {
		return this.child?.pid;
	}
	get activeCount(): number {
		return this.active ? 1 : 0;
	}
	get waitingCount(): number {
		return this.waiting;
	}
	close(): void {
		this.closed = true;
		this.lastHealth = undefined;
		this.terminate("exit");
	}
	private process(): ChildProcess {
		if (this.closed) throw new Error("Classifier is closed");
		if (this.child) return this.child;
		const child = fork(fileURLToPath(this.workerUrl), [], {
			execPath: process.execPath,
			stdio: ["ignore", "ignore", "pipe", "ipc"],
		});
		this.child = child;
		this.childInitialized = false;
		this.hooks.onLifecycle?.("start");
		let stderrBuffer = "";
		const emitStderrLine = (raw: string) => {
			const trimmed = raw.trim();
			if (trimmed.length === 0) return;
			appLogger.warn("Akari worker stderr", {
				component: "ml-akari-worker",
				pid: child.pid,
				message: trimmed.slice(0, MAX_STDERR_LINE_LENGTH),
			});
		};
		child.stderr?.setEncoding("utf8");
		child.stderr?.on("data", (chunk: string) => {
			stderrBuffer += chunk;
			const lines = stderrBuffer.split(/\r?\n/);
			stderrBuffer = lines.pop() ?? "";
			for (const line of lines) emitStderrLine(line);
			if (stderrBuffer.length > MAX_STDERR_LINE_LENGTH * 4) {
				emitStderrLine(stderrBuffer);
				stderrBuffer = "";
			}
		});
		child.stderr?.on("end", () => {
			emitStderrLine(stderrBuffer);
			stderrBuffer = "";
		});
		child.on("error", (error) => {
			appLogger.warn("Akari worker process error", {
				component: "ml-akari-worker",
				pid: child.pid,
				error: error.message,
			});
			if (this.child === child) this.terminate("exit");
		});
		child.on("exit", (code, signal) => {
			if (this.child === child) {
				appLogger.warn("Akari worker process exited", {
					component: "ml-akari-worker",
					pid: child.pid,
					code,
					signal,
				});
				this.terminate("exit");
			}
		});
		child.unref();
		return child;
	}
	private effectiveTimeoutMs(): number {
		const inferenceTimeout = this.timeoutMs();
		if (this.childInitialized) return inferenceTimeout;
		return (
			this.hooks.initTimeoutMs?.() ??
			Math.min(Math.max(inferenceTimeout * 3, inferenceTimeout), MAX_COLD_START_TIMEOUT_MS)
		);
	}
	private async run(request: AkariWorkerRequest): Promise<AkariWorkerReply> {
		const signal = getTaskSignal();
		signal?.throwIfAborted();
		let cancelled = false;
		this.waiting++;
		const queuedAt = performance.now();
		// Single-flight serialization via `this.tail` (ADR 0014): per-inference timeout
		// starts only AFTER dequeue so queue wait and cold-start loading do not starve
		// queued callers or trigger SIGKILL thrash loops.
		const execution = this.tail
			.catch(() => {})
			.then(async () => {
				this.waiting = Math.max(0, this.waiting - 1);
				this.hooks.onWait?.(performance.now() - queuedAt);
				if (cancelled)
					throw new OperationCancelledError("Inference cancelled while queued");
				signal?.throwIfAborted();
				const child = this.process();
				const runTimeoutMs = this.effectiveTimeoutMs();
				try {
					const reply = await boundedOperation(
						() =>
							new Promise<AkariWorkerReply>((resolve, reject) => {
								const cleanup = () => {
									child.off("message", receive);
									if (this.active?.id === request.id) this.active = undefined;
								};
								const receive = (message: unknown) => {
									const parsed = AkariWorkerReplySchema.safeParse(message);
									if (!parsed.success || parsed.data.id !== request.id) return;
									cleanup();
									if (parsed.data.kind === "error")
										reject(new Error(parsed.data.message));
									else resolve(parsed.data);
								};
								this.active = {
									id: request.id,
									reject: (error) => {
										cleanup();
										reject(error);
									},
								};
								child.on("message", receive);
								child.send(request, (error) => {
									if (error) this.terminate();
								});
							}),
						runTimeoutMs,
						signal
					);
					this.childInitialized = true;
					if (reply.kind === "health") {
						this.lastHealth = reply.health;
					} else if (reply.kind === "classify" && reply.prediction) {
						this.lastHealth = {
							status: "healthy",
							modelLoaded: true,
							modelVersion: reply.prediction.modelVersion,
						};
					}
					return reply;
				} catch (error) {
					if (this.active?.id === request.id) {
						const timedOut =
							error instanceof Error &&
							/timed out|Inference process stopped/i.test(error.message);
						this.terminate(
							signal?.aborted
								? "cancelTermination"
								: timedOut
									? "timeoutTermination"
									: "exit"
						);
					}
					throw error;
				}
			});
		this.tail = execution.catch(() => {});
		try {
			return await raceWithSignal(execution, signal);
		} catch (error) {
			cancelled = true;
			throw error;
		}
	}
	async classify(input: AkariClassificationInput): Promise<AkariPrediction | null> {
		const reply = await this.run({
			id: ++this.sequence,
			kind: "classify",
			input: {
				title: input.title,
				description: input.description,
				tags:
					typeof input.tags === "string"
						? input.tags
						: input.tags
							? [...input.tags]
							: null,
			},
		});
		return reply.kind === "classify" ? reply.prediction : null;
	}
	async checkHealth(): Promise<AkariHealth> {
		if (this.closed) {
			return { status: "unreachable", modelLoaded: false, error: "Classifier is closed" };
		}
		if (this.active !== undefined || this.waiting > 0) {
			if (this.lastHealth) return this.lastHealth;
			return this.childInitialized
				? { status: "healthy", modelLoaded: true }
				: { status: "degraded", modelLoaded: false, error: "Classifier busy initializing" };
		}
		const reply = await this.run({ id: ++this.sequence, kind: "health" });
		const health: AkariHealth =
			reply.kind === "health" ? reply.health : { status: "unreachable", modelLoaded: false };
		this.lastHealth = health;
		return health;
	}
}
