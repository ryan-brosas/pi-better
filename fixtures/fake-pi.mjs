// Stands in for the helper's `pi --mode json -p …` in tests: holds its reply until the test creates the gate file.
import { existsSync, writeFileSync } from "node:fs";

// Lets a test read the task and sanitized environment pi-better gave the helper.
if (process.env.PI_BETTER_TEST_ARGS) writeFileSync(process.env.PI_BETTER_TEST_ARGS, JSON.stringify(process.argv.slice(2)));
if (process.env.PI_BETTER_TEST_ENV) {
	writeFileSync(
		process.env.PI_BETTER_TEST_ENV,
		JSON.stringify({
			PI_BETTER_HELPER: process.env.PI_BETTER_HELPER ?? null,
			HC_TERMINAL_ID: process.env.HC_TERMINAL_ID ?? null,
			HERDR_PANE_ID: process.env.HERDR_PANE_ID ?? null,
		}),
	);
}
const reply = () => {
	clearInterval(timer);
	const text =
		process.env.PI_BETTER_TEST_REPLY ??
		"(1) a\n(2) b\n(3) c\n(4) d\n\n<improved-prompt>\nAdd --name to run.sh and prove it with ./run.sh --name Ann.\n</improved-prompt>";
	const usage = process.env.PI_BETTER_TEST_USAGE ? JSON.parse(process.env.PI_BETTER_TEST_USAGE) : undefined;
	process.stdout.write(`${JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", ...(usage ? { usage } : {}) } })}\n`);
	process.stdout.write(`${JSON.stringify({ type: "agent_settled", aborted: false })}\n`);
	if (process.env.PI_BETTER_TEST_HANG_AFTER_SETTLE) setInterval(() => {}, 60_000);
};
const timer = setInterval(() => existsSync(process.env.PI_BETTER_TEST_GATE) && reply(), 10);
// If /better waited for its helper, the gate would never open; reply anyway so that test fails on its first check
// instead of hanging.
setTimeout(reply, 5000).unref();
