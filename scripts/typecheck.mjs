import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tscBin = join(repoRoot, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");

if (!existsSync(tscBin)) {
	console.error(`TypeScript compiler not found at ${tscBin}. Run \`npm install\` first.`);
	process.exit(1);
}

function findPiPeers(root) {
	const explicit = process.env.PI_PACKAGES_DIR?.trim();
	const home = homedir();
	const candidates = explicit
		? [resolve(explicit)]
		: [
				join(root, "node_modules", "@earendil-works"),
				...(home ? [join(home, ".bun", "install", "global", "node_modules", "@earendil-works")] : []),
				"/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works",
				"/usr/local/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works",
				"/opt/homebrew/lib/node_modules/@earendil-works",
				"/usr/local/lib/node_modules/@earendil-works",
			];
	for (const dir of candidates) {
		if (!existsSync(join(dir, "pi-tui", "dist", "index.js"))) continue;
		const agentCandidates = [
			join(dir, "pi-coding-agent", "dist", "index.d.ts"),
			join(dirname(dirname(dir)), "dist", "index.d.ts"),
		];
		const agentDts = agentCandidates.find((file) => existsSync(file));
		if (agentDts) return { peersDir: dir, agentDts };
	}
	return undefined;
}

const found = findPiPeers(repoRoot);
if (!found) {
	const hint = process.env.PI_PACKAGES_DIR?.trim()
		? `PI_PACKAGES_DIR (${process.env.PI_PACKAGES_DIR}) does not contain @earendil-works/pi-tui and @earendil-works/pi-coding-agent declarations.`
		: "Could not locate @earendil-works/pi-tui and @earendil-works/pi-coding-agent declarations. Set PI_PACKAGES_DIR to the @earendil-works packages directory.";
	console.error(hint);
	process.exit(1);
}

const typeRoots = [
	join(repoRoot, "node_modules", "@types"),
	join(dirname(found.peersDir), "@types"),
	join(dirname(dirname(found.agentDts)), "node_modules", "@types"),
	join(dirname(dirname(dirname(found.agentDts))), "@types"),
].filter((dir, index, list) => dir && list.indexOf(dir) === index && existsSync(dir));

const tmpDir = mkdtempSync(join(tmpdir(), "pi-better-tsc-"));
const tmpConfig = join(tmpDir, "tsconfig.json");
const config = {
	extends: join(repoRoot, "tsconfig.json"),
	compilerOptions: {
		...(typeRoots.length > 0 ? { typeRoots } : {}),
		paths: {
			"@earendil-works/pi-coding-agent": [found.agentDts],
			"@earendil-works/*": [join(found.peersDir, "*", "dist", "index.d.ts")],
		},
	},
	include: [join(repoRoot, "*.ts"), join(repoRoot, "evals", "*.ts")],
};

let exitCode = 1;
try {
	writeFileSync(tmpConfig, `${JSON.stringify(config, null, 2)}\n`);
	const result = spawnSync(tscBin, ["-p", tmpConfig, ...process.argv.slice(2)], {
		cwd: repoRoot,
		stdio: "inherit",
	});
	if (result.error) {
		console.error(result.error.message);
	} else {
		exitCode = result.status ?? 1;
	}
} finally {
	rmSync(tmpDir, { recursive: true, force: true });
}
process.exitCode = exitCode;
