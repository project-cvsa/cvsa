import { randomUUID } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { DeployStateSchema, type DeployRequest, type DeployState } from "@cvsa/contracts";
import { z } from "zod";
import { removeStaleImages } from "./imageCleanup";

const ServiceConfigSchema = z
	.object({
		image: z.string().optional(),
	})
	.passthrough();

const ComposeOverrideSchema = z
	.object({
		services: z
			.record(z.string(), ServiceConfigSchema)
			.nullish()
			.transform((value) => value ?? {}),
	})
	.passthrough();

export type ComposeOverride = z.infer<typeof ComposeOverrideSchema>;

export interface DeployTimeouts {
	gitPullMs: number;
	dockerLoginMs: number;
	composeConfigMs: number;
	composePullMs: number;
	composeUpMs: number;
}

export const DEFAULT_DEPLOY_TIMEOUTS: DeployTimeouts = {
	gitPullMs: 60_000,
	dockerLoginMs: 30_000,
	composeConfigMs: 30_000,
	composePullMs: 10 * 60_000,
	composeUpMs: 5 * 60_000,
};

async function runPipedCommand(
	cmd: string[],
	options: { cwd?: string; stdin?: Uint8Array },
	timeoutMs: number,
	label: string
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
	const proc = Bun.spawn(cmd, {
		cwd: options.cwd,
		stdin: options.stdin,
		stdout: "pipe",
		stderr: "pipe",
	});
	const stdoutPromise = new Response(proc.stdout).text().catch(() => "");
	const stderrPromise = new Response(proc.stderr).text().catch(() => "");
	let timer: ReturnType<typeof setTimeout> | undefined;
	let killTimer: ReturnType<typeof setTimeout> | undefined;
	const timeoutPromise = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => {
			try {
				proc.kill("SIGTERM");
			} catch {
				// ignored
			}
			killTimer = setTimeout(() => {
				try {
					proc.kill("SIGKILL");
				} catch {
					// ignored
				}
			}, 2_000);
			killTimer.unref();
			void proc.exited.finally(() => {
				if (killTimer) clearTimeout(killTimer);
			});
			reject(new CommandError(`${label} timed out after ${timeoutMs}ms`, 124));
		}, timeoutMs);
	});
	try {
		const [stdout, stderr, exitCode] = await Promise.race([
			Promise.all([stdoutPromise, stderrPromise, proc.exited]),
			timeoutPromise,
		]);
		return { stdout, stderr, exitCode };
	} finally {
		if (timer) clearTimeout(timer);
	}
}

export class CommandError extends Error {
	constructor(
		message: string,
		readonly exitCode: number
	) {
		super(message);
		this.name = "CommandError";
	}
}

function formatCommandOutput(stdout: string, stderr: string, redact?: string): string {
	const raw = [stderr.trim(), stdout.trim()].filter(Boolean).join("\n");
	const sanitized = redact ? raw.replaceAll(redact, "***") : raw;
	const maxLength = 4000;
	return sanitized.length > maxLength ? `...${sanitized.slice(-maxLength)}` : sanitized;
}

export async function dockerLogin(
	registry: string,
	username: string,
	token: string,
	dockerBin = "docker",
	timeoutMs = DEFAULT_DEPLOY_TIMEOUTS.dockerLoginMs
): Promise<void> {
	const { stdout, stderr, exitCode } = await runPipedCommand(
		[dockerBin, "login", registry, "-u", username, "--password-stdin"],
		{ stdin: new TextEncoder().encode(`${token}\n`) },
		timeoutMs,
		`docker login ${registry}`
	);
	if (exitCode !== 0) {
		const details = formatCommandOutput(stdout, stderr, token);
		throw new CommandError(
			`docker login ${registry} failed (exit ${exitCode})${details ? `: ${details}` : ""}`,
			exitCode
		);
	}
}

export function imageRegistry() {
	return process.env.IMAGE_REGISTRY ?? "ghcr.io/project-cvsa";
}

export class DeploymentService {
	private active = false;
	private state: DeployState | undefined;
	private readonly timeouts: DeployTimeouts;
	constructor(
		private root: string,
		private run?: (files: string[], args: string[]) => Promise<void>,
		private cleanup: (services: readonly string[]) => Promise<void> = (services) =>
			removeStaleImages(services, imageRegistry()),
		private login?: (registry: string, username: string, token: string) => Promise<void>,
		private dockerBin = "docker",
		timeouts: Partial<DeployTimeouts> = {}
	) {
		this.timeouts = { ...DEFAULT_DEPLOY_TIMEOUTS, ...timeouts };
	}
	async initialize() {
		const file = Bun.file(resolve(this.root, ".deploy.state.json"));
		if (await file.exists()) {
			const parsed = DeployStateSchema.safeParse(await file.json());
			if (!parsed.success) {
				console.warn("Ignoring legacy deployment status; container state is unchanged");
				return;
			}
			this.state = parsed.data;
			if (this.state.status === "deploying") {
				this.state.status = "failed";
				this.state.finishedAt = new Date().toISOString();
				this.state.error = "Deployment interrupted; inspect containers before retrying";
				await this.persist();
			}
		}
	}
	get status() {
		return this.state ?? { status: "idle" };
	}
	start(request: DeployRequest) {
		if (this.active) return undefined;
		this.active = true;
		this.state = {
			id: randomUUID(),
			status: "deploying",
			...request,
			startedAt: new Date().toISOString(),
			finishedAt: null,
			error: null,
			exitCode: null,
		};
		void this.execute(request)
			.catch((error) => console.error(error))
			.finally(() => {
				this.active = false;
			});
		return this.state;
	}
	private async atomic(path: string, value: unknown, format: "json" | "yaml" = "json") {
		const content =
			format === "yaml" ? Bun.YAML.stringify(value) : JSON.stringify(value, null, 2);
		await Bun.write(`${path}.tmp`, content);
		await rename(`${path}.tmp`, path);
	}
	private async persist() {
		await this.atomic(resolve(this.root, ".deploy.state.json"), this.state, "json");
	}
	private composeTimeoutMs(subcommand: string | undefined): number {
		switch (subcommand) {
			case "config":
				return this.timeouts.composeConfigMs;
			case "pull":
				return this.timeouts.composePullMs;
			case "up":
				return this.timeouts.composeUpMs;
			default:
				return this.timeouts.composeUpMs;
		}
	}
	private async compose(files: string[], args: string[]) {
		if (this.run) return this.run(files, args);
		const timeoutMs = this.composeTimeoutMs(args[0]);
		const { stdout, stderr, exitCode } = await runPipedCommand(
			[this.dockerBin, "compose", ...files.flatMap((file) => ["-f", file]), ...args],
			{ cwd: this.root },
			timeoutMs,
			`docker compose ${args[0]}`
		);
		if (stdout.trim()) console.log(stdout.trimEnd());
		if (stderr.trim()) console.error(stderr.trimEnd());
		if (exitCode !== 0) {
			const details = formatCommandOutput(stdout, stderr);
			throw new CommandError(
				`docker compose ${args[0]} failed (exit ${exitCode})${details ? `: ${details}` : ""}`,
				exitCode
			);
		}
	}
	private async loginIfConfigured() {
		const username = process.env.GHCR_USERNAME?.trim();
		const token = process.env.GHCR_PULL_TOKEN?.trim();
		if (!username || !token) {
			if (username || token) {
				console.warn(
					"Skipping GHCR login: both GHCR_USERNAME and GHCR_PULL_TOKEN must be set"
				);
			}
			return;
		}
		if (this.login) {
			await this.login("ghcr.io", username, token);
			return;
		}
		if (this.run) return;
		await dockerLogin("ghcr.io", username, token, this.dockerBin, this.timeouts.dockerLoginMs);
	}
	private async syncRepo() {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let killTimer: ReturnType<typeof setTimeout> | undefined;
		try {
			const proc = Bun.spawn(["git", "pull", "--ff-only"], {
				cwd: this.root,
				stdout: "inherit",
				stderr: "inherit",
			});
			const result = await Promise.race([
				proc.exited.then((code) => ({ timedOut: false as const, code })),
				new Promise<{ timedOut: true }>((resolve) => {
					timer = setTimeout(() => {
						try {
							proc.kill("SIGTERM");
						} catch {
							// ignored
						}
						killTimer = setTimeout(() => {
							try {
								proc.kill("SIGKILL");
							} catch {
								// ignored
							}
						}, 2_000);
						killTimer.unref();
						void proc.exited.finally(() => {
							if (killTimer) clearTimeout(killTimer);
						});
						resolve({ timedOut: true });
					}, this.timeouts.gitPullMs);
				}),
			]);
			if (result.timedOut) {
				console.warn(
					`git pull --ff-only timed out after ${this.timeouts.gitPullMs}ms, proceeding with deployment`
				);
			} else if (result.code !== 0) {
				console.warn(
					`git pull --ff-only exited with code ${result.code}, proceeding with deployment`
				);
			}
		} catch (error) {
			console.warn(
				`git pull failed: ${error instanceof Error ? error.message : String(error)}, proceeding with deployment`
			);
		} finally {
			if (timer) clearTimeout(timer);
		}
	}
	private async execute(request: DeployRequest) {
		const candidate = resolve(this.root, ".deploy.candidate.json");
		let outcome:
			| { status: "success"; exitCode: number; error: null }
			| { status: "failed"; exitCode: number; error: string } = {
			status: "failed",
			exitCode: 1,
			error: "Deployment terminated unexpectedly",
		};
		try {
			await this.persist();
			await this.syncRepo();
			const base = resolve(this.root, "docker-compose.yml");
			const override = resolve(this.root, "docker-compose.override.yml");
			const previousFile = Bun.file(override);
			const rawOverride = (await previousFile.exists())
				? Bun.YAML.parse(await previousFile.text())
				: undefined;
			const previous: ComposeOverride = ComposeOverrideSchema.parse(rawOverride ?? {});
			const next = structuredClone(previous);
			if (!next.services) next.services = {};
			for (const service of request.services) {
				const existingService = next.services[service] ?? {};
				next.services[service] = {
					...existingService,
					image: `${imageRegistry()}/cvsa-${service}:${request.tag}`,
				};
			}
			await this.atomic(candidate, next, "json");
			const files = [base, candidate];
			await this.compose(files, ["config", "--quiet"]);
			await this.loginIfConfigured();
			await this.compose(files, ["pull", ...request.services]);
			await this.compose(files, [
				"up",
				"-d",
				"--no-deps",
				"--no-build",
				"--wait",
				"--wait-timeout",
				"180",
				...request.services,
			]);
			await this.atomic(override, next, "yaml");
			try {
				await this.cleanup(request.services);
			} catch (error) {
				console.warn(
					`Stale image cleanup failed: ${error instanceof Error ? error.message : String(error)}`
				);
			}
			outcome = { status: "success", exitCode: 0, error: null };
		} catch (error) {
			outcome = {
				status: "failed",
				exitCode: error instanceof CommandError ? error.exitCode : 1,
				error: error instanceof Error ? error.message : String(error),
			};
		} finally {
			await rm(candidate, { force: true }).catch(() => {});
			await rm(`${candidate}.tmp`, { force: true }).catch(() => {});
			const finishedAt = new Date().toISOString();
			try {
				if (this.state) {
					await this.atomic(
						resolve(this.root, ".deploy.state.json"),
						{ ...this.state, ...outcome, finishedAt },
						"json"
					);
				}
			} finally {
				this.active = false;
				if (this.state) {
					this.state.finishedAt = finishedAt;
					this.state.exitCode = outcome.exitCode;
					this.state.error = outcome.error;
					this.state.status = outcome.status;
				}
			}
		}
	}
}
