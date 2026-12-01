/**
 * pi-nuon — replaces pi's built-in bash tool with Nushell, optimized for LLM token usage.
 *
 * Design goals:
 *   - Same-name override (`bash`), so pi's other tool management (routers, toggles)
 *     keeps working untouched, and the built-in bash rendering is inherited for free.
 *   - Structured output lands in the model's context as nuon, not ASCII tables:
 *     the bundled `pi.nu` config installs a display_output hook that prints every
 *     table/list/record as indented nuon. That hook binds `$in` to a variable on
 *     the first line and uses an explicit `print` — in script mode, neither a
 *     returned hook value nor a reused `$in` renders.
 *   - Lean prompt: ~10 lines of guidelines (~200 tokens/turn over the bash tool),
 *     everything else discoverable at runtime via `help commands`.
 *
 * Inspired by kiil/nupi (https://github.com/kiil/nupi), with two fixes:
 *   the display_output hook that actually fires in script mode, and no manual
 *   `~/.config/nushell/pi.nu` setup (bundled, overridable via PI_NU_CONFIG).
 */

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

/** Match pi's default bash truncation limits. */
const MAX_LINES = 2000;
const MAX_BYTES = 50 * 1024;

const DEFAULT_TIMEOUT_MS = 30_000;

/** Bundled nu config (nuon display hook); override with PI_NU_CONFIG. */
const BUNDLED_CONFIG = fileURLToPath(new URL("./pi.nu", import.meta.url));

function truncate(text: string): string {
	const lines = text.split("\n");
	if (lines.length > MAX_LINES) {
		text = lines.slice(0, MAX_LINES).join("\n") + `\n[… ${lines.length - MAX_LINES} more lines truncated]`;
	}
	if (Buffer.byteLength(text, "utf8") > MAX_BYTES) {
		text = Buffer.from(text, "utf8").subarray(0, MAX_BYTES).toString("utf8") + "\n[… truncated at 50 KB]";
	}
	return text;
}

const schema = Type.Object({
	command: Type.String({ description: "Nushell script to run. May be multi-line." }),
	timeout: Type.Optional(
		Type.Number({ description: "Maximum run time in milliseconds. Defaults to 30 000." }),
	),
});

export default function nuonExtension(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "bash",
		label: "nushell",
		description:
			"Execute a nushell (nu) script. " +
			"Structured pipelines, `$env`, `open`, `http get`, `ls`, etc. " +
			"Avoid raw bash syntax — use nushell idioms instead (e.g. `| where`, `| get`, `| to json`).",
		promptSnippet:
			"Executes nushell scripts (structured pipelines, open, http get) and returns data as nuon.",
		promptGuidelines: [
			"Scripts run directly in nu — no `nu -c` wrapper or `echo` needed. Calculations: `5 + 5` directly.",
			"ALWAYS prefer nuon over json or csv for structured data interchange.",
			"Discover commands: `help commands` (built-ins; `custom` for user-defined); details: `help <command>`.",
			"Structured data passes inline in nuon — lists, records, tables: `[[name size]; [a 5b]] | where size > 1b | get name`. Prefer the table format (one header row) over a list of records.",
			"Multi-word values MUST be quoted: `[Alice 30 \"New York\"]` is a 3-item list; same rule for record values.",
			"Write files with `save` (`save -f` to overwrite, `--append` to append), never `>` redirection. Use `collect` when saving what you read: `open x.nuon | where y | collect | save -f x.nuon`.",
		],
		parameters: schema,
		// No renderCall/renderResult: as a same-name override, the built-in bash
		// renderers (command preview, output highlighting) are inherited.
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			const { command, timeout = DEFAULT_TIMEOUT_MS } = params;
			const config = process.env.PI_NU_CONFIG ?? BUNDLED_CONFIG;

			// Write the script to a temp file so multi-line scripts and special
			// characters survive without shell quoting.
			const tmpFile = join(tmpdir(), `pi-nuon-${randomBytes(8).toString("hex")}.nu`);
			writeFileSync(tmpFile, command, "utf8");
			const cleanup = () => {
				try {
					unlinkSync(tmpFile);
				} catch {
					// best-effort
				}
			};

			return new Promise((resolve) => {
				const proc = spawn("nu", ["--config", config, tmpFile], {
					cwd: ctx.cwd,
					env: { ...process.env },
				});

				let stdout = "";
				let stderr = "";
				let timedOut = false;
				let settled = false;

				const timer = setTimeout(() => {
					timedOut = true;
					proc.kill("SIGTERM");
				}, timeout);

				const abort = () => {
					clearTimeout(timer);
					proc.kill("SIGTERM");
				};
				signal?.addEventListener("abort", abort, { once: true });

				proc.stdout.on("data", (chunk: Buffer) => {
					stdout += chunk.toString("utf8");
					// Stream partial output back to the TUI.
					onUpdate({ content: [{ type: "text", text: truncate(stdout) }] });
				});
				proc.stderr.on("data", (chunk: Buffer) => {
					stderr += chunk.toString("utf8");
				});

				proc.on("close", (code) => {
					if (settled) return;
					settled = true;
					clearTimeout(timer);
					signal?.removeEventListener("abort", abort);
					cleanup();

					let output = stdout;
					if (stderr) output += (output ? "\n\nstderr:\n" : "") + stderr;
					if (timedOut) output = `[timed out after ${timeout} ms]\n` + output;
					output = truncate(output.trim()) || "(no output)";

					resolve({
						content: [{ type: "text", text: output }],
						details: { exitCode: timedOut ? -1 : code, timedOut, shell: "nushell" },
					});
				});

				proc.on("error", (err: NodeJS.ErrnoException) => {
					if (settled) return;
					settled = true;
					clearTimeout(timer);
					signal?.removeEventListener("abort", abort);
					cleanup();

					const hint =
						err.code === "ENOENT" ? "\n\nHint: `nu` not found in PATH. Install nushell." : "";
					resolve({
						content: [{ type: "text", text: `Error spawning nushell: ${err.message}${hint}` }],
						details: { error: true, shell: "nushell" },
					});
				});
			});
		},
	});
}
